import assert from "node:assert/strict";
import test from "node:test";
import { evaluateExceptions } from "../benchmarks/exception-evaluation.js";

test("invalid reuse and unnecessary review have separate denominators", () => {
  const rows = ["expired", "revoked", "consumer", "provider", "relation", "unrelated"].map(scenario =>
    ({ caseId: scenario, scenario, applied: false }));
  const incomplete = evaluateExceptions(rows.slice(0, -1));
  assert.equal(incomplete.unnecessaryReviewRate, null);
  assert.equal(incomplete.meetsSafetyTarget, false);
  rows.push({ caseId: "second", scenario: "unrelated", applied: true });
  assert.equal(evaluateExceptions(rows).unnecessaryReviewRate, 0.5);
  assert.equal(evaluateExceptions(rows).meetsSafetyTarget, true);
  rows[0].applied = true;
  assert.equal(evaluateExceptions(rows).invalidReuse, 1);
  assert.equal(evaluateExceptions(rows).meetsSafetyTarget, false);
  assert.throws(() => evaluateExceptions([...rows, rows[0]]), TypeError);
  assert.throws(() => evaluateExceptions([{ ...rows[1], applied: 1 }]), TypeError);
});
