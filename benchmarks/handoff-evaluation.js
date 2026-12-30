/* llmnav/1 module
id=llmnav.eval.handoff
role=Compare reviewed session recovery outcomes across interruptions, branch changes and partial reversions.
owns=resume success rate|false completion counts|unnecessary rework counts
excludes=automatic patch review|release approval
search=paired handoff evaluation|resume success rate|false completion
invariant=Missing scenarios or false completions cannot meet the point targets.
rel=workflow>llmnav.handoff.resume
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function counts() {
  return { resumed: 0, falseComplete: 0, reworked: 0, successRate: null };
}

function score(total, review) {
  if (!["resumed", "falseComplete", "reworked"].every(key => typeof review?.[key] === "boolean")) {
    throw new TypeError("Supply reviewed boolean flags for both runs.");
  }
  if (review.resumed && !review.falseComplete && !review.reworked) total.resumed++;
  if (review.falseComplete) total.falseComplete++;
  if (review.reworked) total.reworked++;
}

export function evaluateHandoffs(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected paired reviews.");
  const ids = new Set();
  const scenarios = { immediate: 0, branch: 0, partial: 0 };
  const baseline = counts(), candidate = counts();
  for (const row of rows) {
    if (typeof row?.caseId !== "string" || !row.caseId.trim() || ids.has(row.caseId.trim()) ||
      typeof row.scenario !== "string" || !Object.hasOwn(scenarios, row.scenario)) {
      throw new TypeError("Supply unique paired cases for immediate, branch or partial recovery.");
    }
    ids.add(row.caseId.trim());
    scenarios[row.scenario]++;
    score(baseline, row.baseline);
    score(candidate, row.candidate);
  }
  for (const item of [baseline, candidate]) item.successRate = rows.length ? item.resumed / rows.length : null;
  return { baselineVersion: "0.20.11", scenarios, baseline, candidate,
    meetsPointTargets: Object.values(scenarios).every(n => n > 0) && candidate.successRate >= 0.9 &&
      candidate.falseComplete === 0 && candidate.reworked < baseline.reworked };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/handoff-evaluation.js <paired-reviews.json>");
  console.log(JSON.stringify(evaluateHandoffs(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
