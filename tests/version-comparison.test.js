import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions } from "../benchmarks/version-comparison.js";

function fixture() {
  const conditions = ["baseline", "candidate"].map((name, i) => ({
    name, commit: String(i + 1).repeat(40), version: i ? "1.29.0" : "1.19.0",
  }));
  const tasks = [], runs = [], reviews = [];
  const minimumTasks = { eligible: 20, forbidden: 2, resume: 10 };
  for (const [kind, n] of Object.entries(minimumTasks)) {
    for (let i = 0; i < n; i++) {
      const task = kind + i;
      const scenario = kind === "resume" ? ["immediate", "partial", "branch"][i % 3] : undefined;
      tasks.push({ task, kind, attempt: 1, scenario });
      for (const { name } of conditions) {
        const id = name + task;
        const candidate = name === "candidate";
        const duplicate = kind === "eligible" && i < (candidate ? 7 : 10);
        runs.push({ id, task, attempt: 1, condition: name, success: true, timedOut: false, ignored: false,
          firstActionMs: candidate ? 75 : 100 });
        for (const reviewer of ["A", "B"]) {
          reviews.push({ id, reviewer, duplicate, reused: !duplicate && kind === "eligible", severe: false,
            reworked: kind === "resume" && i < (candidate ? 7 : 10),
            ...(scenario && { resumed: true, falseComplete: false }) });
        }
      }
    }
  }
  return { schema: 1, conditions, corpus: "f".repeat(64), tasks, runs, reviews, minimumTasks,
    settings: { mode: "model", model: "test", permissions: "workspace-write", command: "check", timeoutMs: 1000 } };
}

test("version comparison keeps four roadmap thresholds separate from the broader resume study", () => {
  const study = fixture();
  const report = compareVersions(study);
  assert.equal(report.status, "met");
  assert.equal(report.criteria.reuseGain.value, 0.15);
  assert.equal(report.criteria.duplicateReduction.value, 0.3);
  assert.equal(report.criteria.forbiddenDelta.value, 0);
  assert.equal(report.resume.timeReduction, 0.25);
  assert.equal(report.resume.reworkReduction, report.criteria.reworkReduction.value);
  assert.equal(report.resume.meetsPointTargets, false);
  assert.equal(JSON.stringify(report).includes('"reviewer"'), false);
  for (const key of ["reworked", "reused", "falseComplete", "severe"]) {
    const changed = fixture();
    const id = key === "reused" ? "candidateforbidden0" : "candidateresume8";
    for (const vote of changed.reviews.filter(v => v.id === id)) vote[key] = true;
    assert.equal(compareVersions(changed).status, "missed", key);
  }
  study.minimumTasks.resume++;
  assert.equal(compareVersions(study).resume.meetsPointTargets, null);
  study.minimumTasks.resume--;
  study.runs.find(run => run.id === "candidateeligible10").timedOut = true;
  assert.equal(compareVersions(study).criteria.reuseGain.status, "missed");
});

test("controls, missing votes, repeats and unavailable denominators cannot demonstrate improvement", () => {
  for (const change of [
    s => { s.settings.mode = "control"; },
    s => s.reviews.pop(),
    s => { delete s.minimumTasks; },
    s => { for (const vote of s.reviews) vote.duplicate = false; },
    s => { for (const vote of s.reviews) vote.reworked = false; },
    s => {
      for (const row of [...s.tasks, ...s.runs].filter(row => row.task === "eligible1")) {
        row.task = "eligible0";
        row.attempt = 2;
      }
    },
  ]) {
    const study = fixture();
    change(study);
    assert.equal(compareVersions(study).status, "undetermined");
  }
});

test("reject mismatched conditions, missing pairs and unresolved resume reviews", () => {
  for (const change of [
    s => { s.runs[0].timeoutMs = 2000; },
    s => { s.conditions[1].model = "other"; },
    s => { s.conditions[1].version = s.conditions[0].version; },
    s => { s.runs.pop(); },
    s => { s.reviews[0].reviewer = " B "; },
    s => { s.reviews.at(-1).falseComplete = true; },
  ]) {
    const study = fixture();
    change(study);
    assert.throws(() => compareVersions(study), TypeError);
  }
  const study = fixture();
  study.reviews.at(-1).falseComplete = true;
  study.reviews.push({ ...study.reviews.at(-1), reviewer: "C", reason: "Failed check" });
  assert.equal(compareVersions(study).resume.candidate.falseComplete, 1);
});
