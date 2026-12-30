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

function experiment() {
  const settings = { mode: "model", model: "fixture", permissions: "workspace-write", command: "check", timeoutMs: 100 };
  const conditions = ["1.9.0", "shell", "candidate"].map(name => ({ name, version: name, commit: "a".repeat(40) }));
  const tasks = ["eligible", "eligible", "forbidden", "resume"].map((kind, i) => ({ kind, task: kind, attempt: i + 1 }));
  const runs = conditions.flatMap(({ name }) => tasks.map(({ task, attempt }) => ({
    id: name + "-" + attempt, condition: name, task, attempt, success: true, timedOut: false, ignored: false,
  })));
  const reviews = runs.flatMap(({ id, task, condition }) => ["a", "b"].map(reviewer => ({
    id, reviewer, duplicate: task === "eligible" && condition === "1.9.0",
    reused: task === "eligible" && condition !== "1.9.0", reworked: task === "resume" && condition === "1.9.0", severe: false,
  })));
  return { schema: 1, settings, conditions, tasks, runs, reviews };
}

test("studies compare each condition against the pinned reference, keeping ignored and timed-out runs", () => {
  const input = experiment();
  Object.assign(input.runs[8], { timedOut: true, success: false });
  input.runs[9].ignored = true;
  const [ref, shell, candidate] = evaluateReuse(input).groups;
  assert.equal(ref.condition.version, "1.9.0");
  assert.equal(shell.metrics.appropriate.count, 2);
  assert.equal(candidate.metrics.appropriate.n, 2);
  assert.equal(candidate.metrics.appropriate.rate, 0.5);
  assert.ok(candidate.metrics.appropriate.interval95[0] < 0.5 && candidate.metrics.appropriate.interval95[1] > 0.5);
  assert.equal(candidate.metrics.timeout.rate, 0.25);
  assert.equal(candidate.metrics.ignored.rate, 0.25);
  assert.equal(candidate.comparison.duplicateReduction, 1);
  assert.equal(candidate.comparison.reuseGain, 0.5);
  assert.equal(candidate.comparison.reworkReduction, 1);
  assert.equal(candidate.comparison.thresholdsMet, true);
  for (const review of input.reviews.filter(v => v.id === "candidate-3")) review.reused = true;
  assert.equal(evaluateReuse(input).groups[2].comparison.thresholdsMet, false);
});

test("missing cohorts and zero baselines cannot establish improvement", () => {
  const input = experiment();
  for (const review of input.reviews) Object.assign(review, { duplicate: false, reworked: false });
  const result = evaluateReuse(input).groups[1].comparison;
  assert.equal(result.duplicateReduction, null);
  assert.equal(result.reworkReduction, null);
  assert.equal(result.thresholdsMet, null);
  input.tasks[2].kind = "eligible";
  const group = evaluateReuse(input).groups[1];
  assert.equal(group.metrics.forbidden.interval95, null);
  assert.equal(group.comparison.noForbiddenRegression, null);
});

test("review disagreements need an independent adjudicator and paired runs cannot disappear", () => {
  const input = experiment();
  input.reviews[0].duplicate = false;
  assert.throws(() => evaluateReuse(input), /adjudication/u);
  input.reviews.push({ ...input.reviews[0], reviewer: "a", reason: "different behavior" });
  assert.throws(() => evaluateReuse(input), /independent/u);
  input.reviews.at(-1).reviewer = "c";
  assert.equal(evaluateReuse(input).groups[0].metrics.duplicate.count, 1);
  input.runs.pop();
  assert.throws(() => evaluateReuse(input), /paired/u);
  for (const change of [s => s.tasks.push(s.tasks[0]), s => s.conditions[0].commit = "", s => s.settings.model = "",
    s => s.runs[0].condition = "shell", s => s.reviews.pop()]) {
    const invalid = experiment();
    change(invalid);
    assert.throws(() => evaluateReuse(invalid), /Reuse study/u);
  }
});

test("frozen pilot covers four distinct tasks per cohort and both control conditions", async () => {
  const { readFile } = await import("node:fs/promises");
  const { sha256 } = await import("../src/util.js");
  const { pilotCases } = await import("../benchmarks/reuse-pilot.js");
  const frozen = JSON.parse(await readFile(new URL("../benchmarks/results/reuse-controls-1.9.0.json", import.meta.url), "utf8"));
  const cases = pilotCases();
  assert.equal(frozen.corpus, sha256(JSON.stringify(cases)));
  assert.deepEqual(frozen.conditions.map(c => c.name), ["reference", "shell"]);
  assert.equal(frozen.conditions[0].commit, "7441b0ef72b69e0c9bb8e64e97a17129574c839e");
  assert.deepEqual(frozen.controls.map(c => c.task), cases.map(c => c.task));
  for (const kind of ["eligible", "forbidden", "resume"]) assert.equal(cases.filter(c => c.kind === kind).length, 4);
  for (const row of frozen.controls) {
    assert.equal(row.results.length, 2);
    assert.ok(row.results.every(r => r.success && r.found && !r.timedOut));
  }
  const input = experiment();
  input.settings.mode = "control";
  assert.equal(evaluateReuse(input).groups[1].comparison.thresholdsMet, null);
});
