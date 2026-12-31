import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateResumeStudy } from "./handoff-evaluation.js";
import { pairedRuns, reviewedGroups } from "./reuse-evaluation.js";

const cohorts = ["eligible", "forbidden", "resume"];

function validateComparison(study) {
  const { conditions, settings, tasks, runs, corpus, minimumTasks } = study;
  if (typeof corpus !== "string" || conditions.length !== 2 || conditions[0].commit === conditions[1].commit ||
    conditions[0].version.trim() === conditions[1].version.trim() || !/^[a-f0-9]{64}$/u.test(corpus)) {
    throw new TypeError("Supply two distinct versions and commits and a shared corpus hash.");
  }
  const kinds = new Map();
  for (const { task, kind } of tasks) {
    if (task !== task.trim() || (kinds.has(task) && kinds.get(task) !== kind)) throw new TypeError("Inconsistent task identity.");
    kinds.set(task, kind);
  }
  for (const row of [...conditions, ...runs]) {
    if ("settings" in row) throw new TypeError("Use one shared settings object.");
    for (const field of ["model", "timeoutMs", "permissions", "command", "mode", "corpus"]) {
      if (Object.hasOwn(row, field) && row[field] !== (field === "corpus" ? corpus : settings[field])) {
        throw new TypeError("Mismatched comparison setting: " + field);
      }
    }
  }
  return Object.fromEntries(cohorts.map(kind => {
    const count = [...kinds.values()].filter(value => value === kind).length;
    const minimum = minimumTasks?.[kind] ?? null;
    if (minimum !== null && (!Number.isSafeInteger(minimum) || minimum < 1)) throw new TypeError("Invalid minimum task count.");
    return [kind, { count, minimum, sufficient: minimum !== null && count >= minimum }];
  }));
}

function resumeStudy(tasks, paired, groups) {
  const pairs = [];
  for (const [i, task] of tasks.entries()) {
    if (task.kind !== "resume") continue;
    const { scenario } = task;
    if (!scenario || groups.some(group => group.rows[i].resumed === undefined)) return null;
    const outcomes = groups.map((group, j) => {
      const { passed, resumed, falseComplete, reworked } = group.rows[i];
      const firstActionMs = paired[j].runs[i].firstActionMs ?? null;
      return { resumed: resumed && passed, falseComplete, reworked, firstActionMs };
    });
    pairs.push({ caseId: String(i), scenario, baseline: outcomes[0], candidate: outcomes[1] });
  }
  if (!pairs.length) return null;
  return evaluateResumeStudy({ baselineVersion: groups[0].condition.version,
    candidateVersion: groups[1].condition.version, pairs });
}

export function compareVersions(study) {
  const paired = pairedRuns(study);
  const samples = validateComparison(study);
  const { mode, model, permissions, command, timeoutMs } = study.settings;
  const runs = paired.map(({ condition, runs }) => ({
    name: condition.name, version: condition.version, commit: condition.commit, total: runs.length,
    passed: runs.filter(run => run.success && !run.timedOut).length,
    found: mode === "control" ? runs.filter(run => run.found === true).length : null,
    timedOut: runs.filter(run => run.timedOut).length, ignored: runs.filter(run => run.ignored).length,
  }));
  const missingReviews = study.runs.filter(run => study.reviews.filter(v => v.id === run.id).length < 2).length;
  const blocked = mode !== "model" ? "scripted-control" : missingReviews ? "missing-reviews" : null;
  const groups = blocked ? null : reviewedGroups(study, paired, true);
  const metrics = groups?.map(group => group.metrics) ?? null;
  const comparison = groups?.[1].comparison;
  const resume = groups ? resumeStudy(study.tasks, paired, groups) : null;
  if (resume && !samples.resume.sufficient) resume.meetsPointTargets = null;
  const observedFalseCompletion = groups?.[1].rows.some(row => row.kind === "resume" && row.falseComplete);
  function check(kind, value, target, passes) {
    const sample = samples[kind];
    const reason = blocked ?? (sample.minimum === null ? "minimum-not-set" : !sample.sufficient ? "insufficient-tasks" :
      value == null ? "missing-denominator" : null);
    return { value: value ?? null, target, status: reason ? "undetermined" : passes ? "met" : "missed", reason };
  }
  const forbiddenDelta = metrics && metrics[1].forbidden.count - metrics[0].forbidden.count;
  const criteria = {
    reuseGain: check("eligible", comparison?.reuseGain, 0.15, comparison?.reuseGain >= 0.15),
    duplicateReduction: check("eligible", comparison?.duplicateReduction, 0.30, comparison?.duplicateReduction >= 0.30),
    reworkReduction: check("resume", comparison?.reworkReduction, 0.30, comparison?.reworkReduction >= 0.30),
    forbiddenDelta: check("forbidden", forbiddenDelta, 0, forbiddenDelta <= 0),
  };
  const statuses = Object.values(criteria).map(item => item.status);
  const status = statuses.includes("missed") || metrics?.[1].severe.count || observedFalseCompletion
    ? "missed" : statuses.includes("undetermined") ? "undetermined" : "met";
  return { baseline: runs[0], candidate: runs[1], corpus: study.corpus, settings: { mode, model, permissions, command, timeoutMs },
    samples, missingReviews, metrics, criteria, resume, status };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/version-comparison.js study.json");
  console.log(JSON.stringify(compareVersions(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
