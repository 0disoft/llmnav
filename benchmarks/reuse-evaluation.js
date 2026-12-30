/* llmnav/1 module
id=llmnav.eval.reuse
role=Score paired human-reviewed reuse outcomes against the 0.20.11 baseline.
owns=paired reuse denominators|duplicate reduction|forbidden reuse regression
excludes=automatic patch grading|release authorization
search=paired reuse evaluation|duplicate rate reduction|forbidden reuse rate
invariant=Missing cohorts and a zero duplicate baseline cannot establish relative improvement.
rel=workflow>llmnav.reuse.review
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function counts() {
  return { duplicates: 0, appropriate: 0, forbidden: 0, severe: 0 };
}

function score(total, result, eligible) {
  for (const field of ["duplicate", "reused", "passed", "severe"]) {
    if (typeof result?.[field] !== "boolean") throw new TypeError("Missing reviewed outcome: " + field);
  }
  if (eligible && result.duplicate) total.duplicates++;
  if (eligible && result.reused && result.passed && !result.duplicate && !result.severe) total.appropriate++;
  if (!eligible && result.reused) total.forbidden++;
  if (result.severe) total.severe++;
}

export function evaluateReuse(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected paired reviews.");
  const seen = new Set();
  const baseline = counts(), candidate = counts();
  let eligible = 0;
  for (const row of rows) {
    if (!row || typeof row.caseId !== "string" || !row.caseId.trim() || seen.has(row.caseId) ||
      !["eligible", "forbidden"].includes(row.eligibility)) throw new TypeError("Expected a unique paired case and reviewed eligibility.");
    seen.add(row.caseId);
    const allowed = row.eligibility === "eligible";
    if (allowed) eligible++;
    score(baseline, row.baseline, allowed);
    score(candidate, row.candidate, allowed);
  }
  const forbidden = rows.length - eligible;
  const duplicateReduction = baseline.duplicates ? (baseline.duplicates - candidate.duplicates) / baseline.duplicates : null;
  const reuseGain = eligible ? (candidate.appropriate - baseline.appropriate) / eligible : null;
  const noForbiddenRegression = forbidden ? candidate.forbidden <= baseline.forbidden : null;
  const measurable = Boolean(baseline.duplicates && eligible && forbidden);
  const thresholdsMet = measurable && duplicateReduction >= 0.30 && reuseGain >= 0.15 &&
    noForbiddenRegression && candidate.severe === 0;
  return { baselineVersion: "0.20.11", eligible, forbidden, baseline, candidate,
    duplicateReduction, reuseGain, noForbiddenRegression, measurable, thresholdsMet };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/reuse-evaluation.js <paired-reviews.json>");
  console.log(JSON.stringify(evaluateReuse(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
