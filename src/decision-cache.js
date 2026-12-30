/* llmnav/1 module
id=llmnav.decisions.cache
role=Reuse confirmed decision results within a bounded host cache after hashing all current evidence.
owns=decision cache isolation|validation rule keys|sampled replay|mismatch shutdown
excludes=persistent evidence caching|authority delegation|automatic approvals
search=repeat decision cache|host permission scope|sampled full verification
invariant=A mismatch disables the handle and removes only derived results before returning a full replay.
rel=workflow>llmnav.decisions.evidence
stability=contract
*/

import { realpath } from "node:fs/promises";
import { throwIfAborted } from "./abort.js";
import { decisionKey, stamps, traceDecisions } from "./decision-evidence.js";
import { PACKAGE_VERSION } from "./spec.js";
import { compareText, sha256, stableJson } from "./util.js";

const states = new WeakMap();
const digest = value => sha256(stableJson(value));
const rules = "decision-replay/1";
const confirmed = new Set(["passed", "complete", "applicable", "matches", "warning",
  "reuse-supported", "extension-supported", "separate-implementation"]);

export function createDecisionCache({ capacity = 512, sampleEvery = 32 } = {}) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 4096 ||
    !Number.isInteger(sampleEvery) || sampleEvery < 1 || sampleEvery > 64) {
    throw new RangeError("Use capacity 1..4096 and sampleEvery 1..64.");
  }
  const state = { capacity, sampleEvery, entries: new Map(), epoch: 0, hits: 0, enabled: true };
  const clear = () => { state.entries.clear(); state.epoch++; state.hits = 0; };
  const handle = Object.freeze({
    clear,
    disable() { state.enabled = false; clear(); },
    status() { return { enabled: state.enabled, size: state.entries.size }; },
  });
  states.set(handle, state);
  return handle;
}

export function cacheRequest(options) {
  const state = states.get(options.decisionCache);
  const scope = options.cacheScope;
  if (!state || !["principal", "authority", "environment"].every(key =>
    typeof scope?.[key] === "string" && scope[key].trim() && scope[key].length <= 256)) {
    throw new TypeError("Cached replay requires a decision cache and host principal, authority and environment.");
  }
  const repositories = (options.repositories ?? []).map(({ repo, root, identity }) => [repo, root, identity])
    .sort((a, b) => compareText(a[0], b[0]));
  const context = digest([rules, PACKAGE_VERSION, process.getuid?.(), process.geteuid?.(), process.version,
    process.platform, process.arch, scope.principal, scope.authority, scope.environment, repositories]);
  return { state, epoch: state.epoch, context };
}

// Collect each decision's transitive leaf set. The caller has already rejected cycles.
function dependencies(index, decisions) {
  const parents = new Map();
  for (const [source, targets] of Object.entries(index.reverse)) {
    for (const target of targets) {
      if (!parents.has(target)) parents.set(target, []);
      parents.get(target).push(source);
    }
  }
  return decisions.map(item => {
    const pending = new Set([decisionKey(item)]), inputs = [];
    for (const key of pending) {
      if (Object.hasOwn(index.inputs, key)) inputs.push(key);
      else {
        if (!parents.has(key)) throw new Error("Incomplete dependency set.");
        for (const source of parents.get(key)) pending.add(source);
      }
    }
    return inputs.sort(compareText);
  });
}

export function explainChanges(changed, index, decisions, sets = dependencies(index, decisions)) {
  if (!changed.length) return [];
  const byInput = new Map();
  if (changed.length > 1) {
    for (const key of changed) byInput.set(key, []);
    for (const [i, inputs] of sets.entries()) {
      const id = decisionKey(decisions[i]);
      for (const key of inputs) byInput.get(key)?.push(id);
    }
  }
  return changed.map(key => {
    const [kind, value, repo] = index.inputs[key];
    const source = { key, kind };
    if (["record", "file", "marker"].includes(kind)) source.path = value;
    if (kind === "file" && repo) source.repo = repo;
    if (kind === "view" && value) source.repo = value;
    source.decisions = byInput.get(key) ?? decisions.filter((_, i) => sets[i].includes(key)).map(decisionKey);
    return source;
  });
}

export async function cachedReplay(request, root, base, decisions, index, before, changed, options, run, full, discarded) {
  const { state, epoch, context } = request;
  const namespace = digest([context, await realpath(root), base.receipt]);
  const sets = dependencies(index, decisions);
  const keys = decisions.map((item, i) => digest([namespace, decisionKey(item), sets[i].map(id => [id, before[id]])]));
  const cached = keys.map(key => state.entries.get(key));
  const pending = decisions.filter((_, i) => !cached[i]);
  const reused = decisions.length - pending.length;
  const sampled = reused > 0 && ++state.hits % state.sampleEvery === 0;
  const evidence = explainChanges(changed, index, decisions, sets);
  if (!reused) {
    const graph = await traceDecisions(root, decisions, options);
    if (digest(graph) !== digest({ reverse: index.reverse, inputs: index.inputs })) {
      options.decisionCache.disable();
      return full("incomplete");
    }
  }
  const fresh = await run(root, pending, options);
  let next = 0;
  const checks = cached.map(check => check ? { ...check } : fresh[next++]);
  const shadow = sampled ? await run(root, decisions, options) : [];
  const after = await stamps(root, index.inputs, options);
  throwIfAborted(options.signal);
  if (digest(before) !== digest(after) || await discarded()) return full("unstable");
  const missed = shadow.filter((check, i) => check.digest !== checks[i].digest || check.status !== checks[i].status).map(decisionKey);
  if (missed.length) {
    options.decisionCache.disable();
    return { ...await full("mismatch", shadow, missed), changed, evidence, shadowCount: shadow.length };
  }
  if (!state.enabled || state.epoch !== epoch) return full("cache-reset");
  for (const [i, check] of checks.entries()) {
    if (!confirmed.has(check.status)) continue;
    state.entries.delete(keys[i]);
    state.entries.set(keys[i], { ...check });
    if (state.entries.size > state.capacity) state.entries.delete(state.entries.keys().next().value);
  }
  return { ...base, mode: "cached", reason: null, checks, skipped: [], changed, evidence, shadowCount: shadow.length,
    missed: [], cache: { reused, replayed: fresh.length, sampled } };
}
