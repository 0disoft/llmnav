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

test("new-session comparisons require measurable rework and first action time", async () => {
  const { evaluateResumeStudy } = await import("../benchmarks/handoff-evaluation.js");
  const ok = { resumed: true, falseComplete: false, reworked: false };
  const pairs = ["immediate", "partial", "branch", "branch"].map((scenario, i) => ({
    caseId: String(i), scenario,
    baseline: { ...ok, reworked: i === 0, firstActionMs: 40 },
    candidate: { ...ok, firstActionMs: [10, 25, 35, 200][i] },
  }));
  const run = () => evaluateResumeStudy({ baselineVersion: "1.9.0", candidateVersion: "1.19.0", pairs });
  assert.deepEqual(run().medianFirstActionMs, { before: 40, after: 30 });
  assert.equal(run().meetsPointTargets, true);
  pairs[1].candidate.firstActionMs = 26;
  assert.equal(run().meetsPointTargets, false);
  pairs[1].candidate.firstActionMs = null;
  assert.equal(run().timeReduction, null);
  assert.equal(run().meetsPointTargets, false);
  pairs[0].baseline.reworked = false;
  assert.equal(run().reworkReduction, null);
});
