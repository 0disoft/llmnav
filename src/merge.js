/* llmnav/1 module
id=llmnav.merge.review
role=Compare two recorded branch choices against a shared selection and a live merged implementation.
owns=merge decision lineage|parallel implementation review|provider and exception divergence
excludes=automatic code merging|Git ancestry inference|approval transfer
search=parallel duplicate implementation|merge conflicting session choices|two parent decision
invariant=A resolution requires two distinct verified branch records with the same recorded base and an explicit current choice.
rel=workflow>llmnav.index.changes
rel=workflow>llmnav.exception.review
rel=workflow>llmnav.selection.review
stability=contract
*/

import { throwIfAborted } from "./abort.js";
import { branchCandidate } from "./reuse-candidates.js";
import { compareCardIndexes } from "./changes.js";
import { receiptDirectories, readLocalRecordText, saveLocalRecord } from "./evidence-files.js";
import { reviewException } from "./exception.js";
import { checkLiveSources, NavigationRefError, selectedId, validateRef } from "./navigation-ref.js";
import { withProjectSnapshot } from "./search.js";
import { describe } from "./selection.js";
import { compareText, stableJson } from "./util.js";

const folder = kind => receiptDirectories[kind === "resolution" ? "merge" : kind];
function receipt(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new TypeError("Expected a merge receipt ID.");
  return value;
}

async function read(root, kind, id, options) {
  const text = await readLocalRecordText(root, folder(kind), receipt(id), options, "Merge");
  if (text === null) return null;
  const record = JSON.parse(text);
  return record?.schemaVersion === 1 && record.kind === kind ? record : null;
}

function save(root, kind, data, options) {
  return saveLocalRecord(root, folder(kind), { schemaVersion: 1, kind, ...data }, options, "Merge");
}

function capture(snapshot, ref) {
  const id = selectedId(snapshot, ref);
  return { ...describe(snapshot, id), hashes: snapshot.cardsById.get(id).hashes };
}

export function recordMergeBase(root, ref, options = {}) {
  const anchor = validateRef(ref);
  return withProjectSnapshot(root, options, async snapshot => {
    await checkLiveSources(root, snapshot, options);
    const selection = capture(snapshot, anchor);
    // A retired ID or alias already present at the fork is not a new implementation.
    const ids = [...new Set([...snapshot.cardsById.keys(), ...snapshot.registry.byId.keys()])].sort(compareText);
    return save(root, "base", { selection, ids }, options);
  });
}

export async function recordBranchChoice(root, input, options = {}) {
  if (!input || Object.keys(input).some(key => !["base", "ref", "provider", "exception", "plan", "failure"].includes(key))) {
    throw new TypeError("Unexpected branch choice fields.");
  }
  const base = receipt(input.base);
  const ref = validateRef(input.ref);
  const provider = input.provider === undefined ? null : validateRef(input.provider);
  if (provider && (provider.repo !== ref.repo || provider.id === ref.id)) throw new TypeError("Expected a distinct local provider.");
  let exception = null;
  if (input.exception != null) {
    if (Object.keys(input.exception).some(key => !["receipt", "relation"].includes(key))) throw new TypeError("Unexpected exception fields.");
    const { receipt: id, relation } = input.exception;
    exception = { receipt: id, relation };
  }
  const links = {};
  if (input.plan !== undefined) links.plan = receipt(input.plan);
  if (input.failure !== undefined) {
    if (!links.plan || !input.failure || Object.keys(input.failure).some(key => !["receipt", "scenario"].includes(key))) {
      throw new TypeError("Supply a branch plan and a failure receipt with its scenario.");
    }
    links.failure = { receipt: receipt(input.failure.receipt), scenario: receipt(input.failure.scenario) };
  }
  const parent = await read(root, "base", base, options);
  if (!parent || parent.selection.ref.repo !== ref.repo) throw new NavigationRefError("unknown");
  if (exception) {
    const result = await reviewException(root, { ...exception, consumer: ref, provider }, options);
    if (!result.applicable) throw new TypeError("The branch exception is not applicable.");
  }
  return withProjectSnapshot(root, options, async snapshot => {
    const inputs = await checkLiveSources(root, snapshot, { ...options, includeEvidencePaths: !!links.plan });
    const choice = { base, selection: capture(snapshot, ref),
      provider: provider && capture(snapshot, provider), exception, ...links };
    if (links.plan) {
      const evidence = await branchCandidate(root, snapshot, inputs, choice, options);
      if (links.failure && evidence.failure.status !== "warning") throw new TypeError("Expected a current failure for this branch plan.");
    }
    return save(root, "branch", choice, options);
  });
}

export function validateMerge(input) {
  return { left: receipt(input.left), right: receipt(input.right), ref: validateRef(input.ref) };
}

function delta(previous, current) {
  const index = value => ({ cards: value ? [{ id: value.ref.id, hashes: value.hashes }] : [] });
  return compareCardIndexes(index(previous), index(current))[0]?.dimensions ?? [];
}

function inspect(snapshot, choice, base) {
  const { selection, provider, exception } = choice;
  const check = item => {
    const id = item.ref.id;
    if (snapshot.registry.byId.get(id)?.state !== "active" || !snapshot.cardsById.has(id)) return { state: "missing", changed: [] };
    const current = describe(snapshot, id);
    const changed = delta(item, { ...current, hashes: snapshot.cardsById.get(id).hashes });
    if (item.path !== current.path) changed.push("path");
    return { state: changed.length ? "changed" : "retained", changed };
  };
  return { ref: selection.ref, path: selection.path, added: !base.ids.includes(selection.ref.id), ...check(selection),
    provider: provider && { ref: provider.ref, ...check(provider) }, exception };
}

const normalize = text => text.normalize("NFC").trim().toLowerCase().replace(/\s+/gu, " ");
function responsibility(a, b) {
  const left = a.owns.map(normalize);
  const right = b.owns.map(normalize);
  if (left.length && right.length) return left.some(value => right.includes(value)) ? "owns" : null;
  return normalize(a.role) === normalize(b.role) ? "role" : null;
}

async function attachEvidence(root, snapshot, inputs, choice, side, options) {
  if (choice.plan === undefined && choice.failure === undefined) return;
  try {
    receipt(choice.plan);
    if (choice.failure) {
      receipt(choice.failure.scenario);
      receipt(choice.failure.receipt);
    }
    side.reuse = await branchCandidate(root, snapshot, inputs, choice, options);
  } catch (error) {
    throwIfAborted(options.signal);
    if (!(error instanceof NavigationRefError || error instanceof TypeError)) throw error;
    side.reuse = { status: "unknown" };
  }
}

async function compare(root, input, resolution, options) {
  const keys = resolution ? ["left", "right", "ref", "decision", "reason"] : ["left", "right", "ref"];
  if (!input || Object.keys(input).some(key => !keys.includes(key))) throw new TypeError("Unexpected merge fields.");
  const { left, right, ref } = validateMerge(input);
  const parents = [left, right];
  const unknown = reason => {
    if (resolution) throw new TypeError("Cannot resolve an undetermined merge: " + reason);
    return { schemaVersion: 1, advisory: true, status: "undetermined", reason, parents, findings: [] };
  };
  if (left === right) return unknown("same-record");
  const a = await read(root, "branch", left, options);
  const b = await read(root, "branch", right, options);
  if (!a || !b) return unknown("missing-branch");
  if (a.base !== b.base) return unknown("different-bases");
  const base = await read(root, "base", a.base, options);
  if (!base || [a, b, base].some(row => row.selection.ref.repo !== ref.repo)) return unknown("missing-base");
  return withProjectSnapshot(root, options, async snapshot => {
    const inputs = await checkLiveSources(root, snapshot, { ...options, includeEvidencePaths: !!(a.plan || b.plan) });
    const selected = capture(snapshot, ref);
    const lhs = inspect(snapshot, a, base);
    const rhs = inspect(snapshot, b, base);
    if (![lhs.ref.id, rhs.ref.id, base.selection.ref.id].includes(ref.id)) return unknown("unrelated-result");
    const findings = [];
    const distinct = lhs.ref.id !== rhs.ref.id;
    const same = responsibility(a.selection.contract, b.selection.contract);
    const both = lhs.state !== "missing" && rhs.state !== "missing";
    if (distinct && both && lhs.added && rhs.added && same &&
      responsibility(describe(snapshot, lhs.ref.id).contract, describe(snapshot, rhs.ref.id).contract)) {
      findings.push("possible-duplicate");
    }
    if (!distinct && (lhs.path !== rhs.path || delta(a.selection, b.selection).length)) findings.push("divergent-implementation");
    if (a.provider && b.provider) {
      if (a.provider.ref.id !== b.provider.ref.id) findings.push("different-provider");
      else if (a.provider.path !== b.provider.path || delta(a.provider, b.provider).length) findings.push("divergent-provider");
    }
    if (stableJson(a.exception) !== stableJson(b.exception)) findings.push("exception-conflict");
    await attachEvidence(root, snapshot, inputs, a, lhs, options);
    await attachEvidence(root, snapshot, inputs, b, rhs, options);
    const x = lhs.reuse, y = rhs.reuse;
    if ((!distinct || findings.includes("possible-duplicate")) && x?.status === "recorded" && y?.status === "recorded" &&
      (x.decision !== y.decision || (x.decision !== "new" && x.provider.id !== y.provider.id) ||
        (x.provider.id === y.provider.id && x.eligibility !== y.eligibility &&
          x.eligibility !== "unknown" && y.eligibility !== "unknown"))) {
      findings.push("plan-conflict");
    }
    const report = { schemaVersion: 1, advisory: true, status: "review", parents, base: a.base,
      anchor: base.selection.ref, left: lhs, right: rhs, ref, responsibility: same, findings };
    if (!resolution) return report;
    if (resolution.decision === "keep-independent" && (!distinct || !both)) throw new TypeError("Keeping both requires two active implementations.");
    return save(root, "resolution", { parents, base: a.base, selection: selected, findings, ...resolution }, options);
  });
}

export function reviewMerge(root, input, options = {}) {
  return compare(root, input, null, options);
}

export function resolveMerge(root, input, options = {}) {
  const { decision, reason } = input;
  if (!["select", "keep-independent"].includes(decision) || typeof reason !== "string" ||
    !reason.trim() || reason.length > 1000 || /[\x00-\x1f]/u.test(reason)) throw new TypeError("Supply a merge decision and short reason.");
  return compare(root, input, { decision, reason: reason.trim() }, options);
}
