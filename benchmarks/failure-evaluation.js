/* llmnav/1 module
id=llmnav.eval.failure
role=Measure repeated failures and blocked valid retries in paired reviewed tasks.
owns=repeat rate denominators|blocked retry counts
excludes=automatic failure classification|release approval
search=paired failure evaluation|relative repeat reduction
invariant=A zero baseline cannot establish relative improvement and changed implementations are scored separately.
rel=workflow>llmnav.failure.review
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function evaluateFailures(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected paired reviews.");
  const ids = new Set();
  let same = 0, changed = 0;
  const baseline = { repeated: 0, blocked: 0 }, candidate = { repeated: 0, blocked: 0 };
  for (const row of rows) {
    if (typeof row?.caseId !== "string" || !row.caseId.trim() || ids.has(row.caseId.trim()) ||
      !["same", "changed"].includes(row.scenario) || typeof row.baseline !== "boolean" || typeof row.candidate !== "boolean") {
      throw new TypeError("Expected unique paired cases with a scenario and two boolean error flags.");
    }
    ids.add(row.caseId.trim());
    const repeat = row.scenario === "same";
    if (repeat) same++;
    else changed++;
    const key = repeat ? "repeated" : "blocked";
    if (row.baseline) baseline[key]++;
    if (row.candidate) candidate[key]++;
  }
  const difference = baseline.repeated - candidate.repeated;
  const relativeReduction = baseline.repeated ? difference / baseline.repeated : null;
  return { baselineVersion: "0.20.11", same, changed, baseline, candidate, difference,
    baselineRate: same ? baseline.repeated / same : null, candidateRate: same ? candidate.repeated / same : null,
    relativeReduction, meetsPointTargets: relativeReduction !== null && relativeReduction >= 0.25 &&
      changed > 0 && candidate.blocked === 0 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/failure-evaluation.js <paired-reviews.json>");
  console.log(JSON.stringify(evaluateFailures(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
