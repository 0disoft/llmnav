import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { pilotCases } from "../benchmarks/reuse-pilot.js";
import { captureVerificationSnapshot, generateProject, planReuse, recallRecords, recordHandoff,
  recordReuse, recordVerification, rememberSelection, resolveProjectRef } from "../src/index.js";

const tasks = pilotCases().filter(item => item.kind === "resume");
const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
const local = ".llmnav/local/";
const index = local + "recall-index.json";

async function project(t, repo = "demo") {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-recall-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".llmnav"));
  await writeFile(path.join(root, ".llmnav/config.json"), JSON.stringify({ repositoryId: repo }));
  for (const item of tasks) await writeFile(path.join(root, item.task + ".mjs"), item.provider);
  assert.equal((await generateProject(root)).ok, true);
  return root;
}

async function save(root, item) {
  const id = "pilot." + item.task.split("-")[0];
  const ref = await resolveProjectRef(root, id);
  const { receipt: selection } = await rememberSelection(root, ref);
  const { receipt: plan } = await planReuse(root, { selection, decision: "extend", reason: "PRIVATE reason", targetId: id });
  const { receipt: report } = await recordReuse(root, { plan, ref });
  const { receipt: handoff } = await recordHandoff(root, [{ title: "PRIVATE step", report }]);
  return { ref, selection, plan, report, handoff };
}

test("four pilot resume targets recover the saved handoff without receipt input, before and after index deletion", async t => {
  const root = await project(t);
  const saved = [];
  for (const item of tasks) saved.push(await save(root, item));
  assert.equal(saved.length, 4);
  const scan = await recallRecords(root, saved[0].ref);
  assert.equal(scan.index, "scan");
  assert.equal(scan.incomplete, false);
  assert.deepEqual(scan.candidates.map(c => c.kind), ["handoff", "reuse", "plan"]);
  assert.equal(scan.total, 4);
  await assert.rejects(readFile(path.join(root, index)), { code: "ENOENT" });
  const built = await recallRecords(root, saved[0].ref, { rebuildIndex: true });
  assert.equal(built.index, "rebuilt");
  assert.deepEqual(built.candidates, scan.candidates);
  assert.doesNotMatch(await readFile(path.join(root, index), "utf8"), /PRIVATE/u);
  for (const { ref, handoff, selection } of saved) {
    const result = await recallRecords(root, ref);
    assert.equal(result.index, "used");
    assert.ok(result.scanned < scan.scanned);
    assert.equal(result.candidates[0].receipt, handoff);
    assert.ok(result.candidates.every(c => c.sameView && c.view === ref.view));
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/u);
    const output = execFileSync(process.execPath, [cli, "recall", ref.repo + "/" + ref.id, "--view", ref.view,
      "--kind", "selection", "--json"], { cwd: root, encoding: "utf8" });
    assert.deepEqual(JSON.parse(output).candidates.map(c => c.receipt), [selection]);
  }
  await rm(path.join(root, index));
  assert.deepEqual(await recallRecords(root, saved[0].ref), scan);
});

test("damaged index falls back without repair, corrupt and missing dependencies cannot surface as matches", async t => {
  const root = await project(t);
  const { ref, plan, selection } = await save(root, tasks[0]);
  const built = await recallRecords(root, ref, { rebuildIndex: true });
  const file = path.join(root, index);
  await writeFile(file, "broken");
  const fallback = await recallRecords(root, ref);
  assert.equal(fallback.index, "scan");
  assert.deepEqual(fallback.candidates, built.candidates);
  assert.equal(await readFile(file, "utf8"), "broken");
  await recallRecords(root, ref, { rebuildIndex: true });
  await writeFile(path.join(root, local, "reuse/plans", plan + ".json"), "{}");
  const altered = await recallRecords(root, ref);
  assert.equal(altered.incomplete, true);
  assert.deepEqual(altered.candidates.map(c => c.receipt), [selection]);
  await rm(path.join(root, local, "selections", selection + ".json"));
  const deleted = await recallRecords(root, ref);
  assert.equal(deleted.index, "scan");
  assert.deepEqual(deleted.candidates, []);
});

test("lookup separates repositories and views, rejects stale input, and never publishes a partial scan", async t => {
  const root = await project(t);
  const other = await project(t, "other");
  const { ref, selection } = await save(root, tasks[0]);
  const foreign = await save(other, tasks[0]);
  const foreignFile = local + "selections/" + foreign.selection + ".json";
  await writeFile(path.join(root, foreignFile), await readFile(path.join(other, foreignFile)));
  await assert.rejects(recallRecords(root, foreign.ref), { reason: "invalid" });
  const limited = await recallRecords(root, ref, { limit: 1, rebuildIndex: true });
  assert.equal(limited.incomplete, true);
  assert.equal(limited.limitReached, true);
  assert.ok(limited.scanned <= 1);
  await assert.rejects(readFile(path.join(root, index)), { code: "ENOENT" });
  await writeFile(path.join(root, tasks[0].task + ".mjs"), tasks[0].provider + "export const change = 1;\n");
  assert.equal((await generateProject(root)).ok, true);
  await assert.rejects(recallRecords(root, ref), { reason: "stale" });
  const current = await resolveProjectRef(root, ref.id);
  const next = await rememberSelection(root, current);
  const results = await recallRecords(root, current, { kind: "selection" });
  assert.deepEqual(results.candidates.map(c => [c.receipt, c.sameView]), [[next.receipt, true], [selection, false]]);
  assert.equal(results.skipped, 1);
  for (const options of [{ kind: "history" }, { limit: 0 }, { top: 101 }, { rebuildIndex: "yes" }]) {
    await assert.rejects(recallRecords(root, current, options), TypeError);
  }
});

test("a new plan target and a selection-backed handoff retain provenance without exposing verification commands", async t => {
  const root = await project(t);
  const ref = await resolveProjectRef(root, "pilot.key");
  const { receipt: selection } = await rememberSelection(root, ref);
  const { receipt: plan } = await planReuse(root, { selection, decision: "reuse", reason: "PRIVATE reason", targetId: "pilot.new" });
  await writeFile(path.join(root, "new.mjs"), tasks[0].provider.replace("pilot.key", "pilot.new"));
  await generateProject(root);
  const target = await resolveProjectRef(root, "pilot.new");
  const { receipt: report } = await recordReuse(root, { ref: target, plan });
  const targetRecords = await recallRecords(root, target, { rebuildIndex: true });
  assert.deepEqual(targetRecords.candidates.map(c => [c.receipt, c.view]), [[report, target.view], [plan, null]]);
  const current = await resolveProjectRef(root, ref.id);
  const snapshot = await captureVerificationSnapshot(root, [tasks[0].task + ".mjs"], { context: { selection, targetView: current.view } });
  const verification = await recordVerification(root, { snapshot, command: ["PRIVATE command"], outcome: "unknown" });
  const handoff = await recordHandoff(root, [{ title: "PRIVATE title", ref: current, selection, verification: verification.id }]);
  const result = await recallRecords(root, current, { kind: "handoff" });
  assert.equal(result.index, "scan");
  assert.equal(result.candidates[0].receipt, handoff.receipt);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/u);
  await rm(path.join(root, verification.path));
  assert.deepEqual((await recallRecords(root, current, { kind: "handoff" })).candidates, []);
});
