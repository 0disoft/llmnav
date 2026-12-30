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

export async function createDecisionWorkload(root, options = {}) {
  if (options.shared) return createSharedWorkload(root, options.repositories);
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

async function createSharedWorkload(root, repositories) {
  const { mkdir } = await import("node:fs/promises");
  const { analyzeProject, writeAnalysis, generateProject, resolveProjectRef, rememberSelection, planReuse,
    recordReuse, recordHandoff, captureCombination, recordCombination } = await import("../src/index.js");
  const write = (file, text) => writeFile(path.join(root, file), text);
  const graph = ".llmnav/imports/code.json";
  const build = async () => {
    await writeAnalysis(root, graph, await analyzeProject(root, { language: "javascript" }));
    if (!(await generateProject(root)).ok) throw new Error("Failed to generate shared consumer.");
  };
  const source = (id, body) => "/* llmnav/1 symbol\nid=fees." + id +
    "\nrole=Calculate " + id + " charges.\nstability=contract\n*/\nexport function " + id + "(amount) { return " + body + "; }\n";
  const members = [];
  for (const { repo, root: location } of repositories) {
    await mkdir(path.join(location, ".llmnav"), { recursive: true });
    const config = location === root ? { graph: { indexFiles: [graph] } } : {};
    await writeFile(path.join(location, ".llmnav/config.json"), JSON.stringify({ repositoryId: repo, ...config }));
    await writeFile(path.join(location, "lib.js"), source("shared", "amount * 3 + 7"));
    if (location === root) continue;
    if (!(await generateProject(location)).ok) throw new Error("Failed to generate shared provider.");
    members.push({ role: "provider", ref: await resolveProjectRef(location, "fees.shared") });
  }
  await write("package.json", '{"type":"module","name":"shop"}');
  await write("checkout.js", source("checkout", "amount"));
  await build();
  const { receipt: selection } = await rememberSelection(root, await resolveProjectRef(root, "fees.shared"));
  const { receipt: plan } = await planReuse(root, { selection, targetId: "fees.checkout", decision: "reuse",
    eligibility: "eligible", reason: "Use shared fee calculation." });
  await write("checkout.js", "import { shared } from './lib.js';\n" + source("checkout", "shared(amount)"));
  await build();
  const ref = await resolveProjectRef(root, "fees.checkout");
  await write("run.log", "synthetic evidence");
  const verify = async snapshot => (await recordVerification(root, { snapshot, command: ["fixture"],
    outcome: "passed", evidence: ["run.log"] })).id;
  const snapshot = await captureVerificationSnapshot(root, ["lib.js", "checkout.js"], { completeInputs: true, context: { reusePlan: plan } });
  const reuse = await recordReuse(root, { ref, plan, verification: await verify(snapshot) });
  if (reuse.record.status !== "reuse-supported") throw new Error("Expected a supported reuse fixture.");
  const items = [{ kind: "reuse", receipt: reuse.receipt }];
  for (let i = 0; i < 4; i++) {
    const handoff = await recordHandoff(root, [{ title: "Checkout task " + i, report: reuse.receipt }]);
    items.push({ kind: "handoff", receipt: handoff.receipt });
  }
  members.push({ role: "consumer", ref, files: ["lib.js"] });
  const joint = await captureCombination(root, { members, completeInputs: true }, { repositories });
  const result = await recordCombination(root, { combination: joint.combination, verification: await verify(joint.snapshot) }, { repositories });
  return [...items, { kind: "combination", receipt: result.receipt }];
}
