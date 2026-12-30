import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildDecisionIndex, captureVerificationSnapshot, executeAgentOperation, recordVerification,
  revalidateDecisions } from "../src/index.js";
import { affectedKeys } from "../src/decision-evidence.js";
import { saveLocalRecord } from "../src/evidence-files.js";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-decisions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = (name, value) => writeFile(path.join(root, name), value);
  const read = file => readFile(path.join(root, file), "utf8");
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--root", root], { encoding: "utf8" }));
  const items = [];
  for (const file of ["a", "b", "c"]) {
    await write(file, "before");
    await write(file + ".log", "fixture");
    const snapshot = await captureVerificationSnapshot(root, [file], { completeInputs: true });
    const { id } = await recordVerification(root, { snapshot, command: ["fixture", file], outcome: "passed", evidence: [file + ".log"] });
    items.push({ kind: "verification", receipt: id });
  }
  return { root, write, read, cli, items };
}

test("existing receipts replay deterministically and only changed inputs prompt fresh checks", async t => {
  const { root, write, read, cli, items } = await fixture(t);
  await write("items.json", JSON.stringify(items));
  const baseline = cli("decision-index", "--file", "items.json");
  assert.equal(baseline.complete, true);
  assert.deepEqual(await buildDecisionIndex(root, [...items].reverse()), baseline);
  const original = ".llmnav/local/verifications/" + items[0].receipt + ".json";
  const bytes = await read(original);
  const { receipt } = baseline;
  const first = cli("revalidate", receipt);
  assert.equal(first.checks.length, 0);
  assert.equal(first.shadowCount, 3);
  assert.equal(first.skipped.length, 3);
  await write("a.log", "changed");
  const selective = cli("revalidate", receipt, "--mode", "incremental");
  assert.equal(selective.checks.length, 1);
  assert.equal(selective.checks[0].receipt, items[0].receipt);
  assert.equal(selective.checks[0].status, "stale");
  assert.equal(selective.shadowCount, 0);
  const compared = await revalidateDecisions(root, receipt);
  assert.deepEqual(compared.checks, selective.checks);
  assert.equal(compared.mode, "compare");
  assert.deepEqual(compared.missed, []);
  const full = await revalidateDecisions(root, receipt, { mode: "full" });
  assert.equal(full.checks.length, 3);
  assert.deepEqual(full.checks.filter(c => c.status === "stale"), selective.checks);
  assert.deepEqual((await executeAgentOperation(root, "llmnav_revalidate", { receipt })).data, compared);
  assert.equal((await executeAgentOperation(root, "llmnav_revalidate", { receipt, mode: "incremental" })).error.code, "LNVAP002");
  await write("a.log", "fixture");
  assert.equal((await revalidateDecisions(root, receipt)).checks.length, 0);
  await rm(path.join(root, "b"));
  const fallback = await revalidateDecisions(root, receipt, { mode: "incremental" });
  assert.equal(fallback.mode, "full");
  assert.equal(fallback.checks.length, 3);
  assert.equal(await read(original), bytes);
  assert.equal((await buildDecisionIndex(root, items)).complete, false);
  await assert.rejects(buildDecisionIndex(root, [items[0], items[0]]), TypeError);
  await assert.rejects(revalidateDecisions(root, receipt, { signal: AbortSignal.abort() }), { name: "AbortError" });
});

test("a missed dependency discards the derived index and a cycle or corrupt index forces full replay", async t => {
  const { root, write, read, items } = await fixture(t);
  const base = await buildDecisionIndex(root, items);
  const folder = ".llmnav/local/revalidation/";
  const indexPath = folder + "indexes/" + base.index + ".json";
  const index = JSON.parse(await read(indexPath));
  const withGraph = async reverse => {
    const saved = await saveLocalRecord(root, folder + "indexes", { ...index, reverse }, {}, "Test index");
    return (await saveLocalRecord(root, folder + "scopes",
      { schemaVersion: 1, decisions: items, index: saved.receipt }, {}, "Test scope")).receipt;
  };
  const input = Object.keys(index.inputs).find(key => index.inputs[key][1] === "a");
  const incorrect = await withGraph({ ...index.reverse, [input]: [] });
  await write("a", "after");
  const detected = await revalidateDecisions(root, incorrect);
  assert.equal(detected.reason, "mismatch");
  assert.deepEqual(detected.missed, ["verification:" + items[0].receipt]);
  assert.deepEqual(detected.checks, (await revalidateDecisions(root, base.receipt, { mode: "full" })).checks);
  assert.equal((await revalidateDecisions(root, incorrect, { mode: "incremental" })).reason, "discarded");
  const cycle = await withGraph({ ...index.reverse, a: ["b"], b: ["a"] });
  assert.equal((await revalidateDecisions(root, cycle)).mode, "full");
  await write(indexPath, "{}");
  assert.equal((await revalidateDecisions(root, base.receipt)).mode, "full");
  await rm(path.join(root, ".llmnav/local/verifications", items[0].receipt + ".json"));
  const incomplete = await buildDecisionIndex(root, items);
  assert.equal(incomplete.index, null);
  const result = await revalidateDecisions(root, incomplete.receipt);
  assert.equal(result.mode, "full");
  assert.ok(result.checks.some(check => check.status === "unknown"));
});

test("reverse traversal visits both parents, shared descendants and disconnected cycles", () => {
  const graph = { file: ["a", "b"], a: ["merge"], b: ["merge"], merge: ["later"] };
  assert.deepEqual([...affectedKeys(graph, ["file"])], ["file", "a", "b", "merge", "later"]);
  assert.deepEqual([...affectedKeys(graph, ["b"])], ["b", "merge", "later"]);
  assert.throws(() => affectedKeys({ ...graph, x: ["y"], y: ["x"] }, ["a"]), /cycle/);
});
