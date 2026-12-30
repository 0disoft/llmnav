import assert from "node:assert/strict";
import test from "node:test";
import { evaluateHandoffs } from "../benchmarks/handoff-evaluation.js";

test("resume scoring requires all three cohorts, less rework, 90 percent success and zero false completions", () => {
  const passed = { resumed: true, falseComplete: false, reworked: false };
  const rows = Array.from({ length: 10 }, (_, i) => ({
    caseId: String(i), scenario: ["branch", "partial"][i] ?? "immediate",
    baseline: { ...passed, reworked: i < 2 }, candidate: { ...passed, resumed: i !== 0 },
  }));
  assert.equal(evaluateHandoffs([]).candidate.successRate, null);
  assert.equal(evaluateHandoffs(rows.slice(1)).meetsPointTargets, false);
  assert.equal(evaluateHandoffs(rows).candidate.successRate, 0.9);
  assert.equal(evaluateHandoffs(rows).meetsPointTargets, true);
  rows[0].candidate.falseComplete = true;
  assert.equal(evaluateHandoffs(rows).meetsPointTargets, false);
  assert.throws(() => evaluateHandoffs([...rows, rows[1]]), TypeError);
  assert.throws(() => evaluateHandoffs([{ ...rows[0], candidate: {} }]), TypeError);
});
