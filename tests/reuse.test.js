import { summarizeHandoff, recallRecords, findReuseCandidates, buildDecisionIndex, revalidateDecisions } from "../src/index.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeProject, writeAnalysis, generateProject, resolveProjectRef, rememberSelection,
  approveException, reviewException, captureVerificationSnapshot, recordVerification, planReuse, reviewReuse, recordReuse, recordFailure, reviewFailure, recordHandoff, resumeHandoff, executeAgentOperation } from "../src/index.js";

const provider = "fees.shared";
const targetId = "fees.checkout";
const calculation = "return amount * 3 + 7;";
const card = (id, role) => "/* llmnav/1 symbol\nid=" + id + "\nrole=" + role + "\nstability=contract\n*/\n";
const library = (body, role = "Calculate standard order charges.") => card(provider, role) + "export function fee(amount) { " + body + " }\n";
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

test("large verification records still require both provider and target coverage", async t => {
  const { root, plan, write } = await fixture(t);
  const reusePlan = await plan();
  const ref = await resolveProjectRef(root, targetId);
  await write("result.log", "pass");
  for (const files of [["lib.js"], ["lib.js", "checkout.js"]]) {
    const snapshot = await captureVerificationSnapshot(root, files, { completeInputs: true, context: { reusePlan } });
    const { id } = await recordVerification(root, { snapshot, command: Array(17).fill("x".repeat(3900)),
      outcome: "passed", evidence: ["result.log"] });
    const report = await reviewReuse(root, { ref, plan: reusePlan, verification: id });
    assert.equal(report.test.status, files.length === 2 ? "passed" : "unknown");
  }
});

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
  const pair = { consumer: ref, provider: await resolveProjectRef(root, provider), relation: "calls" };
  const approval = await approveException(root, { ...pair, reviewer: "fees", reason: "Allow direct fee calls.",
    expiresAt: "2100-01-01T00:00:00Z" });
  assert.equal((await reviewException(root, { ...pair, receipt: approval.receipt })).applicable, true);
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
  const beforeEdit = await findReuseCandidates(root, { targetId, task: "standard order charges" });
  assert.deepEqual(beforeEdit.candidates[0].graph, report.after.graph);
  assert.equal(beforeEdit.candidates[0].previous[0].sameView, false);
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
  const handoff = await recordHandoff(root, [{ title: "Apply fee", report: saved.receipt }]);
  const indexed = await buildDecisionIndex(root, [
    { kind: "handoff", receipt: handoff.receipt }, { kind: "reuse", receipt: saved.receipt },
  ]);
  assert.equal(indexed.complete, true);
  const { saveLocalRecord, receiptDirectories } = await import("../src/evidence-files.js");
  const second = await saveLocalRecord(root, receiptDirectories.reuse, { ...saved.record, reason: "Same verification" }, {}, "Fixture");
  const duplicate = await recordHandoff(root, [{ title: "First", report: saved.receipt }, { title: "Second", report: second.receipt }]);
  const summary = await summarizeHandoff(root, duplicate.receipt);
  assert.equal(summary.complete.length, 1);
  assert.equal(summary.review[0].reason, "duplicate-evidence");
  assert.equal(summary.review[0].action, "verify-separately");
  const resume = async () => (await resumeHandoff(root, handoff.receipt)).steps[0];
  assert.deepEqual((await resume()).selectedRef, original);
  assert.equal((await resume()).status, "complete");
  await write(plan + "-37.log", "invalidated\n");
  assert.equal((await resume()).status, "review");
  const changed = await revalidateDecisions(root, indexed.receipt);
  assert.equal(changed.mode, "compare");
  const explained = await revalidateDecisions(root, indexed.receipt, { explain: true });
  assert.deepEqual(explained.guidance, [{ input: "test-evidence", action: "rerun-tests",
    decisions: ["handoff:" + handoff.receipt, "reuse:" + saved.receipt] }]);
  assert.deepEqual(explained.checks, changed.checks);
  assert.deepEqual(changed.checks.map(check => check.kind), ["handoff", "reuse"]);
  assert.equal((await review(verification)).test.status, "stale");
  assert.equal((await review(verification)).status, "needs-review");
  assert.equal((await reviewReuse(root, { selection, ref })).status, "historical");
  await assert.rejects(reviewReuse(root, { selection, ref, verification }), /Historical/u);
  await assert.rejects(reviewReuse(root, { plan, ref: original }), { reason: "stale" });
  await assert.rejects(planReuse(root, { selection, targetId, decision: "reuse", reason: "late" }), { reason: "stale" });
  await write("checkout.js", checkout("return amount;"));
  await assert.rejects(review(), { reason: "stale" });
  await rebuild();
  const moved = await revalidateDecisions(root, indexed.receipt, { explain: true });
  assert.ok(moved.guidance.some(row => row.input === "view" && row.action === "reviewSelection" &&
    row.decisions.includes("reuse:" + saved.receipt)));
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
  const [candidate] = (await findReuseCandidates(root, { targetId, task: "shared fee" })).candidates;
  assert.deepEqual(candidate.graph, report.after.graph);
  assert.ok(candidate.missing.includes("confirmed-call"));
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
  await write("checkout.js", checkout("return typeof fee === 'function' ? Math.min(37, amount * 4) : 0;",
    "import { fee } from './lib.js';\n"));
  await rebuild();
  const referenced = await review();
  assert.equal(referenced.test.status, "passed");
  assert.ok(referenced.after.graph.providerDefinitions > 0 && referenced.after.graph.targetDefinitions > 0);
  assert.equal(referenced.after.graph.calls, 0);
  assert.equal(referenced.after.graph.uncertainCalls, 0);
  assert.ok(referenced.after.graph.references > 0);
  assert.equal(referenced.status, "needs-review");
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

test("failure warnings bind the exact proposal, pre/post refs and current caller evidence without blocking retries", async t => {
  const { root, verify, original, cli, write, rebuild, plan: prepare } = await fixture(t);
  const plan = await prepare();
  await write("checkout.js", checkout("return amount + 1;"));
  await rebuild();
  const ref = await resolveProjectRef(root, targetId);
  const proposal = { ref, approach: "flat-adjustment", conditions: "amount-10.usd" };
  const review = patch => reviewFailure(root, { ...proposal, ...patch });
  const verification = await verify(plan);
  const input = { ...proposal, plan, verification, kind: "functional" };
  assert.equal((await review()).status, "no-match");
  await assert.rejects(recordFailure(root, { ...input, kind: "unknown" }), TypeError);
  await assert.rejects(recordFailure(root, { ...input, verification: await verify(plan, 11) }), /current failed/);
  await assert.rejects(recordFailure(root, { ...input, verification: await verify(plan, 37, ["checkout.js"]) }), /current failed/);
  await assert.rejects(recordFailure(root, { ...input, verification: await verify("0".repeat(64)) }), /current failed/);
  const args = ["fees/" + targetId, "--view", ref.view, "--approach", proposal.approach, "--conditions", proposal.conditions];
  const saved = cli("failure-record", ...args, "--kind", input.kind, "--reuse-plan", plan, "--verification", verification);
  assert.deepEqual(await recordFailure(root, input), saved);
  assert.deepEqual(saved.record.selectedRef, original);
  assert.deepEqual(saved.record.targetRef, ref);
  assert.notEqual(original.view, ref.view);
  assert.equal(saved.record.provenance, "caller-reported");
  assert.ok(!JSON.stringify(saved).includes(proposal.conditions));
  const expected = await review();
  assert.equal(expected.status, "warning");
  const report = await recordReuse(root, { ref, plan, verification });
  const handoff = await recordHandoff(root, [{ title: "Try fee", report: report.receipt }]);
  const summary = failure => summarizeHandoff(root, handoff.receipt, { evidence: { failure } });
  assert.deepEqual((await summary(proposal)).warnings, expected.warnings);
  assert.deepEqual((await summary({ ...proposal, conditions: "amount-20.usd" })).warnings, []);
  assert.deepEqual((await summary({ ...proposal, approach: "other" })).warnings, []);
  assert.deepEqual((await summary(proposal)).complete, []);
  const task = "standard order charges";
  const { approach, conditions } = proposal;
  const preview = cli("reuse-candidates", targetId, task, "--approach", approach, "--conditions", conditions);
  assert.deepEqual(preview.failureReview, expected);
  assert.equal((await findReuseCandidates(root, { targetId, task })).failureReview, null);
  for (const changed of [{ approach: "other" }, { conditions: "amount-20.usd" }]) {
    const other = await findReuseCandidates(root, { task, targetId, approach, conditions, ...changed });
    assert.deepEqual(other.failureReview.warnings, []);
  }
  assert.equal(expected.retryAllowed, true);
  assert.equal(expected.warnings[0].kind, "functional");
  assert.equal(expected.warnings[0].decision, "reuse");
  assert.equal(expected.warnings[0].verification, verification);
  assert.deepEqual(cli("failure-review", ...args), expected);
  assert.deepEqual((await executeAgentOperation(root, "llmnav_failure", proposal)).data, expected);
  for (const invalid of [{ approach: "" }, { conditions: "../temp" }, { record: true }]) {
    assert.equal((await executeAgentOperation(root, "llmnav_failure", { ...proposal, ...invalid })).error.code, "LNVAP002");
  }
  assert.equal((await review({ conditions: "amount-10.krw" })).status, "no-match");
  assert.equal((await review({ approach: "percentage" })).status, "no-match");
  assert.equal((await review({ ref: await resolveProjectRef(root, provider) })).status, "no-match");
  await assert.rejects(review({ ref: original }), { reason: "stale" });
  const log = plan + "-37.log";
  const indexed = await buildDecisionIndex(root, [{ kind: "failure", receipt: saved.receipt,
    scenario: saved.record.scenario, view: ref.view }]);
  assert.equal(indexed.checks[0].status, "warning");
  await write(log, "changed");
  assert.equal((await revalidateDecisions(root, indexed.receipt)).checks[0].status, "stale");
  assert.equal((await review()).status, "stale");
  await write(log, "11\n");
  const environment = { ...input, kind: "environment", conditions: "offline" };
  await recordFailure(root, environment);
  assert.equal((await review(environment)).warnings[0].kind, "environment");
  const file = ".llmnav/local/reuse/failures/" + saved.record.scenario + "/" + ref.view + "/" + saved.receipt + ".json";
  const record = await readFile(path.join(root, file), "utf8");
  await write(file, "{}");
  assert.equal((await review()).status, "unknown");
  await write(file, record);
  await write("checkout.js", checkout("return amount * 3 + 7;"));
  await assert.rejects(review(), { reason: "stale" });
  await rebuild();
  const retry = await review({ ref: await resolveProjectRef(root, targetId) });
  assert.equal(retry.status, "stale");
  assert.deepEqual(retry.warnings, []);
  assert.equal(retry.retryAllowed, true);
});

test("reuse plans distinguish a new call from an edit around an existing call", async t => {
  const { root, plan, write, rebuild, verify } = await fixture(t);
  const beforeCall = await plan();
  const imports = "import { fee } from './lib.js';\n";
  await write("checkout.js", checkout("return fee(amount);", imports));
  await rebuild();
  const { receipt: selection } = await rememberSelection(root, await resolveProjectRef(root, provider));
  const afterCall = await plan({ selection });

  await write("checkout.js", checkout("const total = fee(amount); return total;", imports));
  await rebuild();
  const ref = await resolveProjectRef(root, targetId);
  for (const [id, previousCalls, expected] of [[beforeCall, 0, "reuse-supported"], [afterCall, 1, "needs-review"]]) {
    const report = await reviewReuse(root, { plan: id, ref, verification: await verify(id) });
    assert.equal(report.test.status, "passed");
    assert.equal(report.before.graph.calls, previousCalls);
    assert.equal(report.before.graph.uncertainCalls, 0);
    assert.equal(report.after.graph.calls, 1);
    assert.equal(report.after.graph.uncertainCalls, 0);
    assert.equal(report.signals.targetChanged, true);
    assert.equal(report.signals.providerChanged, false);
    assert.equal(report.signals.addedCall, previousCalls === 0);
    assert.equal(report.status, expected);
  }
});

test("a changed provider contract blocks reuse and extension despite a passing call", async t => {
  const { root, plan, write, rebuild, verify } = await fixture(t);
  const reuse = await plan();
  const extend = await plan({ decision: "extend", reason: "Handle zero-value orders." });
  await write("checkout.js", checkout("return fee(amount);", "import { fee } from './lib.js';\n"));

  for (const [id, body, expected] of [
    [reuse, calculation, "reuse-supported"],
    [extend, "if (amount === 0) return 0; " + calculation, "extension-supported"],
  ]) {
    const review = async role => {
      await write("lib.js", library(body, role));
      await rebuild();
      const ref = await resolveProjectRef(root, targetId);
      const report = await reviewReuse(root, { plan: id, ref, verification: await verify(id) });
      assert.equal(report.test.status, "passed");
      assert.equal(report.signals.addedCall, true);
      assert.equal(report.signals.providerChanged, id === extend);
      return report;
    };
    const stable = await review();
    assert.equal(stable.status, expected);
    const role = "Calculate wholesale order charges only.";
    const changed = await review(role);
    assert.deepEqual(changed.after.provider.contract, { ...stable.before.provider.contract, role });
    assert.equal(changed.after.provider.bodyHash, stable.after.provider.bodyHash);
    assert.equal(changed.after.target.bodyHash, stable.after.target.bodyHash);
    assert.equal(changed.status, "needs-review");
  }
});

test("pre-edit candidates preserve target-specific choices without saving, selecting, or approving", async t => {
  const { root, original, selection, cli, write } = await fixture(t);
  const task = "standard order charges";
  const before = cli("reuse-candidates", targetId, task);
  assert.equal(before.advisory, true);
  assert.equal(before.targetRef.id, targetId);
  assert.deepEqual(before.candidates.map(item => item.ref), [original]);
  const [chosen] = before.candidates;
  assert.deepEqual(chosen.previous.map(item => item.receipt), [selection]);
  assert.ok(chosen.missing.includes("plan-reason"));
  assert.equal(chosen.graph.calls, 0);
  assert.equal(chosen.role, "Calculate standard order charges.");
  const local = path.join(root, ".llmnav/local");
  assert.deepEqual(await readdir(local), ["selections"]);
  const saved = await rememberSelection(root, chosen.ref);
  const plan = await planReuse(root, { selection: saved.receipt, targetId, decision: "new",
    eligibility: "forbidden", reason: "Legacy rounding is prohibited." });
  const exclusion = await findReuseCandidates(root, { task: " EXCLUDES: shared", targetId });
  assert.deepEqual(exclusion.candidates, []);
  assert.deepEqual(exclusion.declarations, []);
  const previous = await findReuseCandidates(root, { task: "unmatchedzz", targetId });
  assert.deepEqual(previous.candidates.map(item => item.ref.id), [provider]);
  assert.equal(previous.candidates[0].previous[0].receipt, plan.receipt);
  assert.equal(previous.candidates[0].previous[0].reason, plan.record.reason);
  assert.equal(previous.candidates[0].previous[0].eligibility, "forbidden");
  const fresh = await findReuseCandidates(root, { task, targetId: "fees.new" });
  assert.equal(fresh.targetRef, null);
  assert.equal(fresh.candidates[0].graph, null);
  assert.ok(fresh.candidates[0].missing.includes("target-card"));
  assert.ok(!JSON.stringify(fresh).includes(plan.record.reason));
  for (const patch of [{ approach: "alone" }, { conditions: "alone" }, { task: " " }, { targetId: "../invalid" }]) {
    await assert.rejects(findReuseCandidates(root, { task, targetId, ...patch }), TypeError);
  }
  await write("lib.js", library("return 0;"));
  await assert.rejects(findReuseCandidates(root, { task, targetId }), { reason: "stale" });
});

test("candidate history distinguishes a bounded lookup from missing or damaged plans", async t => {
  const { root, plan, cli, original } = await fixture(t);
  const receipt = await plan();
  await recordHandoff(root, [{ title: "Review fees" }]);
  const input = { task: "unmatchedzz", targetId };
  const lookup = options => findReuseCandidates(root, input, options);
  const args = ["reuse-candidates", targetId, input.task];
  const limited = cli(...args, "--limit", "1", "--explain");
  assert.deepEqual(limited, await lookup({ limit: 1, explain: true }));
  assert.equal(limited.historyIncomplete, true);
  assert.equal(limited.history.limitReached, true);
  assert.equal(limited.history.limit, 1);
  assert.deepEqual(limited.candidates, []);
  const full = await lookup({ limit: 1024, explain: true });
  assert.deepEqual(cli(...args, "--explain", "--limit=1024"), full);
  assert.deepEqual(full.history, { mode: "scan", limit: 1024, scanned: 2, limitReached: false, skipped: 0 });
  assert.equal(full.historyIncomplete, false);
  assert.equal(full.candidates[0].previous[0].receipt, receipt);
  const { history, ...plain } = full;
  assert.deepEqual(await lookup(), plain);
  assert.deepEqual(cli(...args, "--limit", "1024"), plain);
  for (const limit of [0, 1025, 1.5, null, "2"]) await assert.rejects(lookup({ limit }), TypeError);
  await assert.rejects(lookup({ explain: "true" }), TypeError);
  const invalid = spawnSync(process.execPath, [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)),
    ...args, "--limit", "1025"], { cwd: root, encoding: "utf8" });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /--limit/u);
  await recallRecords(root, original, { rebuildIndex: true });
  const indexed = await lookup({ explain: true });
  assert.deepEqual(indexed, { ...plain, history: { ...history, mode: "used", limit: 256 } });
  const file = path.join(root, ".llmnav/local/reuse/plans", receipt + ".json");
  await writeFile(file, "damaged");
  const damaged = await lookup({ explain: true });
  assert.equal(damaged.historyIncomplete, true);
  assert.equal(damaged.history.limitReached, false);
  assert.equal(damaged.history.skipped, 1);
  assert.deepEqual(damaged.candidates, []);
  assert.equal(await readFile(file, "utf8"), "damaged");
});

test("an explicitly excluded responsibility is searchable but cannot suggest a reuse provider", async t => {
  const { root, write, rebuild, cli } = await fixture(t);
  await write("lib.js", library(calculation).replace("stability=contract", "excludes=legacy rounding\nstability=contract"));
  await rebuild();
  const task = "excludes: legacy rounding";
  assert.equal(cli("query", task)[0].id, provider);
  assert.deepEqual(cli("reuse-candidates", targetId, task, "--explain").history,
    { mode: "excluded", limit: 256, scanned: 0, limitReached: false, skipped: 0 });
  const result = cli("reuse-candidates", targetId, task);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.declarations, []);
});

test("unindexed declarations never acquire semantic references and malformed indexes fail closed", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-preflight-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "shared.js"), "export function calculateOrderFee(n) { return n + 1; }\n");
  const request = { task: "calculateOrderFee", targetId };
  for (const generated of [false, true]) {
    if (generated) assert.equal((await generateProject(root)).ok, true);
    const result = await findReuseCandidates(root, request);
    assert.deepEqual(result.candidates, []);
    assert.equal(result.declarations[0].symbol, "calculateOrderFee");
    assert.equal(result.declarations[0].id, undefined);
    assert.equal(result.declarations[0].ref, undefined);
    assert.equal(result.historyIncomplete, !generated);
    const details = await findReuseCandidates(root, request, { explain: true });
    assert.deepEqual(details.history, { mode: generated ? "scan" : "missing-index", limit: 256,
      scanned: 0, limitReached: false, skipped: 0 });
  }
  await writeFile(path.join(root, ".llmnav/cache/index.json"), "{");
  await assert.rejects(findReuseCandidates(root, request), /Malformed primary index/u);
});

test("one previous provider remains visible among many task matches, with identical results from the local index", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-candidates-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ["alpha", "beta", "delta", "gamma", "prior"]) {
    const role = name === "prior" ? "Round international tax." : "Calculate the wholesale discount.";
    await writeFile(path.join(root, name + ".js"), "/* llmnav/1 module\nid=shop." + name + "\nrole=" + role +
      "\nowns=pricing rules\nexcludes=payment processing\nstability=contract\n*/\nexport const value = 1;\n");
  }
  assert.equal((await generateProject(root)).ok, true);
  const ref = await resolveProjectRef(root, "shop.prior");
  const { receipt: selection } = await rememberSelection(root, ref);
  await planReuse(root, { selection, targetId, decision: "reuse", reason: "Round before applying discounts." });
  const input = { targetId, task: "wholesale discount" };
  const scan = await findReuseCandidates(root, input);
  assert.equal(scan.candidates.length, 3);
  const prior = scan.candidates.find(item => item.ref.id === ref.id);
  assert.deepEqual(prior.owns, ["pricing rules"]);
  assert.deepEqual(prior.excludes, ["payment processing"]);
  assert.equal(prior.previous[0].selection, selection);
  assert.deepEqual(prior.searchReasons, []);
  await recallRecords(root, ref, { rebuildIndex: true });
  assert.deepEqual(await findReuseCandidates(root, input), scan);
});

test("indexed history finds a plan beyond the directory limit and falls back on inventory change", async t => {
  const { root, original, plan, cli } = await fixture(t);
  const receipt = await plan();
  for (let i = 0; i < 4; i++) await recordHandoff(root, [{ title: "Other task " + i }]);
  const task = "unmatchedzz";
  const lookup = () => findReuseCandidates(root, { task, targetId }, { limit: 2, indexed: true, explain: true });
  const before = await lookup();
  assert.equal(before.historyIncomplete, true);
  assert.deepEqual(before.candidates, []);
  await recallRecords(root, original, { paged: true, rebuildIndex: true });
  const result = await lookup();
  assert.equal(result.history.mode, "used");
  assert.equal(result.history.scanned, 2);
  assert.equal(result.historyIncomplete, false);
  assert.equal(result.candidates[0].previous[0].receipt, receipt);
  assert.deepEqual(cli("reuse-candidates", targetId, task, "--limit", "2", "--indexed", "--explain"), result);
  await assert.rejects(findReuseCandidates(root, { task, targetId }, { indexed: 1 }), TypeError);
  await recordHandoff(root, [{ title: "Invalidate the index" }]);
  assert.deepEqual(await lookup(), before);
});

test("host-bound reuse tool matches CLI history limits and indexed candidates without changing records", async t => {
  const { root, plan, original, cli } = await fixture(t);
  const { createMcpServer } = await import("../src/mcp.js");
  const receipt = await plan();
  await recordHandoff(root, [{ title: "Unrelated" }]);
  await recallRecords(root, original, { paged: true, rebuildIndex: true });
  const local = path.join(root, ".llmnav/local");
  const files = async () => Promise.all((await readdir(local, { recursive: true })).sort()
    .filter(file => file.endsWith(".json")).map(async file => [file, await readFile(path.join(local, file), "utf8")]));
  const before = await files();
  const server = createMcpServer({ root, reuseCandidates: true, autoGenerate: true });
  const name = "llmnav_reuse_candidates";
  const task = "unmatchedzz";
  for (const indexed of [false, true]) {
    const input = { targetId, task, limit: 2, indexed, explain: true, approach: "round", conditions: "usd" };
    const expected = cli("reuse-candidates", targetId, task, "--limit", "2", "--explain",
      "--approach", "round", "--conditions", "usd", ...(indexed ? ["--indexed"] : []));
    if (indexed) assert.equal(expected.candidates[0].previous[0].receipt, receipt);
    else assert.equal(expected.historyIncomplete, true);
    const result = await executeAgentOperation(root, name, input, { reuseCandidates: true });
    assert.equal(result.ok, true);
    assert.deepEqual(result.data, expected);
    const reply = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } });
    assert.deepEqual(JSON.parse(reply.result.content[0].text), result);
  }
  assert.deepEqual(await files(), before);
});

test("a rehashed success claim cannot turn an unchanged implementation into completed work", async t => {
  const { root, plan, verify } = await fixture(t);
  const { saveLocalRecord, receiptDirectories } = await import("../src/evidence-files.js");
  const id = await plan();
  const ref = await resolveProjectRef(root, targetId);
  const verification = await verify(id, 10);
  const original = await reviewReuse(root, { plan: id, ref, verification });
  assert.equal(original.status, "no-change");
  assert.equal(original.test.status, "passed");
  const altered = { ...original, status: "reuse-supported" };
  const { receipt: report } = await saveLocalRecord(root, receiptDirectories.reuse, altered, {}, "Fixture");
  const { receipt } = await recordHandoff(root, [{ title: "Check shared fee", report }]);
  const scope = await buildDecisionIndex(root, [{ kind: "handoff", receipt }, { kind: "reuse", receipt: report }]);
  const replay = await revalidateDecisions(root, scope.receipt, { mode: "full" });
  assert.deepEqual(replay.checks.map(check => check.status), ["review", "no-change"]);
  assert.equal((await resumeHandoff(root, receipt)).steps[0].status, "review");
  assert.deepEqual((await summarizeHandoff(root, receipt)).complete, []);
});
