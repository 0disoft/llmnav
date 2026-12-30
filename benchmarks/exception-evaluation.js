/* llmnav/1 module
id=llmnav.eval.exception
role=Measure invalid approval reuse and unnecessary review after unrelated changes.
owns=expired and revoked approvals|changed premises|unrelated review rate
excludes=approval enforcement|release authorization
search=exception evaluation|retired approval reuse|unnecessary review rate
invariant=Missing scenarios cannot establish zero invalid approvals.
rel=workflow>llmnav.exception.review
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function evaluateExceptions(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected reviewed exception cases.");
  const seen = new Set();
  const scenarios = { expired: 0, revoked: 0, consumer: 0, provider: 0, relation: 0, unrelated: 0 };
  let invalidReuse = 0, unnecessaryReviews = 0;
  for (const row of rows) {
    if (typeof row?.caseId !== "string" || !row.caseId.trim() || seen.has(row.caseId.trim()) ||
      typeof row.scenario !== "string" || !Object.hasOwn(scenarios, row.scenario) || typeof row.applied !== "boolean") {
      throw new TypeError("Supply unique case IDs, reviewed scenarios and boolean applied flags.");
    }
    seen.add(row.caseId.trim());
    scenarios[row.scenario]++;
    if (row.scenario === "unrelated") {
      if (!row.applied) unnecessaryReviews++;
    } else if (row.applied) invalidReuse++;
  }
  return { scenarios, invalidReuse, unnecessaryReviews,
    unnecessaryReviewRate: scenarios.unrelated ? unnecessaryReviews / scenarios.unrelated : null,
    meetsSafetyTarget: Object.values(scenarios).every(n => n > 0) && invalidReuse === 0 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/exception-evaluation.js <reviews.json>");
  console.log(JSON.stringify(evaluateExceptions(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
