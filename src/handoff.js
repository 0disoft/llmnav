/* llmnav/1 module
id=llmnav.handoff.resume
role=Resume a local task list across sessions by checking each completed step against live files and verification evidence.
owns=handoff receipts|unverified checklist import|remaining work
excludes=branch restoration|automatic edits|test execution
search=resume unfinished work|session handoff|recheck completed steps
invariant=Only current selections with applicable positive evidence count as complete and imported claims always need review.
rel=workflow>llmnav.reuse.review
rel=workflow>llmnav.evidence.verification
stability=contract
*/

import { throwIfAborted } from "./abort.js";
import { receiptDirectories, readVersionedRecord, readReceiptText, saveLocalRecord } from "./evidence-files.js";
import { checkLiveSources, NavigationRefError, selectedId, validateRef } from "./navigation-ref.js";
import { assess, checkTest, loadPlan, observeReuse } from "./reuse.js";
import { withProjectSnapshot } from "./search.js";
import { describe, readPrevious } from "./selection.js";
import { stableJson } from "./util.js";
import { inspectVerification } from "./verification.js";

const directory = receiptDirectories.handoff;
const hash = /^[a-f0-9]{64}$/u;

export function handoffId(id) {
  if (typeof id !== "string" || !hash.test(id)) throw new TypeError("Expected a SHA-256 receipt ID.");
  return id;
}

export function normalizeHandoffSteps(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 32) throw new TypeError("Supply 1 to 32 handoff steps.");
  const seen = new Set();
  return Array.from(steps, step => {
    if (typeof step?.title !== "string" || !step.title.trim() || step.title.length > 240 || /[\x00-\x1f]/u.test(step.title)) {
      throw new TypeError("Expected a short single-line step title.");
    }
    const title = step.title.trim();
    const fields = Object.keys(step).sort().join(",");
    if (fields === "title") return { title };
    if (fields === "title,unverified" && step.unverified === true) return { title, unverified: true };
    if (fields !== "report,title" && fields !== "ref,selection,title,verification") throw new TypeError("Invalid handoff step fields.");
    const id = handoffId(step.report ?? step.verification);
    if (seen.has(id)) throw new TypeError("Use separate evidence for each step.");
    seen.add(id);
    return step.report ? { title, report: id } :
      { title, selection: handoffId(step.selection), ref: validateRef(step.ref), verification: id };
  });
}

export function recordHandoff(root, steps, options = {}) {
  const items = normalizeHandoffSteps(steps);
  return withProjectSnapshot(root, options, snapshot => saveLocalRecord(root, directory,
    { schemaVersion: 1, repo: snapshot.index.repositoryId, steps: items }, options, "Handoff"));
}

export async function importHandoff(root, file, options = {}) {
  const text = await readReceiptText(root, file, options, "Checklist");
  if (text === null) throw new TypeError("Missing checklist.");
  const items = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/u.exec(line);
    if (match) items.push({ title: match[1], unverified: true });
  }
  return recordHandoff(root, items, options);
}

async function fromReport(root, snapshot, id, options, inputs) {
  const report = await readVersionedRecord(root, receiptDirectories.reuse, id, options, "Handoff evidence");
  if (!["reuse-supported", "extension-supported", "separate-implementation"].includes(report.status) ||
    report.test?.status !== "passed") return { reason: "unsupported-report" };
  const plan = await loadPlan(root, handoffId(report.plan), options);
  const selectedRef = validateRef(report.selectedRef);
  const targetRef = validateRef(report.after.target.ref);
  const verification = handoffId(report.test.id);
  if (selectedRef.repo !== snapshot.index.repositoryId || plan.targetId !== targetRef.id ||
    stableJson(selectedRef) !== stableJson(plan.before.provider.ref) || report.selection !== plan.selection) {
    throw new NavigationRefError("unknown");
  }
  const after = await observeReuse(root, snapshot, selectedRef.id, selectedId(snapshot, targetRef), options, inputs);
  if (stableJson(after.provider) !== stableJson(report.after.provider) || stableJson(after.target) !== stableJson(report.after.target)) {
    throw new NavigationRefError("stale");
  }
  const test = await checkTest(root, verification, report.plan, after, options);
  if (test.status === "passed" && (report.advisory !== true || report.decision !== plan.decision ||
    report.eligibility !== plan.eligibility || assess(plan, after, test).status !== report.status)) {
    return { reason: "unsupported-report" };
  }
  return { selectedRef, targetRef, verification, provenance: test.provenance, reason: test.status };
}

async function fromSelection(root, snapshot, step, options) {
  const { ref, selection, verification } = step;
  const previous = await readPrevious(root, selection, options);
  const target = describe(snapshot, selectedId(snapshot, ref));
  if (previous.ref.repo !== ref.repo || previous.ref.id !== ref.id) return { reason: "selection-mismatch" };
  const test = await inspectVerification(root, verification, { signal: options.signal,
    context: { selection, targetView: ref.view } });
  const sources = test.receipt?.snapshot.sourceHashes;
  const covered = sources && Object.hasOwn(sources, target.path);
  const reason = test.applicability !== "matches" ? test.applicability : covered ? test.outcome : "incomplete";
  return { selectedRef: previous.ref, targetRef: ref, verification, reason, ...(test.provenance && { provenance: test.provenance }) };
}

async function readHandoff(root, receipt, options) {
  const record = await readVersionedRecord(root, directory, handoffId(receipt), options, "Handoff evidence");
  return { receipt, repo: record.repo, steps: normalizeHandoffSteps(record.steps) };
}

async function liveEvidence(root, snapshot, options, includeEvidencePaths) {
  try { return { inputs: await checkLiveSources(root, snapshot, { ...options, includeEvidencePaths }) }; }
  catch (error) {
    if (!(error instanceof NavigationRefError)) throw error;
    return { live: error.reason };
  }
}

export async function resumeHandoff(root, receipt, options = {}) {
  const record = await readHandoff(root, receipt, options);
  return withProjectSnapshot(root, options, async snapshot => {
    if (record.repo !== snapshot.index.repositoryId) throw new NavigationRefError("stale");
    const evidence = await liveEvidence(root, snapshot, options, record.steps.some(step => step.report));
    return checkSteps(root, snapshot, record, evidence, options);
  });
}

// Share only the project view and source scan. Verification and duplicate checks stay local to each receipt.
export async function resumeCandidates(root, lookup, options) {
  if (!lookup.candidates.length) return [];
  return withProjectSnapshot(root, options, async snapshot => {
    selectedId(snapshot, lookup.ref);
    const records = [];
    for (const { receipt } of lookup.candidates) {
      try {
        const record = await readHandoff(root, receipt, options);
        if (record.repo !== snapshot.index.repositoryId) throw new NavigationRefError("stale");
        records.push(record);
      } catch (error) {
        throwIfAborted(options.signal);
        if (!(error instanceof NavigationRefError)) throw error;
        lookup.incomplete = true;
      }
    }
    const evidence = await liveEvidence(root, snapshot, options, records.some(row => row.steps.some(step => step.report)));
    const results = [];
    for (const record of records) results.push(await checkSteps(root, snapshot, record, evidence, options));
    return results;
  });
}

async function checkSteps(root, snapshot, { receipt, steps }, { live, inputs }, options) {
  const results = [];
  const used = new Set();
  for (const step of steps) {
    throwIfAborted(options.signal);
    if (!step.report && !step.selection) {
      results.push({ ...step, status: step.unverified ? "review" : "pending", reason: step.unverified ? "unverified" : "pending" });
      continue;
    }
    let evidence = { reason: live };
    if (!live) {
      try {
        evidence = step.report ? await fromReport(root, snapshot, step.report, options, inputs) :
          await fromSelection(root, snapshot, step, options);
      } catch (error) {
        throwIfAborted(options.signal);
        evidence = { reason: error instanceof NavigationRefError ? error.reason : "unknown" };
      }
    }
    if (evidence.reason === "passed" && used.has(evidence.verification)) evidence.reason = "duplicate-evidence";
    if (evidence.reason === "passed") used.add(evidence.verification);
    results.push({ ...step, ...evidence, status: evidence.reason === "passed" ? "complete" : "review" });
  }
  return { schemaVersion: 1, receipt, advisory: true, steps: results };
}
