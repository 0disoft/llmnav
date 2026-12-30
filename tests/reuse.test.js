import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeProject, writeAnalysis, generateProject, resolveProjectRef, rememberSelection,
  captureVerificationSnapshot, recordVerification, planReuse, reviewReuse, recordReuse, executeAgentOperation } from "../src/index.js";

const provider = "fees.shared";
const targetId = "fees.checkout";
const calculation = "return amount * 3 + 7;";
const card = (id, role) => "/* llmnav/1 symbol\nid=" + id + "\nrole=" + role + "\nstability=contract\n*/\n";
const library = body => card(provider, "Calculate standard order charges.") + "export function fee(amount) { " + body + " }\n";
const checkout = (body, imports = "") => imports + card(targetId, "Calculate checkout charges.") +
  "export function checkout(amount) { " + body + " }\n";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-reuse-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const graph = ".llmnav/imports/code.json";
  const write = (file, text) => writeFile(path.join(root, file), text);
  await mkdir(path.join(root, ".llmnav"));
  await write("package.json", '{"type":"module","name":"fees"}');
  await write(".llmnav/config.json", JSON.stringify({ repositoryId: "fees", graph: { indexFiles: [graph] } }));
  await write("lib.js", library(calculation));
  await write("checkout.js", checkout("return amount;"));
  const rebuild = async () => {
    const analysis = await analyzeProject(root, { language: "javascript" });
    await writeAnalysis(root, graph, analysis);
    const result = await generateProject(root);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  };
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)),
      ...args, "--root", root, "--json"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  await rebuild();
  const original = await resolveProjectRef(root, provider);
  const { receipt: selection } = await rememberSelection(root, original);
  const plan = async (extra = {}) => (await planReuse(root, { selection, targetId, decision: "reuse",
    eligibility: "eligible", reason: "Use the shared order fee.", ...extra })).receipt;
  const verify = async (reusePlan, expected = 37, files = ["lib.js", "checkout.js"], completeInputs = true) => {
    const snapshot = await captureVerificationSnapshot(root, files, { completeInputs, context: { reusePlan } });
    const command = [process.execPath, "--input-type=module", "--eval",
      "import { checkout } from './checkout.js'; console.log(checkout(10)); process.exitCode = checkout(10) === " + expected + " ? 0 : 1;"];
    const result = spawnSync(command[0], command.slice(1), { cwd: root, encoding: "utf8" });
    assert.equal(result.stderr, "");
    const log = reusePlan + "-" + expected + ".log";
    await write(log, result.stdout);
    return (await recordVerification(root, { snapshot, command, outcome: result.status === 0 ? "passed" : "failed", evidence: [log] })).id;
  };
  return { root, selection, plan, verify, original, cli, write, rebuild };
}

test("a real aliased compiler call needs a matching behavior test and binds both views", async t => {
  const { root, selection, verify, original, cli, write, rebuild } = await fixture(t);
  const { receipt: plan } = cli("reuse-plan", targetId, "--selection", selection, "--decision", "reuse",
    "--reason", "Apply the shared fee.", "--eligibility", "eligible");
  const snap = cli("snapshot", "lib.js", "checkout.js", "--complete-inputs", "--reuse-plan", plan);
  assert.equal(snap.context.reusePlan, plan);
  await write("checkout.js", checkout("return standard(amount);", "import { fee as standard } from './lib.js';\n"));
  await rebuild();
  const ref = await resolveProjectRef(root, targetId);
  assert.notEqual(ref.view, original.view);
  const review = verification => reviewReuse(root, { plan, ref, verification });
  assert.equal((await review()).status, "needs-review");
  assert.equal((await review(await verify(plan, 0))).status, "test-failed");
  assert.equal((await review(await verify(plan, 37, ["lib.js"]))).test.status, "unknown");
  assert.equal((await review(await verify(plan, 37, undefined, false))).test.status, "unknown");
  assert.equal((await review(await verify("0".repeat(64)))).test.status, "stale");
  const verification = await verify(plan);
  const report = await review(verification);
  assert.equal(report.status, "reuse-supported", JSON.stringify(report));
  assert.deepEqual(report.selectedRef, original);
  assert.deepEqual(report.after.target.ref, ref);
  assert.equal(report.before.graph.calls, 0);
  assert.equal(report.after.graph.calls, 1);
  assert.equal(report.after.graph.sites[0].path, "checkout.js");
  assert.equal(report.advisory, true);
  const result = await executeAgentOperation(root, "llmnav_reuse", { plan, ref, verification });
  assert.deepEqual(result.data, report);
  assert.equal((await executeAgentOperation(root, "llmnav_reuse", { plan, ref, record: true })).error.code, "LNVAP002");
  const reports = path.join(root, ".llmnav/local/reuse/reports");
  await assert.rejects(readdir(reports), { code: "ENOENT" });
  const saved = cli("reuse-review", ref.repo + "/" + ref.id, "--view", ref.view, "--reuse-plan", plan, "--verification", verification, "--record");
  assert.deepEqual(saved.record, report);
  assert.deepEqual(await recordReuse(root, { plan, ref, verification }), saved);
  assert.deepEqual(await readdir(reports), [saved.receipt + ".json"]);
  await write(plan + "-37.log", "invalidated\n");
  assert.equal((await review(verification)).test.status, "stale");
  assert.equal((await review(verification)).status, "needs-review");
  assert.equal((await reviewReuse(root, { selection, ref })).status, "historical");
  await assert.rejects(reviewReuse(root, { selection, ref, verification }), /Historical/u);
  await assert.rejects(reviewReuse(root, { plan, ref: original }), { reason: "stale" });
  await assert.rejects(planReuse(root, { selection, targetId, decision: "reuse", reason: "late" }), { reason: "stale" });
  await write("checkout.js", checkout("return amount;"));
  await assert.rejects(review(), { reason: "stale" });
});

test("an unused import and a duplicated body cannot pass as reuse even when behavior passes", async t => {
  const { root, plan, write, rebuild, verify } = await fixture(t);
  const id = await plan();
  await write("checkout.js", checkout(calculation, "import { fee } from './lib.js';\n"));
  await rebuild();
  const ref = await resolveProjectRef(root, targetId);
  const report = await reviewReuse(root, { plan: id, ref, verification: await verify(id) });
  assert.equal(report.test.status, "passed");
  assert.equal(report.after.graph.calls, 0);
  assert.ok(report.after.graph.imports > 0);
  assert.equal(report.status, "possible-duplicate");
  await write("checkout.js", checkout("return amount + 27;", "import { fee } from './lib.js';\n"));
  await rebuild();
  const importOnly = await reviewReuse(root, { plan: id, ref: await resolveProjectRef(root, targetId), verification: await verify(id) });
  assert.equal(importOnly.status, "needs-review");
  assert.equal(importOnly.signals.addedCall, false);
  const file = path.join(root, ".llmnav/local/reuse/plans", id + ".json");
  await writeFile(file, (await readFile(file, "utf8")).replace("eligible", "forbidden"));
  await assert.rejects(reviewReuse(root, { plan: id, ref }), { reason: "unknown" });
});

test("forbidden calls, distinct implementations and extension have separate outcomes", async t => {
  const { root, plan, write, rebuild, verify } = await fixture(t);
  const id = await plan({ decision: "new", eligibility: "forbidden", reason: "Use the regulated fee schedule." });
  const extend = await plan({ targetId: provider, decision: "extend", reason: "Handle zero-value orders." });
  const unchanged = await plan();
  assert.equal((await reviewReuse(root, { plan: unchanged, ref: await resolveProjectRef(root, targetId) })).status, "no-change");
  await write("checkout.js", checkout("return fee(amount);", "import { fee } from './lib.js';\n"));
  await rebuild();
  const review = async () => reviewReuse(root, { plan: id, ref: await resolveProjectRef(root, targetId), verification: await verify(id) });
  assert.equal((await review()).status, "forbidden-call");
  await write("checkout.js", checkout("return Math.min(37, amount * 4);"));
  await rebuild();
  assert.equal((await review()).status, "separate-implementation");
  await write("checkout.js", checkout("return fee(amount);", "import { fee } from './lib.js';\n"));
  await write("lib.js", library("if (amount === 0) return 0; " + calculation));
  await rebuild();
  const extended = await reviewReuse(root, { plan: extend, ref: await resolveProjectRef(root, provider), verification: await verify(extend) });
  assert.equal(extended.status, "extension-supported");
  assert.equal((await reviewReuse(root, { plan: unchanged, ref: await resolveProjectRef(root, targetId),
    verification: await verify(unchanged) })).status, "needs-review");
});

test("unversioned graph claims and matching names stay inconclusive, including on a new target", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-reuse-legacy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".llmnav"));
  const graph = ".llmnav/import.json";
  await writeFile(path.join(root, ".llmnav/config.json"), JSON.stringify({ repositoryId: "fees", graph: { indexFiles: [graph] } }));
  await writeFile(path.join(root, "lib.js"), library(calculation));
  const imported = { schemaVersion: 1, repositoryId: "fees", generator: "llmnav-javascript@1;fixture",
    definitions: [], references: [] };
  const rebuild = async () => {
    await writeFile(path.join(root, graph), JSON.stringify(imported));
    assert.equal((await generateProject(root)).ok, true);
  };
  await rebuild();
  const original = await resolveProjectRef(root, provider);
  const { receipt: selection } = await rememberSelection(root, original);
  const { receipt: plan } = await planReuse(root, { selection, targetId, decision: "reuse", eligibility: "eligible", reason: "Use shared fees." });
  await writeFile(path.join(root, "checkout.js"), checkout("return amount + 27;"));
  imported.references.push({ from: targetId, to: provider, kind: "calls", path: "checkout.js", line: 7, confidence: 1 });
  await rebuild();
  const ref = await resolveProjectRef(root, targetId);
  const report = await reviewReuse(root, { plan, ref });
  assert.equal(report.before.target, null);
  assert.equal(report.after.graph.uncertainCalls, 1);
  assert.equal(report.after.graph.calls, 0);
  assert.equal(report.status, "needs-review");
  await assert.rejects(planReuse(root, { selection, targetId, decision: "reuse", reason: "" }), /reason/u);
  await assert.rejects(reviewReuse(root, { plan: "../bad", ref }), /receipt/u);
});
