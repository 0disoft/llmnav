/* llmnav/1 module
id=llmnav.decisions.revalidate
role=Replay local decisions and check affected results against an independent full pass.
owns=decision scopes|selective revalidation|full comparison and fallback
excludes=approval renewal|automatic test execution|cached authorization
search=selective revalidation|full decision replay|recheck changed evidence
invariant=Missing evidence or a failed comparison forces a full pass and never mutates decision originals.
rel=workflow>llmnav.decisions.evidence
rel=workflow>llmnav.merge.review
rel=workflow>llmnav.handoff.resume
stability=contract
*/

import { throwIfAborted } from "./abort.js";
import { cachedReplay, cacheRequest, explainChanges } from "./decision-cache.js";
import { reviewCombination } from "./combination.js";
import { DecisionInputError, affectedKeys, decisionId, decisionKey, readDecision, stamps, traceDecisions } from "./decision-evidence.js";
import { evidencePath, readLocalRecordText, readReceiptText, saveLocalRecord, supportsReceipt } from "./evidence-files.js";
import { reviewException } from "./exception.js";
import { replayFailure } from "./failure.js";
import { resumeHandoff } from "./handoff.js";
import { reviewMerge } from "./merge.js";
import { reviewReuse } from "./reuse.js";
import { atomicWrite, compareText, sha256, stableJson } from "./util.js";
import { DEFAULT_IO_CONCURRENCY, mapWithConcurrency } from "./concurrency.js";
import { inspectVerification } from "./verification.js";

const directory = ".llmnav/local/revalidation/";
const digest = value => sha256(stableJson(value));
const kinds = ["verification", "reuse", "handoff", "failure", "exception", "merge", "combination"];

function scope(items) {
  if (!Array.isArray(items) || !items.length || items.length > 256) throw new TypeError("Supply 1 to 256 decision receipts.");
  const seen = new Set();
  const result = Array.from(items, item => {
    if (!kinds.includes(item?.kind)) throw new TypeError("Unsupported decision kind.");
    const { kind, receipt } = item;
    const allowed = kind === "failure" ? ["kind", "receipt", "scenario", "view"] : ["kind", "receipt"];
    if (Object.keys(item).some(field => !allowed.includes(field))) throw new TypeError("Unexpected decision fields.");
    const key = decisionKey(item);
    if (seen.has(key)) throw new TypeError("Duplicate decision.");
    seen.add(key);
    return kind === "failure" ? { kind, receipt, scenario: decisionId(item.scenario), view: decisionId(item.view) } : { kind, receipt };
  });
  return result.sort((a, b) => compareText(decisionKey(a), decisionKey(b)));
}

async function replay(root, item, options, schedule) {
  const { kind, receipt } = item;
  if (kind === "verification") {
    const { receipt: record, ...result } = await inspectVerification(root, receipt, { signal: options.signal }, schedule);
    return { status: result.applicability === "matches" ? result.outcome : result.applicability, result };
  }
  if (kind === "combination") {
    const result = await reviewCombination(root, receipt, options);
    return { status: result.status, result };
  }
  if (kind === "handoff") {
    const result = await resumeHandoff(root, receipt, options);
    const status = result.steps.some(step => step.status === "review") ? "review" :
      result.steps.some(step => step.status === "pending") ? "pending" : "complete";
    return { status, result };
  }
  const row = await readDecision(root, item, options);
  if (kind === "exception") {
    const { consumer, provider, relation } = row;
    const result = await reviewException(root, { receipt, consumer, provider, relation }, options);
    return { status: result.status, result };
  }
  if (kind === "merge") {
    const [left, right] = row.parents;
    const result = await reviewMerge(root, { left, right, ref: row.selection.ref }, options);
    if (result.status !== "review" || result.base !== row.base) return { status: "unknown", result };
    const exceptions = [];
    for (const side of [result.left, result.right]) {
      if (side.exception) exceptions.push((await replay(root, { kind: "exception", receipt: side.exception.receipt }, options)).status);
    }
    return { status: "review", result: { ...result, exceptions } };
  }
  if (kind === "failure") {
    const result = await replayFailure(root, receipt, row, options);
    return { status: typeof result === "string" ? result : "warning", result };
  }
  const ref = row.after.target.ref;
  const input = row.plan ? { ref, plan: row.plan, verification: row.test.id ?? undefined } : { ref, selection: row.selection };
  const result = await reviewReuse(root, input, options);
  return { status: result.status, result };
}

// Share one file budget across receipts and their nested source and log reads.
function verificationScheduler() {
  let available = DEFAULT_IO_CONCURRENCY;
  const pending = [];
  return async read => {
    if (available) available--;
    else await new Promise(resolve => pending.push(resolve));
    try { return await read(); }
    finally {
      if (pending.length) pending.shift()();
      else available++;
    }
  };
}

async function run(root, items, options) {
  const parallel = items.length > 1 && items.every(item => item.kind === "verification");
  const schedule = parallel ? verificationScheduler() : undefined;
  return mapWithConcurrency(items, parallel ? DEFAULT_IO_CONCURRENCY : 1, async item => {
    try {
      const { status, result } = await replay(root, item, options, schedule);
      return { ...item, status, digest: digest(result) };
    } catch (error) {
      throwIfAborted(options.signal);
      const status = error.reason === "stale" ? "stale" : "unknown";
      return { ...item, status, digest: digest(status) };
    }
  }, { signal: options.signal });
}

export class RevalidationRecordError extends Error {}

async function load(root, kind, id, options) {
  const text = await readLocalRecordText(root, directory + kind, decisionId(id), options, "Revalidation");
  if (text === null) throw new RevalidationRecordError("Missing or corrupt revalidation " + kind + ".");
  const record = JSON.parse(text);
  if (!supportsReceipt(record)) throw new RevalidationRecordError("Unsupported revalidation record.");
  return record;
}

const disabled = id => directory + "discarded/" + id + ".json";
const unchanged = (a, b) => stableJson(a) === stableJson(b);
const hashes = checks => Object.fromEntries(checks.map(check => [decisionKey(check), check.digest]));

export async function buildDecisionIndex(root, items, options = {}) {
  const decisions = scope(items);
  let index = null, checks;
  try {
    const graph = await traceDecisions(root, decisions, options);
    const before = await stamps(root, graph.inputs, options);
    checks = await run(root, decisions, options);
    const after = await stamps(root, graph.inputs, options);
    if (unchanged(before, after) && checks.every(check => check.status !== "unknown")) {
      const record = { schemaVersion: 1, ...graph, baseline: before, hashes: hashes(checks) };
      const saved = await saveLocalRecord(root, directory + "indexes", record, options, "Decision index");
      if (await readReceiptText(root, disabled(saved.receipt), options) === null) index = saved.receipt;
    }
  } catch (error) {
    throwIfAborted(options.signal);
    if (error.code === "ENOSPC") throw error;
  }
  if (!index) checks = await run(root, decisions, options);
  const { receipt } = await saveLocalRecord(root, directory + "scopes",
    { schemaVersion: 1, decisions, index }, options, "Decision scope");
  return { receipt, index, complete: Boolean(index), checks };
}

export async function revalidateDecisions(root, receipt, options = {}) {
  const context = options.explain === true ? {} : null;
  const result = await recheck(root, receipt, options, context);
  if (!context) return result;
  const guidance = await explainRecheck(root, result, context, options);
  return { ...result, guidance };
}

async function recheck(root, receipt, options, context) {
  const mode = options.mode ?? (options.decisionCache ? "cached" : "compare");
  if (!["compare", "incremental", "full", "cached"].includes(mode)) throw new TypeError("Invalid revalidation mode.");
  if (mode === "cached") options = { ...options, repositories: options.repositories?.map(binding => ({ ...binding })) };
  const request = mode === "cached" ? cacheRequest(options) : null;
  const record = await load(root, "scopes", receipt, options);
  const decisions = scope(record.decisions);
  const base = { schemaVersion: 1, advisory: true, receipt, total: decisions.length };
  const full = async (reason, checked, missed = []) => ({ ...base, mode: "full", reason, missed,
    checks: checked ?? await run(root, decisions, options), skipped: [], changed: [], shadowCount: 0 });
  if (mode === "full") return full("requested");
  if (request && !request.state.enabled) return full("cache-disabled");
  if (!record.index) return full("incomplete");
  try {
    const index = await load(root, "indexes", record.index, options);
    if (await readReceiptText(root, disabled(record.index), options) !== null) return full("discarded");
    if (!unchanged(Object.keys(index.hashes).sort(compareText), decisions.map(decisionKey)) ||
      !unchanged(Object.keys(index.inputs).sort(compareText), Object.keys(index.baseline).sort(compareText))) return full("incomplete");
    if (context) Object.assign(context, { index, decisions });
    const before = await stamps(root, index.inputs, options);
    const changed = Object.keys(before).filter(id => before[id] !== index.baseline[id]).sort(compareText);
    const affected = affectedKeys(index.reverse, changed);
    if (request) {
      const discarded = async () => await readReceiptText(root, disabled(record.index), options) !== null;
      return await cachedReplay(request, root, base, decisions, index, before, changed, options, run, full, discarded);
    }
    const selected = decisions.filter(item => affected.has(decisionKey(item)));
    const skipped = decisions.filter(item => !affected.has(decisionKey(item)));
    const checks = await run(root, selected, options);
    const shadow = mode === "compare" ? await run(root, decisions, options) : [];
    if (!unchanged(before, await stamps(root, index.inputs, options))) return full("unstable");
    const predicted = { ...index.hashes, ...hashes(checks) };
    const missed = shadow.filter(item => item.digest !== predicted[decisionKey(item)]).map(decisionKey);
    if (missed.length) {
      options.decisionCache?.disable();
      if (!options.readOnly) {
        const { absolute } = await evidencePath(root, disabled(record.index));
        await atomicWrite(root, absolute, JSON.stringify({ index: record.index, missed }) + "\n");
      }
      return full("mismatch", shadow, missed);
    }
    return { ...base, mode, reason: null, checks, skipped, changed, shadowCount: shadow.length, missed: [] };
  } catch (error) {
    if (context && error instanceof DecisionInputError) context.failure = error;
    throwIfAborted(options.signal);
    return full("incomplete");
  }
}

function nextAction(kind, decision) {
  if (kind === "validity" || kind === "marker" || decision.kind === "exception") return "human-review";
  if (kind === "bindings") return "check-bindings";
  if (kind === "view") return ["reuse", "handoff", "failure"].includes(decision.kind) ? "reviewSelection" : "review-contract";
  if (kind === "environment" || kind === "file") return "rerun-tests";
  return "review-evidence";
}

async function explainRecheck(root, result, { index, decisions, failure }, options) {
  const rows = new Map();
  function add(input, action, keys) {
    const id = input + ":" + action;
    if (!rows.has(id)) rows.set(id, { input, action, decisions: new Set() });
    for (const key of keys) rows.get(id).decisions.add(key);
  }
  const all = result.checks.map(decisionKey);
  const fallback = () => add("index", "rebuild-index", all);
  if (result.mode === "full" && !failure) {
    if (result.reason === "unstable") add("unstable", "retry-full", all);
    else if (result.reason === "mismatch" && result.evidence) {
      add("cache", "review-cache", all);
    } else if (["incomplete", "discarded", "mismatch"].includes(result.reason)) fallback();
    else if (result.reason !== "requested") add("cache", "review-cache", all);
  } else if (failure || result.changed.length) {
    try {
      // Never attribute changes using unchecked edges, even in incremental mode.
      const testEvidence = new Set();
      const graph = await traceDecisions(root, decisions, options, testEvidence);
      if (!unchanged(graph, { inputs: index.inputs, reverse: index.reverse })) fallback();
      else {
        const links = result.evidence ?? explainChanges(failure ? [failure.key] : result.changed, index, decisions);
        const checks = new Map(result.checks.map(check => [decisionKey(check), check]));
        for (const link of links) {
          for (const key of link.decisions) {
            if (failure) add(failure.input, failure.input === "missing-file" ? "restore-file" : "regenerate", [key]);
            else add(testEvidence.has(link.key) ? "test-evidence" : link.kind, nextAction(link.kind, checks.get(key)), [key]);
          }
        }
      }
    } catch {
      throwIfAborted(options.signal);
      fallback();
    }
  }
  for (const check of result.checks) {
    const key = decisionKey(check);
    if (check.kind === "exception") {
      if (["expired", "revoked"].includes(check.status)) add(check.status === "expired" ? "validity" : "marker", "human-review", [key]);
      else if (check.status.endsWith("-changed")) add("contract", "human-review", [key]);
    } else if (check.kind === "verification" && ["failed", "stale"].includes(check.status) && result.reason === "requested") {
      add("verification", "rerun-tests", [key]);
    }
  }
  return [...rows.values()].map(row => ({ ...row, decisions: [...row.decisions].sort(compareText) }));
}
