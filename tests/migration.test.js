import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { doctorProject } from "../src/doctor.js";
import { runCli } from "../src/cli.js";
import { initializeProject } from "../src/initializer.js";
import { migrateProject } from "../src/migration.js";
import { SOURCE_INDEXER_VERSION } from "../src/incremental.js";

test("client diagnostics isolate old commands and leave user files untouched", async t => {
  const root = await createProject(t, "clients");
  const manifest = path.join(root, "package.json");
  const instructions = path.join(root, "AGENTS.md");
  const old = "llmnav show migrate.clients && llmnav context repo/id --view abc";
  const current = "llmnav show repo/id --view abc";
  const pkg = JSON.stringify({ name: "migrate-clients", scripts: { review: old } });
  await writeFile(manifest, pkg);
  await writeFile(instructions, "<!-- llmnav:start -->\nllmnav context <id>\n<!-- llmnav:end -->");
  const canonical = path.join(root, ".llmnav/AGENT_INSTRUCTIONS.md");
  const installed = await readFile(canonical, "utf8");
  await writeFile(canonical, "<!-- llmnav:start -->llmnav show <id><!-- llmnav:end -->");
  assert.equal((await migrateProject(root)).clientWarnings.length, 3);
  await writeFile(canonical, installed);
  const check = await migrateProject(root);
  assert.equal(check.clientWarnings.length, 2);
  assert.match(check.clientWarnings[0], /package.json.*--view/u);
  assert.match(check.clientWarnings[1], /AGENTS.md/u);
  assert.equal((await doctorProject(root)).checks.filter(item => item.name === "navigation-client" && !item.ok).length, 2);
  assert.deepEqual((await migrateProject(root, { write: true })).clientWarnings, check.clientWarnings);
  assert.equal(await readFile(manifest, "utf8"), pkg);
  await writeFile(manifest, JSON.stringify({ scripts: { review: current } }));
  await writeFile(instructions, old + "\n<!-- llmnav:start -->" + current + "<!-- llmnav:end -->");
  assert.deepEqual((await migrateProject(root)).clientWarnings, []);
});

test("doctor only uses the manifest accepted by client inspection for release checks", async t => {
  const root = await createProject(t, "manifest");
  const manifest = path.join(root, "package.json");
  const sample = JSON.stringify({ name: "llmnav", repository: "github.com/OWNER/example" });
  await writeFile(manifest, sample);
  const ordinary = await doctorProject(root);
  assert.ok(ordinary.checks.some(check => check.name === "release" && !check.ok));
  const assertRejected = async () => {
    const { checks } = await doctorProject(root);
    assert.ok(checks.some(check => check.name === "navigation-client" && !check.ok && check.message.includes("package.json")));
    assert.equal(checks.some(check => check.name === "release"), false);
  };
  const external = await mkdtemp(path.join(os.tmpdir(), "llmnav-doctor-manifest-"));
  t.after(() => rm(external, { recursive: true, force: true }));
  const target = path.join(external, "example.json");
  await rename(manifest, target);
  await symlink(target, manifest, "file");
  await assertRejected();
  await rm(manifest);
  await writeFile(manifest, sample.padEnd(1024 * 1024 + 1));
  await assertRejected();
});

test("migration check reports incompatible generated formats without writing", async (context) => {
  const root = await createProject(context, "check");
  const statePath = path.join(root, ".llmnav", "cache", "file-state.json");
  const stale = JSON.parse(await readFile(statePath, "utf8"));
  stale.indexerVersion = SOURCE_INDEXER_VERSION - 1;
  const staleText = `${JSON.stringify(stale, null, 2)}\n`;
  await writeFile(statePath, staleText);

  const result = await migrateProject(root);

  assert.equal(result.ok, false);
  assert.equal(result.mode, "check");
  assert.equal(result.required, true);
  assert.equal(result.applied, false);
  assert.match(result.changedFiles.join("\n"), /file-state\.json/u);
  assert.equal(result.formats.find((item) => item.id === "file-state")?.status, "incompatible");
  assert.equal(await readFile(statePath, "utf8"), staleText);
});

test("migration write replaces the complete generated cache transactionally and is idempotent", async (context) => {
  const root = await createProject(context, "write");
  const statePath = path.join(root, ".llmnav", "cache", "file-state.json");
  const stale = JSON.parse(await readFile(statePath, "utf8"));
  stale.indexerVersion = SOURCE_INDEXER_VERSION - 1;
  await writeFile(statePath, `${JSON.stringify(stale, null, 2)}\n`);

  const migrated = await migrateProject(root, { write: true });

  assert.equal(migrated.ok, true);
  assert.equal(migrated.required, true);
  assert.equal(migrated.applied, true);
  assert.equal(migrated.transaction.committed, true);
  assert.ok(migrated.formats.every((item) => item.status === "current"));
  assert.equal(JSON.parse(await readFile(statePath, "utf8")).indexerVersion, SOURCE_INDEXER_VERSION);

  const repeated = await migrateProject(root, { write: true });
  assert.equal(repeated.ok, true);
  assert.equal(repeated.required, false);
  assert.equal(repeated.applied, false);
  assert.deepEqual(repeated.changedFiles, []);
});

test("migration write preserves the previous cache when source validation fails", async (context) => {
  const root = await createProject(context, "blocked");
  const indexPath = path.join(root, ".llmnav", "cache", "index.json");
  const previousIndex = await readFile(indexPath, "utf8");
  await writeFile(
    path.join(root, "source.js"),
    "/* llmnav/1 symbol\nid=blocked.change\nrole=Handle data.\nsearch=data|service\nstability=contract\n*/\nexport function changed() {}\n",
  );

  const result = await migrateProject(root, { write: true });

  assert.equal(result.ok, false);
  assert.equal(result.applied, false);
  assert.ok(result.diagnostics.some((item) => item.severity === "error"));
  assert.equal(await readFile(indexPath, "utf8"), previousIndex);
});

test("migration write rolls back when the generated-cache transaction fails", async (context) => {
  const root = await createProject(context, "rollback");
  const indexPath = path.join(root, ".llmnav", "cache", "index.json");
  const previousIndex = await readFile(indexPath, "utf8");
  await writeFile(
    path.join(root, "source.js"),
    "/* llmnav/1 symbol\nid=rollback.source\nrole=Preserve the previous cache when migration commit fails.\nsearch=migration rollback|cache recovery\nstability=contract\n*/\nexport function rollbackSource() {}\n",
  );

  await assert.rejects(
    () => migrateProject(root, { write: true, failpoint: "throw:after-cache-moved" }),
    /Injected generation failure/u,
  );
  assert.equal(await readFile(indexPath, "utf8"), previousIndex);
});

test("migration CLI rejects conflicting modes", async () => {
  await assert.rejects(
    () => runCli(["migrate", "--check", "--write"]),
    /either --check or --write/u,
  );
});

test("migration inspection rejects a generated artifact symlink outside the repository", async (context) => {
  const root = await createProject(context, "symlink");
  const external = await mkdtemp(path.join(os.tmpdir(), "llmnav-migrate-external-"));
  context.after(() => rm(external, { recursive: true, force: true }));
  const indexPath = path.join(root, ".llmnav", "cache", "index.json");
  const externalIndex = path.join(external, "index.json");
  await rename(indexPath, externalIndex);
  await symlink(externalIndex, indexPath, "file");

  await assert.rejects(() => migrateProject(root), /traverses symbolic link/u);
});

async function createProject(context, suffix) {
  const root = await mkdtemp(path.join(os.tmpdir(), `llmnav-migrate-${suffix}-`));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), `{"name":"migrate-${suffix}"}\n`);
  await writeFile(
    path.join(root, "source.js"),
    `/* llmnav/1 symbol\nid=migrate.${suffix}\nrole=Provide a stable source boundary for migration tests.\nsearch=cache migration|format upgrade\nstability=contract\n*/\nexport function source() {}\n`,
  );
  const initialized = await initializeProject(root, { agents: ["none"] });
  assert.equal(initialized.ok, true);
  return root;
}
