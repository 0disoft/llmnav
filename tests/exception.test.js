import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sha256, stableStringify } from "../src/util.js";
import { fileURLToPath } from "node:url";
import { createDecisionCache, buildDecisionIndex, revalidateDecisions, generateProject, resolveProjectRef, approveException, reviewException, revokeException,
  resumeHandoff, executeAgentOperation } from "../src/index.js";

const expiresAt = "2100-01-01T00:00:00Z";
const card = (id, role, rel = "") => "/* llmnav/1 module\nid=" + id + "\nrole=" + role + "\n" +
  (rel ? "rel=" + rel + "\n" : "") + "stability=contract\n*/\n";
const adapter = card("shop.adapter", "Convert legacy charges.", "workflow>shop.fees") + "export const rate = 1;\n";
const fees = card("shop.fees", "Provide charge rules.") + "export const fee = 3;\n";

async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-exception-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = (file, text) => writeFile(path.join(root, file), text);
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--json"], { cwd: root, encoding: "utf8" }));
  await mkdir(path.join(root, ".llmnav"));
  await write(".llmnav/config.json", '{"repositoryId":"shop"}');
  await write("adapter.js", adapter);
  await write("fees.js", fees);
  await write("rule.txt", "legacy");
  const current = async () => {
    const result = await generateProject(root);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    return { consumer: await resolveProjectRef(root, "shop.adapter"), provider: await resolveProjectRef(root, "shop.fees"), relation: "workflow" };
  };
  const input = { ...await current(), reviewer: "team-billing", reason: "Legacy migration", expiresAt, files: ["rule.txt"] };
  return { root, cli, current, write, input };
}

test("explicit fresh endpoint refs preserve unrelated changes but never transfer a scoped approval", async t => {
  const { root, current, write, input } = await setup(t);
  const { receipt } = await approveException(root, input);
  const { consumer, provider, relation } = input;
  const review = patch => reviewException(root, { consumer, provider, relation, receipt, ...patch });
  assert.equal((await review()).applicable, true);
  assert.equal((await review({ relation: "policy" })).status, "scope-mismatch");
  assert.equal((await review({ consumer: input.provider, provider: input.consumer })).status, "scope-mismatch");
  await write("rule.txt", "new rule");
  assert.equal((await review()).status, "dependencies-changed");
  await rm(path.join(root, "rule.txt"));
  assert.equal((await review()).status, "unverified");
  await write("rule.txt", "legacy");
  await write("other.js", card("shop.other", "Collect notes.") + "export const count = 1;\n");
  await assert.rejects(review(), { reason: "stale" });
  const fresh = await current();
  const kept = await review(fresh);
  assert.notEqual(fresh.consumer.view, input.consumer.view);
  assert.deepEqual(kept.approved.consumer, input.consumer);
  assert.deepEqual(kept.current, fresh);
  assert.equal(kept.applicable, true);
  await assert.rejects(review({ ...fresh, provider: input.provider }), { reason: "stale" });
  const other = await resolveProjectRef(root, "shop.other");
  assert.equal((await review({ ...fresh, consumer: other })).status, "scope-mismatch");
  await write("fees.js", fees.replace("3;", "4;"));
  assert.equal((await review(await current())).status, "provider-changed");
  await write("fees.js", fees.replace("charge rules", "shipping rules"));
  assert.equal((await review(await current())).status, "provider-changed");
  await write("fees.js", fees);
  await write("adapter.js", adapter.replace("1;", "2;"));
  assert.equal((await review(await current())).status, "consumer-changed");
  await write("adapter.js", adapter.replace("workflow>", "policy>"));
  assert.equal((await review(await current())).status, "unverified");
});

test("CLI and agent reviews enforce expiry and persistent revocation, imports remain pending", async t => {
  const { root, cli, input, write } = await setup(t);
  await write("approval.json", JSON.stringify(input));
  const { receipt } = cli("exception-approve", "--file", "approval.json");
  const { consumer, provider, relation } = input;
  const request = { receipt, consumer, provider, relation };
  await write("review.json", JSON.stringify(request));
  const result = cli("exception-review", "--file", "review.json");
  assert.equal(result.applicable, true);
  assert.deepEqual((await executeAgentOperation(root, "llmnav_exception", request)).data, result);
  for (const invalid of [{ revoke: true }, { receipt: "../file" }, { consumer: {} }, { relation: "*" }]) {
    assert.equal((await executeAgentOperation(root, "llmnav_exception", { ...request, ...invalid })).error.code, "LNVAP002");
  }
  const indexed = await buildDecisionIndex(root, [{ kind: "exception", receipt }]);
  assert.equal(indexed.complete, true);
  const cache = { decisionCache: createDecisionCache(), cacheScope: { principal: "owner", authority: "shop", environment: "test" } };
  const cached = now => revalidateDecisions(root, indexed.receipt, { ...cache, now });
  assert.equal((await cached()).checks[0].status, "applicable");
  assert.equal((await cached()).cache.reused, 1);
  const late = await cached(() => Date.parse(expiresAt));
  assert.equal(late.checks[0].status, "expired");
  assert.equal(late.cache.reused, 0);
  assert.equal(late.evidence[0].kind, "validity");
  const due = await revalidateDecisions(root, indexed.receipt, { now: () => Date.parse(expiresAt) });
  const explain = (now, extra) => revalidateDecisions(root, indexed.receipt, { explain: true, now, ...extra });
  const expiration = await explain(() => Date.parse(expiresAt));
  assert.deepEqual(expiration.checks, due.checks);
  assert.deepEqual(expiration.guidance, [{ input: "validity", action: "human-review", decisions: ["exception:" + receipt] }]);
  assert.deepEqual((await explain(() => Date.parse(expiresAt), cache)).guidance, expiration.guidance);
  assert.equal(due.mode, "compare");
  assert.equal(due.checks[0].status, "expired");
  const expired = await reviewException(root, request, { now: () => Date.parse(expiresAt) });
  assert.equal(expired.status, "expired");
  assert.equal(expired.applicable, false);
  assert.equal(cli("exception-revoke", receipt).status, "revoked");
  await revokeException(root, receipt);
  const afterRevocation = await cached();
  assert.equal(afterRevocation.cache.reused, 0);
  assert.equal(afterRevocation.checks[0].status, "revoked");
  assert.equal(afterRevocation.evidence[0].kind, "marker");
  const revoked = await revalidateDecisions(root, indexed.receipt);
  assert.equal(revoked.checks[0].status, "revoked");
  assert.deepEqual((await explain()).guidance, [{ input: "marker", action: "human-review", decisions: ["exception:" + receipt] }]);
  await generateProject(root, { full: true });
  assert.equal(cli("exception-review", "--file", "review.json").status, "revoked");
  await write("old.md", "- [x] Waive migration checks\n");
  const legacy = cli("exception-import", "--file", "old.md");
  assert.equal((await resumeHandoff(root, legacy.receipt)).steps[0].status, "review");
  await assert.rejects(reviewException(root, { ...request, receipt: legacy.receipt }), { reason: "unknown" });
  const file = ".llmnav/local/exceptions/" + receipt + ".json";
  const text = await readFile(path.join(root, file), "utf8");
  await write(file, text.replace("team-billing", "someone"));
  await assert.rejects(reviewException(root, request), { reason: "unknown" });
});

test("unverified directions, missing reviewer, unsafe paths and invalid expiry cannot be approved", async t => {
  const { root, input } = await setup(t);
  for (const patch of [{ bypass: true }, { reviewer: "" }, { reason: " " }, { expiresAt: "2000-01-01T00:00:00Z" },
    { expiresAt: "2099-02-30T00:00:00Z" }, { files: ["../secret"] }, { files: ["missing.txt"] },
    { provider: input.consumer }, { relation: "policy" }, { relation: "calls" },
    { consumer: input.provider, provider: input.consumer }]) {
    await assert.rejects(approveException(root, { ...input, ...patch }), TypeError);
  }
});

test("second-precision approval records use inclusive start and exclusive expiry in live and cached reviews", async t => {
  const { root, input, write } = await setup(t);
  const { consumer, provider, relation } = input;
  const approvedAt = "2030-01-01T00:00:00Z";
  const { record } = await approveException(root, input, { now: () => Date.parse(approvedAt) });
  const text = stableStringify({ ...record, approvedAt, expiresAt });
  const receipt = sha256(text);
  await write(".llmnav/local/exceptions/" + receipt + ".json", text);
  const request = { receipt, consumer, provider, relation };
  const index = await buildDecisionIndex(root, [{ kind: "exception", receipt }], { now: () => Date.parse(approvedAt) });
  const cache = { decisionCache: createDecisionCache(), cacheScope: { principal: "owner", authority: "shop", environment: "test" } };
  for (const [instant, expected] of [
    [Date.parse(approvedAt) - 1, "unverified"], [Date.parse(approvedAt), "applicable"],
    [Date.parse(expiresAt) - 1, "applicable"], [Date.parse(expiresAt), "expired"],
    [Date.parse(expiresAt) + 1000, "expired"],
  ]) {
    const now = () => instant;
    assert.equal((await reviewException(root, request, { now })).status, expected);
    const result = await revalidateDecisions(root, index.receipt, { ...cache, now });
    assert.equal(result.checks[0].status, expected);
  }
});
