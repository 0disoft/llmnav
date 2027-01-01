import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs, { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { captureVerificationSnapshot, recordVerification, getVerification } from "../src/verification.js";
import { sha256, stableStringify } from "../src/util.js";
import { executeAgentOperation } from "../src/agent-protocol.js";

async function fixture(context) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-verification-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "source.ts"), "one\n");
  await writeFile(path.join(root, "test.log"), "PASS\n");
  return root;
}
test("verification separates caller-reported outcomes from source, context and evidence applicability", async context => {
  const root = await fixture(context);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"], { completeInputs: true, context: { toolchain: "test-1" } });
  const { id } = await recordVerification(root, { snapshot, command: ["node", "--test"], outcome: "passed", evidence: ["test.log"] });
  const unknown = await getVerification(root, id);
  assert.equal(unknown.outcome, "passed");
  assert.equal(unknown.sourceMatch, "matches");
  assert.equal(unknown.applicability, "unknown");
  const options = { context: { toolchain: "test-1" }, details: true };
  const applicable = await getVerification(root, id, options);
  assert.equal(applicable.applicability, "matches");
  assert.equal(applicable.receipt.provenance, "caller-reported");
  assert.equal((await getVerification(root, id, { context: { toolchain: "test-2" } })).applicability, "stale");
  await writeFile(path.join(root, "source.ts"), "two\n");
  assert.equal((await getVerification(root, id, options)).applicability, "stale");
  await writeFile(path.join(root, "source.ts"), "one\n");
  await rm(path.join(root, "test.log"));
  assert.equal((await getVerification(root, id, options)).evidenceMatch, "stale");
});
test("missing argv slots cannot create or validate a passing receipt", async t => {
  const root = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"], { completeInputs: true });
  const input = { snapshot, outcome: "passed", evidence: ["test.log"] };
  const command = Array(2);
  command[0] = "node";
  await assert.rejects(recordVerification(root, { ...input, command }), /non-empty argv/u);
  const valid = await recordVerification(root, { ...input, command: ["node", "--test"] });
  assert.equal((await getVerification(root, valid.id)).applicability, "matches");
  const legacy = stableStringify({ ...valid.receipt, command: ["node", null] });
  const id = sha256(legacy);
  await writeFile(path.join(root, path.dirname(valid.path), id + ".json"), legacy);
  await assert.rejects(getVerification(root, id), /non-empty argv/u);
});

test("concurrent lookups keep their original context and detail choice when sharing options", async t => {
  const root = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"], { completeInputs: true, context: { env: "prod" } });
  const { id } = await recordVerification(root, { snapshot, command: ["test"], outcome: "passed", evidence: ["test.log"] });
  const options = { context: { env: "test" }, details: false };
  const summary = getVerification(root, id, options);
  options.context.env = "prod";
  options.details = true;
  const detailed = getVerification(root, id, options);
  delete options.context;
  delete options.details;
  const unspecified = getVerification(root, id, options);
  options.context = { env: "prod" };
  options.details = true;
  const [first, second, third] = await Promise.all([summary, detailed, unspecified]);
  assert.equal(first.applicability, "stale");
  assert.equal(first.receipt, undefined);
  assert.equal(second.applicability, "matches");
  assert.deepEqual(second.receipt.snapshot, snapshot);
  assert.equal(third.applicability, "unknown");
  assert.equal(third.receipt, undefined);
});

test("snapshot preflight overlaps path checks within the I/O bound and keeps sorted unique inputs", async t => {
  const root = await fixture(t);
  const files = Array.from({ length: 24 }, (_, i) => i + ".ts");
  for (const file of files) await writeFile(path.join(root, file), file);
  const seen = new Set();
  const inspect = fs.lstat;
  let active = 0, peak = 0;
  const mock = t.mock.method(fs, "lstat", async (file, ...args) => {
    if (seen.has(file)) return inspect(file, ...args);
    seen.add(file);
    peak = Math.max(peak, ++active);
    try { return await inspect(file, ...args); }
    finally { active--; }
  });
  syncBuiltinESMExports();
  try {
    const snapshot = await captureVerificationSnapshot(root, [...files, "./0.ts"]);
    assert.ok(peak > 1 && peak <= 8, "concurrent first path checks: " + peak);
    assert.deepEqual(Object.keys(snapshot.sourceHashes), [...files].sort());
    for (const file of files) assert.equal(snapshot.sourceHashes[file], sha256(file));
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test("snapshot scope stays bound to the original files, completeness and context during path checks", async t => {
  const root = await fixture(t);
  const paths = ["source.ts", "config.json"];
  await writeFile(path.join(root, "config.json"), "{}");
  const options = { completeInputs: false, context: { env: "test" } };
  const pending = captureVerificationSnapshot(root, paths, options);
  paths.pop();
  options.completeInputs = true;
  options.context.env = "prod";
  const snapshot = await pending;
  assert.deepEqual(Object.keys(snapshot.sourceHashes), ["config.json", "source.ts"]);
  assert.equal(snapshot.completeInputs, false);
  assert.deepEqual(snapshot.context, { env: "test" });
  const { id } = await recordVerification(root, { snapshot, command: ["test"], outcome: "passed", evidence: ["test.log"] });
  const initial = await getVerification(root, id, { context: { env: "test" } });
  assert.equal(initial.applicability, "unknown");
  await writeFile(path.join(root, "config.json"), '{"changed":true}');
  assert.equal((await getVerification(root, id, options)).sourceMatch, "stale");
});

test("incomplete scope and inputs changed during validation never become current proof", async context => {
  const root = await fixture(context);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"]);
  const input = { snapshot, command: ["tool", "arg".repeat(400)], outcome: "passed", evidence: ["test.log"] };
  const first = await recordVerification(root, input);
  assert.equal((await getVerification(root, first.id)).applicability, "unknown");
  const bounded = await getVerification(root, first.id, { details: true, metadataBudget: 512 });
  assert.equal(bounded.detailsOmitted, true);
  assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= 512);
  await writeFile(path.join(root, "source.ts"), "changed during test\n");
  const changed = await recordVerification(root, input);
  await writeFile(path.join(root, "source.ts"), "one\n");
  assert.equal((await getVerification(root, changed.id)).applicability, "stale");
  const wire = await executeAgentOperation(root, "llmnav_verification", { id: first.id });
  assert.equal(wire.data.outcome, "passed");
  assert.equal(wire.data.receipt, undefined);
});
test("reusing a request during evidence I/O cannot replace a failed run with a passing one", async t => {
  const root = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"], { completeInputs: true });
  const input = { snapshot: structuredClone(snapshot), command: ["test"], outcome: "failed", evidence: ["test.log"] };
  const pending = recordVerification(root, input);
  input.command[0] = "other";
  input.outcome = "passed";
  input.snapshot.sourceHashes["source.ts"] = "0".repeat(64);
  input.evidence.length = 0;
  const { id, receipt } = await pending;
  assert.deepEqual(receipt.snapshot, snapshot);
  assert.deepEqual(receipt.command, ["test"]);
  assert.equal(receipt.outcome, "failed");
  assert.equal(receipt.recordingSourceMatch, "matches");
  const stored = await getVerification(root, id, { details: true });
  assert.equal(stored.applicability, "matches");
  assert.deepEqual(stored.receipt, receipt);
});

test("parallel immutable receipts retain all results, detect tampering and reject unsafe inputs", async context => {
  const root = await fixture(context);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"]);
  const records = await Promise.all(["passed", "failed", "unknown"].map(outcome => recordVerification(root, { snapshot, command: ["test"], outcome })));
  assert.equal(new Set(records.map(item => item.id)).size, 3);
  for (const record of records) assert.equal((await getVerification(root, record.id)).outcome, record.receipt.outcome);
  const record = records[0];
  const file = path.join(root, record.path);
  await writeFile(file, `${await readFile(file, "utf8")} `);
  await assert.rejects(getVerification(root, record.id), /integrity/u);
  await assert.rejects(captureVerificationSnapshot(root, ["../outside"]), /relative/u);
  await assert.rejects(captureVerificationSnapshot(root, ["missing"]), /exist/u);
  assert.equal((await getVerification(root, "0".repeat(64))).status, "unknown");
  await assert.rejects(getVerification(root, "../../outside"), /ID/u);
});

test("normalized evidence aliases cannot mask conflicting hashes in existing receipts", async t => {
  const root = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"], { completeInputs: true });
  const { receipt, path: file } = await recordVerification(root, {
    snapshot, command: ["test"], outcome: "passed", evidence: ["./test.log", "test.log"],
  });
  const current = receipt.evidence[0];
  const previous = { path: "test.log", sha256: sha256("previous run") };
  for (const evidence of [[previous, current], [current, previous], [current, current]]) {
    const text = stableStringify({ ...receipt, evidence });
    const id = sha256(text);
    await writeFile(path.join(root, path.dirname(file), id + ".json"), text);
    const result = await getVerification(root, id);
    const expected = evidence.includes(previous) ? "stale" : "matches";
    assert.equal(result.evidenceMatch, expected);
    assert.equal(result.applicability, expected);
  }
  assert.deepEqual(receipt.evidence, [{ path: "test.log", sha256: sha256("PASS\n") }]);
});

test("recording overlaps bounded evidence reads without duplicating aliases or reordering the receipt", async t => {
  const root = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"], { completeInputs: true });
  const logs = Array.from({ length: 16 }, (_, i) => i + ".log");
  for (const file of logs) await writeFile(path.join(root, file), file);
  const input = { snapshot, command: ["test"], outcome: "passed", evidence: [...logs, "./test.log", "test.log"] };
  const open = fs.open;
  const opened = [];
  let active = 0, peak = 0;
  const mock = t.mock.method(fs, "open", async (file, ...args) => {
    if (!file.endsWith(".log")) return open(file, ...args);
    opened.push(path.basename(file));
    peak = Math.max(peak, ++active);
    const handle = await open(file, ...args);
    return {
      stat: () => handle.stat(),
      read: (...params) => handle.read(...params),
      close: async () => { await handle.close(); active--; },
    };
  });
  syncBuiltinESMExports();
  try {
    const { receipt } = await recordVerification(root, input);
    assert.equal(active, 0);
    assert.ok(peak > 1 && peak <= 8, "concurrent evidence reads: " + peak);
    assert.deepEqual(opened.sort(), [...logs, "test.log"].sort());
    assert.deepEqual(receipt.evidence, [
      { path: "test.log", sha256: sha256("PASS\n") },
      ...logs.sort().map(file => ({ path: file, sha256: sha256(file) })),
    ]);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  await assert.rejects(recordVerification(root, { ...input, evidence: ["z.log", "a.log"] }),
    /Verification evidence is missing: a\.log/u);
});
