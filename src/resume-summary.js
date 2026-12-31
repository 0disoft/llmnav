/* llmnav/1 module
id=llmnav.handoff.summary
role=Group verified work and next actions for a new session with explicit supporting evidence.
owns=handoff summaries|linked decision guidance|resume candidates
excludes=automatic selection|task execution|approval renewal
search=group verified work and next actions for a new session|remaining work summary
invariant=Only live handoff checks can establish completion and secondary evidence never upgrades a step.
rel=workflow>llmnav.handoff.resume
rel=workflow>llmnav.decisions.revalidate
stability=contract
*/

import { throwIfAborted } from "./abort.js";
import { reviewCombination } from "./combination.js";
import { readDecision } from "./decision-evidence.js";
import { RevalidationRecordError, revalidateDecisions } from "./decisions.js";
import { reviewException } from "./exception.js";
import { reviewFailure, validateProposal } from "./failure.js";
import { handoffId, normalizeHandoffSteps, resumeCandidates, resumeHandoff } from "./handoff.js";
import { reviewMerge } from "./merge.js";
import { NavigationRefError, selectedId, selectionRef, validateRef } from "./navigation-ref.js";
import { withProjectSnapshot } from "./search.js";
import { recallRecords } from "./recall.js";

const same = (a, b) => a && b && a.repo === b.repo && a.id === b.id && a.view === b.view;

async function originalRefs(root, step, options) {
  if (!step.report || step.targetRef) return step;
  try {
    const row = await readDecision(root, { kind: "reuse", receipt: step.report }, options);
    return { ...step, targetRef: validateRef(row.after.target.ref), selectedRef: validateRef(row.selectedRef) };
  } catch {
    throwIfAborted(options.signal);
    return step;
  }
}

async function optionalReview(operation, signal) {
  try {
    return await operation();
  } catch (error) {
    throwIfAborted(signal);
    if (error instanceof RevalidationRecordError ||
      (error instanceof NavigationRefError && error.reason !== "invalid")) return null;
    throw error;
  }
}

async function mergeEvidence(root, input, options) {
  const report = await reviewMerge(root, input, options);
  if (report.status !== "review") return null;
  const exceptions = [];
  for (const side of [report.left, report.right]) {
    if (!side.exception) continue;
    const { receipt, relation } = side.exception;
    let status = "unknown";
    if (side.state === "retained" && side.provider?.state === "retained") {
      try {
        const [consumer, provider] = await withProjectSnapshot(root, options, snapshot => {
          selectedId(snapshot, report.ref);
          return [side.ref, side.provider.ref].map(ref => selectionRef(snapshot, ref.repo, ref.id));
        });
        status = (await reviewException(root, { receipt, relation, consumer, provider }, options)).status;
      } catch {
        throwIfAborted(options.signal);
      }
    }
    exceptions.push({ receipt, status, consumer: side.ref, provider: side.provider?.ref ?? null });
  }
  const planUnavailable = [report.left, report.right].some(side => side.reuse?.status === "unknown");
  return { ref: report.ref, parents: report.parents, findings: report.findings, exceptions,
    ...(planUnavailable && { planUnavailable }) };
}

function reviewAction(step) {
  if (step.reason === "duplicate-evidence") return "verify-separately";
  if (step.reason === "selection-mismatch") return "reviewSelection";
  if (step.reason === "failed" || (step.reason === "stale" && step.verification && step.targetRef)) return "rerun-tests";
  if (step.reason === "stale") return "refresh-view";
  return "review-evidence";
}

function grouping(options) {
  if (options.groupByReason !== undefined && typeof options.groupByReason !== "boolean") {
    throw new TypeError("Expected a boolean groupByReason option.");
  }
  return options.groupByReason === true;
}

function actionGroups(summaries) {
  const groups = new Map();
  for (const field of ["review", "next"]) {
    for (const summary of summaries) {
      for (const { reason, action = "pending", title, position, status } of summary[field]) {
        const key = reason + ":" + action;
        if (!groups.has(key)) groups.set(key, { status, reason, action, items: [] });
        groups.get(key).items.push({ receipt: summary.receipt, position, title });
      }
    }
  }
  return [...groups.values()];
}

function emptySummary(receipt) {
  return { schemaVersion: 1, advisory: true, receipt, complete: [], review: [], next: [],
    guidance: [], warnings: [], merge: null, combination: null, unavailable: [] };
}

export async function summarizeHandoff(root, receipt, options = {}) {
  handoffId(receipt);
  const grouped = grouping(options);
  const evidence = options.evidence === undefined ? {} : structuredClone(options.evidence);
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
    Object.keys(evidence).some(key => !["scope", "failure", "merge", "combination"].includes(key))) {
    throw new TypeError("Expected optional scope, failure, merge or combination evidence.");
  }

  const summary = emptySummary(receipt);
  if (evidence.scope !== undefined) {
    const checked = await optionalReview(() => revalidateDecisions(root, evidence.scope, {
      ...options, mode: "compare", explain: true, readOnly: true, decisionCache: undefined,
    }), options.signal);
    const key = "handoff:" + receipt;
    if (!checked || ![...checked.checks, ...checked.skipped].some(item => item.kind === "handoff" && item.receipt === receipt)) {
      summary.unavailable.push("scope");
    } else {
      summary.guidance = checked.guidance.filter(row => row.decisions.includes(key))
        .map(({ input, action }) => ({ scope: checked.receipt, input, action }));
    }
  }
  const linked = [];
  if (evidence.failure !== undefined || evidence.merge !== undefined || evidence.combination !== undefined) {
    const row = await readDecision(root, { kind: "handoff", receipt }, options);
    for (const step of normalizeHandoffSteps(row.steps)) linked.push(await originalRefs(root, step, options));
  }
  const targets = ref => linked.some(step => same(step.targetRef ?? step.ref, ref));
  if (evidence.failure !== undefined) {
    const proposal = evidence.failure;
    if (!proposal || Object.keys(proposal).some(key => !["ref", "approach", "conditions"].includes(key))) throw new TypeError("Invalid failure proposal.");
    if (targets(validateProposal(proposal).target)) {
      const checked = await optionalReview(() => reviewFailure(root, proposal, options), options.signal);
      if (checked?.status === "warning") summary.warnings = checked.warnings;
      if (!checked || ["stale", "unknown"].includes(checked.status)) summary.unavailable.push("failure");
    } else summary.unavailable.push("failure");
  }
  if (evidence.merge !== undefined) {
    if (targets(validateRef(evidence.merge?.ref))) {
      summary.merge = await optionalReview(() => mergeEvidence(root, evidence.merge, options), options.signal);
    }
    if (!summary.merge) summary.unavailable.push("merge");
  }
  if (evidence.combination !== undefined) {
    const checked = await reviewCombination(root, evidence.combination, options);
    if (checked.applicable && checked.members.some(member => member.role === "consumer" && targets(member.ref))) {
      summary.combination = checked;
    } else summary.unavailable.push("combination");
  }
  // Read live completion evidence last. An optional review may span a source or log change.
  const result = await resumeHandoff(root, receipt, options);
  await fillSummary(root, result, summary, linked, options);
  return grouped ? { groups: actionGroups([summary]), ...summary } : summary;
}

async function fillSummary(root, result, summary, linked, options) {
  for (const [index, checked] of result.steps.entries()) {
    const step = linked[index] ? { ...linked[index], ...checked } : await originalRefs(root, checked, options);
    const item = { position: index + 1, ...step };
    const merge = same(step.targetRef ?? step.ref, summary.merge?.ref) ? summary.merge : null;
    if (step.status === "pending") summary.next.push(item);
    else if (merge && merge.exceptions.some(entry => entry.status !== "applicable")) {
      summary.review.push({ ...item, status: "review", reason: "exception-review", action: "human-review" });
    } else if (step.status === "review") summary.review.push({ ...item, action: reviewAction(checked) });
    else if (merge && (merge.planUnavailable || merge.findings.includes("plan-conflict"))) {
      summary.review.push({ ...item, status: "review", reason: merge.planUnavailable ? "plan-unavailable" : "plan-conflict",
        action: "human-review" });
    } else summary.complete.push(item);
  }
  throwIfAborted(options.signal);
}

export async function findHandoffSummaries(root, ref, options = {}) {
  const grouped = grouping(options);
  const lookup = await recallRecords(root, ref, { ...options, kind: "handoff", top: 3, rebuildIndex: false });
  const summaries = [];
  if (grouped && options.evidence === undefined) {
    for (const result of await resumeCandidates(root, lookup, options)) {
      const summary = emptySummary(result.receipt);
      await fillSummary(root, result, summary, [], options);
      summaries.push(summary);
    }
    return { groups: actionGroups(summaries), lookup, summaries };
  }
  for (const candidate of lookup.candidates) {
    try {
      summaries.push(await summarizeHandoff(root, candidate.receipt, { ...options, groupByReason: false }));
    } catch (error) {
      throwIfAborted(options.signal);
      if (!(error instanceof NavigationRefError)) throw error;
      lookup.incomplete = true;
    }
  }
  return { ...(grouped && { groups: actionGroups(summaries) }), lookup, summaries };
}
