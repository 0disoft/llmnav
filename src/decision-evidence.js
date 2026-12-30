/* llmnav/1 module
id=llmnav.decisions.evidence
role=Trace immutable decision parents and mutable verification inputs into a reverse dependency index.
owns=reverse decision edges|evidence fingerprints|cycle detection
excludes=code graph reachability|decision authority|validation result caching
search=reverse decision dependencies|evidence invalidation|parent receipt graph
invariant=Incomplete records and unresolved cycles cannot support selective checks.
rel=workflow>llmnav.evidence.verification
rel=workflow>llmnav.combination.review
stability=contract
*/

import { DEFAULT_IO_CONCURRENCY, mapWithConcurrency } from "./concurrency.js";
import { bindings, requireIdle } from "./combination.js";
import { fingerprintFile, readReceiptText } from "./evidence-files.js";
import { checkLiveSources } from "./navigation-ref.js";
import { readCombinationSnapshot } from "./search.js";
import { compareText, sha256, stableJson } from "./util.js";

const folders = {
  verification: "verifications", selection: "selections", plan: "reuse/plans", reuse: "reuse/reports",
  handoff: "handoffs", exception: "exceptions", merge: "merges/resolution", branch: "merges/branch",
  base: "merges/base", combination: "combinations/results", inputs: "combinations/inputs",
};
const hash = value => sha256(stableJson(value));
export function decisionId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new TypeError("Expected a decision receipt ID.");
  return value;
}

export function decisionKey(item) {
  return item.kind + ":" + decisionId(item.receipt);
}

function fileFor(item) {
  const folder = item.kind === "failure" ? "reuse/failures/" + decisionId(item.scenario) + "/" + decisionId(item.view) : folders[item.kind];
  return ".llmnav/local/" + folder + "/" + decisionId(item.receipt) + ".json";
}

export async function readDecision(root, item, options) {
  const text = await readReceiptText(root, fileFor(item), options, "Decision");
  if (!text || sha256(text) !== item.receipt) throw new Error("Missing or modified decision.");
  const row = JSON.parse(text);
  if (row?.schemaVersion !== 1) throw new Error("Unknown decision version.");
  return row;
}

// Validate the entire graph, including disconnected components, before walking changed leaves.
export function affectedKeys(reverse, changed) {
  const counts = new Map();
  for (const [source, targets] of Object.entries(reverse)) {
    if (!counts.has(source)) counts.set(source, 0);
    for (const target of targets) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const queue = [...counts.keys()].filter(key => !counts.get(key));
  const affected = new Set(changed);
  for (const source of queue) {
    for (const target of reverse[source] ?? []) {
      if (affected.has(source)) affected.add(target);
      counts.set(target, counts.get(target) - 1);
      if (!counts.get(target)) queue.push(target);
    }
  }
  if (counts.size !== queue.length) throw new Error("Unresolved decision cycle.");
  return affected;
}

export async function traceDecisions(root, items, options) {
  const edges = new Map(), leaves = new Map(), seen = new Set();
  const pending = [...items];
  function edge(source, target) {
    if (!edges.has(source)) edges.set(source, new Set());
    edges.get(source).add(target);
  }
  for (const item of pending) {
    const key = decisionKey(item);
    if (seen.has(key)) continue;
    if (seen.size >= 2048) throw new RangeError("Decision graph too large.");
    seen.add(key);
    const row = await readDecision(root, item, options);
    const parent = (kind, receipt) => {
      const dependency = { kind, receipt };
      edge(decisionKey(dependency), key);
      pending.push(dependency);
    };
    const leaf = (...tuple) => {
      const id = "input:" + hash(tuple);
      leaves.set(id, tuple);
      edge(id, key);
    };
    leaf("record", fileFor(item), item.receipt);
    switch (item.kind) {
      case "selection":
        if (row.parentReceipt) parent("selection", row.parentReceipt);
        break;
      case "verification":
        if (row.snapshot.completeInputs !== true || !row.evidence.length) throw new Error("Incomplete verification scope.");
        leaf("environment");
        for (const path of Object.keys(row.snapshot.sourceHashes)) leaf("file", path);
        for (const evidence of row.evidence) leaf("file", evidence.path);
        break;
      case "plan":
        parent("selection", row.selection);
        break;
      case "reuse":
        leaf("view");
        parent("selection", row.selection);
        if (row.plan) parent("plan", row.plan);
        if (row.test.id) parent("verification", row.test.id);
        break;
      case "failure":
        if (row.scenario !== item.scenario || row.targetRef.view !== item.view) throw new Error("Failure scope mismatch.");
        leaf("view");
        parent("plan", row.plan);
        parent("verification", row.verification);
        break;
      case "handoff":
        leaf("view");
        for (const step of row.steps) {
          if (step.report) parent("reuse", step.report);
          if (step.selection) {
            parent("selection", step.selection);
            parent("verification", step.verification);
          }
        }
        break;
      case "exception":
        leaf("view");
        leaf("validity", row.approvedAt, row.expiresAt);
        leaf("marker", ".llmnav/local/exceptions/revoked/" + item.receipt + ".json");
        for (const input of row.evidence.dependencies) leaf("file", input.path);
        break;
      case "merge":
        if (row.parents.length !== 2 || row.parents[0] === row.parents[1]) throw new Error("Missing distinct parents.");
        leaf("view");
        parent("base", row.base);
        for (const id of row.parents) parent("branch", id);
        break;
      case "branch":
        parent("base", row.base);
        if (row.exception) parent("exception", row.exception.receipt);
        break;
      case "base": break;
      case "combination":
        parent("inputs", row.combination);
        parent("verification", row.verification);
        break;
      case "inputs": {
        const group = row.members.map(({ role, ref }) => ({ role, ref }));
        leaf("bindings", group);
        for (const member of row.members) {
          leaf("view", member.ref.repo);
          for (const path of Object.keys(member.sourceHashes)) leaf("file", path, member.ref.repo);
        }
        break;
      }
      default: throw new Error("Unsupported evidence.");
    }
  }
  const reverse = Object.fromEntries([...edges].map(([id, set]) => [id, [...set].sort(compareText)]));
  affectedKeys(reverse, []);
  return { reverse, inputs: Object.fromEntries(leaves) };
}

export async function stamps(root, inputs, options) {
  const result = {}, locations = new Map();
  for (const [id, [kind, group]] of Object.entries(inputs)) {
    if (kind !== "bindings") continue;
    const bound = await bindings(root, group, options.repositories);
    for (const [repo, value] of bound) locations.set(repo, value.location);
    result[id] = hash([...bound].map(([repo, value]) => [repo, value.identity]));
  }
  const files = [];
  for (const [id, tuple] of Object.entries(inputs)) {
    const [kind, first, second] = tuple;
    if (id !== "input:" + hash(tuple)) throw new Error("Unverified input key.");
    if (kind === "bindings") continue;
    if (kind === "environment") result[id] = hash([process.version, process.platform, process.arch]);
    else if (kind === "validity") {
      const now = (options.now ?? Date.now)();
      result[id] = hash([now >= Date.parse(first), now >= Date.parse(second)]);
    } else if (kind === "view") {
      const location = first === undefined ? root : locations.get(first);
      await requireIdle(location);
      const snapshot = await readCombinationSnapshot(location, options);
      await checkLiveSources(location, snapshot, options);
      await requireIdle(location);
      result[id] = snapshot.view;
    } else if (["record", "marker", "file"].includes(kind)) {
      const location = kind === "file" && second !== undefined ? locations.get(second) : root;
      files.push({ id, location, kind, path: first, expected: second });
    } else throw new Error("Unknown evidence.");
  }
  const values = await mapWithConcurrency(files, DEFAULT_IO_CONCURRENCY, async file => {
    const value = await fingerprintFile(file.location, file.path, options);
    if ((!value && file.kind !== "marker") || (file.kind === "record" && value !== file.expected)) throw new Error("Incomplete evidence.");
    return value;
  }, { signal: options.signal });
  files.forEach((file, i) => { result[file.id] = values[i]; });
  return result;
}
