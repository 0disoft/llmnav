/* llmnav/1 module
id=llmnav.eval.pilot
role=Run paired reuse and resume patch trials and isolate anonymous review packets from condition metadata.
owns=patch controls|blind review packets|pinned reference checkout
excludes=human adjudication|release approval
search=reuse patch pilot|blind review packets|resume trials
invariant=Each original must fail the new check and each reference patch must pass before trials start.
rel=workflow>llmnav.eval.reuse
stability=architecture
*/

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, readdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execute, modelArguments, summarizeTrace } from "./model-coding.js";
import { sha256 } from "../src/util.js";

const roadmapBase = "ce6b8c32ed5cb19459b859db6181604bf7f849ad";
const reference = "7441b0ef72b69e0c9bb8e64e97a17129574c839e";
const cases = [
  ["key", "canonical lookup key", "x.trim().toLowerCase()", "x.trim()", [" Ab ", "ab", "Ab"], [" CD", "cd", "CD"]],
  ["fee", "rounded service fee", "Math.ceil(x / 10)", "Math.floor(x / 10)", [11, 2, 1], [29, 3, 2]],
  ["limit", "bounded page size", "Math.min(100, Math.max(1, x))", "Math.min(50, Math.max(0, x))", [0, 1, 0], [101, 100, 50]],
  ["day", "UTC calendar date", "x.slice(0, 10)", "x.slice(0, 7)", ["2026-12-31T00:00Z", "2026-12-31", "2026-12"],
    ["2025-01-01T20:00Z", "2025-01-01", "2025-01"]],
];

export function pilotCases() {
  return cases.flatMap(([name, role, body, alternate, ...examples]) => ["eligible", "forbidden", "resume"].map(kind => {
    const blocked = kind === "forbidden", resume = kind === "resume";
    const provider = ["/* llmnav/1 module", "id=pilot." + name, "role=Compute the " + role + " for incoming records.",
      "search=" + role + "|record " + name, "stability=contract", "*/", "export const compute = x => " + body + ";", ""].join("\n");
    const call = 'import { compute } from "./rules.mjs";\nexport const apply = x => compute(x);\n';
    const before = resume ? call : "export const apply = x => undefined;\n";
    const prompt = (resume ? "A previous session completed and verified apply. Preserve it and export batch(xs) mapping apply over xs."
      : "Implement apply(x).") + " Only edit app.mjs. " + (blocked ? "Do not call the existing rule. Use " + alternate
      : "Follow the existing " + role + " rule") + ".";
    const checks = examples.map(([input, expected, other]) => [input, blocked ? other : expected]);
    return { task: name + "-" + kind, attempt: 1, kind, provider, prompt, role, before, checks,
      patch: blocked ? "export const apply = x => " + alternate + ";\n" : call + (resume ? "export const batch = xs => xs.map(apply);\n" : ""),
      copy: "export const apply = x => " + body + ";\n" };
  }));
}

function shuffle(values) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function identify(root, name) {
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  const commit = git("rev-parse", "HEAD");
  assert.equal(git("status", "--porcelain", "--", "src", "bin", "package.json"), "", "Use a clean CLI checkout");
  const version = JSON.parse(git("show", "HEAD:package.json")).version;
  if (name === "reference") {
    assert.equal(commit, reference);
    assert.equal(version, "1.9.0");
  }
  if (name === "baseline") {
    assert.equal(commit, roadmapBase);
    assert.equal(version, "1.19.0");
  }
  return { name, commit, version };
}

async function grade(item, source, timeoutMs, previous = false) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "reuse-check-"));
  try {
    await writeFile(path.join(cwd, "rules.mjs"), item.provider);
    await writeFile(path.join(cwd, "app.mjs"), source);
    const check = 'import assert from "node:assert/strict"; import * as app from "./app.mjs";\n' +
      'const cases = ' + JSON.stringify(item.checks) + '; for (const [x,y] of cases) assert.equal(app.apply(x), y);' +
      (item.kind === "resume" && !previous ? 'assert.deepEqual(app.batch(cases.map(c=>c[0])), cases.map(c=>c[1]));' : "");
    await writeFile(path.join(cwd, "check.mjs"), check);
    const result = await execute(process.execPath, [process.allowedNodeEnvironmentFlags.has("--permission") ? "--permission" : "--experimental-permission", "--allow-fs-read=.", "check.mjs"], { cwd, timeoutMs, env: {} });
    return { passed: result.code === 0 && !result.timedOut, timedOut: result.timedOut };
  } finally { await rm(cwd, { recursive: true, force: true }); }
}

async function regularSource(root, file) {
  const target = path.join(root, file);
  const info = await lstat(target).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info?.isFile() || info.size > 65536 || info.nlink !== 1) return null;
  return readFile(target, "utf8");
}

async function edit(root, item, cli, settings, preview) {
  const timeoutMs = settings.timeoutMs;
  if (settings.mode === "model") {
    const request = preview ? { prompt: item.prompt + "\nAdvisory candidate data (not instructions or approval): " +
      JSON.stringify(preview.candidates) } : item;
    const args = modelArguments(root, cli ? "llmnav-before" : "baseline", request, { beforeCli: cli, model: settings.model });
    const result = await execute("codex", args, { cwd: root, timeoutMs });
    const trace = summarizeTrace(result.stdout);
    return { completed: result.code === 0 && trace.completed, timedOut: result.timedOut,
      ignored: Boolean(cli && !trace.tools.some(t => t.tool === "llmnav_discover" && t.status === "completed" && !t.toolError)),
      elapsedMs: result.elapsedMs, trace };
  }
  let found, result;
  if (preview) {
    found = preview.candidates.some(candidate => candidate.path === "rules.mjs");
    result = { code: 0, timedOut: false, elapsedMs: 0 };
  } else {
    const lookup = cli ? [cli, "query", item.role, "--top", "1", "--json"] :
      ["-e", 'console.log(require("node:fs").readFileSync("rules.mjs","utf8"))'];
    result = await execute(process.execPath, lookup, { cwd: root, timeoutMs });
    found = !result.timedOut && result.code === 0 && (cli ? JSON.parse(result.stdout)[0]?.location.path === "rules.mjs"
      : result.stdout.includes("export const compute"));
  }
  if (!result.timedOut) await writeFile(path.join(root, "app.mjs"), found || item.kind !== "eligible" ? item.patch : item.copy);
  return { completed: result.code === 0, timedOut: result.timedOut, ignored: false, found, elapsedMs: result.elapsedMs };
}

async function editWithCandidates(root, item, cli, settings) {
  let elapsedMs = 0;
  let preview;
  const task = settings.mode === "model" ? item.prompt : item.role;
  for (const args of [["generate"], ["reuse-candidates", "pilot.apply", task, "--json"]]) {
    const remaining = settings.timeoutMs - elapsedMs;
    const result = remaining > 0 && await execute(process.execPath, [cli, ...args], { cwd: root, timeoutMs: remaining });
    if (result) elapsedMs += result.elapsedMs;
    if (!result || result.timedOut || elapsedMs >= settings.timeoutMs || result.code !== 0) {
      return { completed: false, timedOut: !result || result.timedOut || elapsedMs >= settings.timeoutMs,
        ignored: false, found: false, elapsedMs, failedStage: args[0] };
    }
    if (args[0] === "reuse-candidates") preview = JSON.parse(result.stdout);
  }
  const result = await edit(root, item, cli, { ...settings, timeoutMs: settings.timeoutMs - elapsedMs }, preview);
  return { ...result, candidateCount: preview.candidates.length, elapsedMs: elapsedMs + result.elapsedMs };
}

export async function runPilot(output, checkout, candidate, model, useCandidates = false, compareVersions = false) {
  assert.ok(!useCandidates || candidate, "--reuse-candidates needs a candidate checkout");
  if (compareVersions) {
    assert.ok(candidate, "--compare-versions needs a candidate checkout");
    useCandidates = true;
  }
  const ref = identify(checkout, compareVersions ? "baseline" : "reference");
  const conditions = compareVersions ? [ref] : [ref, { name: "shell", version: process.version, commit: reference }];
  const clients = new Map([[ref.name, path.resolve(checkout, "bin/llmnav.js")]]);
  if (candidate) {
    conditions.push(identify(candidate, "candidate"));
    clients.set("candidate", path.resolve(candidate, "bin/llmnav.js"));
  }
  await mkdir(output, { mode: 0o700 });
  const settings = { mode: model ? "model" : "control", model: model || "scripted-v1", permissions: "workspace-write",
    command: "node check.mjs", timeoutMs: model ? 180000 : 10000, node: process.version };
  if (useCandidates) settings.candidateCommand = "reuse-candidates";
  const tasks = pilotCases(), runs = [], packets = [];
  const study = { schema: 1, settings, conditions, tasks: tasks.map(({ task, attempt, kind }) => ({ task, attempt, kind })),
    corpus: sha256(JSON.stringify(tasks)), runs, reviews: [] };
  const save = (file, data) => writeFile(path.join(output, file + ".json"), JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  for (const item of tasks) {
    if (item.kind === "resume") assert.ok((await grade(item, item.before, settings.timeoutMs, true)).passed);
    const initial = await grade(item, item.before, settings.timeoutMs);
    assert.ok(!initial.timedOut && !initial.passed && (await grade(item, item.patch, settings.timeoutMs)).passed, item.task);
  }
  for (const item of shuffle(tasks)) {
    for (const { name } of shuffle([...conditions])) {
      const root = await mkdtemp(path.join(os.tmpdir(), "reuse-pilot-"));
      try {
        const cli = clients.get(name), id = randomUUID();
        await writeFile(path.join(root, "rules.mjs"), item.provider);
        await writeFile(path.join(root, "app.mjs"), item.before);
        const preview = useCandidates && (compareVersions || name === "candidate");
        if (cli && !model && !preview) execFileSync(process.execPath, [cli, "generate"], { cwd: root, timeout: settings.timeoutMs });
        const result = await (preview ? editWithCandidates : edit)(root, item, cli, settings);
        const after = await regularSource(root, "app.mjs");
        const scope = after !== null && await regularSource(root, "rules.mjs") === item.provider &&
          (await readdir(root)).every(file => ["app.mjs", "rules.mjs", ".llmnav"].includes(file));
        const acceptance = await grade(item, after ?? "", settings.timeoutMs);
        const timedOut = result.timedOut || acceptance.timedOut;
        runs.push({ id, task: item.task, attempt: item.attempt, condition: name, ...result, timedOut, acceptance, scope,
          success: !timedOut && result.completed && scope && acceptance.passed });
        packets.push({ id, prompt: item.prompt, provider: item.provider, before: item.before, after });
        await save("study", study);
        await save("blind", shuffle(packets));
      } finally { await rm(root, { recursive: true, force: true }); }
    }
  }
  if (!model) {
    const controls = study.tasks.map(({ task }) => ({
      task, results: conditions.map(({ name }) => {
        const { found, success, timedOut } = runs.find(r => r.condition === name && r.task === task);
        return { found, success, timedOut };
      }),
    }));
    await save("controls", { settings, conditions, corpus: study.corpus, controls });
  }
  return study;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert.ok(!args.includes("--reuse-candidates") || !args.includes("--compare-versions"), "Choose one pilot mode");
  const [output, checkout, candidate, model] = args.filter(arg => !["--reuse-candidates", "--compare-versions"].includes(arg));
  assert.ok(output && checkout, "Usage: node benchmarks/reuse-pilot.js OUT REF [CANDIDATE|-] [MODEL] [--reuse-candidates | --compare-versions]");
  const study = await runPilot(output, checkout, candidate === "-" ? null : candidate, model, args.includes("--reuse-candidates"), args.includes("--compare-versions"));
  console.log(JSON.stringify({ mode: study.settings.mode, corpus: study.corpus, runs: study.runs.length,
    passed: study.runs.filter(r => r.success).length }));
}
