import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFailures } from "../benchmarks/failure-evaluation.js";

test("repeat reduction excludes corrected retries and cannot hide blocked retries or missing cohorts", () => {
  const same = Array.from({ length: 5 }, (_, i) => ({
    caseId: String(i), scenario: "same", baseline: i < 4, candidate: i < 3,
  }));
  const changed = { caseId: "fixed", scenario: "changed", baseline: false, candidate: false };
  assert.equal(evaluateFailures(same).meetsPointTargets, false);
  const result = evaluateFailures([...same, changed]);
  assert.equal(result.baselineRate, 0.8);
  assert.equal(result.candidateRate, 0.6);
  assert.equal(result.relativeReduction, 0.25);
  assert.equal(result.meetsPointTargets, true);
  assert.equal(evaluateFailures([...same, { ...changed, candidate: true }]).meetsPointTargets, false);
  assert.equal(evaluateFailures([changed]).candidateRate, null);
  assert.equal(evaluateFailures([same[4], changed]).relativeReduction, null);
  assert.throws(() => evaluateFailures([changed, changed]), TypeError);
  assert.throws(() => evaluateFailures([{ ...changed, candidate: 0 }]), TypeError);
});
