/* llmnav/1 module
id=llmnav.combination.review
role=Check a jointly tested consumer and provider combination against live host-bound repositories.
owns=repository allowlist|sorted contract evidence|joint verification applicability
excludes=network synchronization|provider writes|automatic approval from graph names
search=cross repository verification|jointly tested library versions|consumer provider combination
invariant=Only a complete current combination and its own passing verification can support reuse.
rel=workflow>llmnav.evidence.verification
rel=workflow>llmnav.search.reference
rel=workflow>llmnav.graph.generate
stability=contract
*/

import path from "node:path";
import { lstat, realpath } from "node:fs/promises";
import { throwIfAborted } from "./abort.js";
import { evidencePath, readReceiptText, saveLocalRecord } from "./evidence-files.js";
import { checkLiveSources, selectedId, validateRef } from "./navigation-ref.js";
import { readCombinationSnapshot } from "./search.js";
import { describe } from "./selection.js";
import { compareText, sha256, stableJson } from "./util.js";
import { captureVerificationSnapshot, getVerification } from "./verification.js";

const directory = ".llmnav/local/combinations/";
const digest = value => sha256(stableJson(value));

export function combinationId(id) {
  if (typeof id !== "string" || !/^[0-9a-f]{64}$/u.test(id)) throw new TypeError("Expected a combination or verification receipt ID.");
  return id;
}

function members(input) {
  if (input?.completeInputs !== true || !Array.isArray(input.members) || input.members.length < 2 || input.members.length > 8 ||
    Object.keys(input).some(key => !["members", "completeInputs"].includes(key))) {
    throw new TypeError("Declare complete inputs for one consumer and one to seven providers.");
  }
  const rows = input.members.map(item => {
    const ref = validateRef(item.ref);
    const { role, files = [] } = item;
    if (Object.keys(item).some(key => !["role", "ref", "files"].includes(key)) || !["consumer", "provider"].includes(role) ||
      !Array.isArray(files) || files.length > 128 || files.some(file => typeof file !== "string" || !file)) {
      throw new TypeError("Expected a role, local ref and up to 128 files per member.");
    }
    return { role, ref, files: [...files] };
  });
  if (rows.filter(row => row.role === "consumer").length !== 1 || new Set(rows.map(row => row.ref.repo)).size !== rows.length) {
    throw new TypeError("Expected distinct repositories and exactly one consumer.");
  }
  return rows.sort((a, b) => compareText(a.ref.repo, b.ref.repo));
}

export async function bindings(root, rows, list) {
  if (!Array.isArray(list) || !list.length || list.length > 128) throw new TypeError("Host repository bindings are required.");
  const byName = new Map(), identities = new Set(), roots = new Set();
  for (const item of list) {
    if (typeof item?.repo !== "string" || !/^[a-z][a-z0-9-]{0,63}$/u.test(item.repo) || byName.has(item.repo) ||
      typeof item.identity !== "string" || !item.identity || item.identity.trim() !== item.identity || identities.has(item.identity) ||
      typeof item.root !== "string" || !path.isAbsolute(item.root)) throw new TypeError("Ambiguous or invalid host repository binding.");
    byName.set(item.repo, { ...item });
    identities.add(item.identity);
  }
  const local = await realpath(root);
  const result = new Map();
  for (const { ref, role } of rows) {
    const binding = byName.get(ref.repo);
    if (!binding) throw new TypeError("Repository is not bound by the host.");
    const location = await realpath(binding.root);
    if (roots.has(location) || (role === "consumer") !== (location === local)) throw new TypeError("Repository root mismatch.");
    roots.add(location);
    result.set(ref.repo, { location, identity: digest([binding.identity, location]) });
  }
  return result;
}

export async function requireIdle(root) {
  for (const name of ["generation.lock", "generation-transaction.json"]) {
    const { absolute } = await evidencePath(root, ".llmnav/" + name);
    try { await lstat(absolute); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    throw new Error("Repository generation is in progress or recovery is required.");
  }
}

async function observe(root, rows, options) {
  const allowed = await bindings(root, rows, options.repositories);
  const observed = [];
  for (const { ref, role, files } of rows) {
    throwIfAborted(options.signal);
    const { location, identity } = allowed.get(ref.repo);
    await requireIdle(location);
    const snapshot = await readCombinationSnapshot(location, options);
    if (snapshot.index.repositoryId !== ref.repo) throw new TypeError("Bound repository ID mismatch.");
    const selection = describe(snapshot, selectedId(snapshot, ref));
    await checkLiveSources(location, snapshot, options);
    const card = snapshot.cardsById.get(ref.id);
    const inputs = await captureVerificationSnapshot(location, [selection.path, ...files], { signal: options.signal, completeInputs: true });
    if (Object.keys(inputs.sourceHashes).length > 128) throw new RangeError("Each repository may declare at most 128 inputs including the selected source.");
    await requireIdle(location);
    observed.push({ ref, role, identity, contract: digest([selection.contract, card.location.signature, card.hashes]),
      sourceHashes: inputs.sourceHashes });
  }
  return { schemaVersion: 1, members: observed };
}

const consumer = record => record.members.find(item => item.role === "consumer");

export async function captureCombination(root, input, options = {}) {
  const rows = members(input);
  const record = await observe(root, rows, options);
  const snapshot = await captureVerificationSnapshot(root, Object.keys(consumer(record).sourceHashes),
    { completeInputs: true, signal: options.signal });
  if (stableJson(snapshot.sourceHashes) !== stableJson(consumer(record).sourceHashes) ||
    stableJson(await observe(root, rows, options)) !== stableJson(record)) throw new Error("Combination changed during capture.");
  const { receipt: combination } = await saveLocalRecord(root, directory + "inputs", record, options, "Combination");
  return { combination, snapshot: { ...snapshot, context: { combination } } };
}

async function read(root, kind, id, options) {
  const text = await readReceiptText(root, directory + kind + "/" + combinationId(id) + ".json", options, "Combination");
  if (!text || sha256(text) !== id) throw new Error("Missing or modified combination evidence.");
  const record = JSON.parse(text);
  if (record?.schemaVersion !== 1) throw new Error("Unsupported combination record.");
  return record;
}

async function verify(root, combination, verification, options) {
  const record = await read(root, "inputs", combination, options);
  const rows = members({ completeInputs: true, members: record.members.map(({ role, ref, sourceHashes }) =>
    ({ role, ref, files: Object.keys(sourceHashes) })) });
  const expected = stableJson(record);
  if (stableJson(await observe(root, rows, options)) !== expected) return null;
  const test = await getVerification(root, verification, { signal: options.signal,
    context: { combination }, details: true, metadataBudget: 64000 });
  if (test.applicability !== "matches" || test.outcome !== "passed" || !test.receipt ||
    stableJson(test.receipt.snapshot.sourceHashes) !== stableJson(consumer(record).sourceHashes)) return null;
  if (stableJson(await observe(root, rows, options)) !== expected) return null;
  return record.members.map(({ role, ref }) => ({ role, ref }));
}

export async function recordCombination(root, input, options = {}) {
  if (Object.keys(input).some(key => !["combination", "verification"].includes(key))) throw new TypeError("Unexpected combination result fields.");
  const combination = combinationId(input.combination);
  const verification = combinationId(input.verification);
  if (!await verify(root, combination, verification, options)) throw new TypeError("Expected matching joint inputs and a passing verification.");
  return saveLocalRecord(root, directory + "results", { schemaVersion: 1, combination, verification,
    provenance: "caller-reported" }, options, "Combination");
}

export async function reviewCombination(root, id, options = {}) {
  const receipt = combinationId(id);
  const unknown = { schemaVersion: 1, receipt, advisory: true, status: "unknown", applicable: false, members: [] };
  try {
    const result = await read(root, "results", receipt, options);
    if (result.provenance !== "caller-reported") return unknown;
    const current = await verify(root, result.combination, combinationId(result.verification), options);
    return current ? { schemaVersion: 1, receipt, advisory: true, status: "matches", applicable: true,
      combination: result.combination, verification: result.verification, provenance: result.provenance, members: current } : unknown;
  } catch {
    throwIfAborted(options.signal);
    return unknown;
  }
}
