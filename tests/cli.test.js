import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli.js";
import { initializeProject } from "../src/initializer.js";

test("snapshot treats every argument after -- as an input path, even output and global flags", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-literal-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  for (const files of [["--output", "source.txt", "--complete-inputs"], ["--output=source.txt", "source.txt"],
    ["--version", "--help", "-v", "-h", "--root"]]) {
    for (const file of files) await writeFile(path.join(root, file), "original");
    const result = spawnSync(process.execPath, [cli, "snapshot", "--root", root, "--", ...files], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    for (const file of files) assert.equal(await readFile(path.join(root, file), "utf8"), "original");
    const snapshot = JSON.parse(result.stdout);
    assert.equal(snapshot.completeInputs, false);
    assert.deepEqual(Object.keys(snapshot.sourceHashes), [...files].sort());
  }
});

test("snapshot consumes short flag names as output values and honors standalone flags", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-short-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  await writeFile(path.join(root, "source.txt"), "original");
  const run = (...args) => spawnSync(process.execPath, [cli, "snapshot", "source.txt", ...args],
    { cwd: root, encoding: "utf8" });
  for (const name of ["-h", "-v"]) {
    const standalone = run("--output", name, name);
    assert.equal(standalone.status, 0, standalone.stderr);
    assert.match(standalone.stdout, name === "-h" ? /^llmnav /u : /^\d+\./u);
    assert.ok(!(await readdir(root)).includes(name));
    const result = run("--output", name, "--json");
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { path: name, sourceCount: 1 });
    const snapshot = JSON.parse(await readFile(path.join(root, name), "utf8"));
    assert.deepEqual(Object.keys(snapshot.sourceHashes), ["source.txt"]);
  }
});

test("snapshot rejects output aliases of its inputs without changing the source", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-snapshot-overlap-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  const source = path.join(root, "payment.js");
  await writeFile(source, "export const amount = 50;");
  const run = output => spawnSync(process.execPath, [cli, "snapshot", "payment.js", "--output", output],
    { cwd: root, encoding: "utf8" });
  const rejected = run("./payment.js");
  assert.equal(rejected.status, 2);
  assert.match(rejected.stderr, /--output must differ/u);
  assert.equal(await readFile(source, "utf8"), "export const amount = 50;");
  await writeFile(path.join(root, "before.json"), "old");
  assert.equal(run("before.json").status, 0);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(path.join(root, "before.json"), "utf8")).sourceHashes), ["payment.js"]);
});

test("decision commands identify missing or malformed inputs without leaking the JSON payload", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-cli-input-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = args => runCli([...args, "--root", root]);
  await assert.rejects(run(["revalidate", "a".repeat(64), "--mode", "cached"]),
    { exitCode: 2, message: /mcp --decision-cache/u });
  for (const command of ["decision-index", "merge-review", "exception-review", "handoff", "combination-snapshot"]) {
    const args = [command, "--file", "input.json"];
    if (command === "combination-snapshot") args.push("--output", "out.json");
    const file = path.join(root, "input.json");
    await assert.rejects(run(args), { exitCode: 2, message: /not found: input.json/u });
    await writeFile(file, "{private data");
    await assert.rejects(run(args), { exitCode: 2, message: /^--file requires valid JSON in input\.json\.$/u });
    await rm(file);
  }
});

test("inherited property names with flags use the unknown command exit path", () => {
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  for (const name of ["constructor", "__proto__", "toString"]) {
    const result = spawnSync(process.execPath, [cli, name, "--json"], { encoding: "utf8" });
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes("Unknown command " + JSON.stringify(name)));
    assert.equal(result.stdout, "");
  }
});

test("rejects unknown command options", async () => {
  await assert.rejects(() => runCli(["query", "refresh token", "--tp", "5"]), /Unknown option --tp/u);
});

test("rejects missing option values", async () => {
  await assert.rejects(() => runCli(["query", "refresh token", "--top"]), /Option --top requires a value/u);
});

test("an explicitly empty root never falls back to writing the working directory", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-empty-root-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  for (const args of [["--root", ""], ["--root="]]) {
    const result = spawnSync(process.execPath, [cli, "generate", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Option --root requires a value/u);
    assert.deepEqual(await readdir(root), []);
  }
});

test("rejects values attached to boolean flags", async () => {
  await assert.rejects(() => runCli(["generate", "--check=true"]), /Flag --check does not accept a value/u);
});

test("rejects unknown migration options", async () => {
  await assert.rejects(() => runCli(["migrate", "--force"]), /Unknown option --force for command migrate/u);
});


test("CLI process uses exit status 2 for usage errors", () => {
  const result = spawnSync(process.execPath, ["bin/llmnav.js", "query", "task", "--tp", "5"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown option --tp/u);
  assert.doesNotMatch(result.stderr, /at runCli/u);
});

test("rejects invalid integer and diagnostic format values", async () => {
  await assert.rejects(() => runCli(["query", "task", "--top", "many"]), /requires an integer/u);
  await assert.rejects(() => runCli(["check", "--format", "yaml"]), /Unknown diagnostic format/u);
});

test("overflowing integer options never silently select the default budget", () => {
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, "verification", "a".repeat(64), ...args],
    { cwd: os.tmpdir(), encoding: "utf8" });
  const overflow = "9".repeat(310);
  for (const args of [["--metadata-budget", overflow], ["--metadata-budget=-" + overflow]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--metadata-budget.*numeric range/u);
    assert.equal(result.stdout, "");
  }
  assert.equal(run().status, 0);
  assert.equal(run("--metadata-budget", "64000").status, 0);
});

test("prints provider-neutral tool schemas outside a repository", () => {
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "tools", "--json"], {
    cwd: os.tmpdir(),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.deepEqual(output.tools.map((item) => item.name), [
    "llmnav_verification",
    "llmnav_history",
    "llmnav_query",
    "llmnav_resolve",
    "llmnav_show",
    "llmnav_context",
    "llmnav_check",
    "llmnav_explain",
    "llmnav_audit",
    "llmnav_discover",
    "llmnav_reselect",
    "llmnav_reuse",
    "llmnav_failure",
    "llmnav_resume",
    "llmnav_exception",
    "llmnav_merge",
    "llmnav_combination",
    "llmnav_revalidate",
  ]);
  assert.ok(output.tools.every(item => item.schemaVersion === 9));
});

test("generate --full bypasses incremental accelerators", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-cli-full-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"full-check"}\n');
  await writeFile(
    path.join(root, "source.js"),
    "/* llmnav/1 symbol\nid=full.check.source\nrole=Prove full verification reads canonical source.\nsearch=full verification|source truth\nstability=contract\n*/\nexport function verifySource() {}\n",
  );
  await initializeProject(root, { agents: ["none"] });
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "generate", "--root", root, "--full", "--check", "--json"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).incremental.enabled, false);
});

test("analyze --json publishes a compiler graph and precise discovery returns usable IDs", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-cli-analysis-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "source.mts"), "export function target() { return 1; }\nexport function caller() { return target(); }\n");
  await initializeProject(root, { agents: ["none"] });
  const configPath = path.join(root, ".llmnav/config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.graph = { indexFiles: [".llmnav/imports/code.json"] };
  await writeFile(configPath, JSON.stringify(config));
  const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
  const run = args => {
    const result = spawnSync(process.execPath, [cli, ...args, "--root", root, "--json"], { encoding: "utf8", windowsHide: true, timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const analyzed = run(["analyze", "--language", "typescript", "--output", ".llmnav/imports/code.json"]);
  assert.equal(analyzed.graph.schemaVersion, 2);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, ".llmnav/imports/code.json"), "utf8")), analyzed.graph);
  assert.equal(run(["generate"]).ok, true);
  const target = run(["discover", "target", "--precise"]).results[0];
  assert.equal(target.source, "compiler");
  const selection = () => {
    const ref = run(["resolve", target.id]);
    return [ref.repo + "/" + ref.id, "--view", ref.view];
  };
  assert.equal(run(["show", ...selection()]).node.definitions[0].symbol, "target");
  const detailed = run(["analyze", "--language", "typescript", "--metadata", "--output", ".llmnav/imports/code.json"]);
  assert.equal(detailed.graph.schemaVersion, 3);
  assert.equal(run(["generate"]).ok, true);
  const show = run(["show", ...selection(), "--metadata", "--metadata-budget", "2000"]);
  assert.equal(show.metadata.items[0].metadata.typeOrigin, "inferred");
  assert.ok(Buffer.byteLength(JSON.stringify(show.metadata)) <= 2000);
  assert.equal(run(["show", ...selection()]).metadata, undefined);
});

test("recall and candidate usage errors identify the invalid option before reading a project", () => {
  const recall = ["recall", "demo/demo.fee", "--view", "0".repeat(64)];
  for (const [args, hint] of [
    [[...recall, "--limit", "1025"], /--limit/u],
    [[...recall, "--top", "0"], /--top/u],
    [[...recall, "--cursor", "bad"], /--cursor/u],
    [[...recall, "--cursor", "1." + "f".repeat(64), "--rebuild-index"], /without --rebuild-index/u],
    [["reuse-candidates", "demo.fee", "compute", "--conditions", "only"], /approach and conditions/u],
  ]) {
    const result = spawnSync(process.execPath, ["bin/llmnav.js", ...args], {
      cwd: new URL("..", import.meta.url), encoding: "utf8",
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, hint);
  }
});
