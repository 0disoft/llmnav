/* llmnav/1 module
id=llmnav.eval.combination
role=Count false matches and missed restorations across host-bound repository combinations.
owns=one-sided updates|offline evidence|repository collisions|rollback cohorts
excludes=automatic correctness judgments|release authorization
search=combination evaluation|cross repository false matches|version rollback
invariant=Missing adverse or restored cases cannot establish safe recovery.
rel=workflow>llmnav.combination.review
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function evaluateCombinations(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected reviewed repository combinations.");
  const seen = new Set();
  const scenarios = { consumer: 0, provider: 0, offline: 0, collision: 0, partialRollback: 0, restored: 0 };
  let falseMatches = 0, missedRestorations = 0;
  for (const row of rows) {
    if (typeof row?.caseId !== "string" || !row.caseId.trim() || seen.has(row.caseId.trim()) ||
      typeof row.scenario !== "string" || !Object.hasOwn(scenarios, row.scenario) || typeof row.applicable !== "boolean") {
      throw new TypeError("Supply unique case IDs, reviewed scenarios and boolean applicability.");
    }
    seen.add(row.caseId.trim());
    scenarios[row.scenario]++;
    if (row.scenario === "restored") {
      if (!row.applicable) missedRestorations++;
    } else if (row.applicable) falseMatches++;
  }
  return { scenarios, falseMatches, missedRestorations,
    meetsSafetyTarget: Object.values(scenarios).every(count => count > 0) && !falseMatches && !missedRestorations };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/combination-evaluation.js <reviews.json>");
  console.log(JSON.stringify(evaluateCombinations(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
