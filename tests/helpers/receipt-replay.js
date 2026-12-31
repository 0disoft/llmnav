import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { resumeHandoff, revalidateDecisions, summarizeHandoff } from "../../src/index.js";
import { readDecision } from "../../src/decision-evidence.js";
import { sha256, stableStringify } from "../../src/util.js";

// The writer may come from an older release. Do not use current path constants to locate its files.
export async function checkReceiptReplay(writer, { legacyReportStatus = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-replay-"));
  const local = path.join(root, ".llmnav/local");
  const file = (folder, id) => path.join(local, folder, id + ".json");
  const snapshotFiles = async () => {
    const paths = (await readdir(local, { recursive: true })).sort().filter(name => name.endsWith(".json"));
    return Promise.all(paths.map(async name => [name, sha256(await readFile(path.join(local, name)))]));
  };
  async function variant(folder, id, patch) {
    const original = JSON.parse(await readFile(file(folder, id), "utf8"));
    const text = stableStringify(patch(original));
    const key = sha256(text);
    await writeFile(file(folder, key), text, { flag: "wx" });
    return key;
  }
  let cases = 0;
  async function check(receipt, scope, expected, legacyMismatch = false) {
    const before = await snapshotFiles();
    if (expected === "unknown") {
      await assert.rejects(resumeHandoff(root, receipt), { reason: "unknown" });
    } else {
      const resumed = await resumeHandoff(root, receipt);
      assert.deepEqual(resumed.steps.map(step => step.status), [expected]);
      const summary = await summarizeHandoff(root, receipt);
      assert.equal(summary.complete.length, Number(expected === "complete"));
    }
    const full = await revalidateDecisions(root, scope.receipt, { mode: "full", readOnly: true });
    assert.deepEqual(full.checks.map(row => row.status), [expected]);
    const compared = await revalidateDecisions(root, scope.receipt, { mode: "compare", readOnly: true });
    if (legacyMismatch) {
      assert.equal(scope.checks[0].status, "complete");
      assert.equal(compared.reason, "mismatch");
      assert.equal(compared.mode, "full");
      assert.deepEqual(compared.missed, ["handoff:" + receipt]);
    } else assert.deepEqual(compared.missed, []);
    if (compared.skipped.length) {
      assert.equal(compared.shadowCount, 1);
      assert.deepEqual(compared.skipped, [{ kind: "handoff", receipt }]);
      assert.deepEqual(scope.checks, full.checks);
    } else assert.deepEqual(compared.checks, full.checks);
    assert.deepEqual(await snapshotFiles(), before);
    cases++;
  }
  try {
    await mkdir(path.join(root, ".llmnav"));
    await writeFile(path.join(root, ".llmnav/config.json"), '{"repositoryId":"shop"}');
    await writeFile(path.join(root, "fee.mjs"), "/* llmnav/1 symbol\nid=shop.fee\nrole=Calculate charges.\nstability=contract\n*/\nexport function fee() { return 2; }\n");
    await writeFile(path.join(root, "check.log"), "passed\n");
    assert.ok((await writer.generateProject(root)).ok);
    const ref = await writer.resolveProjectRef(root, "shop.fee");
    const { receipt: selection } = await writer.rememberSelection(root, ref);
    const now = () => Date.UTC(2026, 0, 1);
    const snapshot = await writer.captureVerificationSnapshot(root, ["fee.mjs"], {
      now, completeInputs: true, context: { selection, targetView: ref.view },
    });
    const { id: verification } = await writer.recordVerification(root, {
      command: ["fixture"], outcome: "passed", snapshot, evidence: ["check.log"],
    }, { now });
    const step = { title: "Check fee", selection, verification, ref };
    const { receipt } = await writer.recordHandoff(root, [step]);
    const index = id => writer.buildDecisionIndex(root, [{ kind: "handoff", receipt: id }]);
    const scope = await index(receipt);
    assert.equal(scope.complete, true);
    await check(receipt, scope, "complete");
    const future = row => ({ ...row, schemaVersion: 2 });
    for (const [kind, id] of Object.entries({ selection, verification, handoff: receipt })) {
      const folder = kind + "s";
      const name = file(folder, id);
      const saved = await readFile(name);
      const expected = kind === "handoff" ? "unknown" : "review";
      await rm(name);
      await check(receipt, scope, expected);
      await writeFile(name, Buffer.concat([saved, Buffer.from(" ")]));
      await check(receipt, scope, expected);
      await writeFile(name, saved);
      const changed = await variant(folder, id, future);
      await assert.rejects(readDecision(root, { kind, receipt: changed }, {}), { reason: "unknown" });
      const next = kind === "handoff" ? changed : (await writer.recordHandoff(root, [{ ...step, [kind]: changed }])).receipt;
      await check(next, await index(next), expected);
    }
    for (const patch of [future, row => ({ ...row, environment: { ...row.environment, arch: "other" } })]) {
      const changed = await variant("verifications", verification, row => ({ ...row, snapshot: patch(row.snapshot) }));
      const next = await writer.recordHandoff(root, [{ ...step, verification: changed }]);
      await check(next.receipt, await index(next.receipt), "review");
    }
    await check(receipt, scope, "complete");
    // Exercise the other completed-step format, backed by an actual compiler call edge.
    const graph = ".llmnav/imports/code.json";
    const targetId = "shop.total";
    const target = "/* llmnav/1 symbol\nid=shop.total\nrole=Compute total.\nstability=contract\n*/\n";
    const rebuild = async () => {
      const analysis = await writer.analyzeProject(root, {
        language: "javascript", typescriptPath: fileURLToPath(import.meta.resolve("typescript")),
      });
      await writer.writeAnalysis(root, graph, analysis);
      assert.ok((await writer.generateProject(root)).ok);
    };
    await writeFile(path.join(root, ".llmnav/config.json"), JSON.stringify({ repositoryId: "shop", graph: { indexFiles: [graph] } }));
    await writeFile(path.join(root, "total.mjs"), target + "export function total() { return 1; }\n");
    await rebuild();
    const provider = await writer.rememberSelection(root, await writer.resolveProjectRef(root, ref.id));
    const { receipt: plan } = await writer.planReuse(root, { targetId, selection: provider.receipt,
      decision: "reuse", eligibility: "eligible", reason: "Apply the shared fee." });
    await writeFile(path.join(root, "total.mjs"), 'import { fee } from "./fee.mjs";\n' + target + "export function total() { return fee(); }\n");
    await rebuild();
    const after = await writer.captureVerificationSnapshot(root, ["fee.mjs", "total.mjs"], {
      now, completeInputs: true, context: { reusePlan: plan },
    });
    const checked = await writer.recordVerification(root, {
      command: ["fixture"], outcome: "passed", snapshot: after, evidence: ["check.log"],
    }, { now });
    const report = await writer.recordReuse(root, {
      plan, verification: checked.id, ref: await writer.resolveProjectRef(root, targetId),
    });
    assert.equal(report.record.status, "reuse-supported");
    const handoff = async reportId => (await writer.recordHandoff(root, [{ title: "Share fee", report: reportId }])).receipt;
    const success = await handoff(report.receipt);
    const valid = await index(success);
    await check(success, valid, "complete");
    for (const patch of [future, row => ({ ...row, status: "extension-supported" })]) {
      const altered = await handoff(await variant("reuse/reports", report.receipt, patch));
      const original = await index(altered);
      await check(altered, original, "review", legacyReportStatus && patch !== future);
    }
    await rm(file("reuse/plans", plan));
    await check(success, valid, "review");
    return cases;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
