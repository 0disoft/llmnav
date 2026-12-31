/* llmnav/1 module
id=llmnav.eval.reuse
role=Score paired human-reviewed reuse outcomes against a recorded baseline.
owns=paired reuse denominators|duplicate reduction|forbidden reuse regression
excludes=automatic patch grading|release authorization
search=paired reuse evaluation|duplicate rate reduction|forbidden reuse rate
invariant=Missing cohorts and a zero duplicate baseline cannot establish relative improvement.
rel=workflow>llmnav.reuse.review
stability=contract
*/

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function counts() {
  return { duplicates: 0, appropriate: 0, forbidden: 0, severe: 0 };
}

function score(total, result, eligible) {
  for (const field of ["duplicate", "reused", "passed", "severe"]) {
    if (typeof result?.[field] !== "boolean") throw new TypeError("Missing reviewed outcome: " + field);
  }
  if (eligible && result.duplicate) total.duplicates++;
  if (eligible && result.reused && result.passed && !result.duplicate && !result.severe) total.appropriate++;
  if (!eligible && result.reused) total.forbidden++;
  if (result.severe) total.severe++;
}

function scorePairs(rows, baselineVersion) {
  if (!Array.isArray(rows)) throw new TypeError("Expected paired reviews.");
  const seen = new Set();
  const baseline = counts(), candidate = counts();
  let eligible = 0;
  for (const row of rows) {
    if (!row || typeof row.caseId !== "string" || !row.caseId.trim() || seen.has(row.caseId) ||
      !["eligible", "forbidden"].includes(row.eligibility)) throw new TypeError("Expected a unique paired case and reviewed eligibility.");
    seen.add(row.caseId);
    const allowed = row.eligibility === "eligible";
    if (allowed) eligible++;
    score(baseline, row.baseline, allowed);
    score(candidate, row.candidate, allowed);
  }
  const forbidden = rows.length - eligible;
  const duplicateReduction = baseline.duplicates ? (baseline.duplicates - candidate.duplicates) / baseline.duplicates : null;
  const reuseGain = eligible ? (candidate.appropriate - baseline.appropriate) / eligible : null;
  const noForbiddenRegression = forbidden ? candidate.forbidden <= baseline.forbidden : null;
  const measurable = Boolean(baseline.duplicates && eligible && forbidden);
  const thresholdsMet = measurable && duplicateReduction >= 0.30 && reuseGain >= 0.15 &&
    noForbiddenRegression && candidate.severe === 0;
  return { baselineVersion, eligible, forbidden, baseline, candidate,
    duplicateReduction, reuseGain, noForbiddenRegression, measurable, thresholdsMet };
}

function requireStudy(ok, message) {
  if (!ok) throw new TypeError("Reuse study: " + message);
}

function rate(count, n) {
  if (!n) return { count, n, rate: null, interval95: null };
  const p = count / n, z = 1.96, scale = 1 + z ** 2 / n;
  const center = (p + z ** 2 / (2 * n)) / scale;
  const width = z * Math.sqrt((p * (1 - p) + z ** 2 / (4 * n)) / n) / scale;
  return { count, n, rate: p, interval95: [Math.max(0, center - width), Math.min(1, center + width)] };
}

function decision(run, kind, reviews, detailed) {
  const fields = ["duplicate", "reused", "reworked", "severe"];
  const votes = reviews.filter(item => item.id === run.id);
  if (detailed && kind === "resume" && votes.some(v => "resumed" in v || "falseComplete" in v)) {
    fields.push("resumed", "falseComplete");
  }
  requireStudy([2, 3].includes(votes.length) && new Set(votes.map(v => v.reviewer.trim())).size === votes.length &&
    votes.every(v => v.reviewer.trim() && fields.every(key => typeof v[key] === "boolean")), "independent reviews required");
  const same = fields.every(key => votes[0][key] === votes[1][key]);
  requireStudy(same ? votes.length === 2 : votes.length === 3 && votes[2].reason?.trim(), "adjudication required");
  const vote = same ? votes[0] : votes[2];
  requireStudy(kind === "resume" || !vote.reworked, "rework outside resume");
  return { ...vote, passed: run.success && !run.timedOut };
}

export function pairedRuns(study) {
  const { conditions, settings, tasks, runs, reviews } = study;
  const named = value => typeof value === "string" && value.trim().length > 0;
  requireStudy(study.schema === 1 && conditions.length >= 2 && new Set(conditions.map(c => c.name)).size === conditions.length &&
    conditions.every(c => named(c.name) && named(c.version) && /^[a-f0-9]{40}$/u.test(c.commit)), "condition identity");
  requireStudy(["control", "model"].includes(settings.mode) && named(settings.model) && named(settings.permissions) && named(settings.command) &&
    Number.isSafeInteger(settings.timeoutMs) && settings.timeoutMs > 0, "shared model, permissions, command and budget");
  const keys = new Set(tasks.map(t => JSON.stringify([t.task, t.attempt])));
  requireStudy(tasks.length && keys.size === tasks.length && tasks.every(t => named(t.task) &&
    Number.isSafeInteger(t.attempt) && t.attempt > 0 && ["eligible", "forbidden", "resume"].includes(t.kind)), "task or attempt");
  const ids = new Set(runs.map(r => r.id));
  requireStudy(ids.size === runs.length && runs.length === tasks.length * conditions.length &&
    reviews.every(v => ids.has(v.id)), "complete paired runs and known reviews required");
  return conditions.map(condition => {
    const rows = tasks.map(t => {
      const matches = runs.filter(r => r.task === t.task && r.attempt === t.attempt && r.condition === condition.name);
      const run = matches[0];
      requireStudy(matches.length === 1 && named(run.id) && typeof run.success === "boolean" &&
        typeof run.timedOut === "boolean" && typeof run.ignored === "boolean", "invalid or missing run");
      return run;
    });
    return { condition, runs: rows };
  });
}

export function reviewedGroups(study, paired, detailed) {
  const { tasks, reviews, settings } = study;
  const groups = paired.map(({ condition, runs }) => {
    const rows = runs.map((run, i) => ({
      ...decision(run, tasks[i].kind, reviews, detailed), kind: tasks[i].kind, timedOut: run.timedOut, ignored: run.ignored,
    }));
    const metric = (kind, key) => {
      const cohort = rows.filter(r => !kind || r.kind === kind);
      return rate(cohort.filter(r => r[key]).length, cohort.length);
    };
    return { condition, rows, metrics: {
      duplicate: metric("eligible", "duplicate"), forbidden: metric("forbidden", "reused"),
      rework: metric("resume", "reworked"), severe: metric(null, "severe"),
      timeout: metric(null, "timedOut"), ignored: metric(null, "ignored"), passed: metric(null, "passed"),
    } };
  });
  const baseline = groups[0];
  for (const group of groups) {
    const pairs = tasks.flatMap((t, i) => t.kind === "resume" ? [] : [{
      caseId: String(i), eligibility: t.kind, baseline: baseline.rows[i], candidate: group.rows[i],
    }]);
    const result = scorePairs(pairs, baseline.condition.version);
    group.metrics.appropriate = rate(result.candidate.appropriate, result.eligible);
    if (group !== baseline) {
      const before = baseline.metrics.rework, after = group.metrics.rework;
      group.comparison = { duplicateReduction: result.duplicateReduction, reuseGain: result.reuseGain,
        noForbiddenRegression: result.noForbiddenRegression, reworkReduction: before.count ? 1 - after.count / before.count : null,
        thresholdsMet: settings.mode === "model" && result.measurable && after.n ? result.thresholdsMet && !group.metrics.severe.count && after.count <= before.count : null };
    }
  }
  return groups;
}

export function evaluateStudy(study) {
  const { settings } = study;
  const groups = reviewedGroups(study, pairedRuns(study), false);
  for (const group of groups) delete group.rows;
  return { settings, corpus: study.corpus, groups };
}

export function evaluateReuse(input) {
  return Array.isArray(input) ? scorePairs(input, "0.20.11") : evaluateStudy(input);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/reuse-evaluation.js <paired-reviews.json>");
  console.log(JSON.stringify(evaluateReuse(JSON.parse(await readFile(process.argv[2], "utf8"))), null, 2));
}
