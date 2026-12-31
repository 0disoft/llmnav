import { planReuse, recordFailure, recordHandoff, summarizeHandoff, rememberSelection, recordVerification, captureVerificationSnapshot, buildDecisionIndex, revalidateDecisions } from "../src/index.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { approveException, executeAgentOperation, generateProject, recordMergeBase, recordBranchChoice,
  resolveMerge, resolveProjectRef, reviewMerge, revokeException } from "../src/index.js";

const code = (id, owns, provider, value = 1) => "/* llmnav/1 module\nid=shop." + id +
  "\nrole=Implement " + id + ".\nowns=" + owns + (provider ? "\nrel=workflow>shop." + provider : "") +
  "\nstability=contract\n*/\nexport const value = " + value + ";\n";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-merge-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = (file, text) => writeFile(path.join(root, file), text);
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgSign=false", "-c", "core.autocrlf=false", ...args], { cwd: root, encoding: "utf8" });
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--json"], { cwd: root, encoding: "utf8" }));
  const generate = async () => {
    const result = await generateProject(root);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  };
  const ref = name => resolveProjectRef(root, "shop." + name);
  await mkdir(path.join(root, ".llmnav"));
  await write(".llmnav/config.json", '{"repositoryId":"shop"}');
  for (const id of ["orders", "fee", "tax"]) await write(id + ".js", code(id, id));
  git("init", "-q", "-b", "main");
  git("add", "orders.js", "fee.js", "tax.js");
  git("commit", "-qm", "base");
  await generate();
  const anchor = await ref("orders");
  const { receipt: base } = cli("merge-base", "shop/shop.orders", "--view", anchor.view);
  return { root, write, git, cli, generate, ref, base };
}

test("clean Git merge exposes parallel implementations, provider and exception differences without editing either branch", async t => {
  const { root, write, git, cli, generate, ref, base } = await fixture(t);
  async function branch(name, provider, allow) {
    git("checkout", "-qb", name, "main");
    await write(name + ".js", code(name, "price rounding", provider));
    git("add", name + ".js");
    git("commit", "-qm", name);
    await generate();
    const pair = { consumer: await ref(name), provider: await ref(provider), relation: "workflow" };
    const choice = { base, ref: pair.consumer, provider: pair.provider };
    if (allow) {
      const approved = await approveException(root, { ...pair, reviewer: "owner", reason: "Migration",
        expiresAt: "2100-01-01T00:00:00Z" }, { now: () => Date.parse("2026-12-30T00:00:00Z") });
      choice.exception = { receipt: approved.receipt, relation: pair.relation };
    }
    await write("branch.json", JSON.stringify(choice));
    return cli("merge-branch", "--file", "branch.json").receipt;
  }
  const left = await branch("north", "fee", true);
  // Each branch starts with the original registry, while local decision receipts survive.
  for (const file of ["ids.jsonl", "order.lock"]) await rm(path.join(root, ".llmnav", file), { force: true });
  const right = await branch("south", "tax", false);
  git("merge", "--no-ff", "-qm", "combine", "north");
  assert.equal(git("ls-files", "-u"), "");
  await generate();
  const input = { left, right, ref: await ref("north") };
  const original = git("status", "--porcelain", "--untracked-files=no");
  await write("merge.json", JSON.stringify(input));
  const report = cli("merge-review", "--file", "merge.json");
  assert.deepEqual(report.findings, ["possible-duplicate", "different-provider", "exception-conflict"]);
  assert.equal(report.responsibility, "owns");
  assert.equal(report.left.state, "retained");
  assert.equal(report.right.state, "retained");
  assert.deepEqual((await executeAgentOperation(root, "llmnav_merge", input)).data, report);
  assert.equal((await executeAgentOperation(root, "llmnav_merge", { ...input, decision: "select" })).error.code, "LNVAP002");
  assert.equal((await reviewMerge(root, { ...input, left: right, right: left })).status, "review");
  const decision = { ...input, decision: "keep-independent", reason: "Different regional rules" };
  await write("resolution.json", JSON.stringify(decision));
  const saved = cli("merge-resolve", "--file", "resolution.json");
  assert.deepEqual(saved, await resolveMerge(root, decision));
  assert.deepEqual(saved.record.parents, [left, right]);
  assert.deepEqual(saved.record.selection.ref, input.ref);
  assert.equal(saved.record.exception, undefined);
  const scope = await buildDecisionIndex(root, [{ kind: "merge", receipt: saved.receipt }]);
  assert.equal(scope.complete, true);
  assert.equal((await revalidateDecisions(root, scope.receipt)).checks.length, 0);
  const { receipt: selection } = await rememberSelection(root, input.ref);
  const snapshot = await captureVerificationSnapshot(root, ["north.js"], { completeInputs: true,
    context: { selection, targetView: input.ref.view } });
  await write("branch.log", "test output");
  const { id: verification } = await recordVerification(root, { snapshot, command: ["fixture"], outcome: "passed", evidence: ["branch.log"] });
  const handoff = await recordHandoff(root, [{ title: "North", selection, ref: input.ref, verification }]);
  const summary = now => summarizeHandoff(root, handoff.receipt, { evidence: { merge: input }, now });
  assert.equal((await summarizeHandoff(root, handoff.receipt)).merge, null);
  const current = await summary();
  assert.deepEqual(current.merge.findings, report.findings);
  assert.equal(current.merge.exceptions[0].status, "applicable");
  assert.equal(current.complete.length, 1);
  const duringReview = await summary(() => {
    writeFileSync(path.join(root, "branch.log"), "withdrawn");
    return Date.parse("2026-12-31T00:00:00Z");
  });
  assert.equal(duringReview.merge.exceptions[0].status, "applicable");
  assert.deepEqual(duringReview.complete, []);
  assert.equal(duringReview.review[0].action, "rerun-tests");
  await write("branch.log", "test output");
  const expired = await summary(() => Date.parse("2100-01-01T00:00:00Z"));
  assert.equal(expired.merge.exceptions[0].status, "expired");
  assert.equal(expired.review[0].action, "human-review");
  assert.deepEqual(expired.complete, []);
  await revokeException(root, report.left.exception.receipt);
  assert.equal((await summary()).merge.exceptions[0].status, "revoked");
  const evidence = { merge: structuredClone(input) };
  const pending = summarizeHandoff(root, handoff.receipt, { evidence });
  evidence.merge.ref.id = "shop.south";
  delete evidence.merge;
  const revoked = await pending;
  assert.equal(revoked.merge.exceptions[0].status, "revoked");
  assert.equal(revoked.review[0].reason, "exception-review");
  assert.deepEqual(revoked.complete, []);
  assert.equal((await summarizeHandoff(root, handoff.receipt, { evidence })).complete.length, 1);
  const rechecked = await revalidateDecisions(root, scope.receipt);
  assert.equal(rechecked.mode, "compare");
  assert.equal(rechecked.checks[0].receipt, saved.receipt);
  assert.equal(git("status", "--porcelain", "--untracked-files=no"), original);
  assert.equal(await readFile(path.join(root, "south.js"), "utf8"), code("south", "price rounding", "tax"));
  await write("south.js", code("south", "tax audit", "tax"));
  await assert.rejects(resolveMerge(root, decision), { reason: "stale" });
  await generate();
  await assert.rejects(reviewMerge(root, input), { reason: "stale" });
  const stale = await summary();
  assert.equal(stale.merge, null);
  assert.deepEqual(stale.unavailable, ["merge"]);
  assert.deepEqual(stale.complete, []);
  const updated = await reviewMerge(root, { ...input, ref: await ref("north") });
  assert.equal(updated.right.state, "changed");
  assert.ok(!updated.findings.includes("possible-duplicate"));
});

test("unrelated, identical, missing and corrupted branch histories cannot authorize a resolution", async t => {
  const { root, write, generate, ref, base } = await fixture(t);
  const anchor = await ref("orders");
  const other = await recordMergeBase(root, await ref("tax"));
  const { receipt: left } = await recordBranchChoice(root, { base, ref: anchor });
  const { receipt: right } = await recordBranchChoice(root, { base: other.receipt, ref: await ref("fee") });
  const input = { left, right, ref: anchor };
  for (const patch of [{}, { right: left }, { right: "f".repeat(64) }]) {
    assert.equal((await reviewMerge(root, { ...input, ...patch })).status, "undetermined");
    await assert.rejects(resolveMerge(root, { ...input, ...patch, decision: "select", reason: "Manual" }), /undetermined/);
  }
  await assert.rejects(reviewMerge(root, { ...input, left: "../file" }), TypeError);
  await write("orders.js", code("orders", "orders", null, 2));
  await generate();
  const current = await ref("orders");
  const changed = await recordBranchChoice(root, { base, ref: current });
  const valid = { left, right: changed.receipt, ref: current };
  assert.deepEqual((await reviewMerge(root, valid)).findings, ["divergent-implementation"]);
  assert.equal((await resolveMerge(root, { ...valid, decision: "select", reason: "Use latest" })).record.kind, "resolution");
  await assert.rejects(resolveMerge(root, { ...valid, decision: "keep-independent", reason: "Both" }), TypeError);
  await write(".llmnav/local/merges/branch/" + left + ".json", "{}");
  assert.equal((await reviewMerge(root, valid)).status, "undetermined");
});

test("independent responsibilities remain separate and revoked approvals cannot be attached", async t => {
  const { root, write, generate, ref, base } = await fixture(t);
  await write("round.js", code("round", "round amount", "fee"));
  await write("audit.js", code("audit", "record payment", "fee"));
  await generate();
  const provider = await ref("fee"), consumer = await ref("round");
  const { receipt } = await approveException(root, { consumer, provider, relation: "workflow",
    reviewer: "qa", reason: "Temporary", expiresAt: "2100-01-01T00:00:00Z" });
  const request = { base, ref: consumer, provider, exception: { receipt, relation: "workflow" } };
  const pending = recordBranchChoice(root, request);
  request.exception.receipt = "a".repeat(64);
  request.exception = null;
  const saved = await pending;
  assert.deepEqual(saved.record.exception, { receipt, relation: "workflow" });
  const withoutException = await recordBranchChoice(root, request);
  assert.equal(withoutException.record.exception, null);
  assert.notEqual(saved.receipt, withoutException.receipt);
  await revokeException(root, receipt);
  const choice = { base, ref: consumer, provider };
  await assert.rejects(recordBranchChoice(root, { ...choice, exception: { receipt, relation: "workflow" } }), /not applicable/);
  await assert.rejects(recordBranchChoice(root, { ...choice, approval: receipt }), TypeError);
  const left = await recordBranchChoice(root, choice);
  const right = await recordBranchChoice(root, { base, ref: await ref("audit"), provider });
  const report = await reviewMerge(root, { left: left.receipt, right: right.receipt, ref: consumer });
  assert.deepEqual(report.findings, []);
  await write("fee.js", code("fee", "fee", null, 7));
  await generate();
  const revised = await recordBranchChoice(root, { base, ref: await ref("audit"), provider: await ref("fee") });
  const comparison = await reviewMerge(root, { left: left.receipt, right: revised.receipt, ref: await ref("round") });
  assert.deepEqual(comparison.findings, ["divergent-provider"]);
  assert.equal(comparison.left.provider.state, "changed");
  await write(".llmnav/local/merges/base/" + base + ".json", "broken");
  assert.equal((await reviewMerge(root, { left: left.receipt, right: revised.receipt, ref: await ref("round") })).status,
    "undetermined");
});

test("parallel plans compare only linked reasons, failures and live candidate facts without resolving the merge", async t => {
  const { root, write, git, cli, generate, ref, base } = await fixture(t);
  const { receipt: selection } = await rememberSelection(root, await ref("fee"));
  const plan = async (name, decision, reason) => (await planReuse(root, {
    selection, targetId: "shop." + name, decision, reason,
  })).receipt;
  const north = await plan("north", "reuse", "Preserve rounding");
  const unrelated = await plan("north", "new", "Unrelated experiment");
  const south = await plan("south", "new", "Independent regional rule");
  const branch = async name => {
    git("checkout", "-qb", name, "main");
    await write(name + ".js", code(name, "rounding"));
    git("add", name + ".js");
    git("commit", "-qm", name);
    await generate();
    return { base, ref: await ref(name), provider: await ref("fee") };
  };
  const a = await branch("north");
  await write("failure.log", "rounding mismatch");
  const snapshot = await captureVerificationSnapshot(root, ["north.js", "fee.js"], {
    completeInputs: true, context: { reusePlan: north },
  });
  const verification = (await recordVerification(root, { snapshot, command: ["check-rounding"],
    outcome: "failed", evidence: ["failure.log"] })).id;
  const failed = await recordFailure(root, { ref: a.ref, plan: north, verification, kind: "functional",
    approach: "round", conditions: "regional" });
  const failure = { receipt: failed.receipt, scenario: failed.record.scenario };
  await assert.rejects(recordBranchChoice(root, { ...a, failure }), /branch plan/);
  await assert.rejects(recordBranchChoice(root, { ...a, plan: unrelated, failure }), /current failure/);
  await assert.rejects(recordBranchChoice(root, { ...a, plan: south }), /match/);
  await assert.rejects(recordBranchChoice(root, { ...a, provider: await ref("tax"), plan: north }), /match/);
  await write("choice.json", JSON.stringify({ ...a, plan: north, failure }));
  const left = cli("merge-branch", "--file", "choice.json").receipt;
  const other = await recordBranchChoice(root, { ...a, plan: unrelated });
  const live = await reviewMerge(root, { left, right: other.receipt, ref: a.ref });
  assert.deepEqual(live.findings, ["plan-conflict"]);
  assert.equal(live.left.reuse.failure.status, "warning");
  assert.equal(live.right.reuse.failure, null);
  for (const file of ["ids.jsonl", "order.lock"]) await rm(path.join(root, ".llmnav", file), { force: true });
  const b = await branch("south");
  const right = (await recordBranchChoice(root, { ...b, plan: south })).receipt;
  git("merge", "--no-ff", "-qm", "combine", "north");
  await generate();
  const input = { left, right, ref: await ref("north") };
  await write("merge.json", JSON.stringify(input));
  const report = cli("merge-review", "--file", "merge.json");
  assert.deepEqual(report, await reviewMerge(root, input));
  assert.deepEqual(report, (await executeAgentOperation(root, "llmnav_merge", input)).data);
  assert.deepEqual(report.findings, ["possible-duplicate", "plan-conflict"]);
  assert.equal(report.left.reuse.reason, "Preserve rounding");
  assert.equal(report.right.reuse.reason, "Independent regional rule");
  assert.equal(report.left.reuse.failure.status, "historical");
  assert.equal(report.left.reuse.failure.verification, verification);
  assert.equal(report.left.reuse.current.graph.calls, 0);
  assert.deepEqual(report.left.reuse.current.graph.evidence.gaps, ["no-analysis", "no-confirmed-call"]);
  assert.ok(!JSON.stringify(report).includes("Unrelated experiment"));
  await assert.rejects(readFile(path.join(root, ".llmnav/local/merges/resolution")), { code: "ENOENT" });
  const current = await rememberSelection(root, input.ref);
  const checked = await captureVerificationSnapshot(root, ["north.js"], { completeInputs: true,
    context: { selection: current.receipt, targetView: input.ref.view } });
  await write("merged.log", "passed");
  const passing = await recordVerification(root, { snapshot: checked, command: ["check-merged"],
    outcome: "passed", evidence: ["merged.log"] });
  const handoff = await recordHandoff(root, [{ title: "Review rounding", selection: current.receipt,
    ref: input.ref, verification: passing.id }]);
  const linked = () => summarizeHandoff(root, handoff.receipt, { evidence: { merge: input }, groupByReason: true });
  assert.equal((await summarizeHandoff(root, handoff.receipt)).complete.length, 1);
  const conflict = await linked();
  assert.deepEqual(conflict.complete, []);
  assert.deepEqual(conflict.groups, [{ status: "review", reason: "plan-conflict", action: "human-review",
    items: [{ receipt: handoff.receipt, position: 1, title: "Review rounding" }] }]);
  const saved = await resolveMerge(root, { ...input, decision: "select", reason: "Reviewer choice" });
  const scope = await buildDecisionIndex(root, [{ kind: "merge", receipt: saved.receipt }]);
  assert.equal(scope.complete, true);
  assert.equal((await revalidateDecisions(root, scope.receipt)).checks.length, 0);
  await write("failure.log", "changed");
  assert.equal((await revalidateDecisions(root, scope.receipt)).checks[0].receipt, saved.receipt);

  assert.equal((await reviewMerge(root, input)).left.reuse.failure.status, "stale");
  await write(".llmnav/local/verifications/" + verification + ".json", "{}");
  const damaged = await reviewMerge(root, input);
  assert.deepEqual(damaged.left.reuse.failure, { status: "unknown" });
  assert.equal(damaged.left.reuse.reason, "Preserve rounding");
  await write(".llmnav/local/reuse/plans/" + north + ".json", "{}");
  const missing = await reviewMerge(root, input);
  assert.deepEqual(missing.left.reuse, { status: "unknown" });
  assert.deepEqual(missing.findings, ["possible-duplicate"]);
  const unavailable = await linked();
  assert.deepEqual(unavailable.complete, []);
  assert.equal(unavailable.groups[0].reason, "plan-unavailable");
});
