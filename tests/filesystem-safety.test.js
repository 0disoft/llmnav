import assert from "node:assert/strict";
import fs, { mkdir, mkdtemp, open, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { captureVerificationSnapshot, getVerification, recordVerification } from "../src/verification.js";
import { fingerprintFile, readLocalRecordText, readReceiptText, saveLocalRecord } from "../src/evidence-files.js";
import { persistStatHints } from "../src/incremental.js";
import { generateProject } from "../src/generator.js";
import { formatProject } from "../src/formatter.js";
import { initializeProject } from "../src/initializer.js";
import { ensureActiveIds, loadRegistry } from "../src/registry.js";
import { loadSearchData } from "../src/search.js";
import { atomicWrite, writeFileAndClose } from "../src/util.js";
import { createRuntime } from "../src/runtime.js";
import { toErrorPayload } from "../src/errors.js";
import { loadConfig } from "../src/config.js";
import { createMcpServer } from "../src/mcp.js";
import { DEFAULT_CONFIG } from "../src/spec.js";

test("local records require the exact stored bytes and retain read errors", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-local-record-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const directory = ".llmnav/local/selections";
  const { receipt } = await saveLocalRecord(root, directory, { schemaVersion: 1 }, {}, "Selection");
  const file = path.join(root, directory, receipt + ".json");
  const read = () => readLocalRecordText(root, directory, receipt, {}, "Selection");
  const original = await readFile(file, "utf8");
  assert.equal(await read(), original);
  await writeFile(file, original + " ");
  assert.equal(await read(), null);
  await writeFile(file, Buffer.alloc(1024 * 1024 + 1));
  await assert.rejects(read, /Selection receipt exceeds 1 MiB/u);
  await rm(file);
  assert.equal(await read(), null);
});

test("configuration rejects a control-directory link before reading or exposing outside content", async (context) => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "llmnav-config-link-"));
  assert.equal(path.dirname(sandbox), path.resolve(os.tmpdir()));
  assert.ok(path.basename(sandbox).startsWith("llmnav-config-link-"));
  context.after(() => rm(sandbox, { recursive: true, force: true }));
  const root = path.join(sandbox, "repository"), external = path.join(sandbox, "outside");
  await mkdir(root);
  await mkdir(external);
  const target = path.join(external, "config.json");
  await writeFile(target, '{"repositoryId":"external-config"}\n');
  await symlink(external, path.join(root, ".llmnav"), process.platform === "win32" ? "junction" : "dir");
  let reads = 0;
  const io = { readFile: async (file, encoding) => { reads++; return readFile(file, encoding); } };
  await assert.rejects(() => loadConfig(root, { io }), /traverses symbolic link/u);
  assert.equal(reads, 0);
  const reason = new Error("cancel config read");
  await assert.rejects(() => loadConfig(root, { io, signal: AbortSignal.abort(reason) }), error => error === reason);
  assert.equal(reads, 0);

  const canary = "SYNTHETIC_PRIVATE_CONFIG_CANARY";
  await writeFile(target, canary);
  const server = createMcpServer({ root, session: null });
  const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "llmnav_discover", arguments: { task: "configuration" } } });
  const result = JSON.parse(response.result.content[0].text);
  assert.equal(result.ok, false);
  assert.match(result.error.message, /traverses symbolic link/u);
  assert.equal(JSON.stringify(response).includes(canary.slice(0, 8)), false);
  assert.equal(await readFile(target, "utf8"), canary);
});

test("configuration rejects a final file symlink without reading its target", async (context) => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "llmnav-config-file-link-"));
  assert.equal(path.dirname(sandbox), path.resolve(os.tmpdir()));
  assert.ok(path.basename(sandbox).startsWith("llmnav-config-file-link-"));
  context.after(() => rm(sandbox, { recursive: true, force: true }));
  const root = path.join(sandbox, "repository");
  await mkdir(path.join(root, ".llmnav"), { recursive: true });
  const target = path.join(sandbox, "private.json");
  await writeFile(target, '{"repositoryId":"linked-config"}\n');
  try {
    await symlink(target, path.join(root, ".llmnav", "config.json"), "file");
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return context.skip("File symlinks require Windows developer mode or privilege.");
    throw error;
  }
  let reads = 0;
  await assert.rejects(() => loadConfig(root, { io: { readFile: async () => { reads++; return '{}'; } } }), /traverses symbolic link/u);
  assert.equal(reads, 0);
});

test("ordinary configuration keeps defaults, overrides and JSON parse failures", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-config-ordinary-"));
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith("llmnav-config-ordinary-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual((await loadConfig(root)).config, DEFAULT_CONFIG);
  await mkdir(path.join(root, ".llmnav"));
  assert.deepEqual((await loadConfig(root)).config, DEFAULT_CONFIG);
  const configPath = path.join(root, ".llmnav", "config.json");
  await writeFile(configPath, '{"repositoryId":"normal-config"}\n');
  const loaded = await loadConfig(root);
  assert.equal(loaded.config.repositoryId, "normal-config");
  assert.deepEqual(loaded.config.generation, DEFAULT_CONFIG.generation);
  await writeFile(configPath, '{broken');
  await assert.rejects(() => loadConfig(root), SyntaxError);
});

test("a truncated configuration cannot replace the repository identity or generated artifacts", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-truncated-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"original-project"}');
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const control = name => path.join(root, ".llmnav", name);
  const config = await readFile(control("config.json"), "utf8");
  const read = () => Promise.all(["cache/index.json", "cache/manifest.json", "ids.jsonl", "order.lock"]
    .map(file => readFile(control(file), "utf8")));
  const before = await read();
  assert.equal(JSON.parse(before[0]).repositoryId, "original-project");
  for (const damaged of ["", " \r\n"]) {
    await writeFile(control("config.json"), damaged);
    await assert.rejects(generateProject(root), { name: "SyntaxError", message: /config\.json is empty/u });
    await assert.rejects(loadSearchData(root), SyntaxError);
    assert.deepEqual(await read(), before);
  }
  await writeFile(control("config.json"), config);
  assert.equal((await generateProject(root, { check: true })).ok, true);
  assert.equal((await loadSearchData(root)).index.repositoryId, "original-project");
});

test("evidence reads retain both I/O failures and close each handle exactly once", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-evidence-causes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "evidence"), "ok");
  const readFailure = Object.assign(new Error("read failed"), { code: "EIO" });
  const closeFailure = Object.assign(new Error("close failed"), { code: "EBADF" });
  const original = fs.open;
  let failRead = true, closes = 0;
  const mock = t.mock.method(fs, "open", async (...args) => {
    const handle = await original(...args);
    return {
      stat: () => handle.stat(),
      read: async (...params) => {
        if (failRead) throw readFailure;
        return handle.read(...params);
      },
      close: async () => { closes++; await handle.close(); throw closeFailure; },
    };
  });
  syncBuiltinESMExports();
  try {
    for (const read of [fingerprintFile, readReceiptText]) {
      failRead = true;
      await assert.rejects(read(root, "evidence", {}), error => {
        assert.ok(error instanceof AggregateError);
        assert.equal(error.cause, readFailure);
        assert.deepEqual(error.errors, [readFailure, closeFailure]);
        const payload = JSON.stringify(toErrorPayload(error));
        assert.match(payload, /EIO/u);
        assert.match(payload, /EBADF/u);
        return true;
      });
      failRead = false;
      await assert.rejects(read(root, "evidence", {}), error => error === closeFailure);
    }
    assert.equal(closes, 4);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test("write, close, and temporary cleanup failures retain every original error", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-atomic-causes-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const disk = Object.assign(new Error("disk full"), { code: "ENOSPC" });
  const close = Object.assign(new Error("close failed"), { code: "EIO" });
  const cleanup = Object.assign(new Error("cleanup denied"), { code: "EACCES" });
  let closed = 0;
  await assert.rejects(() => atomicWrite(root, path.join(root, "target"), "next", {
    io: {
      open: async () => ({ writeFile: async () => { throw disk; }, close: async () => { closed++; throw close; } }),
      rm: async () => { throw cleanup; },
    },
  }), error => {
    assert.equal(error.errors[0].errors[0], disk);
    assert.equal(error.errors[0].errors[1], close);
    assert.equal(error.errors[1], cleanup);
    const wire = JSON.stringify(toErrorPayload(error));
    for (const code of ["ENOSPC", "EIO", "EACCES"]) assert.ok(wire.includes(code));
    return true;
  });
  assert.equal(closed, 1);
  await assert.rejects(() => writeFileAndClose({ writeFile: async () => {}, close: async () => { throw close; } }, ""), error => error === close);
  let failed = false;
  await writeFileAndClose({ writeFile: async () => { throw undefined; }, close: async () => {} }, "").catch(error => {
    failed = true; assert.equal(error, undefined);
  });
  assert.equal(failed, true);
});

test("formatting rejects concurrent edits instead of overwriting current source", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-format-conflict-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "source.js");
  const source = "/* llmnav/1 file\nrole=Own the fixture boundary.\nid=fixture.test\nstability=architecture\n*/\nexport const value = 1;\n";
  const newer = source.replace("value = 1", "value = 2");
  await writeFile(filePath, source);
  await assert.rejects(() => formatProject(root, {
    paths: ["source.js"],
    atomicWriteOptions: { beforeCommit: async () => writeFile(filePath, newer) },
  }), { code: "LLMNAV_WRITE_CONFLICT" });
  assert.equal(await readFile(filePath, "utf8"), newer);
  assert.deepEqual((await readdir(root)).filter(name => name.includes(".tmp-")), []);
  await assert.rejects(() => fs.access(path.join(root, ".llmnav/generation.lock")), { code: "ENOENT" });
  assert.deepEqual((await formatProject(root, { paths: ["source.js"] })).changedFiles, ["source.js"]);
  assert.ok((await readFile(filePath, "utf8")).includes("value = 2"));
});

test("atomic replacement carries existing permissions through creation and handle closure", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-atomic-mode-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const target = path.join(root, "source.js");
  await writeFile(target, "previous");
  const mode = (await fs.stat(target)).mode & 0o777;
  const events = [];
  await atomicWrite(root, target, "next", {
    io: { open: async (temporary, flags, creationMode) => {
      assert.equal(creationMode, mode);
      const handle = await open(temporary, flags, creationMode);
      return {
        writeFile: async (...args) => { events.push("write"); await handle.writeFile(...args); },
        chmod: async permissions => {
          assert.equal(permissions, mode);
          events.push("chmod");
          await handle.chmod(permissions);
        },
        close: async () => { events.push("close"); await handle.close(); },
      };
    } },
    beforeCommit: async ({ temporaryPath }) => {
      assert.deepEqual(events, ["write", "chmod", "close"]);
      assert.equal(await readFile(target, "utf8"), "previous");
      assert.equal(await readFile(temporaryPath, "utf8"), "next");
    },
  });
  assert.equal(await readFile(target, "utf8"), "next");
  assert.equal((await fs.stat(target)).mode & 0o777, mode);
});

test("formatting preserves POSIX executable and private modes despite a restrictive umask", {
  skip: process.platform === "win32" ? "Windows does not implement POSIX permission bits." : false,
}, async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-format-mode-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const source = "/* llmnav/1 file\nrole=Own the fixture boundary.\nid=fixture.test\nstability=architecture\n*/\nexport const value = 1;\n";
  const target = path.join(root, "source.js");
  const previousUmask = process.umask();
  try {
    for (const mask of [0o022, 0o077]) {
      process.umask(mask);
      for (const mode of [0o755, 0o600]) {
        await writeFile(target, source);
        await fs.chmod(target, mode);
        await formatProject(root, { paths: ["source.js"], check: true });
        assert.equal(await readFile(target, "utf8"), source);
        assert.equal((await fs.stat(target)).mode & 0o777, mode);
        assert.deepEqual((await formatProject(root, { paths: ["source.js"] })).changedFiles, ["source.js"]);
        assert.equal((await fs.stat(target)).mode & 0o777, mode);
        assert.ok((await readFile(target, "utf8")).includes("export const value = 1;"));
      }
    }
    const created = path.join(root, "new.json");
    await atomicWrite(root, created, "{}");
    assert.equal((await fs.stat(created)).mode & 0o777, 0o600);
  } finally { process.umask(previousUmask); }
});

test("permission and close failures preserve the target and remove the owned temporary file", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-atomic-mode-failure-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const target = path.join(root, "source.js");
  await writeFile(target, "previous");
  const permission = Object.assign(new Error("chmod denied"), { code: "EACCES" });
  const close = Object.assign(new Error("close failed"), { code: "EIO" });
  let closed = 0;
  await assert.rejects(() => atomicWrite(root, target, "next", {
    io: { open: async (...args) => {
      const handle = await open(...args);
      return {
        writeFile: (...writeArgs) => handle.writeFile(...writeArgs),
        chmod: async () => { throw permission; },
        close: async () => { closed++; await handle.close(); throw close; },
      };
    } },
  }), error => {
    assert.deepEqual(error.errors, [permission, close]);
    return true;
  });
  assert.equal(closed, 1);
  assert.equal(await readFile(target, "utf8"), "previous");
  assert.deepEqual(await readdir(root), ["source.js"]);
});

test("concurrent formatters re-read source under the repository lock", { timeout: 15000 }, async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-format-serialized-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "source.js"), "/* llmnav/1 file\nrole=Own the fixture boundary.\nid=fixture.test\nstability=architecture\n*/\n");
  const paused = Promise.withResolvers(), resume = Promise.withResolvers(), contending = Promise.withResolvers();
  const first = formatProject(root, { paths: ["source.js"], atomicWriteOptions: {
    beforeCommit: async () => { paused.resolve(); await resume.promise; },
  } });
  await paused.promise;
  const originalLink = fs.link;
  const mock = context.mock.method(fs, "link", async (...args) => {
    if (args[1] === path.join(root, ".llmnav/generation.lock")) contending.resolve();
    return originalLink(...args);
  });
  syncBuiltinESMExports();
  const second = formatProject(root, { paths: ["source.js"] });
  try {
    await contending.promise;
  } finally {
    resume.resolve();
    await Promise.all([first, second]);
    mock.mock.restore(); syncBuiltinESMExports();
  }
  assert.deepEqual((await first).changedFiles, ["source.js"]);
  assert.deepEqual((await second).changedFiles, []);
});

test("a failed atomic write removes the partially written temporary file", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-atomic-write-failure-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(() => atomicWrite(root, path.join(root, "registry.json"), "payload\n", {
    io: { open: async (...args) => {
      const handle = await open(...args);
      return {
        async writeFile(...writeArgs) {
          await handle.writeFile(...writeArgs);
          throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
        },
        close: () => handle.close(),
      };
    } },
  }), /no space left/u);
  assert.deepEqual(await readdir(root), []);
});

test("an atomic temporary-name collision preserves the other writer's file", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-atomic-collision-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const target = path.join(root, "registry.json");
  const runtime = createRuntime({ pid: 4242, randomHex: () => "collision" });
  const occupied = `${target}.tmp-4242-collision`;
  await writeFile(target, "previous");
  await writeFile(occupied, "other writer");
  await assert.rejects(() => atomicWrite(root, target, "next", { runtime }), { code: "EEXIST" });
  assert.equal(await readFile(occupied, "utf8"), "other writer");
  assert.equal(await readFile(target, "utf8"), "previous");
});

test("initialization rejects a schema directory junction outside the repository", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-init-link-root-"));
  const external = await mkdtemp(path.join(os.tmpdir(), "llmnav-init-link-external-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  context.after(() => rm(external, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"init-link-fixture"}\n');
  await mkdir(path.join(root, ".llmnav"), { recursive: true });
  await symlink(external, path.join(root, ".llmnav", "schema"), "junction");

  await assert.rejects(() => initializeProject(root, { agents: ["none"] }), /traverses symbolic link/u);
  assert.deepEqual(await readdir(external), []);
});

test("stat hints reject a state directory junction outside the repository", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-state-link-root-"));
  const external = await mkdtemp(path.join(os.tmpdir(), "llmnav-state-link-external-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  context.after(() => rm(external, { recursive: true, force: true }));
  await mkdir(path.join(root, ".llmnav"), { recursive: true });
  await symlink(external, path.join(root, ".llmnav", "state"), "junction");

  await assert.rejects(
    () => persistStatHints(root, path.join(root, ".llmnav", "state", "stat-hints.json"), { schemaVersion: 1 }),
    /traverses symbolic link/u,
  );
  assert.deepEqual(await readdir(external), []);
});

test("search rejects a generated cache junction outside the repository", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-search-link-root-"));
  const external = await mkdtemp(path.join(os.tmpdir(), "llmnav-search-link-external-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  context.after(() => rm(external, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"search-link-fixture"}\n');
  await writeFile(path.join(root, "source.js"), "export const value = true;\n");
  await initializeProject(root, { agents: ["none"] });
  const externalCache = path.join(external, "cache");
  await rename(path.join(root, ".llmnav", "cache"), externalCache);
  await symlink(externalCache, path.join(root, ".llmnav", "cache"), "junction");

  await assert.rejects(() => loadSearchData(root), /traverses symbolic link/u);
});

test("registry APIs reject junctions and caller-supplied paths outside the repository", async (context) => {
  const linkedRoot = await mkdtemp(path.join(os.tmpdir(), "llmnav-registry-link-root-"));
  const linkedExternal = await mkdtemp(path.join(os.tmpdir(), "llmnav-registry-link-external-"));
  const normalRoot = await mkdtemp(path.join(os.tmpdir(), "llmnav-registry-root-"));
  context.after(() => rm(linkedRoot, { recursive: true, force: true }));
  context.after(() => rm(linkedExternal, { recursive: true, force: true }));
  context.after(() => rm(normalRoot, { recursive: true, force: true }));
  await symlink(linkedExternal, path.join(linkedRoot, ".llmnav"), "junction");
  await mkdir(path.join(normalRoot, ".llmnav"), { recursive: true });

  await assert.rejects(() => loadRegistry(linkedRoot), /traverses symbolic link/u);
  await assert.rejects(
    () => ensureActiveIds(normalRoot, { registryPath: path.join(linkedExternal, "ids.jsonl"), records: [] }, ["safe.id"]),
    /does not belong to the requested project root/u,
  );
  assert.deepEqual(await readdir(linkedExternal), []);
});

test("formatter rejects a parent-directory junction swap before committing source", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-format-race-root-"));
  const external = await mkdtemp(path.join(os.tmpdir(), "llmnav-format-race-external-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  context.after(() => rm(external, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"format-race"}\n');
  await mkdir(path.join(root, "src"), { recursive: true });
  await writeFile(
    path.join(root, "src", "source.js"),
    "/* llmnav/1 symbol\nsearch=cache migration|format race\nid=format.race\nrole=Reject directory replacement before formatting source.\nstability=contract\n*/\nexport function source() {}\n",
  );
  await initializeProject(root, { agents: ["none"] });
  const originalDirectory = path.join(root, "src-original");

  await assert.rejects(
    () => formatProject(root, {
      atomicWriteOptions: {
        beforeCommit: async () => {
          await rename(path.join(root, "src"), originalDirectory);
          await symlink(external, path.join(root, "src"), "junction");
        },
      },
    }),
    /traverses symbolic link|parent directory changed/u,
  );
  assert.deepEqual(await readdir(external), []);
  assert.match(await readFile(path.join(originalDirectory, "source.js"), "utf8"), /search=cache migration\|format race\nid=format\.race/u);
});

test("cancellation during verification staging leaves no published or temporary receipt", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-cancel-stage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "source.ts"), "export const value = 1;");
  const snapshot = await captureVerificationSnapshot(root, ["source.ts"]);
  const input = { snapshot, command: ["test"], outcome: "passed" };
  const controller = new AbortController();
  const reason = new Error("cancel during staging");
  const original = fs.open;
  const directory = path.join(root, ".llmnav/local/verifications");
  const mock = t.mock.method(fs, "open", async (file, ...args) => {
    const handle = await original(file, ...args);
    if (path.dirname(file) === directory && args[0] === "wx") controller.abort(reason);
    return handle;
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(recordVerification(root, input, { signal: controller.signal }), error => error === reason);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(await readdir(directory), []);
  const saved = await recordVerification(root, input);
  assert.deepEqual(await readdir(directory), [saved.id + ".json"]);
});

test("cancellation during a missing receipt open or successful evidence close reaches the caller", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-cancel-read-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = "0".repeat(64);
  assert.equal((await getVerification(root, id)).reason, "receipt-not-found");
  await writeFile(path.join(root, "evidence"), "ok");
  const original = fs.open;
  const reason = new Error("cancel evidence lookup");
  let closes = 0;
  for (const lookup of [getVerification, readReceiptText, fingerprintFile]) {
    const controller = new AbortController();
    const mock = t.mock.method(fs, "open", async (...args) => {
      if (lookup === getVerification) {
        try { return await original(...args); }
        finally { controller.abort(reason); }
      }
      const handle = await original(...args);
      return {
        stat: () => handle.stat(),
        read: (...params) => handle.read(...params),
        close: async () => { closes++; await handle.close(); controller.abort(reason); },
      };
    });
    syncBuiltinESMExports();
    try {
      const file = lookup === getVerification ? id : "evidence";
      await assert.rejects(lookup(root, file, { signal: controller.signal }), error => error === reason);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }
  assert.equal(closes, 2);
});
