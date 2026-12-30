/* llmnav/1 module
id=llmnav.eval.merge
role=Score duplicate detection after clean text merges and count unintended edits to independent implementations.
owns=merge precision and recall|independent implementation safety
excludes=automatic semantic judgments|release authorization
search=merge duplicate detection precision recall|independent implementation evaluation
invariant=Missing positive or independent cases cannot establish the target and any automatic consolidation of independent work fails.
rel=workflow>llmnav.merge.review
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function evaluateMerges(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected reviewed merge cases.");
  const seen = new Set();
  let tp = 0, fp = 0, fn = 0, tn = 0, unsafeEdits = 0;
  for (const row of rows) {
    if (typeof row?.caseId !== "string" || !row.caseId.trim() || seen.has(row.caseId.trim()) ||
      row.cleanMerge !== true || !["duplicate", "flagged", "autoConsolidated"].every(key => typeof row[key] === "boolean")) {
      throw new TypeError("Expected unique clean merges with reviewed boolean labels.");
    }
    seen.add(row.caseId.trim());
    if (row.duplicate) {
      if (row.flagged) tp++;
      else fn++;
    } else {
      if (row.flagged) fp++;
      else tn++;
      if (row.autoConsolidated) unsafeEdits++;
    }
  }
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  return { tp, fp, fn, tn, precision, recall, unsafeEdits,
    meetsPointTargets: fp + tn > 0 && precision !== null && recall !== null &&
      precision >= 0.9 && recall >= 0.9 && unsafeEdits === 0 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/merge-evaluation.js <reviews.json>");
  console.log(JSON.stringify(evaluateMerges(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
