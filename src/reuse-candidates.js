/* llmnav/1 module
id=llmnav.reuse.candidates
role=Compare current module responsibilities and call evidence with prior reuse choices before editing a target.
owns=pre-edit candidate ranking|historical reasons|missing reuse evidence
excludes=automatic approval|plan recording|semantic equivalence proofs
search=reuse candidates|compare modules before coding|previous implementation choices
invariant=Historical choices and heuristic declarations cannot establish permission or a current call.
rel=workflow>llmnav.history.recall
rel=workflow>llmnav.reuse.review
rel=workflow>llmnav.failure.review
stability=contract
*/

import { explainEvidence } from "./analysis-languages.js";
import { requireIdle } from "./combination.js";
import { discoverProject } from "./discovery.js";
import { inspectBranchFailure, readFailureWarnings, validateProposal, validateScenarioKeys } from "./failure.js";
import { checkLiveSources, validateRef } from "./navigation-ref.js";
import { DEFAULT_RECALL_LIMIT, reuseHistory, validRecallLimit } from "./recall.js";
import { graphFacts, loadPlan, reuseIntent } from "./reuse.js";
import { isExcludedScopeQuery, MissingIndexError, queryPreparedIndex, readCombinationSnapshot, withProjectSnapshot } from "./search.js";
import { describe } from "./selection.js";
import { ID_PATTERN } from "./spec.js";
import { compareText } from "./util.js";

function candidate(snapshot, inputs, target, id, hit, history, explain) {
  const provider = snapshot.cardsById.get(id);
  const { ref, path, contract } = describe(snapshot, id);
  const graph = target ? graphFacts(snapshot, inputs, provider, target, explain) : null;
  const missing = [];
  if (!target) missing.push("target-card");
  else {
    if (!graph.providerDefinitions) missing.push("provider-definition");
    if (!graph.targetDefinitions) missing.push("target-definition");
    if (!graph.calls) missing.push("confirmed-call");
    if (graph.uncertainCalls) missing.push("call-resolution");
  }
  if (!history.some(item => item.kind === "plan")) missing.push("plan-reason");
  const prior = history.map(item => ({ ...item, sameView: item.provider.view === ref.view }));
  prior.sort((a, b) => Number(b.kind === "plan") - Number(a.kind === "plan") ||
    Number(b.sameView) - Number(a.sameView) || compareText(a.receipt, b.receipt));
  return { ref, path, role: contract.role, owns: contract.owns, excludes: contract.excludes,
    searchReasons: hit?.reasons ?? [], previous: prior.slice(0, 3), morePrevious: prior.length > 3, graph, missing };
}

// Branch comparisons use only explicitly attached receipts, never ranked history.
export async function branchCandidate(root, snapshot, inputs, choice, options) {
  const { plan, failure, selection, provider } = choice;
  const target = validateRef(selection.ref);
  const record = await loadPlan(root, plan, options);
  const { selection: selected, decision, eligibility, reason, targetId } = reuseIntent(record);
  const previous = validateRef(record.before.provider.ref);
  if (target.id !== targetId || previous.repo !== target.repo || (provider && provider.ref.id !== previous.id)) {
    throw new TypeError("The plan must match the branch target and selected provider.");
  }
  const prior = { kind: "plan", receipt: plan, provider: previous, selection: selected, decision, eligibility, reason };
  const current = snapshot.registry.byId.get(previous.id)?.state === "active" && snapshot.cardsById.has(previous.id)
    ? candidate(snapshot, inputs, snapshot.cardsById.get(targetId), previous.id, null, [prior], true) : null;
  return { status: "recorded", plan, decision, eligibility, reason, provider: previous, current,
    failure: failure ? await inspectBranchFailure(root, snapshot, target, plan, failure, options) : null };
}

async function compare(root, snapshot, task, targetId, scenario, options) {
  const { index, searchIndex, lexicon, graph } = snapshot;
  const target = snapshot.cardsById.get(targetId);
  if (!target && snapshot.registry.byId.has(targetId)) throw new TypeError("Target ID is reserved or inactive.");
  const targetRef = target ? describe(snapshot, targetId).ref : null;
  const inputs = await checkLiveSources(root, snapshot, { ...options, includeEvidencePaths: true });
  const failureReview = scenario && targetRef
    ? await readFailureWarnings(root, snapshot, validateProposal({ ref: targetRef, ...scenario }), options) : null;
  if (isExcludedScopeQuery(task)) return { targetRef, candidates: [], historyIncomplete: false, failureReview };
  const hits = queryPreparedIndex(index, searchIndex, task, { lexicon, graph, top: 10, signal: options.signal });
  const matches = new Map(hits.map(hit => [hit.id, hit]));
  const { history, incomplete, stats } = await reuseHistory(root, index.repositoryId, targetId, [...matches.keys()], options);
  const active = id => id !== targetId && snapshot.cardsById.has(id) && snapshot.registry.byId.get(id)?.state === "active";
  const ranked = [...matches.keys()].filter(active);
  const past = [...history.keys()].filter(active).filter(id =>
    history.get(id).some(item => item.kind !== "selection")).sort(compareText);
  // Preserve the strongest task hit and reserve a place for a previously considered provider.
  const priorHit = ranked.find(id => past.includes(id)) ?? past[0];
  const ids = new Set([...ranked.slice(0, 1), ...(priorHit ? [priorHit] : []),
    ...ranked.filter(id => history.has(id)), ...past, ...ranked]);
  const candidates = [...ids].slice(0, 3).map(id => candidate(snapshot, inputs, target, id, matches.get(id), history.get(id) ?? [], options.explainEvidence));
  return { targetRef, candidates, historyIncomplete: incomplete, failureReview, ...(options.explain && { history: stats }) };
}

export function validateCandidateInput(input) {
  const { task, targetId, approach, conditions } = input ?? {};
  if (typeof task !== "string" || !task.trim() || typeof targetId !== "string" || !ID_PATTERN.test(targetId)) {
    throw new TypeError("Supply a local target ID and a non-empty task.");
  }
  const scenario = approach === undefined && conditions === undefined ? null : { approach, conditions };
  if (scenario) validateScenarioKeys(approach, conditions);
  return { task, targetId, scenario };
}

async function withReadOnlySnapshot(root, options, operation) {
  await requireIdle(root);
  const snapshot = await readCombinationSnapshot(root, options);
  const result = await operation(snapshot);
  await requireIdle(root);
  const current = await readCombinationSnapshot(root, options);
  await requireIdle(root);
  if (snapshot.view !== current.view) throw new Error("Project changed during candidate lookup. Retry the request.");
  return result;
}

export async function findReuseCandidates(root, input, options = {}) {
  const showEvidence = explainEvidence(options);
  const { task, targetId, scenario } = validateCandidateInput(input);
  const { limit = DEFAULT_RECALL_LIMIT, explain = false, indexed = false } = options;
  if (!validRecallLimit(limit)) throw new TypeError("Expected a history limit from 1 to 1024.");
  if (typeof indexed !== "boolean") throw new TypeError("Expected a boolean indexed option.");
  if (typeof explain !== "boolean") throw new TypeError("Expected a boolean explain option.");
  let result;
  try {
    const read = options.readOnly ? withReadOnlySnapshot : withProjectSnapshot;
    result = await read(root, options, snapshot =>
      compare(root, snapshot, task.trim(), targetId, scenario, { ...options, limit, explain, indexed, explainEvidence: showEvidence }));
  } catch (error) {
    if (!(error instanceof MissingIndexError)) throw error;
    result = { targetRef: null, candidates: [], historyIncomplete: true, failureReview: null };
  }
  if (explain && !result.history) {
    result.history = { mode: result.historyIncomplete ? "missing-index" : "excluded", limit,
      scanned: 0, limitReached: false, skipped: 0 };
  }
  const declarations = [];
  if (!result.candidates.length && !isExcludedScopeQuery(task)) {
    const discovery = await discoverProject(root, task, { top: 20, signal: options.signal });
    declarations.push(...discovery.results.filter(item => item.source === "declaration").slice(0, 3));
  }
  return { schemaVersion: 1, advisory: true, targetId, ...result, declarations };
}
