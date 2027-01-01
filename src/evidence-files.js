/* llmnav/1 module
id=llmnav.evidence.files
role=Hash explicitly selected repository files for local provenance without retaining their contents.
owns=local receipt version checks|decision receipt paths|evidence path containment|bounded byte fingerprints|file handle lifetime
excludes=semantic card validation|secret content storage
search=local evidence file hashing|repository fingerprints
invariant=Evidence paths remain inside the repository and open handles close after errors or cancellation.
stability=architecture
*/

import path from "node:path";
import { lstat, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { throwIfAborted } from "./abort.js";
import { NavigationRefError } from "./navigation-ref.js";
import { assertNoSymlinkTraversal, atomicWrite, sha256, stableStringify } from "./util.js";

const local = ".llmnav/local";
export const receiptDirectories = Object.freeze({
  verification: local + "/verifications",
  selection: local + "/selections",
  plan: local + "/reuse/plans",
  reuse: local + "/reuse/reports",
  handoff: local + "/handoffs",
  exception: local + "/exceptions",
  merge: local + "/merges/resolution",
  branch: local + "/merges/branch",
  base: local + "/merges/base",
  combination: local + "/combinations/results",
  inputs: local + "/combinations/inputs",
});

export const failureScenarioDirectory = scenario => local + "/reuse/failures/" + scenario;
export const failureDirectory = (scenario, view) => failureScenarioDirectory(scenario) + "/" + view;
export const revocationPath = receipt => receiptDirectories.exception + "/revoked/" + receipt + ".json";

export async function evidencePath(root, file) {
  if (typeof file !== "string" || !file || /[\x00-\x1f]/u.test(file) || file.includes("\\") || path.isAbsolute(file) || /^[A-Za-z]:/u.test(file) || file.split("/").includes("..")) throw new TypeError("Evidence requires a safe repository-relative file path.");
  const absolute = path.resolve(root, file);
  const relative = path.relative(path.resolve(root), absolute);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) throw new TypeError("Evidence path must stay inside the repository.");
  await assertNoSymlinkTraversal(root, absolute, file);
  return { absolute, relative: relative.split(path.sep).join("/") };
}

async function readEvidenceFile(root, file, options, read) {
  throwIfAborted(options.signal);
  const { absolute } = await evidencePath(root, file);
  if (options.requireRegularFile && !(await lstat(absolute)).isFile()) throw new NavigationRefError("unknown");
  let handle;
  try { handle = await open(absolute, "r"); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    throwIfAborted(options.signal);
    return null;
  }
  let result;
  try {
    result = await read(handle);
  } catch (cause) {
    try { await handle.close(); }
    catch (closeError) {
      throw new AggregateError([cause, closeError], "Evidence read and file closure both failed.", { cause });
    }
    throw cause;
  }
  await handle.close();
  throwIfAborted(options.signal);
  return result;
}

export async function fingerprintFile(root, file, options = {}) {
  return readEvidenceFile(root, file, options, async handle => {
    const before = await handle.stat();
    if (!before.isFile()) throw new TypeError("Evidence inputs must be regular files.");
    const hash = createHash("sha256"), chunk = Buffer.alloc(64 * 1024);
    let total = 0;
    for (;;) {
      throwIfAborted(options.signal);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > 64 * 1024 * 1024) throw new RangeError("Evidence file exceeds 64 MiB.");
      hash.update(chunk.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new Error(`Evidence input changed while hashing: ${file}`);
    throwIfAborted(options.signal);
    return hash.digest("hex");
  });
}

export const localRecordPath = (directory, receipt) => directory + "/" + receipt + ".json";

export async function readLocalRecordText(root, directory, receipt, options, label) {
  const text = await readReceiptText(root, localRecordPath(directory, receipt), options, label);
  return text && sha256(text) === receipt ? text : null;
}

export function supportsReceipt(record) {
  return record?.schemaVersion === 1;
}

// Validate the stored bytes before interpreting any links in the record.
export async function readVersionedRecord(root, directory, receipt, options, label) {
  const text = await readLocalRecordText(root, directory, receipt, options, label);
  if (text === null) throw new NavigationRefError("unknown");
  let record;
  try { record = JSON.parse(text); }
  catch { throw new NavigationRefError("unknown"); }
  if (!supportsReceipt(record)) throw new NavigationRefError("unknown");
  return record;
}

export async function saveLocalRecord(root, directory, record, options, label, recordLabel = label + " record") {
  const text = stableStringify(record);
  if (Buffer.byteLength(text) > 1024 * 1024) throw new RangeError(recordLabel + " exceeds 1 MiB.");
  const receipt = sha256(text);
  const file = localRecordPath(directory, receipt);
  const { absolute } = await evidencePath(root, file);
  const prior = await readReceiptText(root, file, options, label);
  if (prior === null) await atomicWrite(root, absolute, text, { ...options, expectedContent: null });
  else if (prior !== text) throw new NavigationRefError("unknown");
  return { receipt, record };
}

export async function readReceiptText(root, file, options, label = "Verification") {
  return readEvidenceFile(root, file, options, async handle => {
    const chunks = []; let size = 0;
    for (;;) {
      throwIfAborted(options.signal);
      const chunk = Buffer.alloc(16 * 1024);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > 1024 * 1024) throw new RangeError(label + " receipt exceeds 1 MiB.");
      chunks.push(chunk.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks).toString("utf8");
  });
}
