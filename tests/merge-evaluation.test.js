import assert from "node:assert/strict";
import test from "node:test";
import { evaluateMerges } from "../benchmarks/merge-evaluation.js";

test("clean merge scoring keeps misses, false alarms and destructive consolidation separate", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    caseId: String(i), cleanMerge: true, duplicate: i < 10, flagged: i < 9 || i === 10, autoConsolidated: false,
  }));
  assert.deepEqual(evaluateMerges(rows), { tp: 9, fp: 1, fn: 1, tn: 1, precision: 0.9, recall: 0.9,
    unsafeEdits: 0, meetsPointTargets: true });
  assert.equal(evaluateMerges(rows.slice(0, 10)).meetsPointTargets, false);
  assert.equal(evaluateMerges(rows.slice(11)).recall, null);
  assert.equal(evaluateMerges(rows.slice(11)).precision, null);
  rows[11].autoConsolidated = true;
  assert.equal(evaluateMerges(rows).meetsPointTargets, false);
  assert.throws(() => evaluateMerges([...rows, rows[0]]), TypeError);
  assert.throws(() => evaluateMerges([{ ...rows[0], cleanMerge: false }]), TypeError);
});
