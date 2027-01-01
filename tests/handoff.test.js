import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sha256, stableStringify } from "../src/util.js";
import { getVerification, generateProject, resolveProjectRef, rememberSelection, recordVerification, recordHandoff,
  importHandoff, resumeHandoff, summarizeHandoff, findHandoffSummaries, buildDecisionIndex, executeAgentOperation } from "../src/index.js";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-handoff-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = (file, text) => writeFile(path.join(root, file), text);
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgSign=false", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8" });
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--json"], { cwd: root, encoding: "utf8" }));
  await mkdir(path.join(root, ".llmnav"));
  await write(".llmnav/config.json", '{"repositoryId":"shop"}');
  const code = n => "/* llmnav/1 symbol\nid=shop.fee\nrole=Calculate charges.\nstability=contract\n*/\nexport function fee() { return " + n + "; }\n";
  await write("fee.mjs", code(1));
  await write("rate.txt", "1");
  git("init", "-q", "-b", "base");
  git("add", "rate.txt", "fee.mjs");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "work");
  await generateProject(root);
  const before = await resolveProjectRef(root, "shop.fee");
  const { receipt: selection } = await rememberSelection(root, before);
  await write("fee.mjs", code(2));
  await write("rate.txt", "2");
  await generateProject(root);
  const ref = await resolveProjectRef(root, "shop.fee");
  const verify = async (file, patch = {}) => {
    const snapshot = cli("snapshot", "fee.mjs", file, "--selection", selection, "--view", ref.view, "--complete-inputs");
    assert.deepEqual(snapshot.context, { selection, targetView: ref.view });
    const command = [process.execPath, "--input-type=module", "-e",
      "import {fee} from './fee.mjs'; if (fee() !== 2) process.exit(1); console.log(fee());"];
    await write(file + ".log", execFileSync(command[0], command.slice(1), { cwd: root, encoding: "utf8" }));
    return (await recordVerification(root, { snapshot, command, evidence: [file + ".log"], outcome: "passed", ...patch })).id;
  };
  return { root, write, git, cli, selection, ref, verify, before };
}

test("missing step slots are rejected before writing an unreadable handoff", async t => {
  const { root } = await fixture(t);
  const steps = Array(2);
  steps[1] = { title: "Second" };
  await assert.rejects(async () => recordHandoff(root, steps), /step title/u);
  const { receipt } = await recordHandoff(root, [{ title: "First" }, steps[1]]);
  assert.deepEqual(await readdir(path.join(root, ".llmnav/local/handoffs")), [receipt + ".json"]);
  assert.deepEqual((await resumeHandoff(root, receipt)).steps.map(step => step.title), ["First", "Second"]);
});

test("handoff rejects verification completed before capture but accepts equal timestamps", async t => {
  const { root, write, selection, ref, verify } = await fixture(t);
  const original = await verify("rate.txt");
  const directory = ".llmnav/local/verifications";
  const row = JSON.parse(await readFile(path.join(root, directory, original + ".json"), "utf8"));
  for (const offset of [0, -1]) {
    const finishedAt = new Date(Date.parse(row.startedAt) + offset).toISOString();
    const text = stableStringify({ ...row, finishedAt });
    const verification = sha256(text);
    await write(directory + "/" + verification + ".json", text);
    const { receipt } = await recordHandoff(root, [{ title: "Fee", selection, ref, verification }]);
    const [step] = (await resumeHandoff(root, receipt)).steps;
    assert.equal(step.status, offset === 0 ? "complete" : "review");
    if (offset < 0) await assert.rejects(getVerification(root, verification), /completion precedes/u);
  }
});

test("a reported pass without a log cannot complete a handoff or seed an incremental decision", async t => {
  const { root, cli, selection, ref, verify } = await fixture(t);
  const context = { selection, targetView: ref.view };
  const verified = await verify("rate.txt");
  const { receipt } = await getVerification(root, verified, { context, details: true });
  const { snapshot, command, outcome } = receipt;
  assert.equal(snapshot.completeInputs, true);
  const unproven = await recordVerification(root, { snapshot, command, outcome }, {
    now: () => Date.parse(receipt.finishedAt),
  });
  for (const [verification, covered] of [[verified, true], [unproven.id, false]]) {
    const check = await getVerification(root, verification, { context });
    assert.equal(check.outcome, "passed");
    assert.equal(check.sourceMatch, "matches");
    assert.equal(check.environmentMatch, "matches");
    assert.equal(check.evidenceMatch, covered ? "matches" : "unknown");
    assert.equal(check.applicability, covered ? "matches" : "unknown");

    const { receipt: handoff } = await recordHandoff(root, [{ title: "Fee", selection, ref, verification }]);
    const [step] = (await resumeHandoff(root, handoff)).steps;
    assert.equal(step.status, covered ? "complete" : "review");
    assert.equal(step.reason, covered ? "passed" : "unknown");
    const scope = await buildDecisionIndex(root, [{ kind: "handoff", receipt: handoff }]);
    assert.equal(scope.complete, covered);
    assert.equal(scope.checks[0].status, step.status);
    if (!covered) {
      assert.equal(scope.index, null);
      const replay = cli("revalidate", scope.receipt, "--mode", "incremental");
      assert.equal(replay.mode, "full");
      assert.equal(replay.reason, "incomplete");
      assert.deepEqual(replay.skipped, []);
      assert.deepEqual(replay.checks, scope.checks);
    }
  }
});

test("handoff coverage survives a verification larger than the public detail budget", async t => {
  const { root, write, selection, ref, verify } = await fixture(t);
  const verification = await verify("rate.txt", { command: Array(17).fill("x".repeat(3900)) });
  const { receipt } = await recordHandoff(root, [{ title: "Fee", selection, ref, verification }]);
  const step = async () => (await resumeHandoff(root, receipt)).steps[0];
  assert.equal((await step()).status, "complete");
  await write("rate.txt", "3");
  assert.equal((await step()).status, "review");
});

test("a new process preserves verified steps, detects partial rollback and rechecks a different branch without edits", async t => {
  const { root, write, git, cli, selection, ref, verify, before } = await fixture(t);
  const steps = [
    { title: "Update rate", selection, ref, verification: await verify("rate.txt") },
    { title: "Check fee", selection, ref, verification: await verify("fee.mjs") },
    { title: "Review limits", unverified: true }, { title: "Add documentation" },
  ];
  await write("steps.json", JSON.stringify(steps));
  const saved = cli("handoff", "--file", "steps.json");
  assert.deepEqual(await recordHandoff(root, steps), saved);
  const resume = () => resumeHandoff(root, saved.receipt);
  const statuses = async () => (await resume()).steps.map(step => step.status);
  const initial = cli("resume", saved.receipt);
  assert.equal(initial.steps[0].provenance, "caller-reported");
  assert.deepEqual(initial.steps[0].selectedRef, before);
  assert.deepEqual(initial.steps[0].targetRef, ref);
  assert.notEqual(before.view, ref.view);
  assert.deepEqual(initial, await resume());
  assert.deepEqual((await executeAgentOperation(root, "llmnav_resume", { receipt: saved.receipt })).data, initial);
  assert.deepEqual(await statuses(), ["complete", "complete", "review", "pending"]);
  const summary = () => cli("resume", saved.receipt, "--summary");
  const first = summary();
  assert.deepEqual(first, await summarizeHandoff(root, saved.receipt));
  assert.deepEqual(first.complete.map(step => step.position), [1, 2]);
  assert.deepEqual(first.review.map(step => step.position), [3]);
  assert.deepEqual(first.next.map(step => step.position), [4]);
  assert.deepEqual(first.complete[0].selectedRef, before);
  assert.deepEqual(first.complete[0].targetRef, ref);
  const unavailable = await summarizeHandoff(root, saved.receipt, { evidence: { scope: "f".repeat(64) } });
  assert.deepEqual(unavailable.unavailable, ["scope"]);
  assert.deepEqual(unavailable.complete, first.complete);
  await assert.rejects(summarizeHandoff(root, saved.receipt, { evidence: { scope: "../bad" } }), TypeError);
  for (const args of [[saved.receipt], ["shop/shop.fee", "--summary", "--view", ref.view]]) {
    const invalid = spawnSync(process.execPath, [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)),
      "resume", ...args, "--repositories=/missing.json"], { cwd: root, encoding: "utf8" });
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /summary|Select a handoff/u);
  }
  const lookup = cli("resume", "shop/shop.fee", "--view", ref.view, "--summary");
  assert.deepEqual(lookup, await findHandoffSummaries(root, ref));
  assert.deepEqual(lookup.summaries, [first]);
  const scope = await buildDecisionIndex(root, [{ kind: "handoff", receipt: saved.receipt }]);
  await write("evidence.json", JSON.stringify({ scope: scope.receipt }));
  await write("rate.txt", "1");
  const partial = cli("resume", saved.receipt, "--summary", "--file", "evidence.json");
  assert.deepEqual(partial.complete.map(step => step.position), [2]);
  assert.deepEqual(partial.guidance, [{ scope: scope.receipt, input: "file", action: "rerun-tests" }]);
  assert.equal(partial.review[0].action, "rerun-tests");
  assert.deepEqual(await statuses(), ["review", "complete", "review", "pending"]);
  await write("rate.txt", "2");
  git("commit", "-qam", "fee update");
  git("checkout", "-q", "base");
  assert.deepEqual(await statuses(), ["review", "review", "review", "pending"]);
  await generateProject(root);
  assert.deepEqual(await statuses(), ["review", "review", "review", "pending"]);
  assert.deepEqual(summary().complete, []);
  assert.equal(summary().review[0].action, "refresh-view");
  const failure = { ref, approach: "adjustment", conditions: "rate-2" };
  const stale = await summarizeHandoff(root, saved.receipt, { evidence: { failure } });
  assert.deepEqual(stale.unavailable, ["failure"]);
  assert.deepEqual(stale.warnings, []);
  assert.deepEqual(stale.complete, []);
  await assert.rejects(summarizeHandoff(root, saved.receipt, { evidence: { failure: { ...failure, ref: {} } } }), { reason: "invalid" });
  assert.equal(git("branch", "--show-current").trim(), "base");
  git("checkout", "-q", "work");
  await generateProject(root);
  assert.deepEqual(await statuses(), ["complete", "complete", "review", "pending"]);
  assert.deepEqual(summary(), first);
  await write("fee.mjs", "export const fee = () => 3;\n");
  assert.deepEqual(await statuses(), ["review", "review", "review", "pending"]);
  assert.equal(await readFile(path.join(root, "fee.mjs"), "utf8"), "export const fee = () => 3;\n");
});

test("a passing check recorded for both symbols completes only the selected one", async t => {
  const { root, write, cli, selection } = await fixture(t);
  await write("tax.mjs", "/* llmnav/1 symbol\nid=shop.tax\nrole=Calculate tax.\nstability=contract\n*/\nexport function tax() { return 3; }\n");
  assert.equal((await generateProject(root)).ok, true);
  const fee = await resolveProjectRef(root, "shop.fee");
  const tax = await resolveProjectRef(root, "shop.tax");
  assert.notEqual(tax.view, fee.view);
  const snapshot = ref => cli("snapshot", "fee.mjs", "tax.mjs", "--selection", selection, "--view", ref.view, "--complete-inputs");
  const taxSnapshot = snapshot(tax);
  const feeSnapshot = snapshot(fee);
  const command = [process.execPath, "--input-type=module", "-e",
    "import {fee} from './fee.mjs'; import {tax} from './tax.mjs'; if (fee() !== 2 || tax() !== 3) process.exit(1); console.log('ok');"];
  await write("both.log", execFileSync(command[0], command.slice(1), { cwd: root, encoding: "utf8" }));
  const verify = async snapshot => (await recordVerification(root, {
    snapshot, command, evidence: ["both.log"], outcome: "passed",
  })).id;
  const { receipt } = await recordHandoff(root, [
    { title: "Tax", selection, ref: tax, verification: await verify(taxSnapshot) },
    { title: "Fee", selection, ref: fee, verification: await verify(feeSnapshot) },
  ]);
  const { steps } = await resumeHandoff(root, receipt);
  assert.deepEqual(steps.map(step => [step.status, step.reason]), [["review", "selection-mismatch"], ["complete", "passed"]]);
  const summary = await summarizeHandoff(root, receipt);
  assert.deepEqual(summary.complete.map(step => step.position), [2]);
  assert.deepEqual(summary.review.map(step => [step.position, step.action]), [[1, "reviewSelection"]]);
});

test("untrusted lists, tampering, failed checks and missing receipts never claim completion", async t => {
  const { root, write, cli, selection, ref, verify } = await fixture(t);
  await write("legacy.md", "# Done\r\n- [X] Fee\r\n- [ ] Review\r\n1. Report\r\n");
  const legacy = cli("handoff", "--markdown", "--file", "legacy.md");
  assert.deepEqual(legacy, await importHandoff(root, "legacy.md"));
  assert.deepEqual((await resumeHandoff(root, legacy.receipt)).steps.map(step => [step.title, step.status]),
    [["Fee", "review"], ["Review", "review"], ["Report", "review"]]);
  const snapshot = cli("snapshot", "rate.txt", "--selection", selection, "--view", ref.view, "--complete-inputs");
  await write("result.log", "fixture");
  const put = async patch => (await recordVerification(root, { command: ["fixture"], outcome: "passed",
    evidence: ["result.log"], snapshot: { ...snapshot, ...patch } })).id;
  const unchecked = await recordHandoff(root, [
    { title: "Missing source", selection, ref, verification: await put({}) },
    { title: "Unbound", selection, ref, verification: await put({ context: {} }) },
    { title: "Partial", selection, ref, verification: await put({ completeInputs: false }) },
  ]);
  assert.deepEqual((await resumeHandoff(root, unchecked.receipt)).steps.map(step => step.reason), ["incomplete", "stale", "unknown"]);
  const claim = { title: "Claim", selection, ref, verification: await verify("fee.mjs", { outcome: "failed" }) };
  const { receipt } = await recordHandoff(root, [claim, { title: "Missing", report: "a".repeat(64) }]);
  assert.deepEqual((await resumeHandoff(root, receipt)).steps.map(step => step.reason), ["failed", "unknown"]);
  await write(".llmnav/local/verifications/" + claim.verification + ".json", "{}");
  assert.equal((await resumeHandoff(root, receipt)).steps[0].status, "review");
  await write(".llmnav/local/handoffs/" + receipt + ".json", "{}");
  await assert.rejects(resumeHandoff(root, receipt), { reason: "unknown" });
  await assert.rejects(importHandoff(root, "../legacy.md"), TypeError);
  for (const steps of [[claim, claim], [{ title: "Done", done: true }], [{ title: "Incomplete", selection }], [], Array(33).fill({ title: "test" })]) {
    await assert.rejects(async () => recordHandoff(root, steps), TypeError);
  }
  for (const input of [{ receipt: "../legacy.md" }, { receipt, restore: true }]) {
    assert.equal((await executeAgentOperation(root, "llmnav_resume", input)).error.code, "LNVAP002");
  }
});

test("reason groups preserve receipt positions and independent live checks across sessions", async t => {
  const { root, write, cli, selection, ref, verify } = await fixture(t);
  const verified = { title: "Fee", selection, ref, verification: await verify("rate.txt") };
  const failed = { title: "Fee", selection, ref, verification: await verify("fee.mjs", { outcome: "failed" }) };
  const pending = { title: "Check rules" };
  const first = await recordHandoff(root, [verified, pending, { ...pending, unverified: true }]);
  const second = await recordHandoff(root, [pending, failed, verified]);
  const third = await recordHandoff(root, [verified]);
  const options = { groupByReason: true };
  const lookup = () => cli("resume", "shop/shop.fee", "--view", ref.view, "--summary", "--group-by-reason");
  const before = lookup();
  assert.deepEqual(before, await findHandoffSummaries(root, ref, options));
  assert.deepEqual(before.summaries, (await findHandoffSummaries(root, ref)).summaries);
  assert.equal(before.summaries.length, 3);
  assert.ok(before.summaries.every(row => row.complete.length === 1));
  assert.deepEqual(before.groups.at(-1), { status: "pending", reason: "pending", action: "pending",
    items: before.summaries.filter(row => row.next.length).map(row => ({
      receipt: row.receipt, position: row.receipt === first.receipt ? 2 : 1, title: pending.title,
    })) });
  assert.equal(before.groups.length, 3);
  assert.deepEqual((await summarizeHandoff(root, third.receipt, options)).groups, []);
  await write("rate.txt", "1");
  const after = lookup();
  assert.ok(after.summaries.every(row => !row.complete.length));
  assert.deepEqual(after.summaries, (await findHandoffSummaries(root, ref)).summaries);
  const stale = after.groups.find(group => group.reason === "stale");
  assert.equal(stale.action, "rerun-tests");
  assert.deepEqual(stale.items, after.summaries.map(row => ({
    receipt: row.receipt, position: row.receipt === second.receipt ? 3 : 1, title: verified.title,
  })));
  assert.deepEqual(after.groups.find(group => group.reason === "failed"), {
    status: "review", reason: "failed", action: "rerun-tests",
    items: [{ receipt: second.receipt, position: 2, title: failed.title }],
  });
  const single = cli("resume", first.receipt, "--summary", "--group-by-reason");
  assert.deepEqual(single, await summarizeHandoff(root, first.receipt, options));
  assert.deepEqual(single.groups.map(group => group.reason), ["stale", "unverified", "pending"]);
  assert.deepEqual(single.groups.flatMap(group => group.items.map(item => item.position)), [1, 3, 2]);
  await assert.rejects(findHandoffSummaries(root, ref, { groupByReason: 1 }), TypeError);
  await assert.rejects(summarizeHandoff(root, first.receipt, { groupByReason: null }), TypeError);
  const invalid = spawnSync(process.execPath, [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)),
    "resume", first.receipt, "--group-by-reason"], { cwd: root, encoding: "utf8" });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /--summary/u);
});
