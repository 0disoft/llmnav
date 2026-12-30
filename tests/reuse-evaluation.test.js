import assert from "node:assert/strict";
import test from "node:test";
import { evaluateReuse } from "../benchmarks/reuse-evaluation.js";

test("paired scoring keeps unsuccessful runs and refuses incomplete or unsafe cohorts", () => {
  const result = { duplicate: false, reused: false, passed: true, severe: false };
  const rows = Array.from({ length: 20 }, (_, i) => ({
    caseId: "case-" + i, eligibility: "eligible",
    baseline: { ...result, duplicate: i < 10, reused: i >= 10 },
    candidate: { ...result, duplicate: i < 7, reused: i >= 7 },
  }));
  assert.equal(evaluateReuse(rows).measurable, false);
  const blocked = { caseId: "blocked", eligibility: "forbidden", baseline: result, candidate: { ...result } };
  rows.push(blocked);
  const score = evaluateReuse(rows);
  assert.equal(score.duplicateReduction, 0.30);
  assert.equal(score.reuseGain, 0.15);
  assert.equal(score.thresholdsMet, true);
  blocked.candidate.reused = true;
  assert.equal(evaluateReuse(rows).thresholdsMet, false);
  blocked.candidate.reused = false;
  blocked.candidate.severe = true;
  assert.equal(evaluateReuse(rows).thresholdsMet, false);
  blocked.candidate.severe = false;
  rows[8].candidate.passed = false;
  assert.equal(evaluateReuse(rows).reuseGain, 0.10);
  assert.equal(evaluateReuse(rows.slice(10)).duplicateReduction, null);
  assert.throws(() => evaluateReuse([...rows, blocked]), /unique/u);
  assert.throws(() => evaluateReuse([{ ...blocked, baseline: {} }]), /outcome/u);
});
