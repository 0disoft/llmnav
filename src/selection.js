/* llmnav/1 module
id=llmnav.selection.review
role=Compare a saved selection with current replacement candidates before an explicit reselection.
owns=selection receipts|successor review|selection lineage
excludes=automatic replacement|editing registry records|source edits
search=review replacement candidates|reselect a split module|remember selection
invariant=Only a caller-selected current candidate can become a child of a previous selection.
rel=workflow>llmnav.registry.ids
rel=workflow>llmnav.search.reference
stability=contract
*/

import { evidencePath, readReceiptText } from "./evidence-files.js";
import { checkLiveSources, NavigationRefError, selectedId, selectionRef, validateRef } from "./navigation-ref.js";
import { cyclicRegistryIds, registryTargets } from "./registry.js";
import { withProjectSnapshot } from "./search.js";
import { atomicWrite, compareText, sha256, stableJson, stableStringify } from "./util.js";

const LISTS = ["owns", "excludes", "invariant", "effect", "risk", "rel"];
const HASH = /^[a-f0-9]{64}$/u;
const MAX_CANDIDATES = 64;
const receiptPath = id => ".llmnav/local/selections/" + id + ".json";

export function validatePrevious(previous) {
  if (typeof previous !== "string") return validateRef(previous);
  if (!HASH.test(previous)) throw new NavigationRefError("invalid");
  return previous;
}

function contract(card) {
  const result = { role: card.role, scope: card.scope, stability: card.stability ?? "" };
  for (const key of LISTS) result[key] = [...(card[key] ?? [])].sort(compareText);
  return result;
}

export function describe(snapshot, id) {
  const card = snapshot.cardsById.get(id);
  if (!card || snapshot.registry.byId.get(id)?.state !== "active") throw new NavigationRefError("unknown");
  return {
    ref: selectionRef(snapshot, snapshot.index.repositoryId, id),
    contract: contract(card),
    path: card.location.path,
    bodyHash: card.hashes.body,
  };
}

async function save(root, selection, parent, options) {
  const record = { schemaVersion: 1, ...selection, parentRef: parent?.ref ?? null, parentReceipt: parent?.receipt ?? null };
  const text = stableStringify(record);
  if (Buffer.byteLength(text) > 1024 * 1024) throw new RangeError("Selection receipt exceeds 1 MiB.");
  const receipt = sha256(text);
  const file = receiptPath(receipt);
  const { absolute } = await evidencePath(root, file);
  const existing = await readReceiptText(root, file, options, "Selection");
  if (existing !== null && existing !== text) throw new NavigationRefError("unknown");
  if (existing === null) await atomicWrite(root, absolute, text, { ...options, expectedContent: null });
  return { receipt, record };
}

export async function readPrevious(root, previous, options) {
  if (typeof previous !== "string") return { ref: previous, receipt: null, contract: null, path: null, bodyHash: null };
  const text = await readReceiptText(root, receiptPath(previous), options, "Selection");
  if (text === null || sha256(text) !== previous) throw new NavigationRefError("unknown");
  try {
    const record = JSON.parse(text);
    const value = record.contract;
    if (record.schemaVersion !== 1 || typeof record.path !== "string" || !HASH.test(record.bodyHash) ||
      !["role", "scope", "stability"].every(key => typeof value[key] === "string") ||
      !LISTS.every(key => Array.isArray(value[key]) && value[key].every(item => typeof item === "string"))) {
      throw new NavigationRefError("unknown");
    }
    return { ref: validateRef(record.ref), receipt: previous, contract: contract(value), path: record.path, bodyHash: record.bodyHash };
  } catch {
    throw new NavigationRefError("unknown");
  }
}

// Traverse each reachable record once. Never prefer the first branch or a same-named graph node.
function review(snapshot, previous) {
  const { registry, cardsById } = snapshot;
  const start = previous.ref.id;
  if (previous.ref.repo !== snapshot.index.repositoryId) throw new NavigationRefError("stale");
  const result = { previous, status: "review", candidates: [], unavailable: [], split: false };
  if (cyclicRegistryIds(registry).has(start)) return { ...result, status: "cycle" };
  const pending = new Set([start]);
  const active = [];
  for (const id of pending) {
    const record = registry.byId.get(id);
    const targets = registryTargets(record);
    if (targets.length) {
      if (targets.length > 1) result.split = true;
      for (const target of targets) pending.add(target);
    } else if (record?.state === "active" && cardsById.has(id)) {
      active.push(id);
    } else {
      result.unavailable.push({ id, reason: record?.state === "retired" ? "retired" : "missing" });
    }
    if (active.length + result.unavailable.length > MAX_CANDIDATES) throw new RangeError("Selection review exceeds 64 terminal IDs.");
  }
  if (!active.length) return { ...result, status: "unavailable" };
  const incoming = new Map(active.map(id => [id, []]));
  for (const record of registry.records) {
    for (const target of registryTargets(record)) incoming.get(target)?.push(record.id);
  }
  for (const id of active.sort(compareText)) {
    const candidate = describe(snapshot, id);
    const changedFields = previous.contract
      ? Object.keys(candidate.contract).filter(key => stableJson(previous.contract[key]) !== stableJson(candidate.contract[key]))
      : null;
    result.candidates.push({
      ...candidate,
      predecessors: incoming.get(id).sort(compareText),
      changedFields,
      moved: previous.path === null ? null : previous.path !== candidate.path,
      bodyChanged: previous.bodyHash === null ? null : previous.bodyHash !== candidate.bodyHash,
    });
  }
  return result;
}

export async function rememberSelection(root, input, options = {}) {
  const ref = validateRef(input);
  return withProjectSnapshot(root, options, async snapshot => {
    const id = selectedId(snapshot, ref);
    const selection = describe(snapshot, id);
    await checkLiveSources(root, snapshot, options);
    return save(root, selection, null, options);
  });
}

async function inspect(root, input, choice, options) {
  const previous = await readPrevious(root, validatePrevious(input), options);
  return withProjectSnapshot(root, options, async snapshot => {
    await checkLiveSources(root, snapshot, options);
    const report = review(snapshot, previous);
    if (!choice) return report;
    const id = selectedId(snapshot, choice);
    if (!report.candidates.some(candidate => candidate.ref.id === id)) throw new NavigationRefError("invalid");
    return save(root, describe(snapshot, id), previous, options);
  });
}

export function reviewSelection(root, previous, options = {}) {
  return inspect(root, previous, null, options);
}

export async function reselectProjectRef(root, previous, choice, options = {}) {
  return inspect(root, previous, validateRef(choice), options);
}
