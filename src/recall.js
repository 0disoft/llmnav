/* llmnav/1 module
id=llmnav.history.recall
role=Find local selection, reuse and handoff receipts by the semantic ID of a selected repository reference.
owns=bounded receipt lookup|derived history index|historical view separation
excludes=approval decisions|evidence execution|automatic selection
search=recall previous decisions|find receipt by semantic ID|local history index
invariant=Only verified original records can supply historical candidates and no match grants approval.
rel=workflow>llmnav.selection.review
rel=workflow>llmnav.handoff.resume
stability=contract
*/

import { lstat, opendir } from "node:fs/promises";
import { throwIfAborted } from "./abort.js";
import { decisionId, readDecision } from "./decision-evidence.js";
import { evidencePath, readReceiptText, receiptDirectories } from "./evidence-files.js";
import { normalizeHandoffSteps } from "./handoff.js";
import { NavigationRefError, selectedId, validateRef } from "./navigation-ref.js";
import { RECALL_LIMITS } from "./policy.js";
import { reuseIntent } from "./reuse.js";
import { withProjectSnapshot } from "./search.js";
import { readPrevious } from "./selection.js";
import { validateVerificationRecord } from "./verification.js";
import { atomicWrite, compareText, sha256, stableJson } from "./util.js";

export const DEFAULT_RECALL_LIMIT = RECALL_LIMITS.default;
export const validRecallLimit = limit => Number.isSafeInteger(limit) && limit >= RECALL_LIMITS.minimum && limit <= RECALL_LIMITS.maximum;

const kinds = ["handoff", "reuse", "plan", "selection"];
const catalogLimit = 16384;
const indexFile = ".llmnav/local/recall-index.json";

function requireRecord(valid) {
  if (!valid) throw new NavigationRefError("unknown");
}

async function inventory(root, limit, signal) {
  const keys = [];
  let visited = 0;
  for (const kind of kinds) {
    const { absolute } = await evidencePath(root, receiptDirectories[kind]);
    let directory;
    try { directory = await opendir(absolute); }
    catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for await (const entry of directory) {
      throwIfAborted(signal);
      if (++visited > limit) return { keys: keys.sort(), truncated: true };
      if (entry.isFile() && /^[a-f0-9]{64}\.json$/u.test(entry.name)) {
        keys.push(kind + ":" + entry.name.slice(0, 64));
      }
    }
  }
  return { keys: keys.sort(), truncated: false };
}

// Keep the receipt graph shallow. A handoff may link reports, but never another handoff.
function reader(root, repo, limit, options) {
  const records = new Map();
  let exhausted = false;
  function local(input) {
    const ref = validateRef(input);
    requireRecord(ref.repo === repo);
    return ref;
  }
  async function read(kind, receipt) {
    const key = kind + ":" + decisionId(receipt);
    if (!records.has(key)) {
      if (records.size >= limit) {
        exhausted = true;
        throw new RangeError("Receipt scan limit reached.");
      }
      records.set(key, inspect(kind, receipt));
    }
    return records.get(key);
  }
  async function inspect(kind, receipt) {
    throwIfAborted(options.signal);
    const { absolute } = await evidencePath(root, receiptDirectories[kind] + "/" + receipt + ".json");
    requireRecord((await lstat(absolute)).isFile());
    if (kind === "selection") {
      const selected = await readPrevious(root, receipt, options);
      return { refs: [local(selected.ref)], summary: "saved-selection" };
    }
    const row = await readDecision(root, { kind, receipt }, options);
    if (kind === "verification") {
      validateVerificationRecord(row);
      return row.snapshot.context;
    }
    if (kind === "handoff") {
      requireRecord(row.repo === repo);
      const steps = normalizeHandoffSteps(row.steps);
      const refs = [];
      for (const step of steps) {
        if (step.report) refs.push(...(await read("reuse", step.report)).refs);
        else if (step.selection) {
          const selected = await read("selection", step.selection);
          const context = await read("verification", step.verification);
          const ref = local(step.ref);
          requireRecord(selected.refs[0].id === ref.id && context.selection === step.selection && context.targetView === ref.view);
          refs.push(ref, selected.refs[0]);
        }
      }
      return { refs, summary: "steps=" + steps.length };
    }

    const [provider] = (await read("selection", row.selection)).refs;
    if (kind === "plan") {
      const plan = reuseIntent(row);
      requireRecord(stableJson(provider) === stableJson(local(row.before.provider.ref)));
      const target = row.before.target === null ? { repo, id: plan.targetId, view: null } : local(row.before.target.ref);
      requireRecord(target.id === plan.targetId);
      return { refs: [provider, target], selection: row.selection, reason: plan.reason, eligibility: plan.eligibility, summary: plan.decision };
    }

    const target = local(row.after.target.ref);
    requireRecord(row.advisory === true && stableJson(provider) === stableJson(local(row.selectedRef)));
    const refs = [provider, target];
    if (row.after.provider) {
      const updated = local(row.after.provider.ref);
      requireRecord(updated.id === provider.id);
      refs.push(updated);
    }
    if (row.plan !== null) {
      const plan = await read("plan", row.plan);
      requireRecord(plan.selection === row.selection && plan.refs[1].id === target.id && plan.summary === row.decision);
    } else requireRecord(row.status === "historical");
    if (row.test.id !== null) {
      const context = await read("verification", row.test.id);
      requireRecord(context.reusePlan === row.plan);
    }
    return { refs, selection: row.selection, plan: row.plan, summary: row.plan === null ? "historical-review" : "planned-review" };
  }
  return { read, count: () => records.size, exhausted: () => exhausted };
}

async function loadIndex(root, fingerprint, keys, ids, options) {
  try {
    const { absolute } = await evidencePath(root, indexFile);
    if (!(await lstat(absolute)).isFile()) return null;
    const { data, digest } = JSON.parse(await readReceiptText(root, indexFile, options));
    if (![1, 2].includes(data.version) || data.fingerprint !== fingerprint || digest !== sha256(stableJson(data))) return null;
    const matches = [];
    for (const id of ids) {
      const group = data.byId[id] ?? [];
      if (!Array.isArray(group) || group.length > keys.length) return null;
      if (data.version === 2) {
        for (const position of group) {
          if (!Number.isSafeInteger(position) || position < 0 || position >= keys.length) return null;
          matches.push(keys[position]);
        }
      } else matches.push(...group);
    }
    const available = new Set(keys);
    return matches.every(key => available.has(key)) ? [...new Set(matches)] : null;
  } catch {
    throwIfAborted(options.signal);
    return null;
  }
}

export function validateRecallOptions(options) {
  const { kind, limit = DEFAULT_RECALL_LIMIT, top = 3, rebuildIndex = false, cursor, paged = cursor !== undefined } = options;
  if (kind !== undefined && !kinds.includes(kind)) throw new TypeError("Expected handoff, reuse, plan or selection.");
  if (!validRecallLimit(limit)) throw new TypeError("Use --limit with an integer from 1 to 1024.");
  if (!Number.isSafeInteger(top) || top < 1 || top > 100) throw new TypeError("Use --top with an integer from 1 to 100.");
  if (typeof rebuildIndex !== "boolean" || typeof paged !== "boolean") throw new TypeError("Expected boolean rebuildIndex and paged options.");
  if (cursor !== undefined && (!paged || rebuildIndex || typeof cursor !== "string" ||
    !/^[1-9][0-9]{0,4}\.[a-f0-9]{64}$/u.test(cursor))) {
    throw new TypeError("Use the previous nextCursor as --cursor without --rebuild-index.");
  }
  return { kind, limit, top, rebuildIndex, cursor, paged, signal: options.signal };
}

export async function recallRecords(root, input, options = {}) {
  const ref = validateRef(input);
  const { kind, limit, top, rebuildIndex, cursor, paged, signal } = validateRecallOptions(options);
  return withProjectSnapshot(root, options, async snapshot => {
    if (ref.repo !== snapshot.index.repositoryId) throw new NavigationRefError("invalid");
    selectedId(snapshot, ref);
    const page = paged ? { cursor, top, view: ref.view } : null;
    const { entries, ...stats } = await scanRecords(root, ref.repo, [ref.id], kind ? [kind] : kinds,
      { limit, rebuildIndex, signal, page });
    const candidates = [];
    for (const { type, receipt, record } of entries) {
      const views = new Set(record.refs.filter(item => item.id === ref.id).map(item => item.view));
      if (!views.size) continue;
      const view = views.has(ref.view) ? ref.view : [...views].sort()[0];
      candidates.push({ kind: type, receipt, view, sameView: view === ref.view, summary: record.summary });
    }
    if (!paged) candidates.sort((a, b) => Number(b.sameView) - Number(a.sameView) ||
      kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || compareText(a.receipt, b.receipt));
    return { ref, advisory: true, ...stats, total: candidates.length, candidates: candidates.slice(0, top) };
  });
}

const fingerprintOf = (repo, keys) => sha256(stableJson([repo, keys]));

async function checkInventory(root, repo, fingerprint, signal) {
  const current = await inventory(root, catalogLimit, signal);
  if (current.truncated || fingerprintOf(repo, current.keys) !== fingerprint) {
    throw new Error("Receipt list changed during lookup. Restart without a cursor.");
  }
}

async function saveIndex(root, data, signal) {
  const text = stableJson({ data, digest: sha256(stableJson(data)) });
  if (Buffer.byteLength(text) > 1024 * 1024) throw new RangeError("Recall index exceeds 1 MiB.");
  const { absolute } = await evidencePath(root, indexFile);
  await atomicWrite(root, absolute, text, { signal });
}

// Positions are valid only for the exact sorted inventory bound to this index.
async function rebuildCatalog(root, repo, keys, fingerprint, signal) {
  const byId = Object.create(null);
  const records = reader(root, repo, catalogLimit * 2, { signal });
  for (const [position, key] of keys.entries()) {
    throwIfAborted(signal);
    const [kind, receipt] = key.split(":");
    let record;
    try { record = await records.read(kind, receipt); }
    catch (error) {
      throwIfAborted(signal);
      if (!(error instanceof NavigationRefError || error instanceof TypeError || error.code === "ENOENT")) throw error;
      throw new Error("Cannot rebuild the recall index. Check " + kind + " " + receipt +
        " and its dependencies. The previous index was not replaced.", { cause: error });
    }
    for (const id of new Set(record.refs.map(item => item.id))) (byId[id] ??= []).push(position);
  }
  await checkInventory(root, repo, fingerprint, signal);
  await saveIndex(root, { version: 2, fingerprint, byId }, signal);
  return byId;
}

function pagePosition(page, fingerprint, ids, types, indexed) {
  const scope = sha256(stableJson([fingerprint, ids, types, page.view, indexed]));
  const encode = offset => offset + "." + sha256(scope + ":" + offset);
  const start = page.cursor ? Number(page.cursor.split(".")[0]) : 0;
  if (page.cursor && page.cursor !== encode(start)) {
    throw new TypeError("Receipt inventory, selection or lookup mode changed. Restart without a cursor.");
  }
  return { start, encode };
}

async function scanRecords(root, repo, ids, types, { limit, rebuildIndex, signal, page, indexedOnly }) {
  const large = page || indexedOnly;
  const { keys, truncated } = await inventory(root, large ? catalogLimit : limit, signal);
  if (page && truncated) throw new RangeError("Paged recall supports up to 16384 directory entries.");
  const fingerprint = fingerprintOf(repo, keys);
  let indexed = truncated || rebuildIndex ? null : await loadIndex(root, fingerprint, keys, ids, { signal });
  if (indexedOnly && !indexed) return scanRecords(root, repo, ids, types, { limit, rebuildIndex, signal });
  if (page && rebuildIndex) {
    const byId = await rebuildCatalog(root, repo, keys, fingerprint, signal);
    indexed = (byId[ids[0]] ?? []).map(position => keys[position]);
  }
  const records = reader(root, repo, limit, { signal });
  const byId = Object.create(null);
  const entries = [];
  const build = rebuildIndex && !page;
  const candidates = indexed ?? keys;
  const paging = page && pagePosition(page, fingerprint, ids, types, indexed);
  let skipped = 0;
  let position = paging?.start ?? 0;
  for (; position < candidates.length; position++) {
    const key = candidates[position];
    const [type, receipt] = key.split(":");
    if (!build && !types.includes(type)) continue;
    if (page && entries.length === page.top) break;
    let record;
    try { record = await records.read(type, receipt); }
    catch (error) {
      throwIfAborted(signal);
      if (error.code && error.code !== "ENOENT") throw error;
      if (page && records.exhausted()) {
        if (position === paging.start) throw new RangeError("Increase --limit to read this receipt and its dependencies.");
        break;
      }
      skipped++;
      continue;
    }
    if (build) {
      for (const id of new Set(record.refs.map(item => item.id))) (byId[id] ??= []).push(key);
    }
    if (types.includes(type) && (!page || record.refs.some(ref => ref.id === ids[0]))) entries.push({ type, receipt, record });
  }
  throwIfAborted(signal);
  if (large) await checkInventory(root, repo, fingerprint, signal);
  const nextCursor = page && position < candidates.length ? paging.encode(position) : null;
  const limitReached = truncated || records.exhausted();
  const incomplete = limitReached || skipped > 0 || nextCursor !== null;
  let index = indexed ? "used" : "scan";
  if (build && !incomplete) {
    await saveIndex(root, { version: 1, fingerprint, byId }, signal);
    index = "rebuilt";
  }
  if (page && rebuildIndex) index = "rebuilt";
  return { entries, index, incomplete, limitReached, skipped, scanned: records.count(), ...(page && { nextCursor }) };
}

export async function reuseHistory(root, repo, targetId, matches, { limit, signal, indexed }) {
  const { entries, incomplete, index, scanned, limitReached, skipped } = await scanRecords(root, repo, [targetId, ...matches],
    ["selection", "plan", "reuse"], { limit, rebuildIndex: false, signal, indexedOnly: indexed });
  const history = new Map();
  for (const { type, receipt, record } of entries) {
    const [provider, target] = record.refs;
    if (type === "selection" ? !matches.includes(provider.id) : target.id !== targetId) continue;
    if (type === "reuse" && record.plan) continue; // The verified plan already supplies its reason.
    const items = history.get(provider.id) ?? [];
    const source = { kind: type, receipt, provider, selection: record.selection ?? receipt };
    if (type === "plan") Object.assign(source, {
      decision: record.summary, eligibility: record.eligibility, reason: record.reason,
    });
    items.push(source);
    history.set(provider.id, items);
  }
  return { history, incomplete, stats: { mode: index, limit, scanned, limitReached, skipped } };
}
