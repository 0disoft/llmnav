import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  buildContext, createProjectSession, executeAgentOperation, generateProject, initializeProject,
  queryProject, resolveProjectRef, showProjectCard,
} from "../src/index.js";
import { createMcpServer } from "../src/mcp.js";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-view-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "package.json"), '{"name":"views"}\n');
  const file = path.join(root, "src/store.js");
  const source = "/* llmnav/1 module\nid=store.read\nrole=Read persistent records.\nstability=contract\n*/\nexport const records = 1;\n";
  await writeFile(file, source);
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  return { root, file, source };
}

test("same selection survives regeneration but not a changed implementation, ID or repository", async t => {
  const { root, file, source } = await fixture(t);
  const [hit] = await queryProject(root, "persistent");
  const { ref } = hit;
  const unverified = await executeAgentOperation(root, "llmnav_show", { ref }, {
    session: { show: () => ({ card: hit.card }) },
  });
  assert.equal(unverified.error.code, "LNVAP428");
  const a = await createProjectSession(root);
  const b = await createProjectSession(root);
  assert.deepEqual(ref, a.resolve("store.read"));
  assert.deepEqual(ref, await resolveProjectRef(root, "views/store.read"));
  assert.equal((await showProjectCard(root, ref)).card.id, hit.id);
  assert.deepEqual(await buildContext(root, ref), b.context(ref));
  assert.throws(() => a.show(hit.id), { reason: "invalid" });
  await assert.rejects(buildContext(root, hit.id), { reason: "invalid" });
  for (const bad of [{ ...ref, repo: "other" }, { ...ref, id: "store.write" }]) {
    assert.throws(() => b.context(bad), { reason: "stale" });
  }
  await generateProject(root, { incremental: false });
  assert.deepEqual(await resolveProjectRef(root, hit.id), ref);
  await rm(file);
  await assert.rejects(showProjectCard(root, ref), { reason: "stale" });
  await writeFile(file, source.replace("= 1;", "= 2;"));
  await assert.rejects(buildContext(root, ref), { reason: "stale" });
  await generateProject(root);
  await b.refresh();
  assert.equal(a.show(ref).card.id, hit.id);
  assert.throws(() => b.show(ref), { reason: "stale" });
  await assert.rejects(showProjectCard(root, ref), { reason: "stale" });
  assert.notDeepEqual(ref, b.resolve(hit.id));
  await a.refresh();
  assert.throws(() => a.context(ref), { reason: "stale" });
});

test("async session tools reject registry drift even when the source files are unchanged", async t => {
  const { root } = await fixture(t);
  const session = await createProjectSession(root);
  const ref = session.resolve("store.read");
  const registry = path.join(root, ".llmnav/ids.jsonl");
  await writeFile(registry, await readFile(registry, "utf8") + '\n{"id":"store.old","state":"redirect","to":"store.read"}\n');
  assert.equal(session.show(ref).card.id, ref.id);
  for (const [tool, input] of [
    ["show", { ref }], ["context", { ref }], ["resolve", { id: ref.id }],
    ["query", { task: "persistent", includeSource: true, sourceTerms: ["records"] }],
  ]) {
    const result = await executeAgentOperation(root, "llmnav_" + tool, input, { session });
    assert.equal(result.error.data.reason, "stale", tool);
    assert.equal(result.data, null);
  }
  await session.refresh();
  assert.equal((await executeAgentOperation(root, "llmnav_show", { ref: session.resolve(ref.id) }, { session })).ok, true);
});

test("registry and lexicon participate in identity and missing evidence cannot certify a ref", async t => {
  const { root } = await fixture(t);
  const ref = await resolveProjectRef(root, "store.read");
  const registry = path.join(root, ".llmnav/ids.jsonl");
  await writeFile(registry, await readFile(registry, "utf8") + '\n{"id":"store.old","state":"redirect","to":"store.read"}\n');
  await assert.rejects(showProjectCard(root, ref), { reason: "stale" });
  const next = await resolveProjectRef(root, "store.old");
  assert.equal(next.id, "store.read");
  await writeFile(path.join(root, ".llmnav/lexicon.json"), '{"version":1,"aliases":{"record":"store.read"}}');
  await assert.rejects(buildContext(root, next), { reason: "stale" });
  await writeFile(path.join(root, ".llmnav/lexicon.json"), "{");
  await assert.rejects(showProjectCard(root, next), { reason: "unknown" });
  await writeFile(path.join(root, ".llmnav/lexicon.json"), '{"version":1,"aliases":{}}');
  await rm(path.join(root, ".llmnav/cache/manifest.json"));
  await assert.rejects(resolveProjectRef(root, "store.read"), { reason: "unknown" });
  const failure = await executeAgentOperation(root, "llmnav_show", { ref });
  assert.equal(failure.error.code, "LNVAP428");
  assert.equal(failure.error.data.reason, "unknown");
  assert.equal(failure.data, null);
});

test("CLI distinguishes usage errors from stale selections and keeps the selected ID qualified", async t => {
  const { root, file, source } = await fixture(t);
  const cli = (...args) => spawnSync(process.execPath,
    [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--root", root, "--json"], { encoding: "utf8" });
  const ref = JSON.parse(cli("resolve", "store.read").stdout);
  const selection = ["views/store.read", "--view", ref.view];
  for (const command of ["show", "context"]) {
    assert.equal(cli(command, "store.read").status, 2);
    assert.equal(cli(command, "store.read", "--view", ref.view).status, 2);
    assert.equal(cli(command, ...selection).status, 0);
  }
  await writeFile(file, source + "// changed\n");
  const stale = cli("show", ...selection);
  assert.equal(stale.status, 1);
  assert.equal(JSON.parse(stale.stdout).error.reason, "stale");
});

test("MCP negotiates schema 9, rejects ID-only clients and reports stale without automatic renewal", async t => {
  const { root, file, source } = await fixture(t);
  const server = createMcpServer({ root });
  const send = (method, params) => server.handleMessage({ jsonrpc: "2.0", id: 1, method, params });
  const call = async (name, args) => JSON.parse((await send("tools/call", { name, arguments: args })).result.content[0].text);
  const old = await send("initialize", { capabilities: { experimental: { llmnav: { toolSchemaVersion: 8 } } } });
  assert.equal(old.error.code, -32602);
  const ready = await send("initialize", {});
  assert.equal(ready.result.capabilities.experimental.llmnav.toolSchemaVersion, 9);
  const { data: ref } = await call("llmnav_resolve", { id: "store.read" });
  assert.deepEqual(ref, (await call("llmnav_query", { task: "persistent" })).data[0].ref);
  for (const name of ["llmnav_show", "llmnav_context"]) {
    for (const args of [{ id: ref.id }, { ref: { ...ref, root } }, { ref: { ...ref, view: 42 } }]) {
      assert.equal((await call(name, args)).error.code, "LNVAP002");
    }
    assert.equal((await call(name, { ref })).ok, true);
  }
  await writeFile(file, source + "// changed\n");
  const stale = await call("llmnav_show", { ref });
  assert.equal(stale.error.code, "LNVAP412");
  assert.equal(stale.data, null);
});

test("source windows cannot mix a selected card with content changed between reads", async t => {
  const { root, file, source } = await fixture(t);
  let reads = 0;
  const io = { readFile: async (name, ...args) => {
    if (name === file && ++reads === 2) return source.replace("= 1;", "= 999;");
    return readFile(name, ...args);
  } };
  const result = await executeAgentOperation(root, "llmnav_query",
    { task: "persistent", includeSource: true, sourceTerms: ["records"] }, { io });
  assert.equal(reads, 2);
  assert.equal(result.error.data.reason, "stale");
  assert.equal(result.data, null);
});
