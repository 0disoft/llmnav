import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import fs, { cp, mkdtemp, realpath, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createDecisionCache, buildDecisionIndex, captureVerificationSnapshot, executeAgentOperation, recordVerification,
  revalidateDecisions } from "../src/index.js";
import { affectedKeys, readDecision, traceDecisions } from "../src/decision-evidence.js";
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

test("missing decision slots cannot leave a scope that fails on replay", async t => {
  const { root, items } = await fixture(t);
  const sparse = Array(2);
  sparse[1] = items[1];
  await assert.rejects(buildDecisionIndex(root, sparse), /Unsupported decision kind/u);
  sparse[0] = items[0];
  const saved = await buildDecisionIndex(root, sparse);
  assert.deepEqual(await readdir(path.join(root, ".llmnav/local/revalidation/scopes")), [saved.receipt + ".json"]);
  assert.deepEqual((await revalidateDecisions(root, saved.receipt, { mode: "full" })).checks, saved.checks);
});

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
  const { guidance, ...plain } = cli("revalidate", receipt, "--explain", "--mode", "incremental");
  assert.deepEqual(plain, selective);
  assert.deepEqual(guidance, [{ input: "test-evidence", decisions: ["verification:" + items[0].receipt], action: "rerun-tests" }]);
  assert.deepEqual((await executeAgentOperation(root, "llmnav_revalidate", { receipt }, { explain: true })).data.guidance, guidance);
  assert.equal((await executeAgentOperation(root, "llmnav_revalidate", { receipt, explain: "true" })).error.code, "LNVAP002");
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
  const explained = await revalidateDecisions(root, receipt, { mode: "incremental", explain: true });
  assert.deepEqual(explained.guidance, [{ input: "missing-file", action: "restore-file", decisions: ["verification:" + items[1].receipt] }]);
  assert.deepEqual(explained.checks, fallback.checks);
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
  const detected = await revalidateDecisions(root, incorrect, { explain: true });
  const rebuild = [{ input: "index", action: "rebuild-index", decisions: items.map(item => "verification:" + item.receipt).sort() }];
  assert.deepEqual(detected.guidance, rebuild);
  assert.equal(detected.reason, "mismatch");
  assert.deepEqual(detected.missed, ["verification:" + items[0].receipt]);
  assert.deepEqual(detected.checks, (await revalidateDecisions(root, base.receipt, { mode: "full" })).checks);
  assert.equal((await revalidateDecisions(root, incorrect, { mode: "incremental" })).reason, "discarded");
  const cycle = await withGraph({ ...index.reverse, a: ["b"], b: ["a"] });
  assert.equal((await revalidateDecisions(root, cycle)).mode, "full");
  assert.deepEqual((await revalidateDecisions(root, cycle, { explain: true })).guidance, rebuild);
  await write(indexPath, "{}");
  assert.deepEqual((await revalidateDecisions(root, base.receipt, { explain: true })).guidance, rebuild);
  assert.equal((await revalidateDecisions(root, base.receipt)).mode, "full");
  await rm(path.join(root, ".llmnav/local/verifications", items[0].receipt + ".json"));
  const incomplete = await buildDecisionIndex(root, items);
  assert.equal(incomplete.index, null);
  const result = await revalidateDecisions(root, incomplete.receipt, { explain: true });
  assert.deepEqual(result.guidance, rebuild);
  assert.equal(result.mode, "full");
  assert.ok(result.checks.some(check => check.status === "unknown"));
});

test("reverse traversal visits both parents, shared descendants and disconnected cycles", () => {
  const graph = { file: ["a", "b"], a: ["merge"], b: ["merge"], merge: ["later"] };
  assert.deepEqual([...affectedKeys(graph, ["file"])], ["file", "a", "b", "merge", "later"]);
  assert.deepEqual([...affectedKeys(graph, ["b"])], ["b", "merge", "later"]);
  assert.throws(() => affectedKeys({ ...graph, x: ["y"], y: ["x"] }, ["a"]), /cycle/);
});

const cacheScope = { principal: "alice", authority: "project-a", environment: "ci" };

test("bulk changes preserve ordered evidence for shared and independent verification inputs", async t => {
  const { root, write, items } = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["a", "b"], { completeInputs: true });
  const { id } = await recordVerification(root, { snapshot, command: ["fixture", "both"],
    outcome: "passed", evidence: ["a.log"] });
  const { receipt } = await buildDecisionIndex(root, [...items, { kind: "verification", receipt: id }]);
  const options = { decisionCache: createDecisionCache(), cacheScope };
  await revalidateDecisions(root, receipt, options);
  for (const file of ["b", "a", "a.log"]) await write(file, "changed");
  const result = await revalidateDecisions(root, receipt, options);
  assert.equal(result.mode, "cached");
  assert.equal(result.cache.reused, 1);
  assert.deepEqual(result.evidence.map(row => row.key), result.changed);
  const shared = "verification:" + id;
  const a = ["verification:" + items[0].receipt, shared].sort();
  const b = ["verification:" + items[1].receipt, shared].sort();
  assert.deepEqual(Object.fromEntries(result.evidence.map(row => [row.path, row.decisions])), { a, b, "a.log": a });
});

test("cached decisions isolate identities and roots, rehash live evidence and report original receipts", async t => {
  const { root, items, write } = await fixture(t);
  const { receipt, checks } = await buildDecisionIndex(root, items);
  const decisionCache = createDecisionCache();
  const options = { decisionCache, cacheScope };
  const run = patch => revalidateDecisions(root, receipt, { ...options, ...patch });
  await assert.rejects(revalidateDecisions(root, receipt, { decisionCache }), /host principal/);
  assert.throws(() => createDecisionCache({ sampleEvery: 0 }), RangeError);
  assert.throws(() => createDecisionCache({ capacity: 0 }), RangeError);
  const cold = await run();
  assert.deepEqual(cold.checks, checks);
  assert.deepEqual(cold.cache, { reused: 0, replayed: 3, sampled: false });
  cold.checks[0].status = "forged";
  const hit = await run();
  assert.equal(hit.cache.reused, 3);
  assert.deepEqual(hit.checks, checks);
  assert.deepEqual((await run({ mode: "full" })).checks, hit.checks);
  for (const field of Object.keys(cacheScope)) {
    const separate = await run({ cacheScope: { ...cacheScope, [field]: "changed" } });
    assert.equal(separate.cache.reused, 0);
  }
  const other = await mkdtemp(path.join(os.tmpdir(), "llmnav-other-"));
  t.after(() => rm(other, { recursive: true, force: true }));
  await cp(root, other, { recursive: true });
  assert.equal((await revalidateDecisions(other, receipt, options)).cache.reused, 0);
  await write("a", "edited");
  const changed = await run();
  assert.deepEqual(changed.cache, { reused: 2, replayed: 1, sampled: false });
  assert.deepEqual(changed.checks, (await run({ mode: "full" })).checks);
  assert.equal(changed.evidence[0].path, "a");
  assert.deepEqual(changed.evidence[0].decisions, ["verification:" + items[0].receipt]);
  assert.equal((await run()).cache.replayed, 1);
  await write("a", "before");
  assert.equal((await run()).cache.reused, 3);
  const bounded = createDecisionCache({ capacity: 2 });
  await run({ decisionCache: bounded });
  assert.equal(bounded.status().size, 2);
  decisionCache.clear();
  assert.equal(decisionCache.status().size, 0);
  assert.equal((await run()).cache.reused, 0);
  const pending = run();
  decisionCache.disable();
  assert.equal((await pending).mode, "full");
  assert.deepEqual(decisionCache.status(), { enabled: false, size: 0 });
  assert.equal((await run()).reason, "cache-disabled");
});

test("sample discrepancy disables only the affected handle and never changes evidence", async t => {
  const { root, items, read } = await fixture(t);
  const { receipt, checks, index } = await buildDecisionIndex(root, items);
  const file = ".llmnav/local/revalidation/indexes/" + index + ".json";
  const original = await read(file);
  const decisionCache = createDecisionCache({ sampleEvery: 2 });
  const options = { decisionCache, cacheScope };
  const run = () => revalidateDecisions(root, receipt, options);
  await run();
  assert.equal((await run()).cache.sampled, false);
  // Inject a corrupt in-memory result through the internal module, never through a public tool.
  const { cacheRequest } = await import("../src/decision-cache.js");
  const { state } = cacheRequest(options);
  state.entries.values().next().value.digest = "wrong";
  const sampled = await revalidateDecisions(root, receipt, { ...options, explain: true });
  assert.equal(sampled.guidance[0].action, "review-cache");
  assert.equal(sampled.reason, "mismatch");
  assert.equal(sampled.shadowCount, items.length);
  assert.equal(sampled.missed.length, 1);
  assert.deepEqual(sampled.checks, checks);
  assert.deepEqual(decisionCache.status(), { enabled: false, size: 0 });
  assert.equal((await run()).reason, "cache-disabled");
  assert.equal(await read(file), original);
  assert.equal((await revalidateDecisions(root, receipt)).mode, "compare");
});

test("host-only cache options reach MCP and agent input cannot change cache scope", async t => {
  const { root, items } = await fixture(t);
  const { receipt } = await buildDecisionIndex(root, items);
  const { createMcpServer } = await import("../src/mcp.js");
  const server = createMcpServer({ root, explainRevalidation: true, decisionCache: createDecisionCache({ sampleEvery: 1 }), cacheScope });
  async function ask(input) {
    const answer = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "llmnav_revalidate", arguments: input } });
    return JSON.parse(answer.result.content[0].text);
  }
  assert.equal((await ask({ receipt, cacheScope })).error.code, "LNVAP002");
  assert.equal((await ask({ receipt })).data.cache.reused, 0);
  const sampled = (await ask({ receipt })).data;
  assert.equal(sampled.cache.sampled, true);
  assert.equal(sampled.shadowCount, 3);
  assert.equal(sampled.cache.reused, 3);
  await writeFile(path.join(root, "a.log"), "private new test output");
  assert.equal((await ask({ receipt, explain: true })).error.code, "LNVAP002");
  const response = await ask({ receipt });
  assert.deepEqual(response.data.guidance, [{ input: "test-evidence", action: "rerun-tests", decisions: ["verification:" + items[0].receipt] }]);
  assert.doesNotMatch(JSON.stringify(response), /private new test output|fixture/u);
});

test("decision replay reads the existing receipt layout and tracks the original revocation marker", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-receipt-layout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scenario = "a".repeat(64), view = "b".repeat(64);
  const folders = {
    verification: "verifications", selection: "selections", plan: "reuse/plans", reuse: "reuse/reports",
    handoff: "handoffs", exception: "exceptions", merge: "merges/resolution", branch: "merges/branch",
    base: "merges/base", combination: "combinations/results", inputs: "combinations/inputs",
    failure: "reuse/failures/" + scenario + "/" + view,
  };
  for (const [kind, folder] of Object.entries(folders)) {
    const record = { schemaVersion: 1, kind, evidence: { dependencies: [] } };
    const { receipt } = await saveLocalRecord(root, ".llmnav/local/" + folder, record, {}, "Fixture");
    const item = { kind, receipt, ...(kind === "failure" && { scenario, view }) };
    assert.deepEqual(await readDecision(root, item, {}), record);
    if (kind === "exception") {
      const { inputs } = await traceDecisions(root, [item], {});
      assert.deepEqual(Object.values(inputs).filter(([type]) => type === "marker"),
        [["marker", ".llmnav/local/exceptions/revoked/" + receipt + ".json"]]);
    }
  }
});

test("replay detects a replaced shared receipt and a changed log between passes", async t => {
  const { createDecisionWorkload } = await import("../benchmarks/decision-revalidation.js");
  const parent = await mkdtemp(path.join(os.tmpdir(), "llmnav-shared-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const repositories = ["shop", "tax"].map(repo => ({ repo, root: path.join(parent, repo), identity: "org/" + repo }));
  const root = repositories[0].root;
  const items = await createDecisionWorkload(root, { shared: true, repositories });
  const scope = await buildDecisionIndex(root, items, { repositories });
  assert.equal(scope.complete, true);
  const report = items.find(item => item.kind === "reuse");
  const file = path.join(root, ".llmnav/local/reuse/reports", report.receipt + ".json");
  const original = await readFile(file);
  const log = path.join(root, "run.log");
  const decisionCache = createDecisionCache({ sampleEvery: 1 });
  const options = { repositories, decisionCache, cacheScope };
  await revalidateDecisions(root, scope.receipt, options);
  const providerFile = await realpath(path.join(parent, "tax/lib.js"));
  async function duringSample(change) {
    let reads = 0;
    const io = { async readFile(name, ...args) {
      const text = await readFile(name, ...args);
      // The provider is visited first by the input stamps, then by the independent replay.
      if (name === providerFile && ++reads === 2) await change();
      return text;
    } };
    const result = await revalidateDecisions(root, scope.receipt, { ...options, io });
    assert.ok(reads >= 2);
    assert.equal(result.mode, "full");
    assert.deepEqual(result.checks, (await revalidateDecisions(root, scope.receipt, { mode: "full", repositories })).checks);
    return result;
  }
  const changed = await duringSample(() => writeFile(log, "invalidated"));
  assert.equal(changed.reason, "unstable");
  assert.ok(changed.checks.every(check => !["matches", "complete", "reuse-supported"].includes(check.status)));
  await writeFile(log, "synthetic evidence");
  const replaced = await duringSample(async () => {
    await rm(file);
    await writeFile(file, Buffer.alloc(original.length, 32));
  });
  assert.equal(replaced.reason, "incomplete");
  assert.equal(replaced.checks.find(check => check.kind === "reuse").status, "unknown");
  await writeFile(file, original);
  assert.deepEqual((await revalidateDecisions(root, scope.receipt, options)).checks, scope.checks);
});

test("verification replay overlaps receipts but shares a single file limit across all inputs", async t => {
  const { root, items } = await fixture(t);
  const snapshot = await captureVerificationSnapshot(root, ["a", "b", "c"], { completeInputs: true });
  for (let i = 0; i < 12; i++) {
    const { id } = await recordVerification(root, { snapshot, command: ["test", String(i)],
      outcome: i % 2 ? "passed" : "failed", evidence: ["a.log", "b.log", "c.log"] });
    items.push({ kind: "verification", receipt: id });
  }
  const scope = await buildDecisionIndex(root, items);
  assert.equal(scope.complete, true);
  const open = fs.open;
  let active = 0, peak = 0;
  const mock = t.mock.method(fs, "open", async (...args) => {
    peak = Math.max(peak, ++active);
    const handle = await open(...args);
    return {
      stat: () => handle.stat(),
      read: (...params) => handle.read(...params),
      close: async () => { await handle.close(); active--; },
    };
  });
  syncBuiltinESMExports();
  try {
    const full = await revalidateDecisions(root, scope.receipt, { mode: "full" });
    assert.deepEqual(full.checks, scope.checks);
    assert.equal(full.checks.filter(check => check.status === "failed").length, 6);
    assert.equal(full.checks.filter(check => check.status === "passed").length, 9);
    assert.equal(active, 0);
    assert.ok(peak > 3 && peak <= 8, "concurrent reads: " + peak);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});
