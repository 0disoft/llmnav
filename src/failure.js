/* llmnav/1 module
id=llmnav.failure.review
role=Review whether a caller-reported failed approach still applies to a proposed retry.
owns=failure applicability|reproduction conditions|environment and functional failures
excludes=retry enforcement|failure inference|test execution
search=repeat failure warning|retry previous approach|failure conditions
invariant=Only an exact proposal with live plan-bound failure evidence can warn and retries remain allowed.
rel=workflow>llmnav.reuse.review
rel=workflow>llmnav.evidence.verification
stability=contract
*/

import { opendir, stat } from "node:fs/promises";
import { failureDirectory, failureScenarioDirectory, saveLocalRecord, evidencePath, readLocalRecordText } from "./evidence-files.js";
import { checkLiveSources, NavigationRefError, selectedId, validateRef } from "./navigation-ref.js";
import { checkTest, loadPlan, reviewReuse } from "./reuse.js";
import { withProjectSnapshot } from "./search.js";
import { describe } from "./selection.js";
import { sha256, stableJson } from "./util.js";
import { throwIfAborted } from "./abort.js";

const kinds = ["functional", "environment"];
const limit = 16;

// Use opaque, caller-defined scenario keys. Never retain raw input or test output.
export function validateScenarioKeys(approach, conditions) {
  for (const key of [approach, conditions]) {
    if (typeof key !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:+-]{0,127}$/u.test(key)) {
      throw new TypeError("Supply approach and conditions as short non-secret identifiers.");
    }
  }
}

export function validateProposal({ ref, approach, conditions }) {
  validateScenarioKeys(approach, conditions);
  const target = validateRef(ref);
  const scenario = sha256(stableJson([target.repo, target.id, approach, conditions]));
  return { target, scenario };
}

export async function recordFailure(root, input, options = {}) {
  const { target, scenario } = validateProposal(input);
  const { plan, verification, kind } = input;
  if (!kinds.includes(kind) || !plan || !verification) throw new TypeError("Supply plan, verification and functional or environment kind.");
  const review = await reviewReuse(root, { plan, verification, ref: target }, options);
  if (review.test.status !== "failed") throw new TypeError("Expected a current failed verification bound to this plan and both sources.");
  const record = { schemaVersion: 1, provenance: "caller-reported", scenario, kind, plan, verification,
    selectedRef: review.selectedRef, targetRef: target };
  return saveLocalRecord(root, failureDirectory(scenario, target.view), record, options, "Reuse");
}

async function inspect(root, snapshot, directory, receipt, proposal, options) {
  const text = await readLocalRecordText(root, directory, receipt, options, "Failure");
  if (text === null) return "unknown";
  const row = JSON.parse(text);
  if (row?.schemaVersion !== 1 || row.provenance !== "caller-reported" || row.scenario !== proposal.scenario ||
    !kinds.includes(row.kind) || ![row.plan, row.verification].every(id => typeof id === "string" && /^[a-f0-9]{64}$/u.test(id))) return "unknown";
  if (proposal.plan && row.plan !== proposal.plan) return "unknown";
  if (stableJson(row.targetRef) !== stableJson(proposal.target)) return "stale";
  const plan = await loadPlan(root, row.plan, options);
  if (row.selectedRef?.repo !== proposal.target.repo || plan.targetId !== proposal.target.id || stableJson(plan.before.provider.ref) !== stableJson(row.selectedRef)) return "unknown";
  const after = { provider: describe(snapshot, row.selectedRef.id), target: describe(snapshot, plan.targetId) };
  const test = await checkTest(root, row.verification, row.plan, after, options);
  if (test.status !== "failed") return test.status === "stale" ? "stale" : "unknown";
  return { receipt, schemaVersion: 1, scenario: row.scenario, kind: row.kind, provenance: row.provenance,
    plan: row.plan, verification: row.verification, selectedRef: validateRef(row.selectedRef),
    targetRef: proposal.target, decision: plan.decision };
}

async function inspectWarning(root, snapshot, directory, id, proposal, options) {
  try { return await inspect(root, snapshot, directory, id, proposal, options); }
  catch (error) {
    throwIfAborted(options.signal);
    if (!(error instanceof NavigationRefError || error instanceof SyntaxError || error instanceof TypeError ||
      error.message === "Verification receipt integrity mismatch.")) throw error;
    return "unknown";
  }
}

export async function inspectBranchFailure(root, snapshot, target, plan, failure, options) {
  const { receipt, scenario } = failure;
  const directory = failureDirectory(scenario, target.view);
  const result = await inspectWarning(root, snapshot, directory, receipt, { target, scenario, plan }, options);
  if (typeof result === "string") return { status: result };
  return { status: describe(snapshot, target.id).ref.view === target.view ? "warning" : "historical",
    receipt, scenario, kind: result.kind, verification: result.verification, provenance: result.provenance };
}

export async function reviewFailure(root, input, options = {}) {
  const proposal = validateProposal(input);
  return withProjectSnapshot(root, options, async snapshot => {
    describe(snapshot, selectedId(snapshot, proposal.target));
    await checkLiveSources(root, snapshot, options);
    return readFailureWarnings(root, snapshot, proposal, options);
  });
}

export async function readFailureWarnings(root, snapshot, proposal, options) {
  const parent = failureScenarioDirectory(proposal.scenario);
  const directory = failureDirectory(proposal.scenario, proposal.target.view);
  const result = { schemaVersion: 1, advisory: true, retryAllowed: true, status: "no-match", warnings: [] };
  const { absolute } = await evidencePath(root, directory);
  let entries;
  try { entries = await opendir(absolute); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    try {
      const info = await stat((await evidencePath(root, parent)).absolute);
      result.status = info.isDirectory() ? "stale" : "unknown";
    } catch (missing) { if (missing.code !== "ENOENT") throw missing; }
    return result;
  }
  const ids = [];
  for await (const entry of entries) {
    throwIfAborted(options.signal);
    if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name) || ids.length >= limit) {
      return { ...result, status: "unknown" };
    }
    ids.push(entry.name.slice(0, -5));
  }
  for (const id of ids.sort()) {
    const item = await inspectWarning(root, snapshot, directory, id, proposal, options);
    if (typeof item !== "string") result.warnings.push(item);
    else if (result.status !== "unknown") result.status = item;
  }
  if (result.warnings.length) result.status = "warning";
  return result;
}

// Replay one recorded scenario without recovering the caller's raw proposal keys.
export async function replayFailure(root, id, row, options) {
  const target = validateRef(row.targetRef);
  const directory = failureDirectory(row.scenario, target.view);
  return withProjectSnapshot(root, options, async snapshot => {
    describe(snapshot, selectedId(snapshot, target));
    await checkLiveSources(root, snapshot, options);
    return inspect(root, snapshot, directory, id, { scenario: row.scenario, target }, options);
  });
}
