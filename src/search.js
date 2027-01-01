/* llmnav/1 module
id=llmnav.search.query
role=Rank cards from task language and pack confidence-weighted repository graph context.
owns=query ranking|graph ranking|multilingual aliases|context expansion
excludes=embedding generation|source mutation
search=semantic code search|graph-aware ranking|agent navigation|multilingual query
rel=workflow>llmnav.index.generate
rel=workflow>llmnav.index.inverted
rel=workflow>llmnav.graph.generate
stability=architecture
*/

import { checkLiveSources, NavigationRefError, selectedId, selectionRef, validateRef, validNavigationInputs } from "./navigation-ref.js";
import path from "node:path";
import { codeMetadataPage, validateMetadataOptions, withoutCodeMetadata } from "./code-metadata.js";
import { createBoundedSelection } from "./bounded-selection.js";
import { createPhraseCandidates } from "./phrase-candidates.js";
import { throwIfAborted } from "./abort.js";
import { loadConfig } from "./config.js";
import { ID_MATCH_POLICY, SEARCH_LIMITS, SEARCH_RANK } from "./policy.js";
import { resolveRegistryId, loadRegistry } from "./registry.js";
import { renderCompactCard } from "./card-render.js";
import { assertNoSymlinkTraversal, compareText, createTokenBudget, readText, sha256, stableJson, toPosix, truncateToTokenBudget } from "./util.js";
import {
  buildInvertedIndex,
  isCompatibleSearchIndex,
  SEARCH_FIELD_ORDER,
  SEARCH_FIELD_WEIGHTS,
} from "./inverted-index.js";
import { normalizeSearchText, tokenize } from "./tokenizer.js";
import { loadPromptPrefixBundleLocked } from "./prompt-bundle.js";
import { recoverGenerationTransaction, withGenerationLock } from "./transaction.js";
import { createGraphResolver, findGraphNode, isCompatibleRepositoryGraph, renderGraphNode } from "./graph.js";

const preparedSearchIndexCache = new WeakMap();
const sessionGraphAdjacencyCache = new WeakMap();
const sessionSearchMetadataCache = new WeakMap();
const indexCardLookupCache = new WeakMap();

export class SemanticIdLookupError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = "SemanticIdLookupError";
    this.reason = reason;
  }
}

export async function loadSearchData(root, options = {}) {
  return withGenerationLock(root, async lock => {
    // Prepared resolvers belong to private snapshots, never caller-owned graphs.
    const { graphResolver, config, identity, navigation, ...data } = await readSearchData(root, lock, options);
    return data;
  }, options);
}

async function readSearchData(root, lock, options = {}) {
  const { config } = await loadConfig(root, options);
  if (lock) await recoverGenerationTransaction(root, { cacheDirectory: config.generation.cacheDirectory, lockOwnerId: lock.ownerId });
  const cacheRoot = path.join(root, config.generation.cacheDirectory);
  await assertNoSymlinkTraversal(root, cacheRoot, config.generation.cacheDirectory);
  const indexPath = path.join(cacheRoot, "index.json");
  const manifestPath = path.join(cacheRoot, "manifest.json");
  const graphPath = path.join(cacheRoot, "graph.json");
  const searchPath = path.join(cacheRoot, "search-index.json");
  const lexiconPath = path.join(root, ".llmnav", "lexicon.json");
  for (const managedPath of [indexPath, manifestPath, graphPath, searchPath, lexiconPath]) {
    await assertNoSymlinkTraversal(root, managedPath, toPosix(path.relative(root, managedPath)));
  }
  const indexText = await readText(indexPath, null, options);
  const index = parsePrimaryIndex(indexText, config.repositoryId);
  const lexiconText = await readText(lexiconPath, null, options);
  const parsedLexicon = parseOptionalArtifact(lexiconText);
  const lexicon = parsedLexicon ?? { version: 1, aliases: {} };
  const cacheRelative = toPosix(config.generation.cacheDirectory).replace(/\/+$/u, "");
  const manifestText = await readText(manifestPath, null, options);
  const indexHash = manifestText === null ? null : sha256(indexText);
  const manifest = parseSearchManifest(manifestText, config.repositoryId, cacheRelative, indexHash);
  const graphRelative = `${cacheRelative}/graph.json`;
  const graphText = await readText(graphPath, null, options);
  let graph = parseOptionalArtifact(graphText);
  const graphHash = graphText === null ? null : sha256(graphText);
  const graphMatches = graphHash !== null && manifest?.files?.[graphRelative] === graphHash;
  const graphResolver = createGraphResolver(graphMatches ? graph : null, index.repositoryId);
  if (!graphResolver.compatible) graph = null;
  const searchRelative = `${cacheRelative}/search-index.json`;
  const searchText = await readText(searchPath, null, options);
  let searchIndex = parseOptionalArtifact(searchText);
  const manifestMatches = Boolean(
    searchText !== null &&
      manifest?.searchCardSetHash &&
      searchIndex?.cardSetHash === manifest.searchCardSetHash &&
      searchIndex?.documentCount === index.cards.length &&
      manifest.files?.[searchRelative] === sha256(searchText),
  );
  // Structural/document checks cannot establish the integrity of posting weights.
  if (!isCompatibleSearchIndex(searchIndex, index.repositoryId) || !manifestMatches) {
    searchIndex = buildInvertedIndex(index).searchIndex;
  }
  const navigation = manifest?.navigation;
  const identity = (lexiconText === null || parsedLexicon !== null) &&
    validNavigationInputs(navigation) && navigation.configHash === sha256(stableJson(config))
    ? sha256(stableJson([indexHash, navigation, parsedLexicon, graph ? graphHash : null]))
    : null;
  return { index, lexicon, searchIndex, graph, graphResolver, config, identity, navigation };
}

export class MissingIndexError extends Error {}

function parsePrimaryIndex(indexText, repositoryId) {
  if (indexText === null) throw new MissingIndexError("No generated index found. Run `llmnav generate` first, or `llmnav discover` to explore live source without cards.");
  let index;
  try {
    index = JSON.parse(indexText);
  } catch (error) {
    throw new Error("Malformed primary index.json. Run `llmnav generate` to rebuild it.", { cause: error });
  }
  if (!isUsablePrimaryIndex(index, repositoryId)) {
    throw new Error("Incompatible primary index.json. Run `llmnav generate` to rebuild it.");
  }
  return index;
}

function parseSearchManifest(manifestText, repositoryId, cacheRelative, indexHash) {
  if (manifestText === null) return null;
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (error) {
    throw new Error("Malformed generated manifest.json. Run `llmnav generate` to rebuild it.", { cause: error });
  }
  if (manifest?.repositoryId !== repositoryId ||
    manifest.files?.[`${cacheRelative}/index.json`] !== indexHash) {
    throw new Error("Primary index.json hash does not match manifest.json. Run `llmnav generate` to rebuild it.");
  }
  return manifest;
}

// Optional accelerators can be rebuilt; the primary index and manifest remain strict.
function parseOptionalArtifact(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isUsablePrimaryIndex(index, repositoryId) {
  if (!index || index.schemaVersion !== 1 || index.repositoryId !== repositoryId || !Array.isArray(index.cards)) return false;
  const ids = new Set();
  for (const card of index.cards) {
    if (!card || typeof card.id !== "string" || !card.id || typeof card.role !== "string" || ids.has(card.id)) return false;
    ids.add(card.id);
    for (const field of ["search", "owns", "excludes", "invariant", "effect", "risk", "rel"]) {
      if (card[field] !== undefined && (!Array.isArray(card[field]) || card[field].some((value) => typeof value !== "string"))) return false;
    }
  }
  return true;
}

export async function queryProject(root, query, options = {}) {
  throwIfAborted(options.signal);
  return querySnapshot(await loadProjectSnapshot(root, options), query, options);
}

const sessionSnapshots = new WeakMap();

function querySnapshot(snapshot, query, options) {
  const { index, lexicon, searchIndex, graph } = snapshot;
  const hits = detachSearchResults(queryPreparedIndex(index, searchIndex, query, { ...options, lexicon, graph }));
  for (const hit of hits) hit.ref = snapshot.view ? selectionRef(snapshot, index.repositoryId, hit.id) : null;
  return hits;
}

function resolveSelection(snapshot, id) {
  if (typeof id !== "string" || !id.trim()) throw new NavigationRefError("invalid");
  const result = resolveSnapshotCard(snapshot, id.trim());
  if (result.card) return selectionRef(snapshot, snapshot.index.repositoryId, result.card.id);
  if (result.node) {
    const [repo, semanticId] = result.node.key.split("/");
    return selectionRef(snapshot, repo, semanticId);
  }
  const state = result.resolvedFrom?.state;
  if (state === "ambiguous") throw new SemanticIdLookupError("ambiguous", "Ambiguous semantic ID " + id + ".");
  if (state === "cycle") throw new SemanticIdLookupError("registry_cycle", "Registry cycle for " + id + ".");
  throw new SemanticIdLookupError("not_found", "Unknown or inactive semantic ID " + id + ".");
}

export async function resolveProjectRef(root, id, options = {}) {
  const snapshot = await loadProjectSnapshot(root, options);
  const ref = resolveSelection(snapshot, id);
  await checkLiveSources(root, snapshot, options);
  return ref;
}

// Synchronous session calls stay pinned. Host operations also need current lifecycle and configuration evidence.
async function currentSessionSnapshot(root, session, options) {
  const pinned = sessionSnapshots.get(session);
  if (!pinned?.view || pinned.root !== path.resolve(root)) throw new NavigationRefError("unknown");
  const current = await loadProjectSnapshot(root, options);
  if (!current.view) throw new NavigationRefError("unknown");
  if (current.view !== pinned.view) throw new NavigationRefError("stale");
  return pinned;
}

// Capture the session generation before asynchronous reads. Never mix a concurrent refresh into this result.
export async function queryWithSource(root, query, options, pack) {
  const snapshot = options.session ? await currentSessionSnapshot(root, options.session, options) : await loadProjectSnapshot(root, options);
  const hits = querySnapshot(snapshot, query, options);
  return checkLiveSources(root, snapshot, options, (files, check) => pack(hits, files, check));
}

export async function verifySessionRef(root, session, ref, options) {
  const snapshot = await currentSessionSnapshot(root, session, options);
  selectedId(snapshot, ref);
  await checkLiveSources(root, snapshot, options);
}

export async function createProjectSession(root, options = {}) {
  const withPromptBundle = options.withPromptBundle === true;
  const { signal, ...sessionOptions } = options;
  let snapshot = await loadSessionSnapshot(root, { ...options, withPromptBundle });
  let refreshSequence = 0;
  let publishedRefresh = 0;
  const session = {
    root,
    ...(withPromptBundle ? { promptBundle: snapshot.promptBundle, generationHash: snapshot.generationHash } : {}),
    query(query, options = {}) {
      return querySnapshot(snapshot, query, options);
    },
    resolve(id) {
      return resolveSelection(snapshot, id);
    },
    show(ref, options = {}) {
      throwIfAborted(options.signal);
      return structuredClone(showSnapshotCard(snapshot, selectedId(snapshot, ref), options));
    },
    registrySnapshot() {
      // Clone so a read-only consumer cannot mutate the session's snapshot.
      return structuredClone(snapshot.registry);
    },
    context(ref, options = {}) {
      return buildSnapshotContext(snapshot, selectedId(snapshot, ref), options);
    },
    async refresh(refreshOptions = {}) {
      const sequence = ++refreshSequence;
      const next = await loadSessionSnapshot(root, { ...sessionOptions, ...refreshOptions, withPromptBundle });
      throwIfAborted(refreshOptions.signal);
      if (sequence < publishedRefresh) return session;
      sessionSearchMetadataCache.get(snapshot.index)?.phraseCandidates?.stop();
      snapshot = next;
      sessionSnapshots.set(session, snapshot);
      if (withPromptBundle) {
        session.promptBundle = next.promptBundle;
        session.generationHash = next.generationHash;
      }
      publishedRefresh = sequence;
      return session;
    },
  };
  sessionSnapshots.set(session, snapshot);
  return session;
}

async function loadSessionSnapshot(root, options = {}) {
  const snapshot = await loadProjectSnapshot(root, options);
  // Only session-owned graphs are cached: public query inputs may be mutable.
  // Register ownership now; build adjacency only when a query or context traverses it.
  if (snapshot.graph) sessionGraphAdjacencyCache.set(snapshot.graph, null);
  const metadata = prepareSearchMetadata(snapshot.index, snapshot.lexicon, snapshot.graph, true, snapshot.graphResolver.compatible);
  if (options.phraseCandidates === true && snapshot.index.cards.length >= 1000) {
    metadata.phraseCandidates = createPhraseCandidates();
  }
  sessionSearchMetadataCache.set(snapshot.index, metadata);
  preparedSearchIndexCache.set(snapshot.searchIndex, prepareCompactSearchIndex(snapshot.searchIndex));
  return snapshot;
}

function indexCardLookup(index) {
  let lookup = indexCardLookupCache.get(index);
  if (lookup === undefined) {
    lookup = new Map(index.cards.map((card) => [card.id, card]));
    indexCardLookupCache.set(index, lookup);
  }
  return lookup;
}

function prepareAliases(lexicon) {
  return Object.entries(lexicon.aliases ?? {}).map(([alias, targets]) => [alias, targets, normalizeSearchText(alias)]);
}

function prepareSearchMetadata(index, lexicon, graph, forSession = false, graphCompatible = isCompatibleRepositoryGraph(graph, index.repositoryId)) {
  const normalizedIds = index.cards.map((card) => normalizeSearchText(card.id));
  return {
    byId: new Map(index.cards.map((card) => [card.id, card])),
    cardOrder: new Map(index.cards.map((card, position) => [card.id, position])),
    normalizedIds,
    idCandidates: forSession ? buildIdCandidates(normalizedIds) : null,
    aliases: prepareAliases(lexicon),
    graphCompatible,
  };
}

function buildIdCandidates(normalizedIds) {
  const exact = new Map();
  const grams = new Map();
  for (const [position, id] of normalizedIds.entries()) {
    if (!exact.has(id)) exact.set(id, []);
    exact.get(id).push(position);
    const seen = new Set();
    for (let offset = 0; offset <= id.length - ID_MATCH_POLICY.gramLength; offset += 1) {
      const gram = id.slice(offset, offset + ID_MATCH_POLICY.gramLength);
      if (seen.has(gram)) continue;
      seen.add(gram);
      if (!grams.has(gram)) grams.set(gram, []);
      grams.get(gram).push(position);
    }
  }
  return { exact, grams };
}

function idCandidatePositions(prepared, normalizedQuery) {
  if (!prepared.idCandidates) return prepared.normalizedIds.keys();
  if (normalizedQuery.length < ID_MATCH_POLICY.gramLength) return prepared.idCandidates.exact.get(normalizedQuery) ?? [];
  let smallest = null;
  for (let offset = 0; offset <= normalizedQuery.length - ID_MATCH_POLICY.gramLength; offset += 1) {
    const positions = prepared.idCandidates.grams.get(normalizedQuery.slice(offset, offset + ID_MATCH_POLICY.gramLength));
    if (!positions) return [];
    if (!smallest || positions.length < smallest.length) smallest = positions;
  }
  return smallest ?? [];
}

async function loadProjectSnapshot(root, options = {}) {
  return withProjectSnapshot(root, options, snapshot => snapshot);
}

// Keep generated inputs and lifecycle records pinned until an explicit selection is saved.
export async function withProjectSnapshot(root, options, operation) {
  return withGenerationLock(root, async lock => operation(await projectSnapshot(root, lock, options)), options);
}

// Combination reads must not create locks or recover transactions in provider repositories.
// The caller checks for active transactions and compares two complete observations.
export function readCombinationSnapshot(root, options) {
  return projectSnapshot(root, null, options);
}

async function projectSnapshot(root, lock, options) {
  const data = await readSearchData(root, lock, options);
  const registry = await loadRegistry(root, options);
  const prompt = lock && options.withPromptBundle ? await loadPromptPrefixBundleLocked(root, lock) : null;
  const view = data.identity && !registry.errors.length ? sha256(stableJson([data.identity, registry.records])) : null;
  return { ...data, view, root: path.resolve(root), cardsById: indexCardLookup(data.index),
    registry, promptBundle: prompt?.bundle, generationHash: prompt?.generationHash };
}

export function queryIndex(index, query, options = {}) {
  throwIfAborted(options.signal);
  const searchIndex = options.invertedIndex ?? buildInvertedIndex(index).searchIndex;
  return detachSearchResults(queryPreparedIndex(index, searchIndex, query, options));
}

/**
 * Search an already prepared index.
 *
 * This is the lowest-level query primitive: results borrow the card objects owned
 * by `index`, so callers that keep the index alive must clone what they expose or
 * use `queryIndex` / `createProjectSession`, which detach their results.
 */
export function queryPreparedIndex(index, searchIndex, query, options = {}) {
  throwIfAborted(options.signal);
  const top = boundedInteger(options.top, SEARCH_LIMITS.top.default, SEARCH_LIMITS.top.minimum, SEARCH_LIMITS.top.maximum);
  const excluded = queryExcludedScope(index, query, top);
  if (excluded !== null) {
    initializeQueryMetrics(options.metrics, 0, 0, true);
    return excluded;
  }
  const lexicon = options.lexicon ?? { aliases: {} };
  const metrics = options.metrics ?? null;
  const normalizedQuery = normalizeSearchText(query);
  const queryTokens = tokenize(query);
  const cached = sessionSearchMetadataCache.get(index);
  const prepared = cached ?? prepareSearchMetadata(index, lexicon, options.graph);
  const { byId, cardOrder } = prepared;
  // Only this query owns the score accumulator; metrics is an intentional output parameter.
  const resultsById = new Map();
  throwIfAborted(options.signal);

  initializeQueryMetrics(metrics, queryTokens.length, index.cards.length, Boolean(cached));

  const aliasReasons = matchingAliasReasons(prepared.aliases, normalizedQuery);
  scoreSemanticIds(index, prepared, normalizedQuery, resultsById, metrics, options.signal);
  for (const [target, reasons] of aliasReasons) {
    const card = byId.get(target);
    if (card) addScore(resultsById, card, SEARCH_RANK.alias, reasons);
  }
  scoreTokenPostings(index.cards.length, searchIndex, queryTokens, byId, resultsById, metrics, options.signal);
  scoreExactPhrases(searchIndex, normalizedQuery, prepared, resultsById, metrics, options.signal);

  const seeds = selectSearchSeeds(resultsById, cardOrder);
  if (prepared.graphCompatible) {
    applyGraphBonuses(index, options.graph, seeds, byId, resultsById, metrics);
  } else {
    applyLegacyRelationBonuses(seeds, byId, resultsById);
  }
  return rankedSearchResults(resultsById, top);
}

function initializeQueryMetrics(metrics, queryTokenCount, cardCount, skipPreparation) {
  if (!metrics) return;
  metrics.queryTokens = queryTokenCount;
  metrics.documentTokenizations = 0;
  metrics.postingVisits = 0;
  metrics.phraseDocumentsScanned = 0;
  metrics.idDocumentsScanned = 0;
  metrics.graphEdgesVisited = 0;
  metrics.idNormalizations = skipPreparation ? 0 : cardCount;
  metrics.lookupBuilds = skipPreparation ? 0 : 2;
  metrics.graphValidations = skipPreparation ? 0 : 1;
}

// Latin aliases name words; CJK aliases may occur inside an unsegmented sentence.
function matchesAlias(query, alias) {
  if (!alias) return false;
  const characters = [...alias];
  const wordStart = /^[\p{L}\p{N}_]/u;
  const wordEnd = /[\p{L}\p{N}_]$/u;
  const latin = /[\p{Script=Latin}\p{N}_]/u;
  let offset = query.indexOf(alias);
  while (offset !== -1) {
    const before = query.slice(Math.max(0, offset - 2), offset);
    const after = query.slice(offset + alias.length, offset + alias.length + 2);
    if ((!latin.test(characters[0]) || !wordEnd.test(before)) &&
      (!latin.test(characters.at(-1)) || !wordStart.test(after))) return true;
    offset = query.indexOf(alias, offset + 1);
  }
  return false;
}

const EXCLUDED_SCOPE = /^\s*excludes:\s*(.*)$/isu;

export function isExcludedScopeQuery(query) {
  return EXCLUDED_SCOPE.test(query);
}

// Keep the loaded objects private so repeated evaluation queries can reuse their lookups.
export async function loadEvaluationSearch(root) {
  const { index, lexicon, searchIndex, graph } = await loadSearchData(root);
  const metadata = prepareSearchMetadata(index, lexicon, graph);
  sessionSearchMetadataCache.set(index, metadata);
  preparedSearchIndexCache.set(searchIndex, prepareCompactSearchIndex(searchIndex));
  return {
    has: id => metadata.byId.has(id),
    aliasTargets: query => isExcludedScopeQuery(query) ? null :
      [...matchingAliasReasons(metadata.aliases, normalizeSearchText(query)).keys()],
    ids: (query, top) => queryPreparedIndex(index, searchIndex, query, { top, lexicon, graph }).map(hit => hit.id),
  };
}

function queryExcludedScope(index, query, top) {
  const match = String(query).match(EXCLUDED_SCOPE);
  if (!match) return null;
  const term = normalizeSearchText(match[1]);
  const results = new Map();
  if (term) {
    for (const card of index.cards) {
      if ((card.excludes ?? []).some(value => matchesAlias(normalizeSearchText(value), term))) {
        addScore(results, card, SEARCH_RANK.exactPhrase, `excludes=${JSON.stringify(term)}`);
      }
    }
  }
  return rankedSearchResults(results, top);
}

function matchingAliasReasons(aliases, normalizedQuery) {
  const aliasReasons = new Map();
  for (const [alias, targetValue, normalizedAlias] of aliases) {
    if (!normalizedAlias || !matchesAlias(normalizedQuery, normalizedAlias)) continue;
    const targets = Array.isArray(targetValue) ? targetValue : [targetValue];
    for (const target of targets) {
      const reasons = aliasReasons.get(target) ?? [];
      retainSearchReason(reasons, `alias=${JSON.stringify(alias)}`);
      aliasReasons.set(target, reasons);
    }
  }
  return aliasReasons;
}

function scoreSemanticIds(index, prepared, normalizedQuery, resultsById, metrics, signal) {
  for (const position of idCandidatePositions(prepared, normalizedQuery)) {
    throwIfAborted(signal);
    if (metrics) metrics.idDocumentsScanned += 1;
    const card = index.cards[position];
    const normalizedId = prepared.normalizedIds[position];
    if (normalizedId === normalizedQuery) {
      addScore(resultsById, card, SEARCH_RANK.exactSemanticId, "exact semantic ID");
    } else if (normalizedId.includes(normalizedQuery) && normalizedQuery.length >= SEARCH_RANK.semanticIdPhraseMinimumQueryLength) {
      addScore(resultsById, card, SEARCH_RANK.semanticIdPhrase, "semantic ID phrase");
    }
  }
}

function scoreTokenPostings(documentCount, searchIndex, queryTokens, byId, resultsById, metrics, signal) {
  const preparedSearchIndex = prepareCompactSearchIndex(searchIndex);
  for (const token of queryTokens) {
    const tokenIndex = preparedSearchIndex.tokenIndex.get(token);
    const tokenPostings = tokenIndex === undefined ? [] : (searchIndex.postings[tokenIndex] ?? []);
    const frequency = tokenPostings.length;
    const idf = Math.log(1 + (documentCount + 1) / (frequency + 1));
    for (const [cardIndex, vector] of tokenPostings) {
      throwIfAborted(signal);
      if (metrics) metrics.postingVisits += 1;
      const id = searchIndex.cardIds[cardIndex];
      const card = byId.get(id);
      if (!card) continue;
      const tokenScore = scoreFieldVector(vector, idf);
      if (tokenScore > 0) addScore(resultsById, card, tokenScore, `token=${token}`);
    }
  }
}

function scoreFieldVector(vector, idf) {
  let score = 0;
  for (let vectorIndex = 0; vectorIndex < vector.length; vectorIndex += 2) {
    const field = SEARCH_FIELD_ORDER[vector[vectorIndex]];
    const count = vector[vectorIndex + 1] ?? 0;
    if (field) score += count * SEARCH_FIELD_WEIGHTS[field] * idf;
  }
  return score;
}

function scoreExactPhrases(searchIndex, normalizedQuery, { byId, phraseCandidates }, resultsById, metrics, signal) {
  if (normalizedQuery.length < SEARCH_RANK.exactPhraseMinimumQueryLength) return;
  const candidates = phraseCandidates?.(searchIndex.documents, normalizedQuery, signal);
  const length = candidates?.length ?? searchIndex.documents.length;
  const matches = field => field.includes(normalizedQuery);
  for (let position = 0; position < length; position++) {
    const cardIndex = candidates ? candidates[position] : position;
    const document = searchIndex.documents[cardIndex];
    throwIfAborted(signal);
    if (metrics) metrics.phraseDocumentsScanned += 1;
    const phrases = Array.isArray(document) && Array.isArray(document[1]) ? document[1] : [];
    if (!phrases.some(matches)) continue;
    const card = byId.get(searchIndex.cardIds[cardIndex]);
    if (card) addScore(resultsById, card, SEARCH_RANK.exactPhrase, "exact phrase");
  }
}

function selectSearchSeeds(resultsById, cardOrder) {
  return selectTopSearchResults(resultsById, SEARCH_RANK.seedCount,
    (left, right) => right.score - left.score || (cardOrder.get(left.card.id) ?? 0) - (cardOrder.get(right.card.id) ?? 0));
}

function selectTopSearchResults(resultsById, limit, compare) {
  const selected = createBoundedSelection(limit, compare);
  for (const result of resultsById.values()) {
    if (result.score > 0) selected.add(result);
  }
  return selected.values();
}

function rankedSearchResults(resultsById, top) {
  return selectTopSearchResults(resultsById, top,
    (left, right) => right.score - left.score || compareText(left.card.id, right.card.id))
    .map((result) => ({
      id: result.card.id,
      score: Number(result.score.toFixed(SEARCH_RANK.scorePrecision)),
      reasons: [...new Set(result.reasons)].slice(0, SEARCH_RANK.reasonLimit),
      role: result.card.role,
      location: result.card.location,
      card: result.card,
    }));
}

function prepareCompactSearchIndex(searchIndex) {
  let prepared = preparedSearchIndexCache.get(searchIndex);
  if (prepared) return prepared;
  prepared = {
    tokenIndex: new Map((searchIndex.tokens ?? []).map((token, index) => [token, index])),
  };
  return prepared;
}

export function queryIndexLegacy(index, query, options = {}) {
  const top = boundedInteger(options.top, SEARCH_LIMITS.top.default, SEARCH_LIMITS.top.minimum, SEARCH_LIMITS.top.maximum);
  const excluded = queryExcludedScope(index, query, top);
  if (excluded !== null) return detachSearchResults(excluded);
  const lexicon = options.lexicon ?? { aliases: {} };
  const normalizedQuery = normalizeSearchText(query);
  const queryTokens = tokenize(query);
  const aliases = Object.entries(lexicon.aliases ?? {});
  const aliasTargets = new Set();
  const aliasReasons = new Map();

  for (const [alias, targetValue] of aliases) {
    const normalizedAlias = normalizeSearchText(alias);
    if (!normalizedAlias || !matchesAlias(normalizedQuery, normalizedAlias)) continue;
    const targets = Array.isArray(targetValue) ? targetValue : [targetValue];
    for (const target of targets) {
      aliasTargets.add(target);
      const reasons = aliasReasons.get(target) ?? [];
      reasons.push(`alias=${JSON.stringify(alias)}`);
      aliasReasons.set(target, reasons);
    }
  }

  const documents = index.cards.map((card) => buildLegacyDocument(card));
  const documentFrequency = new Map();
  for (const document of documents) {
    for (const token of new Set(document.allTokens)) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }

  const results = [];
  for (const [cardIndex, card] of index.cards.entries()) {
    const document = documents[cardIndex];
    let score = 0;
    const reasons = [];

    if (normalizeSearchText(card.id) === normalizedQuery) {
      score += SEARCH_RANK.exactSemanticId;
      reasons.push("exact semantic ID");
    } else if (normalizeSearchText(card.id).includes(normalizedQuery) && normalizedQuery.length >= SEARCH_RANK.semanticIdPhraseMinimumQueryLength) {
      score += SEARCH_RANK.semanticIdPhrase;
      reasons.push("semantic ID phrase");
    }

    if (aliasTargets.has(card.id)) {
      score += SEARCH_RANK.alias;
      reasons.push(...(aliasReasons.get(card.id) ?? []));
    }

    for (const token of queryTokens) {
      const frequency = documentFrequency.get(token) ?? 0;
      const idf = Math.log(1 + (index.cards.length + 1) / (frequency + 1));
      let tokenScore = 0;
      for (const [field, weight] of Object.entries(SEARCH_FIELD_WEIGHTS)) {
        const count = document.fields[field]?.filter((item) => item === token).length ?? 0;
        tokenScore += count * weight * idf;
      }
      if (tokenScore > 0) {
        score += tokenScore;
        reasons.push(`token=${token}`);
      }
    }

    const phraseFields = [card.role, ...(card.search ?? []), ...(card.invariant ?? []), ...(card.owns ?? [])]
      .filter(Boolean)
      .map(normalizeSearchText);
    if (normalizedQuery.length >= SEARCH_RANK.exactPhraseMinimumQueryLength && phraseFields.some((field) => field.includes(normalizedQuery))) {
      score += SEARCH_RANK.exactPhrase;
      reasons.push("exact phrase");
    }

    if (score > 0) results.push({ card, score, reasons: [...new Set(reasons)].slice(0, SEARCH_RANK.reasonLimit) });
  }

  const cardsById = new Map(index.cards.map(card => [card.id, card]));
  const byId = new Map(results.map((result) => [result.card.id, result]));
  const seeds = [...results].sort((left, right) => right.score - left.score).slice(0, SEARCH_RANK.seedCount);
  for (const seed of seeds) {
    for (const relation of seed.card.rel ?? []) {
      const separator = relation.indexOf(">");
      if (separator <= 0) continue;
      const target = relation.slice(separator + 1);
      const targetCard = cardsById.get(target);
      if (!targetCard) continue;
      const existing = byId.get(target);
      const bonus = seed.score * SEARCH_RANK.relationBonusFactor;
      if (existing) {
        existing.score += bonus;
        existing.reasons.push(`related-from=${seed.card.id}`);
      } else {
        const result = { card: targetCard, score: bonus, reasons: [`related-from=${seed.card.id}`] };
        results.push(result);
        byId.set(target, result);
      }
    }
  }

  return detachSearchResults(
    results
      .sort((left, right) => right.score - left.score || compareText(left.card.id, right.card.id))
      .slice(0, top)
      .map((result) => ({
        id: result.card.id,
        score: Number(result.score.toFixed(SEARCH_RANK.scorePrecision)),
        reasons: [...new Set(result.reasons)].slice(0, SEARCH_RANK.reasonLimit),
        role: result.card.role,
        location: result.card.location,
        card: result.card,
      })),
  );
}

// Public results must never alias a live index snapshot: callers may edit role, location, or reasons.
function detachSearchResults(results) {
  return results.map((result) => {
    const card = structuredClone(result.card);
    return { ...result, location: card.location, card };
  });
}

export async function showProjectCard(root, input, options = {}) {
  const ref = validateRef(input);
  validateMetadataOptions(options);
  const snapshot = await loadProjectSnapshot(root, options);
  const id = selectedId(snapshot, ref);
  await checkLiveSources(root, snapshot, options);
  return showSnapshotCard(snapshot, id, options);
}

function showSnapshotCard(snapshot, id, options = {}) {
  validateMetadataOptions(options);
  const result = resolveSnapshotCard(snapshot, id);
  const resolvedNode = result.resolvedFrom?.node;
  const compact = { ...result, node: withoutCodeMetadata(result.node),
    resolvedFrom: resolvedNode ? { ...result.resolvedFrom, node: withoutCodeMetadata(resolvedNode) } : result.resolvedFrom };
  if (options.metadata === true && (result.card || result.node)) {
    const key = resolvedNode?.key ?? `${snapshot.index.repositoryId}/${result.card.id}`;
    compact.metadata = codeMetadataPage(snapshot.graph, key, options);
  }
  return compact;
}

function resolveSnapshotCard(snapshot, id) {
  const { index, graphResolver, registry } = snapshot;
  const cards = indexCardLookup(index);
  const direct = cards.get(id) ?? null;
  if (direct) return { card: direct, node: null, resolvedFrom: null };
  if (!String(id).includes("/")) {
    const resolved = resolveRegistryId(registry, id);
    if (resolved.state === "active") {
      const card = cards.get(resolved.id) ?? null;
      if (card) return { card, node: null, resolvedFrom: resolved };
    }
    if (resolved.state === "ambiguous" || resolved.state === "cycle") {
      return { card: null, node: null, resolvedFrom: resolved };
    }
  }
  const graphResolution = graphResolver.resolve(id);
  if (graphResolution.state !== "resolved") return { card: null, node: null, resolvedFrom: graphResolution };
  const localId = localSemanticId(graphResolution.node.key, index.repositoryId);
  const card = localId ? cards.get(localId) ?? null : null;
  return { card, node: card ? null : graphResolution.node, resolvedFrom: graphResolution };
}

export async function buildContext(root, input, options = {}) {
  const ref = validateRef(input);
  const snapshot = await loadProjectSnapshot(root, options);
  const id = selectedId(snapshot, ref);
  await checkLiveSources(root, snapshot, options);
  return buildSnapshotContext(snapshot, id, options);
}

function buildSnapshotContext(snapshot, id, options = {}) {
  throwIfAborted(options.signal);
  const { index, graph, graphResolver, registry } = snapshot;
  const depth = boundedInteger(options.depth, SEARCH_LIMITS.depth.default, SEARCH_LIMITS.depth.minimum, SEARCH_LIMITS.depth.maximum);
  const budget = boundedInteger(options.budget, SEARCH_LIMITS.budget.default, SEARCH_LIMITS.budget.minimum, SEARCH_LIMITS.budget.maximum);
  const maxEdges = boundedInteger(options.maxEdges, SEARCH_LIMITS.maxEdges.default, SEARCH_LIMITS.maxEdges.minimum, SEARCH_LIMITS.maxEdges.maximum);
  const cards = indexCardLookup(index);
  const direct = cards.get(id) ?? null;
  let rootId = direct?.id ?? null;
  if (!rootId && !String(id).includes("/")) {
    const resolved = resolveRegistryId(registry, id);
    if (resolved.state === "active" && cards.has(resolved.id)) rootId = resolved.id;
    if (resolved.state === "ambiguous") {
      throw new SemanticIdLookupError("ambiguous", `Ambiguous replaced semantic ID ${id}; choose one of ${resolved.candidates.join(", ")}.`);
    }
    if (resolved.state === "cycle") throw new SemanticIdLookupError("registry_cycle", `Registry cycle prevents resolving semantic ID ${id}.`);
  }
  if (graphResolver.compatible) {
    const resolution = rootId
      ? graphResolver.resolve(`${index.repositoryId}/${rootId}`)
      : graphResolver.resolve(id);
    if (resolution.state === "ambiguous") {
      throw new SemanticIdLookupError("ambiguous", `Ambiguous semantic ID ${id}; qualify one of ${resolution.candidates.join(", ")}.`);
    }
    if (resolution.state !== "resolved") throw new SemanticIdLookupError("not_found", `Unknown or inactive semantic ID ${id}.`);
    return buildGraphContext(index, graph, resolution.node, { depth, budget, maxEdges });
  }
  if (!rootId) throw new SemanticIdLookupError("not_found", `Unknown or inactive semantic ID ${id}.`);
  return buildLegacyContext(index, rootId, { depth, budget, maxEdges });
}

function buildGraphContext(index, graph, rootNode, options) {
  const { depth, budget, maxEdges } = options;
  const byId = indexCardLookup(index);
  let frontier = new Set([rootNode.key]);
  const discovered = new Set(frontier);
  const selected = [];
  const selectedEdges = [];
  const seenEdges = new Set();
  for (let level = 0; frontier.size > 0; level++) {
    const adjacency = level < depth && selectedEdges.length < maxEdges
      ? buildGraphAdjacency(graph, frontier) : null;
    const next = new Set();
    for (const key of frontier) {
      const node = findGraphNode(graph, key);
      if (!node) continue;
      const localId = localSemanticId(node.key, index.repositoryId);
      selected.push({ node, card: localId ? byId.get(localId) ?? null : null });
      for (const entry of adjacency?.get(key) ?? []) {
        if (selectedEdges.length >= maxEdges) break;
        if (!seenEdges.has(entry.edge.id)) {
          selectedEdges.push(entry.edge);
          seenEdges.add(entry.edge.id);
        }
        if (!discovered.has(entry.neighbor)) {
          discovered.add(entry.neighbor);
          next.add(entry.neighbor);
        }
      }
    }
    frontier = next;
  }

  const rootOutputId = contextNodeId(rootNode, index.repositoryId);
  let output = `llmnav-context/1 root=${rootOutputId} depth=${depth}\n`;
  let tryAppend = createTokenBudget(output, budget);
  const included = [];
  for (const item of selected) {
    const rendered = `${item.card ? renderCompactCard(item.card) : renderGraphNode(item.node)}\n\n`;
    if (!tryAppend(rendered)) {
      if (included.length === 0) {
        output = truncateToTokenBudget(output + rendered, budget);
        tryAppend = createTokenBudget(output, budget);
        included.push(contextNodeId(item.node, index.repositoryId));
      }
      break;
    }
    output += rendered;
    included.push(contextNodeId(item.node, index.repositoryId));
  }
  const includedEdges = [];
  for (const edge of selectedEdges) {
    const rendered = renderGraphEdge(edge);
    if (!tryAppend(rendered)) break;
    output += rendered;
    includedEdges.push(edge.id);
  }
  return {
    id: rootOutputId,
    depth,
    budget,
    maxEdges,
    included,
    includedEdges,
    text: truncateToTokenBudget(output.trimEnd(), budget),
  };
}

function buildLegacyContext(index, rootId, options) {
  const { depth, budget, maxEdges } = options;
  const byId = indexCardLookup(index);
  const start = byId.get(rootId);
  if (!start) throw new Error(`No indexed source card exists for semantic ID ${rootId}.`);
  const reverse = new Map();
  for (const card of depth > 0 && maxEdges > 0 ? index.cards : []) {
    for (const relation of card.rel ?? []) {
      const target = relation.slice(relation.indexOf(">") + 1);
      const list = reverse.get(target) ?? [];
      list.push(card.id);
      reverse.set(target, list);
    }
  }

  const queue = [{ id: rootId, depth: 0 }];
  const visited = new Set();
  const selected = [];
  let traversedEdges = 0;
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);
    const card = byId.get(current.id);
    if (!card) continue;
    selected.push(card);
    if (current.depth >= depth || traversedEdges >= maxEdges) continue;
    for (const relation of card.rel ?? []) {
      if (traversedEdges >= maxEdges) break;
      const target = relation.slice(relation.indexOf(">") + 1);
      queue.push({ id: target, depth: current.depth + 1 });
      traversedEdges += 1;
    }
    for (const source of reverse.get(card.id) ?? []) {
      if (traversedEdges >= maxEdges) break;
      queue.push({ id: source, depth: current.depth + 1 });
      traversedEdges += 1;
    }
  }

  const header = `llmnav-context/1 root=${rootId} depth=${depth}\n`;
  let output = header;
  const tryAppend = createTokenBudget(output, budget);
  const included = [];
  for (const card of selected) {
    const rendered = `${renderCompactCard(card)}\n\n`;
    if (!tryAppend(rendered)) {
      if (included.length === 0) {
        output = truncateToTokenBudget(output + rendered, budget);
        included.push(card.id);
      }
      break;
    }
    output += rendered;
    included.push(card.id);
  }
  return {
    id: rootId,
    depth,
    budget,
    maxEdges,
    included,
    includedEdges: [],
    text: truncateToTokenBudget(output.trimEnd(), budget),
  };
}

function renderGraphEdge(edge) {
  return `graph ${edge.from} -[${edge.kind} confidence=${edge.confidence.toFixed(2)} provenance=${edge.provenance.type}]-> ${edge.to}\n`;
}

function contextNodeId(node, localRepositoryId) {
  return node.repositoryId === localRepositoryId ? node.semanticId : node.key;
}

function applyGraphBonuses(index, graph, seeds, byId, resultsById, metrics) {
  if (seeds.length === 0) return;
  const seedKeys = new Set(seeds.map(seed => `${index.repositoryId}/${seed.card.id}`));
  const adjacency = buildGraphAdjacency(graph, seedKeys);
  for (const seed of seeds) {
    const key = `${index.repositoryId}/${seed.card.id}`;
    for (const entry of adjacency.get(key) ?? []) {
      if (metrics) metrics.graphEdgesVisited += 1;
      const target = localSemanticId(entry.neighbor, index.repositoryId);
      const targetCard = target ? byId.get(target) : null;
      if (!targetCard) continue;
      const directionWeight = entry.direction === "out" ? 1 : SEARCH_RANK.inboundRelationWeight;
      const bonus = seed.score * SEARCH_RANK.relationBonusFactor * edgeConfidence(entry.edge) * directionWeight;
      if (bonus <= 0) continue;
      addScore(
        resultsById,
        targetCard,
        bonus,
        `graph-${entry.direction}:${entry.edge.kind}@${edgeConfidence(entry.edge).toFixed(2)}`,
      );
    }
  }
}

function applyLegacyRelationBonuses(seeds, byId, resultsById) {
  for (const seed of seeds) {
    for (const relation of seed.card.rel ?? []) {
      const separator = relation.indexOf(">");
      if (separator <= 0) continue;
      const target = relation.slice(separator + 1);
      const targetCard = byId.get(target);
      if (targetCard) addScore(resultsById, targetCard, seed.score * SEARCH_RANK.relationBonusFactor, `related-from=${seed.card.id}`);
    }
  }
}

function buildGraphAdjacency(graph, seedKeys) {
  const cached = sessionGraphAdjacencyCache.get(graph);
  if (cached) return cached;
  const adjacency = new Map();
  const sessionOwned = sessionGraphAdjacencyCache.has(graph);
  const edges = sessionOwned ? [...graph.edges] :
    graph.edges.filter(edge => seedKeys.has(edge.from) || seedKeys.has(edge.to));
  for (const edge of edges.sort(compareGraphEdgesForTraversal)) {
    appendGraphNeighbor(adjacency, edge.from, { neighbor: edge.to, direction: "out", edge });
    appendGraphNeighbor(adjacency, edge.to, { neighbor: edge.from, direction: "in", edge });
  }
  for (const entries of adjacency.values()) {
    entries.sort((left, right) =>
      edgeConfidence(right.edge) - edgeConfidence(left.edge) ||
      compareText(left.edge.kind, right.edge.kind) ||
      compareText(left.neighbor, right.neighbor) ||
      compareText(left.edge.id, right.edge.id),
    );
  }
  if (sessionOwned) sessionGraphAdjacencyCache.set(graph, adjacency);
  return adjacency;
}

function appendGraphNeighbor(adjacency, key, entry) {
  const values = adjacency.get(key) ?? [];
  values.push(entry);
  adjacency.set(key, values);
}

function localSemanticId(key, repositoryId) {
  const prefix = `${repositoryId}/`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

function edgeConfidence(edge) {
  return Math.max(0, Math.min(1, Number(edge.confidence) || 0));
}

function compareGraphEdgesForTraversal(left, right) {
  return compareText(left.from, right.from) || compareText(left.to, right.to) || compareText(left.kind, right.kind) ||
    compareText(left.id, right.id);
}

function addScore(resultsById, card, score, reasons) {
  const existing = resultsById.get(card.id) ?? { card, score: 0, reasons: [] };
  existing.score += score;
  if (Array.isArray(reasons)) {
    for (const reason of reasons) {
      if (existing.reasons.length >= SEARCH_RANK.reasonLimit) break;
      retainSearchReason(existing.reasons, reason);
    }
  } else retainSearchReason(existing.reasons, reasons);
  resultsById.set(card.id, existing);
}

// Only the first distinct display reasons survive; every score still contributes.
function retainSearchReason(reasons, reason) {
  if (reasons.length < SEARCH_RANK.reasonLimit && !reasons.includes(reason)) reasons.push(reason);
}

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number.isInteger(value) ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function buildLegacyDocument(card) {
  const fields = {
    id: tokenize(card.id.replaceAll(".", " ")),
    role: tokenize(card.role),
    search: tokenize((card.search ?? []).join(" ")),
    owns: tokenize((card.owns ?? []).join(" ")),
    excludes: tokenize((card.excludes ?? []).join(" ")),
    invariant: tokenize((card.invariant ?? []).join(" ")),
    effect: tokenize((card.effect ?? []).join(" ")),
    risk: tokenize((card.risk ?? []).join(" ")),
    symbol: tokenize(card.location?.symbol ?? ""),
    path: tokenize(card.location?.path ?? ""),
    signature: tokenize(card.location?.signature ?? ""),
  };
  return { fields, allTokens: Object.values(fields).flat() };
}

export { tokenize } from "./tokenizer.js";
