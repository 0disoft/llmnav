import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildDecisionIndex, captureVerificationSnapshot, recordVerification, recordHandoff, revalidateDecisions,
  buildContext, executeAgentOperation, generateProject, initializeProject, queryProject,
  rememberSelection, reselectProjectRef, resolveProjectRef, reviewSelection, showProjectCard,
} from "../src/index.js";
import { createMcpServer } from "../src/mcp.js";

const original = "auth.session";
const rotate = "auth.rotate";
const revoke = "auth.revoke";
const active = id => ({ id, state: "active" });
const redirect = (id, to) => ({ id, state: "redirect", to });
const replace = (id, ...by) => ({ id, state: "replaced", by });
function source(id, role = "Manage active sessions.", invariant = "Require a verified identity.") {
  return ["/* llmnav/1 module", "id=" + id, "role=" + role, "invariant=" + invariant, "stability=contract",
    "*/", "export const session = 1;", ""].join("\n");
}

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-selection-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const registry = path.join(root, ".llmnav/ids.jsonl");
  const directory = path.join(root, ".llmnav/local/selections");
  const file = path.join(root, "src/session.js");
  await mkdir(path.dirname(file));
  await writeFile(path.join(root, "package.json"), '{"name":"sample"}');
  await writeFile(file, source(original));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const [hit] = await queryProject(root, "active sessions");
  const setRegistry = records => writeFile(registry, records.map(record => JSON.stringify(record)).join("\n") + "\n");
  const regenerate = async () => {
    const result = await generateProject(root);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  };
  return { root, file, ref: hit.ref, registry, directory, setRegistry, regenerate };
}

test("review is read-only and records an explicit child after a redirect and role change", async t => {
  const { root, ref, file, registry, directory, setRegistry, regenerate } = await fixture(t);
  const parent = await rememberSelection(root, ref);
  const before = await readFile(path.join(directory, parent.receipt + ".json"), "utf8");
  assert.deepEqual(await Promise.all([rememberSelection(root, ref), rememberSelection(root, ref)]), [parent, parent]);
  await writeFile(file, source(rotate, "Rotate active sessions.", "Reject expired sessions."));
  await setRegistry([redirect(original, rotate), active(rotate)]);
  await regenerate();
  const registryBefore = await readFile(registry, "utf8");
  const review = await reviewSelection(root, parent.receipt);
  assert.equal(review.previous.contract.role, "Manage active sessions.");
  assert.equal(review.candidates.length, 1);
  const [candidate] = review.candidates;
  assert.deepEqual(candidate.changedFields, ["role", "invariant"]);
  assert.equal(candidate.ref.id, rotate);
  assert.equal(candidate.bodyChanged, true);
  assert.deepEqual(await readdir(directory), [parent.receipt + ".json"]);
  await assert.rejects(showProjectCard(root, ref), { reason: "stale" });
  const child = await reselectProjectRef(root, parent.receipt, candidate.ref);
  assert.deepEqual(child.record.parentRef, ref);
  assert.equal(child.record.parentReceipt, parent.receipt);
  assert.deepEqual(child.record.ref, candidate.ref);
  assert.equal((await showProjectCard(root, child.record.ref)).card.id, rotate);
  assert.equal(await readFile(path.join(directory, parent.receipt + ".json"), "utf8"), before);
  assert.equal(await readFile(registry, "utf8"), registryBefore);
  await rm(directory, { recursive: true });
  await assert.rejects(buildContext(root, ref), { reason: "stale" });
  await assert.rejects(reviewSelection(root, parent.receipt), { reason: "unknown" });
});

test("split and converging redirects list unique candidates and reject unrelated or outdated choices", async t => {
  const { root, ref, file, setRegistry, regenerate } = await fixture(t);
  const parent = await rememberSelection(root, ref);
  const snapshot = await captureVerificationSnapshot(root, ["src/session.js"], { completeInputs: true,
    context: { selection: parent.receipt, targetView: ref.view } });
  await writeFile(path.join(root, "result.log"), "private-log");
  const { id: verification } = await recordVerification(root, { snapshot, command: ["private-command"], outcome: "passed", evidence: ["result.log"] });
  const handoff = await recordHandoff(root, [{ title: "Session", selection: parent.receipt, ref, verification }]);
  const scope = await buildDecisionIndex(root, [{ kind: "handoff", receipt: handoff.receipt }]);
  await writeFile(file, source(rotate));
  await writeFile(path.join(root, "src/revoke.js"), source(revoke, "Revoke session credentials."));
  await writeFile(path.join(root, "src/other.js"), source("auth.other", "Inspect user credentials."));
  await setRegistry([replace(original, rotate, "auth.intermediate", revoke), redirect("auth.intermediate", rotate),
    active(rotate), active(revoke), active("auth.other")]);
  await regenerate();
  const result = await reviewSelection(root, parent.receipt);
  assert.equal(result.split, true);
  const explained = await revalidateDecisions(root, scope.receipt, { explain: true });
  assert.ok(explained.guidance.some(row => row.input === "view" && row.action === "reviewSelection" &&
    row.decisions.includes("handoff:" + handoff.receipt)));
  assert.doesNotMatch(JSON.stringify(explained), /private-command|private-log/u);
  assert.deepEqual(result.candidates.map(item => item.ref.id), [revoke, rotate]);
  assert.deepEqual(result.candidates[1].predecessors, ["auth.intermediate", original]);
  const unrelated = await resolveProjectRef(root, "auth.other");
  await assert.rejects(reselectProjectRef(root, parent.receipt, unrelated), { reason: "invalid" });
  const choice = result.candidates[0].ref;
  await writeFile(file, source(rotate, "Refresh active sessions."));
  await assert.rejects(reselectProjectRef(root, parent.receipt, choice), { reason: "stale" });
  await regenerate();
  await assert.rejects(reselectProjectRef(root, parent.receipt, choice), { reason: "stale" });
  const next = await reviewSelection(root, parent.receipt);
  const selected = await reselectProjectRef(root, parent.receipt, next.candidates[0].ref);
  assert.equal(selected.record.ref.id, revoke);
});

test("a reused ID or a move still needs review, and bare refs cannot reconstruct past meaning", async t => {
  const { root, ref, file, regenerate, directory } = await fixture(t);
  const saved = await rememberSelection(root, ref);
  await writeFile(file, source(original, "Revoke session credentials."));
  await rename(file, path.join(root, "src/moved.js"));
  await regenerate();
  const report = await reviewSelection(root, saved.receipt);
  assert.equal(report.candidates[0].moved, true);
  assert.deepEqual(report.candidates[0].changedFields, ["role"]);
  const unknown = await reviewSelection(root, ref);
  const bare = await executeAgentOperation(root, "llmnav_reselect", { ref });
  assert.deepEqual(bare.data, unknown);
  assert.equal(unknown.previous.contract, null);
  assert.equal(unknown.candidates[0].changedFields, null);
  await assert.rejects(rememberSelection(root, ref), { reason: "stale" });
  await assert.rejects(reviewSelection(root, { ...ref, repo: "other" }), { reason: "stale" });
  await assert.rejects(reviewSelection(root, "../receipt"), { reason: "invalid" });
  await writeFile(path.join(directory, saved.receipt + ".json"), "{}");
  await assert.rejects(reviewSelection(root, saved.receipt), { reason: "unknown" });
});

test("retired and missing IDs have no successors, and a cycle blocks even a reachable active branch", async t => {
  const { root, ref, file, setRegistry, regenerate } = await fixture(t);
  const saved = await rememberSelection(root, ref);
  await writeFile(file, source(rotate));
  await setRegistry([{ id: original, state: "retired" }, active(rotate)]);
  await regenerate();
  const retired = await reviewSelection(root, saved.receipt);
  assert.equal(retired.status, "unavailable");
  assert.deepEqual(retired.unavailable, [{ id: original, reason: "retired" }]);
  await setRegistry([active(rotate)]);
  assert.equal((await reviewSelection(root, ref)).unavailable[0].reason, "missing");
  await setRegistry([replace(original, rotate, "auth.loop"), redirect("auth.loop", original), active(rotate)]);
  const blocked = await reviewSelection(root, saved.receipt);
  assert.equal(blocked.status, "cycle");
  assert.deepEqual(blocked.candidates, []);
  await assert.rejects(reselectProjectRef(root, saved.receipt, await resolveProjectRef(root, rotate)), { reason: "invalid" });
});

test("CLI saves only on an explicit choice and MCP can only review", async t => {
  const { root, ref, file, directory, setRegistry, regenerate } = await fixture(t);
  const run = (...args) => {
    const response = spawnSync(process.execPath, [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)),
      ...args, "--root", root, "--json"], { encoding: "utf8" });
    assert.equal(response.status, 0, response.stderr + response.stdout);
    return JSON.parse(response.stdout);
  };
  const { receipt } = run("remember", "sample/" + ref.id, "--view", ref.view);
  await writeFile(file, source(rotate));
  await setRegistry([redirect(original, rotate), redirect("auth.old", rotate), active(rotate)]);
  await regenerate();
  const report = run("reselect", receipt);
  const candidate = report.candidates[0];
  assert.deepEqual(candidate.predecessors, ["auth.old", original]);
  const server = createMcpServer({ root, autoGenerate: true,
    createSession() { throw new Error("Review must not auto-generate or open a cached session."); } });
  const reply = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "llmnav_reselect", arguments: { receipt } } });
  assert.deepEqual(JSON.parse(reply.result.content[0].text).data, report);
  for (const invalid of [{}, { receipt, ref }, { receipt, choose: candidate.ref }, { ref: "bad" }]) {
    assert.equal((await executeAgentOperation(root, "llmnav_reselect", invalid)).error.code, "LNVAP002");
  }
  assert.deepEqual(await readdir(directory), [receipt + ".json"]);
  const child = run("reselect", receipt, "--choose", "sample/" + rotate, "--candidate-view", candidate.ref.view);
  assert.equal(child.record.parentReceipt, receipt);
  assert.equal(child.record.ref.id, rotate);
  assert.equal((await readdir(directory)).length, 2);
});

test("remembering a selection never replaces a conflicting receipt", async t => {
  const { root, ref, directory } = await fixture(t);
  const saved = await rememberSelection(root, ref);
  const file = path.join(directory, saved.receipt + ".json");
  const originalText = await readFile(file, "utf8");
  const conflict = originalText.replace("Manage active sessions.", "Changed externally.");
  assert.notEqual(conflict, originalText);
  await writeFile(file, conflict);
  await assert.rejects(rememberSelection(root, ref), { reason: "unknown" });
  assert.equal(await readFile(file, "utf8"), conflict);
  assert.deepEqual(await readdir(directory), [saved.receipt + ".json"]);
});
