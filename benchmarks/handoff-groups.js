// Time a fresh CLI consumer locating its first applicable action, not human decision time.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureVerificationSnapshot, generateProject, recordHandoff, recordVerification,
  rememberSelection, resolveProjectRef } from "../src/index.js";

const candidate = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
const baseline = process.argv[2] ? path.resolve(process.argv[2]) : candidate;
const root = await mkdtemp(path.join(os.tmpdir(), "handoff-groups-"));
const write = (file, data) => writeFile(path.join(root, file), data);
const median = times => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
const before = [], after = [];
const source = n => "/* llmnav/1 symbol\nid=shop.fee\nrole=Calculate fees.\nstability=contract\n*/\nexport function fee(){ return " + n + "; }\n";
try {
  await mkdir(path.join(root, ".llmnav"));
  await write(".llmnav/config.json", '{"repositoryId":"shop"}');
  await write("fee.js", source(1));
  for (let i = 0; i < 600; i++) await write("module-" + i + ".js", "export const value = " + i + ";\n");
  await write("rate.txt", "1");
  await write("check.log", "ok");
  assert.ok((await generateProject(root)).ok);
  const ref = await resolveProjectRef(root, "shop.fee");
  const { receipt: selection } = await rememberSelection(root, ref);
  const receipts = [];
  for (let i = 0; i < 3; i++) {
    const snapshot = await captureVerificationSnapshot(root, ["fee.js", "rate.txt"], {
      completeInputs: true, context: { selection, targetView: ref.view },
    });
    const { id: verification } = await recordVerification(root, { snapshot,
      command: ["fixture", String(i)], outcome: "passed", evidence: ["check.log"] });
    const { receipt } = await recordHandoff(root, [
      { title: "Fee " + i, selection, ref, verification }, { title: "Document " + i },
    ]);
    receipts.push(receipt);
  }
  for (const [scenario, expected] of [["immediate", "pending"], ["partial", "rerun-tests"], ["branch", "refresh-view"]]) {
    if (scenario === "partial") await write("rate.txt", "2");
    if (scenario === "branch") {
      await write("rate.txt", "1");
      await write("fee.js", source(2));
      assert.ok((await generateProject(root)).ok);
    }
    const { view } = await resolveProjectRef(root, "shop.fee");
    const run = grouped => {
      const args = [grouped ? candidate : baseline, "resume", "shop/shop.fee", "--view", view, "--summary", "--json"];
      if (grouped) args.push("--group-by-reason");
      const start = performance.now();
      const result = JSON.parse(execFileSync(process.execPath, args, { cwd: root }));
      const first = grouped ? result.groups[0] : result.summaries[0].review[0] ?? result.summaries[0].next[0];
      const action = first.action ?? first.reason;
      const item = grouped ? first.items[0] : first;
      const receipt = grouped ? item.receipt : result.summaries[0].receipt;
      const elapsed = performance.now() - start;
      assert.equal(action, expected);
      assert.equal(item.position, expected === "pending" ? 2 : 1);
      assert.ok(receipts.includes(receipt));
      assert.equal(result.summaries.length, 3);
      for (const summary of result.summaries) {
        assert.deepEqual(summary.complete.map(step => step.position), scenario === "immediate" ? [1] : []);
      }
      (grouped ? after : before).push(elapsed);
      return result.summaries;
    };
    for (let i = 0; i < 5; i++) {
      const reverse = before.length % 2 === 1;
      assert.deepEqual(run(reverse), run(!reverse));
    }
  }
  console.log(JSON.stringify({ pairs: before.length, falseCompletions: 0, beforeMs: median(before),
    afterMs: median(after), reduction: 1 - median(after) / median(before) }));
} finally {
  await rm(root, { recursive: true, force: true });
}
