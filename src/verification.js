/* llmnav/1 module
id=llmnav.evidence.verification
role=Store caller-reported validation receipts and compare their declared inputs with current files.
owns=verification snapshots|content-addressed receipts|source applicability|evidence links
excludes=test execution|function coverage claims|semantic card validation
search=verification receipts|test evidence source versions|stale validation records
invariant=Execution outcomes and current applicability remain separate and incomplete input coverage yields unknown applicability.
rel=workflow>llmnav.evidence.files
stability=contract
*/

import path from "node:path";
import { mkdir } from "node:fs/promises";
import { receiptDirectories, evidencePath, fingerprintFile, readReceiptText, supportsReceipt } from "./evidence-files.js";
import { atomicWrite, sha256, stableStringify } from "./util.js";
import { DEFAULT_IO_CONCURRENCY, mapWithConcurrency } from "./concurrency.js";

const DIRECTORY = receiptDirectories.verification;
const HASH = /^[a-f0-9]{64}$/u;
const environment = () => ({ node: process.version, platform: process.platform, arch: process.arch });
const now = options => new Date((options.now ?? Date.now)()).toISOString();

export async function captureVerificationSnapshot(root, paths, options = {}) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 1000 || paths.some(file => typeof file !== "string")) throw new TypeError("Snapshot paths require 1 to 1000 explicit files.");
  if (options.completeInputs !== undefined && typeof options.completeInputs !== "boolean") throw new TypeError("completeInputs must be a boolean.");
  const completeInputs = options.completeInputs === true;
  const snapshotContext = context(options.context ?? {});
  const normalized = await mapWithConcurrency([...paths], DEFAULT_IO_CONCURRENCY,
    async file => (await evidencePath(root, file)).relative, { signal: options.signal });
  const files = [...new Set(normalized)].sort();
  const hashes = await mapWithConcurrency(files, DEFAULT_IO_CONCURRENCY, file => fingerprintFile(root, file, options), { signal: options.signal });
  if (hashes.some(hash => hash === null)) throw new Error("Snapshot inputs must exist before verification.");
  return { schemaVersion: 1, capturedAt: now(options), scope: "explicit-files", completeInputs,
    sourceHashes: Object.fromEntries(files.map((file, i) => [file, hashes[i]])), environment: environment(), context: snapshotContext };
}

function verificationCommand(input) {
  if (Array.isArray(input) && input.length > 0 && input.length <= 100) {
    const command = [...input];
    if (command.every(value => typeof value === "string" && value.length > 0 && value.length <= 4000 && !/\x00/u.test(value))) return command;
  }
  throw new TypeError("Verification command must be a non-empty argv array.");
}

export async function recordVerification(root, input, options = {}) {
  validateSnapshot(input?.snapshot);
  const command = verificationCommand(input.command);
  if (!["passed", "failed", "unknown"].includes(input.outcome)) throw new TypeError("Verification outcome must be passed, failed or unknown.");
  const files = input.evidence ?? [];
  if (!Array.isArray(files) || files.length > 32 || files.some(file => typeof file !== "string")) throw new TypeError("Evidence must name at most 32 repository files.");
  // Pin this run before evidence I/O yields to callers reusing the request.
  const snapshot = structuredClone(input.snapshot);
  const outcome = input.outcome;
  const hashes = new Map();
  const entries = await mapWithConcurrency([...new Set(files)].sort(), DEFAULT_IO_CONCURRENCY, async file => {
    const { relative } = await evidencePath(root, file);
    // Aliases share the in-flight read. Keep receipt order independent of I/O completion.
    if (!hashes.has(relative)) hashes.set(relative, fingerprintFile(root, relative, options));
    const hash = await hashes.get(relative);
    if (!hash) throw new Error(`Verification evidence is missing: ${relative}`);
    return [relative, hash];
  }, { signal: options.signal });
  const evidence = [...new Map(entries)].map(([path, sha256]) => ({ path, sha256 }));
  const finishedAt = now(options);
  validateCompletion(snapshot, finishedAt);
  const receipt = { schemaVersion: 1, provenance: "caller-reported", snapshot, command, outcome,
    startedAt: snapshot.capturedAt, finishedAt, evidence,
    recordingSourceMatch: await sourceMatch(root, snapshot.sourceHashes, options) };
  const text = stableStringify(receipt), id = sha256(text), file = `${DIRECTORY}/${id}.json`;
  if (Buffer.byteLength(text) > 1024 * 1024) throw new RangeError("Verification receipt exceeds 1 MiB.");
  const { absolute } = await evidencePath(root, file);
  await mkdir(path.dirname(absolute), { recursive: true });
  await evidencePath(root, file);
  const existing = await readReceiptText(root, file, options);
  if (existing !== null && existing !== text) throw new Error("Existing verification receipt has been modified.");
  if (existing === null) await atomicWrite(root, absolute, text, options);
  return { id, path: file, receipt };
}

export async function getVerification(root, id, options = {}) {
  const budget = options.metadataBudget ?? 4000;
  if (!Number.isSafeInteger(budget) || budget < 512 || budget > 64000) throw new RangeError("Verification metadataBudget must be 512 to 64000 bytes.");
  const details = options.details;
  if (details !== undefined && typeof details !== "boolean") throw new TypeError("details must be a boolean.");
  const { receipt, ...result } = await inspectVerification(root, id, options);
  if (details && receipt) {
    const requiredBytes = Buffer.byteLength(JSON.stringify({ ...result, receipt }));
    if (requiredBytes <= budget) result.receipt = receipt;
    else { result.detailsOmitted = true; result.requiredBytes = requiredBytes; }
  }
  return result;
}

// Internal decisions need verified input coverage even when the public details exceed the output budget.
export async function inspectVerification(root, id, options, schedule = read => read()) {
  if (typeof id !== "string" || !HASH.test(id)) throw new TypeError("Verification ID must be a SHA-256 hash.");
  const requestedContext = options.context === undefined ? undefined : context(options.context ?? {});
  const text = await schedule(() => readReceiptText(root, `${DIRECTORY}/${id}.json`, options));
  if (text === null) return { schemaVersion: 1, id, status: "unknown", reason: "receipt-not-found", applicability: "unknown" };
  if (sha256(text) !== id) throw new Error("Verification receipt integrity mismatch.");
  const receipt = JSON.parse(text);
  validateVerificationRecord(receipt);
  const sources = await sourceMatch(root, receipt.snapshot.sourceHashes, options, schedule);
  const basicEnvironment = stableStringify(environment()) === stableStringify(receipt.snapshot.environment);
  const knownContext = !Object.keys(receipt.snapshot.context).length || requestedContext !== undefined;
  const environmentMatch = !basicEnvironment ? "stale" : !knownContext ? "unknown" : stableStringify(requestedContext ?? {}) === stableStringify(receipt.snapshot.context) ? "matches" : "stale";
  const evidenceMatch = await matchEvidence(root, receipt.evidence, options, schedule);
  const stale = sources === "stale" || environmentMatch === "stale" || evidenceMatch === "stale" || receipt.recordingSourceMatch === "stale";
  const result = { schemaVersion: 1, id, status: "available", outcome: receipt.outcome, provenance: receipt.provenance,
    startedAt: receipt.startedAt, finishedAt: receipt.finishedAt, scope: receipt.snapshot.scope, sourceCount: Object.keys(receipt.snapshot.sourceHashes).length,
    sourceMatch: sources, environmentMatch, evidenceMatch,
    applicability: stale ? "stale" : receipt.snapshot.completeInputs && environmentMatch === "matches" && evidenceMatch === "matches" ? "matches" : "unknown" };
  return { ...result, receipt };
}

async function matchEvidence(root, evidence, options, schedule) {
  if (!evidence.length) return "unknown";
  const hashes = Object.create(null);
  for (const item of evidence) {
    if (Object.hasOwn(hashes, item.path) && hashes[item.path] !== item.sha256) return "stale";
    hashes[item.path] = item.sha256;
  }
  return sourceMatch(root, hashes, options, schedule);
}

async function sourceMatch(root, hashes, options, schedule = read => read()) {
  const files = Object.keys(hashes);
  const current = await mapWithConcurrency(files, DEFAULT_IO_CONCURRENCY, file => schedule(() => fingerprintFile(root, file, options)), { signal: options.signal });
  return files.every((file, i) => current[i] === hashes[file]) ? "matches" : "stale";
}
function validateCompletion(snapshot, finishedAt) {
  if (Date.parse(finishedAt) < Date.parse(snapshot.capturedAt)) throw new TypeError("Verification completion precedes its snapshot.");
}

export function validateVerificationRecord(receipt) {
  validateSnapshot(receipt.snapshot);
  verificationCommand(receipt.command);
  if (!supportsReceipt(receipt) || receipt.provenance !== "caller-reported" || !["passed", "failed", "unknown"].includes(receipt.outcome) || receipt.startedAt !== receipt.snapshot.capturedAt || typeof receipt.finishedAt !== "string" || receipt.finishedAt.length > 32 || !Number.isFinite(Date.parse(receipt.finishedAt)) || !["matches", "stale"].includes(receipt.recordingSourceMatch) || !Array.isArray(receipt.evidence) || receipt.evidence.length > 32 || receipt.evidence.some(item => typeof item.path !== "string" || !HASH.test(item.sha256))) throw new TypeError("Invalid verification receipt.");
  validateCompletion(receipt.snapshot, receipt.finishedAt);
}

function validateSnapshot(snapshot) {
  if (!supportsReceipt(snapshot) || snapshot.scope !== "explicit-files" || typeof snapshot.completeInputs !== "boolean" || typeof snapshot.capturedAt !== "string" || snapshot.capturedAt.length > 32 || !Number.isFinite(Date.parse(snapshot.capturedAt)) || !snapshot.sourceHashes || Array.isArray(snapshot.sourceHashes) || Object.keys(snapshot.sourceHashes).length < 1 || Object.keys(snapshot.sourceHashes).length > 1000 || Object.values(snapshot.sourceHashes).some(hash => typeof hash !== "string" || !HASH.test(hash))) throw new TypeError("Invalid verification snapshot.");
  context(snapshot.environment);
  context(snapshot.context);
}
function context(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 32 || Object.entries(value).some(([key, item]) => !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/u.test(key) || typeof item !== "string" || item.length > 4000)) throw new TypeError("Verification context requires at most 32 short string fields.");
  return { ...value };
}
export async function readVerificationManifest(root, file, options = {}) {
  const text = await readReceiptText(root, file, options);
  if (text === null) throw new Error("Verification manifest is missing.");
  return JSON.parse(text);
}
