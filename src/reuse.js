/* llmnav/1 module
id=llmnav.reuse.review
role=Compare planned module reuse with changed definitions, compiler calls and applicable behavior test receipts.
owns=reuse plans|patch evidence|duplicate implementation review
excludes=automatic patch enforcement|test execution|semantic equivalence proofs
search=review module reuse|duplicate implementation evidence|implementation decision
invariant=Imports and caller claims alone never establish a new call to the selected implementation.
rel=workflow>llmnav.selection.review
rel=workflow>llmnav.evidence.verification
rel=workflow>llmnav.graph.generate
stability=contract
*/

import { adapterEvidence, explainEvidence, identifyGenerator } from "./analysis-languages.js";
import { findAttachedDeclaration } from "./declaration.js";
import { receiptDirectories, evidencePath, readVersionedRecord, saveLocalRecord } from "./evidence-files.js";
import { checkLiveSources, NavigationRefError, selectedId, validateRef } from "./navigation-ref.js";
import { parseLlmnavBlocks } from "./parser.js";
import { withProjectSnapshot } from "./search.js";
import { describe, readPrevious } from "./selection.js";
import { ID_PATTERN } from "./spec.js";
import { normalizeNewlines, readSourceText, sha256, stableJson } from "./util.js";
import { inspectVerification } from "./verification.js";

const HASH = /^[0-9a-f]{64}$/u;

function receiptId(value) {
  if (typeof value !== "string" || !HASH.test(value)) throw new TypeError("Expected a local receipt ID.");
  return value;
}

export function reuseIntent(input) {
  const { selection, decision, reason, targetId, eligibility = "unknown" } = input;
  if (!["reuse", "extend", "new"].includes(decision) || !["eligible", "forbidden", "unknown"].includes(eligibility) ||
    typeof targetId !== "string" || !ID_PATTERN.test(targetId) || typeof reason !== "string" ||
    !reason.trim() || reason.length > 2000 || reason.includes("\0")) {
    throw new TypeError("Supply a local target ID, reuse/extend/new decision, reason and eligible/forbidden/unknown eligibility.");
  }
  return { selection: receiptId(selection), decision, reason: reason.trim(), eligibility, targetId };
}

// Only compare complete brace bodies of attached symbols. Preserve literals and whitespace.
// An equal digest is a review lead, never a claim of semantic equivalence.
async function bodyFingerprint(root, snapshot, card, options) {
  if (card?.scope !== "symbol") return null;
  const file = card.location.path;
  const { absolute } = await evidencePath(root, file);
  const source = await readSourceText(absolute, options);
  if (snapshot.navigation.sources.find(([name]) => name === file)?.[1] !== sha256(source)) throw new NavigationRefError("stale");
  const block = parseLlmnavBlocks(source, file).find(item => item.card.id === card.id);
  const declaration = block && findAttachedDeclaration(source, block, file);
  if (!declaration || declaration.bodyHash !== card.hashes.body) return null;
  const text = normalizeNewlines(source.slice(declaration.offset, declaration.endOffset)).trimEnd();
  const open = text.indexOf("{");
  if (open < 0 || !text.endsWith("}")) return null;
  const body = text.slice(open + 1, -1).trim();
  return body.length >= 12 ? sha256(body) : null;
}

export function graphFacts(snapshot, inputs, provider, target, explain = false) {
  const repo = snapshot.index.repositoryId;
  const to = repo + "/" + provider.id;
  const from = repo + "/" + target.id;
  const sources = new Set();
  const facts = { providerDefinitions: 0, targetDefinitions: 0, calls: 0, uncertainCalls: 0, references: 0, imports: 0, sites: [] };
  const adapters = explain ? new Map() : null;
  if (explain) facts.evidence = { adapters: [], gaps: [] };
  if (!snapshot.graph) {
    if (explain) facts.evidence.gaps.push("graph-unavailable");
    return facts;
  }
  for (const input of inputs) {
    const local = input.repositoryId === repo;
    const covered = input.evidencePaths?.has(provider.location.path) && input.evidencePaths.has(target.location.path);
    const evidence = explain ? { file: input.file, ...adapterEvidence(input.generator) } : null;
    if (evidence) {
      adapters.set(input.file, evidence);
      if (!local) evidence.gaps.push("repository-mismatch");
      if (!covered) evidence.gaps.push("source-coverage");
    }
    if (!local || !covered || (evidence?.precision ?? identifyGenerator(input.generator).precision) !== "compiler") continue;
    const bound = (card, key) => input.definitions.some(def => def.id === key && def.path === card.location.path &&
      def.line === card.location.declarationLine && card.location.symbol &&
      (def.symbol === card.location.symbol || def.symbol.endsWith("." + card.location.symbol)));
    const hasProvider = bound(provider, to);
    const hasTarget = bound(target, from);
    if (evidence && !hasProvider) evidence.gaps.push("provider-definition");
    if (evidence && !hasTarget) evidence.gaps.push("target-definition");
    if (hasProvider) facts.providerDefinitions++;
    if (hasTarget) facts.targetDefinitions++;
    if (hasProvider && hasTarget) sources.add(input.file);
  }
  for (const edge of snapshot.graph.edges) {
    if (edge.from !== from || edge.to !== to) continue;
    if (edge.kind === "imports") facts.imports++;
    const p = edge.provenance;
    const evidence = adapters?.get(p.source);
    if (edge.kind === "references") {
      facts.references++;
      if (evidence) evidence.references++;
    }
    if (edge.kind !== "calls") continue;
    const validSite = p.type === "generated-index" && p.path === target.location.path && p.line;
    if (edge.confidence !== 1 || !validSite || !sources.has(p.source)) {
      facts.uncertainCalls++;
      if (evidence) {
        evidence.uncertainCalls++;
        if (edge.confidence !== 1 && !evidence.gaps.includes("low-confidence")) evidence.gaps.push("low-confidence");
        if (!validSite && !evidence.gaps.includes("call-site")) evidence.gaps.push("call-site");
      }
      continue;
    }
    if (evidence) evidence.calls++;
    facts.calls++;
    if (facts.sites.length < 8) facts.sites.push({ path: p.path, line: p.line, generator: p.generator });
  }
  if (explain) {
    facts.evidence.adapters = [...adapters.values()];
    if (!adapters.size) facts.evidence.gaps.push("no-analysis");
    if (!facts.calls) facts.evidence.gaps.push("no-confirmed-call");
    if (facts.uncertainCalls) facts.evidence.gaps.push("call-resolution");
    for (const item of adapters.values()) {
      if (!item.calls && !item.gaps.length) item.gaps.push(item.references ? "reference-only" : "no-confirmed-call");
    }
  }
  return facts;
}

export async function observeReuse(root, snapshot, providerId, targetId, options, liveInputs, explain = false) {
  const inputs = liveInputs ?? await checkLiveSources(root, snapshot, { ...options, includeEvidencePaths: true });
  const provider = snapshot.cardsById.get(providerId);
  const target = snapshot.cardsById.get(targetId);
  return {
    provider: provider ? describe(snapshot, providerId) : null,
    target: target ? describe(snapshot, targetId) : null,
    graph: provider && target ? graphFacts(snapshot, inputs, provider, target, explain) : null,
    providerBody: await bodyFingerprint(root, snapshot, provider, options),
    targetBody: await bodyFingerprint(root, snapshot, target, options),
  };
}

export async function planReuse(root, input, options = {}) {
  const plan = reuseIntent(input);
  const selected = await readPrevious(root, plan.selection, options);
  return withProjectSnapshot(root, options, async snapshot => {
    const providerId = selectedId(snapshot, selected.ref);
    if (providerId === plan.targetId && plan.decision !== "extend") throw new TypeError("Only extension can target the selected card itself.");
    if (!snapshot.cardsById.has(plan.targetId) && snapshot.registry.byId.has(plan.targetId)) {
      throw new TypeError("Target ID is reserved or inactive.");
    }
    const before = await observeReuse(root, snapshot, providerId, plan.targetId, options);
    if (!before.provider || stableJson(before.provider.contract) !== stableJson(selected.contract) ||
      before.provider.bodyHash !== selected.bodyHash || before.provider.path !== selected.path) throw new NavigationRefError("unknown");
    return saveLocalRecord(root, receiptDirectories.plan, { schemaVersion: 1, ...plan, before }, options, "Reuse");
  });
}

export async function loadPlan(root, id, options) {
  const plan = await readVersionedRecord(root, receiptDirectories.plan, receiptId(id), options, "Reuse");
  const selection = await readPrevious(root, reuseIntent(plan).selection, options);
  if (stableJson(plan.before?.provider?.ref) !== stableJson(selection.ref)) {
    throw new NavigationRefError("unknown");
  }
  return plan;
}

export async function checkTest(root, id, plan, after, options) {
  if (!id) return { id: null, status: "missing" };
  const status = await inspectVerification(root, id, { signal: options.signal,
    context: { reusePlan: plan } });
  const sources = status.receipt?.snapshot.sourceHashes;
  const covered = sources && after.provider && [after.provider.path, after.target.path].every(file => Object.hasOwn(sources, file));
  const applicable = status.applicability === "matches" && covered;
  return { id, status: applicable ? status.outcome : status.status === "unknown" ? "missing" : status.applicability === "stale" ? "stale" : "unknown",
    provenance: "caller-reported" };
}

export function validateReuseInput(input) {
  const { plan, selection, verification } = input;
  if ((plan === undefined) === (selection === undefined)) throw new TypeError("Supply either a plan or a historical selection.");
  receiptId(plan === undefined ? selection : plan);
  if (verification !== undefined) {
    receiptId(verification);
    if (plan === undefined) throw new TypeError("Historical observations cannot claim a planned verification.");
  }
  return { ref: validateRef(input.ref), plan, selection, verification };
}

export function assess(plan, after, test) {
  const before = plan.before;
  const targetChanged = before.target?.bodyHash !== after.target.bodyHash;
  const providerChanged = before.provider.bodyHash !== after.provider?.bodyHash;
  const addedCall = after.graph?.calls > 0 && before.graph?.providerDefinitions > 0 &&
    before.graph.targetDefinitions > 0 && !before.graph.calls && !before.graph.uncertainCalls;
  const duplicate = after.providerBody !== null && after.providerBody === after.targetBody &&
    after.provider.ref.id !== after.target.ref.id && before.targetBody !== after.targetBody;
  const signals = { targetChanged, providerChanged, addedCall: Boolean(addedCall), duplicate };
  let status = "needs-review";
  if (!after.provider) status = "provider-unavailable";
  else if (plan.eligibility === "forbidden" && after.graph?.calls) status = "forbidden-call";
  else if (duplicate) status = "possible-duplicate";
  else if (test.status === "failed") status = "test-failed";
  else if (!targetChanged && !providerChanged) status = "no-change";
  else if (test.status === "passed" && !after.graph?.uncertainCalls) {
    const stableContract = stableJson(before.provider.contract) === stableJson(after.provider.contract);
    if (plan.decision === "reuse" && plan.eligibility === "eligible" && addedCall && targetChanged &&
      stableContract && !providerChanged) status = "reuse-supported";
    if (plan.decision === "extend" && plan.eligibility === "eligible" && providerChanged && stableContract &&
      (plan.targetId === after.provider.ref.id || (targetChanged && addedCall)) &&
      after.graph?.providerDefinitions > 0) status = "extension-supported";
    if (plan.decision === "new" && plan.eligibility === "forbidden" && targetChanged && stableContract && !providerChanged &&
      after.graph?.targetDefinitions > 0 && after.graph.providerDefinitions > 0 &&
      !after.graph.calls && !after.graph.references) status = "separate-implementation";
  }
  return { status, signals };
}

async function compare(root, input, options, record) {
  const explain = !record && explainEvidence(options);
  const { plan: id, selection, ref, verification } = validateReuseInput(input);
  const plan = id ? await loadPlan(root, id, options) : null;
  const previous = plan ? plan.before.provider : await readPrevious(root, selection, options);
  return withProjectSnapshot(root, options, async snapshot => {
    const targetId = selectedId(snapshot, ref);
    if (previous.ref.repo !== snapshot.index.repositoryId || (plan && targetId !== plan.targetId)) throw new NavigationRefError("stale");
    const after = await observeReuse(root, snapshot, previous.ref.id, targetId, options, undefined, explain);
    if (!after.target) throw new NavigationRefError("unknown");
    const test = await checkTest(root, verification, id, after, options);
    const assessment = plan ? assess(plan, after, test) : { status: "historical", signals: null };
    const report = { schemaVersion: 1, advisory: true, plan: id ?? null, selection: plan?.selection ?? selection,
      decision: plan?.decision ?? null, eligibility: plan?.eligibility ?? "unknown", reason: plan?.reason ?? null,
      selectedRef: previous.ref, before: plan?.before ?? null, after, test, ...assessment };
    return record ? saveLocalRecord(root, receiptDirectories.reuse, report, options, "Reuse") : report;
  });
}

export function reviewReuse(root, input, options = {}) {
  return compare(root, input, options, false);
}

export function recordReuse(root, input, options = {}) {
  return compare(root, input, options, true);
}
