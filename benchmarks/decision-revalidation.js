/* llmnav/1 module
id=llmnav.eval.decisions
role=Compare incremental decision rechecks with full replay on a deterministic synthetic file workload.
owns=decision replay counts|missed invalidations|selective check reduction
excludes=production performance claims|execution time targets
search=decision revalidation benchmark|missed rechecks|reduction in checks
invariant=Every skipped result must have an unchanged full replay digest.
rel=workflow>llmnav.decisions.revalidate
stability=contract
*/

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDecisionIndex, revalidateDecisions } from "../src/decisions.js";
import { captureVerificationSnapshot, recordVerification } from "../src/verification.js";

export async function createDecisionWorkload(root) {
  const items = [];
  for (let i = 0; i < 12; i++) await writeFile(path.join(root, i + ".txt"), "before");
  await writeFile(path.join(root, "run.log"), "synthetic evidence");
  for (let i = 0; i < 120; i++) {
    const snapshot = await captureVerificationSnapshot(root, [i % 12 + ".txt"], { completeInputs: true });
    const { id } = await recordVerification(root, { snapshot, command: ["fixture", String(i)],
      outcome: "passed", evidence: ["run.log"] });
    items.push({ kind: "verification", receipt: id });
  }
  return items;
}

export async function runRevalidationBenchmark() {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-decision-bench-"));
  try {
    const items = await createDecisionWorkload(root);
    const baseline = await buildDecisionIndex(root, items);
    const rounds = [];
    for (const count of [1, 3, 6]) {
      for (let i = 0; i < count; i++) await writeFile(path.join(root, i + ".txt"), "after");
      const selective = await revalidateDecisions(root, baseline.receipt, { mode: "incremental" });
      const full = await revalidateDecisions(root, baseline.receipt, { mode: "full" });
      const expected = new Map([...baseline.checks, ...selective.checks].map(check => [check.receipt, check.digest]));
      const missed = full.checks.filter(check => check.digest !== expected.get(check.receipt)).length;
      rounds.push({ changedFiles: count, full: full.checks.length, selective: selective.checks.length, missed });
    }
    const full = rounds.reduce((n, item) => n + item.full, 0);
    const selective = rounds.reduce((n, item) => n + item.selective, 0);
    const missed = rounds.reduce((n, item) => n + item.missed, 0);
    return { decisions: items.length, rounds, full, selective, missed, reduction: 1 - selective / full,
      meetsPointTargets: baseline.complete && missed === 0 && selective <= full * 0.6 };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await runRevalidationBenchmark(), null, 2));
}
