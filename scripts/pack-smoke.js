import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run the packed-install smoke through `npm run smoke:pack`.");
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !/^--published=\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.test(args[0]))) {
  throw new Error("Supply an exact version such as --published=X.Y.Z or --published=X.Y.Z-alpha.1, or omit the option to test a local build.");
}
const publishedVersion = args[0]?.slice("--published=".length) ?? null;
const temp = await mkdtemp(path.join(os.tmpdir(), "llmnav-pack-smoke-"));
const packDirectory = path.join(temp, "pack");
const project = path.join(temp, "project");

try {
  await mkdir(packDirectory, { recursive: true });
  await mkdir(path.join(project, "src"), { recursive: true });
  let installSource = publishedVersion ? `llmnav@${publishedVersion}` : null;
  let packed = null;
  let filename = null;
  if (!installSource) {
    const packedOutput = JSON.parse(runNpm(["pack", "--json", "--pack-destination", packDirectory], root));
    packed = Array.isArray(packedOutput) ? packedOutput[0] : Object.values(packedOutput)[0];
    filename = packed?.filename;
    if (!filename) throw new Error(`npm pack did not return a filename: ${JSON.stringify(packedOutput)}`);
    installSource = path.join(packDirectory, filename);
  }

  await writeFile(path.join(project, "package.json"), `${JSON.stringify({ name: `123-llmnav-pack-smoke-${"a".repeat(70)}`, private: true }, null, 2)}\n`);
  runNpm(["install", "--ignore-scripts", "--no-audit", "--no-fund", installSource], project);

  const installedPackage = JSON.parse(await readFile(path.join(project, "node_modules", "llmnav", "package.json"), "utf8"));
  if (publishedVersion && installedPackage.version !== publishedVersion) throw new Error("Installed version does not match the requested publication.");
  if (Object.keys(installedPackage.dependencies ?? {}).length !== 0) {
    throw new Error("The packed package has runtime dependencies.");
  }
  const cli = path.join(project, "node_modules", "llmnav", "bin", "llmnav.js");
  run(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { PACKAGE_VERSION, SEARCH_INDEX_ENCODING, SEARCH_INDEX_SCHEMA_VERSION, explainProjectFile } from "llmnav";
if (PACKAGE_VERSION !== ${JSON.stringify(installedPackage.version)} || SEARCH_INDEX_SCHEMA_VERSION !== 2 || SEARCH_INDEX_ENCODING !== "compact-v1" || typeof explainProjectFile !== "function") process.exit(1);`,
    ],
    project,
  );
  await writeFile(
    path.join(project, "src", "rotate.ts"),
    `/* llmnav/1 symbol\nid=auth.session.rotate\nrole=Rotate one refresh-token family and reject replayed tokens.\nsearch=refresh token|token rotation|replay detection\ninvariant=At most one live refresh token exists per family.\nstability=contract\n*/\nexport function rotateSession(): void {}\n`,
  );

  const beforeInvalidInit = (await readdir(project)).sort();
  const invalidInit = runStatus(process.execPath, [cli, "init", "--agents", "copliot", "--root", project], project);
  if (invalidInit.status !== 2 || JSON.stringify((await readdir(project)).sort()) !== JSON.stringify(beforeInvalidInit)) {
    throw new Error("Installed invalid adapter initialization must fail before writing files.");
  }
  const packagePath = path.join(project, "package.json");
  const validManifest = await readFile(packagePath, "utf8");
  const malformedManifest = 'private-input-marker={"name":"consumer"}\n';
  await writeFile(packagePath, malformedManifest);
  const invalidManifest = runStatus(process.execPath, [cli, "init", "--agents", "all", "--package-scripts", "--root", project], project);
  if (invalidManifest.status !== 2 || invalidManifest.stderr.includes("private-input-marker") ||
    JSON.stringify((await readdir(project)).sort()) !== JSON.stringify(beforeInvalidInit) ||
    await readFile(packagePath, "utf8") !== malformedManifest) {
    throw new Error("Installed invalid manifest initialization must preserve files and omit input contents.");
  }
  await writeFile(packagePath, validManifest);
  const agentPath = path.join(project, "AGENTS.md");
  const teamPrefix = "# Consumer instructions\n\nNever publish automatically.\n\n";
  const teamInstructions = teamPrefix + "<!-- llmnav:start -->\nOld protocol.\n<!-- llmnav:end -->\n";
  await writeFile(agentPath, teamInstructions);
  const claudePath = path.join(project, "CLAUDE.md");
  const brokenInstructions = "# Consumer notes\n<!-- llmnav:start -->\n";
  await writeFile(claudePath, brokenInstructions);
  const beforeBrokenInstructions = (await readdir(project)).sort();
  const invalidInstructions = runStatus(process.execPath, [cli, "init", "--agents", "all", "--force", "--package-scripts", "--root", project], project);
  if (invalidInstructions.status !== 2 ||
    JSON.stringify((await readdir(project)).sort()) !== JSON.stringify(beforeBrokenInstructions) ||
    await readFile(agentPath, "utf8") !== teamInstructions || await readFile(claudePath, "utf8") !== brokenInstructions ||
    await readFile(packagePath, "utf8") !== validManifest) {
    throw new Error("Installed initialization must reject broken instructions before bootstrap writes.");
  }
  await writeFile(claudePath, "# Consumer notes\n");
  run(process.execPath, [cli, "init", "--agents", "all", "--root", project], project);
  const updatedInstructions = await readFile(agentPath, "utf8");
  if (!updatedInstructions.startsWith(teamPrefix) || updatedInstructions.includes("Old protocol.")) {
    throw new Error("Installed initialization did not preserve instructions before the managed block.");
  }
  run(process.execPath, [cli, "init", "--agents", "all", "--root", project], project);
  if (await readFile(agentPath, "utf8") !== updatedInstructions) throw new Error("Installed repeated initialization changed managed instructions.");
  const repositoryId = JSON.parse(await readFile(path.join(project, ".llmnav", "config.json"), "utf8")).repositoryId;
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(repositoryId)) throw new Error("Installed initialization inferred an invalid repository ID.");
  const generation = JSON.parse(run(process.execPath, [cli, "generate", "--root", project, "--json"], project));
  if (!generation.ok) throw new Error(`Installed generation failed: ${JSON.stringify(generation)}`);
  run(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { createLlmnavHost } from "llmnav/examples/provider-neutral-host.mjs";
import { createDecisionCache, revalidateDecisions, buildDecisionIndex, recordMergeBase, recordBranchChoice, planReuse, rememberSelection, recordHandoff, approveException, reviewException, revokeException } from "llmnav";
const host = await createLlmnavHost(process.cwd());
const result = await host.execute({ name: "llmnav_query", input: { task: "replayed refresh token" } });
const { receipt } = await rememberSelection(process.cwd(), result.data[0].ref);
const { receipt: plan } = await planReuse(process.cwd(), { selection: receipt, targetId: "auth.session.rotate", decision: "extend", reason: "Review rotation." });
const reuse = await host.execute({ name: "llmnav_reuse", input: { plan, ref: result.data[0].ref } });
if (![approveException, reviewException, revokeException].every(fn => typeof fn === "function")) process.exit(1);
const { receipt: base } = await recordMergeBase(process.cwd(), result.data[0].ref);
const { receipt: branch } = await recordBranchChoice(process.cwd(), { base, ref: result.data[0].ref });
const merge = await host.execute({ name: "llmnav_merge", input: { left: branch, right: branch, ref: result.data[0].ref } });
if (!merge.ok || merge.data.status !== "undetermined") process.exit(1);
const combination = await host.execute({ name: "llmnav_combination", input: { receipt } });
if (!combination.ok || combination.data.status !== "unknown" || combination.data.applicable) process.exit(1);
const invalidPair = await host.execute({ name: "llmnav_exception", input: { receipt, consumer: result.data[0].ref,
  provider: result.data[0].ref, relation: "calls" } });
if (invalidPair.ok || invalidPair.error.code !== "LNVAP002") process.exit(1);
const handoff = await recordHandoff(process.cwd(), [{ title: "Review session expiry" }]);
const scope = await buildDecisionIndex(process.cwd(), [{ kind: "handoff", receipt: handoff.receipt }]);
const cached = await revalidateDecisions(process.cwd(), scope.receipt, { decisionCache: createDecisionCache(),
  cacheScope: { principal: "test", authority: "project", environment: "pack" } });
if (cached.mode !== "cached" || cached.cache.reused !== 0) process.exit(1);
const cachedHost = await createLlmnavHost(process.cwd(), { decisionCache: createDecisionCache(),
  cacheScope: { principal: "test", authority: "project", environment: "pack" } });
const hosted = await cachedHost.execute({ name: "llmnav_revalidate", input: { receipt: scope.receipt } });
if (!hosted.ok || hosted.data.mode !== "cached" || hosted.data.cache.reused !== 0) process.exit(1);
const checked = await host.execute({ name: "llmnav_revalidate", input: { receipt: scope.receipt } });
if (!checked.ok || checked.data.mode !== "compare" || checked.data.skipped.length !== 1) process.exit(1);
const resumed = await host.execute({ name: "llmnav_resume", input: { receipt: handoff.receipt } });
if (!resumed.ok || resumed.data.steps[0]?.status !== "pending") process.exit(1);
const retry = await host.execute({ name: "llmnav_failure", input: { ref: result.data[0].ref, approach: "rotate", conditions: "expired" } });
if (!retry.ok || retry.data.status !== "no-match") process.exit(1);
if (!reuse.ok || reuse.data.status !== "no-change") process.exit(1);
const reviewed = await host.execute({ name: "llmnav_reselect", input: { receipt } });
if (!reviewed.ok || reviewed.data.candidates[0]?.ref.view !== result.data[0].ref.view) process.exit(1);
const explanation = await host.execute({ name: "llmnav_explain", input: { file: "src/rotate.ts" } });
const shown = await host.execute({ name: "llmnav_show", input: { ref: result.data[0].ref } });
const context = await host.execute({ name: "llmnav_context", input: { ref: result.data[0].ref, maxEdges: 0 } });
await host.refresh();
const refreshed = await host.execute({ name: "llmnav_query", input: { task: "replayed refresh token" } });
if (!result.ok || result.data[0]?.id !== "auth.session.rotate" || !explanation.ok || explanation.data.status !== "candidate" || !shown.ok || shown.data.card?.id !== "auth.session.rotate" || !context.ok || context.data.included.length !== 1 || !refreshed.ok || refreshed.data[0]?.id !== "auth.session.rotate") process.exit(1);`,
    ],
    project,
  );
  const results = JSON.parse(run(process.execPath, [cli, "query", "replayed refresh token", "--root", project, "--json"], project));
  if (results[0]?.id !== "auth.session.rotate") {
    throw new Error(`Installed query returned ${results[0]?.id ?? "no result"}.`);
  }
  const explanation = JSON.parse(run(process.execPath, [cli, "explain", "src/rotate.ts", "--root", project, "--json"], project));
  if (explanation.status !== "candidate" || explanation.candidate?.priority !== "low" || explanation.navigationCards[0]?.id !== "auth.session.rotate") {
    throw new Error(`Installed explain returned an unexpected result: ${JSON.stringify(explanation)}`);
  }
  run(process.execPath, [cli, "check", "--root", project], project);
  run(process.execPath, [cli, "generate", "--check", "--root", project], project);
  const fileStatePath = path.join(project, ".llmnav", "cache", "file-state.json");
  const fileState = JSON.parse(await readFile(fileStatePath, "utf8"));
  fileState.indexerVersion -= 1;
  await writeFile(fileStatePath, `${JSON.stringify(fileState, null, 2)}\n`);
  const migrationCheck = runStatus(process.execPath, [cli, "migrate", "--check", "--root", project, "--json"], project);
  if (migrationCheck.status !== 1 || JSON.parse(migrationCheck.stdout).required !== true) {
    throw new Error(`Installed migration check did not report the stale file state: ${migrationCheck.stdout}${migrationCheck.stderr}`);
  }
  const migration = JSON.parse(run(process.execPath, [cli, "migrate", "--write", "--root", project, "--json"], project));
  if (!migration.ok || !migration.applied) throw new Error(`Installed migration failed: ${JSON.stringify(migration)}`);
  run(process.execPath, [cli, "migrate", "--check", "--root", project], project);
  run(process.execPath, [cli, "doctor", "--root", project, "--json"], project);

  console.log(JSON.stringify({
    ok: true,
    package: `${installedPackage.name}@${installedPackage.version}`,
    source: publishedVersion ? "npm-registry" : "local-tarball",
    tarball: filename,
    packageBytes: packed?.size ?? null,
    unpackedBytes: packed?.unpackedSize ?? null,
    runtimeDependencies: 0,
    repositoryId,
    queryResult: results[0].id,
    explainStatus: explanation.status,
  }, null, 2));
} finally {
  if (path.dirname(temp) !== path.resolve(os.tmpdir()) || !path.basename(temp).startsWith("llmnav-pack-smoke-")) {
    throw new Error("Refusing cleanup outside the package smoke directory.");
  }
  await rm(temp, { recursive: true, force: true });
}

function run(command, args, cwd, env = process.env) {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...env, npm_config_update_notifier: "false" },
  });
}

function runNpm(args, cwd) {
  // npm run can export .npmrc policy as an environment override, which newer
  // npm rejects for project installs. The install still uses --ignore-scripts.
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"));
  return run(process.execPath, [npmCli, ...args], cwd, env);
}

function runStatus(command, args, cwd) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, npm_config_update_notifier: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}
