import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { getEventListeners } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runCompiler } from "../src/adapters/process.js";

test("supported signals without listener removal cannot crash subprocess consumers", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-signal-like-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "source.ts"), "export const value = 1;\n");
  const script = `
    import assert from 'node:assert/strict';
    import { runCompiler } from ${JSON.stringify(new URL("../src/adapters/process.js", import.meta.url).href)};
    import { getFileHistory } from ${JSON.stringify(new URL("../src/index.js", import.meta.url).href)};
    const compatibleSignal = () => ({ aborted: false, addEventListener(_type, listener) { this.listener = listener; } });
    assert.equal(await runCompiler(process.execPath, ['-e', 'process.stdout.write("한글")'], { signal: compatibleSignal() }), '한글');
    await assert.rejects(runCompiler(process.execPath, ['-e', 'process.stderr.write("bad input");process.exit(3)'], { signal: compatibleSignal() }), { exitCode: 3, message: 'Compiler analysis exited 3: bad input' });
    await assert.rejects(runCompiler('llmnav-missing-compiler-executable', [], { signal: compatibleSignal() }), { code: 'ENOENT' });
    await assert.rejects(runCompiler(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { signal: compatibleSignal(), timeoutMs: 20 }), { code: 'LNV102' });
    const signal = compatibleSignal(), reason = new Error('host cancelled analysis');
    const pending = runCompiler(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { signal });
    signal.aborted = true; signal.reason = reason; signal.listener();
    await assert.rejects(pending, error => error === reason);
    const history = await getFileHistory(process.argv[1], 'source.ts', { signal: compatibleSignal() });
    assert.equal(history.reason, 'not-a-git-repository');
    process.stdout.write('completed');
  `;
  // Isolate the regression: an exception in the close event terminates its host process.
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script, root], {
    encoding: "utf8", windowsHide: true, timeout: 20000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(result.stdout, "completed");
});

test("stdin I/O failure requests termination before the compiler deadline", async () => {
  const children = channel("child_process");
  const failure = Object.assign(new Error("pipe write failed"), { code: "EIO" });
  let killedOnError;
  const inject = ({ process: child }) => child.once("spawn", () => {
    child.stdin.once("error", () => { killedOnError = child.killed; });
    child.stdin.destroy(failure);
  });
  children.subscribe(inject);
  try {
    await assert.rejects(runCompiler(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {
      input: "x".repeat(1024 * 1024), timeoutMs: 3000,
    }), error => error === failure);
    assert.equal(killedOnError, true);
  } finally {
    children.unsubscribe(inject);
  }
});

test("output pipe failures stop the compiler and reject with the original I/O error", async () => {
  const children = channel("child_process");
  for (const stream of ["stdout", "stderr"]) {
    const failure = Object.assign(new Error("pipe read failed"), { code: "EIO" });
    const controller = new AbortController();
    let child;
    const inject = event => {
      child = event.process;
      child.once("spawn", () => child[stream].destroy(failure));
    };
    children.subscribe(inject);
    try {
      const pending = runCompiler(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {
        signal: controller.signal, timeoutMs: 3000,
      });
      await assert.rejects(pending, error => error === failure);
      assert.ok(child.signalCode !== null || child.exitCode !== null);
      assert.equal(child.killed, true);
      assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    } finally {
      children.unsubscribe(inject);
    }
  }
});

test("compiler diagnostics retain the same UTF-16 prefix at and beyond the cap", async () => {
  const limit = 1024 * 1024;
  for (const length of [limit - 1, limit, limit + 1]) {
    const script = `process.stderr.write('a'.repeat(${length}),()=>{process.exitCode=3;});`;
    await assert.rejects(runCompiler(process.execPath, ["-e", script]), error => {
      assert.equal(error.exitCode, 3);
      assert.equal(error.message, `Compiler analysis exited 3: ${"a".repeat(Math.min(length, limit))}`);
      return true;
    });
  }
  const script = `const text='한🙂'.repeat(400000);process.stderr.write(text,()=>{process.stderr.write('discarded tail',()=>{process.exitCode=3;});});`;
  await assert.rejects(runCompiler(process.execPath, ["-e", script]), error => {
    assert.equal(error.exitCode, 3);
    assert.equal(error.message, `Compiler analysis exited 3: ${"한🙂".repeat(400000).slice(0, limit)}`);
    return true;
  });
});

test("an ignored termination request cannot keep the compiler running after timeout or cancellation", {
  skip: process.platform === "win32" && "Windows terminates the child directly",
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-stubborn-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const mode of ["timeout", "cancel"]) {
    const marker = path.join(root, mode);
    const script = `
      const mark = value => require("node:fs").writeFileSync(process.argv[1], value);
      process.on("SIGTERM", () => mark("ignored"));
      setTimeout(() => mark("finished normally"), 3000);
    `;
    const controller = new AbortController();
    const reason = new Error("stop the analysis");
    const pending = runCompiler(process.execPath, ["-e", script, marker], {
      timeoutMs: mode === "timeout" ? 1000 : 10000, signal: controller.signal,
    });
    const abort = mode === "cancel" ? setTimeout(() => controller.abort(reason), 1000) : undefined;
    try {
      await assert.rejects(pending, error => mode === "timeout" ? error.code === "LNV102" : error === reason);
      assert.equal(await readFile(marker, "utf8"), "ignored");
      assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    } finally {
      clearTimeout(abort);
    }
  }
});

test("signal exits retain their cause and stderr without inventing a numeric exit code", {
  skip: process.platform === "win32" && "POSIX signal exit status is unavailable on Windows",
}, async () => {
  const script = 'process.stderr.write("interrupted", () => process.kill(process.pid, "SIGTERM"));';
  await assert.rejects(runCompiler(process.execPath, ["-e", script]), {
    exitCode: null, signal: "SIGTERM", message: "Compiler analysis terminated by SIGTERM: interrupted",
  });
});

test("compiler subprocess boundaries preserve Unicode, abort causes, deadlines and listener cleanup", async () => {
  const output = await runCompiler(process.execPath, ["-e", "const x=Buffer.from('한글'); for (const byte of x) process.stdout.write(Buffer.from([byte]));"]);
  assert.equal(output, "한글");
  await assert.rejects(runCompiler(process.execPath, ["-e", "setTimeout(()=>{}, 10000)"], { timeoutMs: 20 }), { code: "LNV102" });
  const controller = new AbortController(), reason = new Error("stop compiler");
  const pending = runCompiler(process.execPath, ["-e", "setTimeout(()=>{},10000)"], { signal: controller.signal });
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  await assert.rejects(runCompiler("llmnav-missing-compiler-executable", []), { code: "ENOENT" });
  await assert.rejects(runCompiler(process.execPath, ["-e", "process.stderr.write('bad input');process.exit(3)"]), /bad input/u);
});

test("timeout and cancellation release pipes inherited by a longer-lived helper", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-inherited-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const helper = `
    const fs = require("node:fs");
    const marker = process.argv[1];
    setInterval(() => { if (!fs.existsSync(marker)) process.exit(0); }, 50);
    setTimeout(() => { fs.writeFileSync(marker, "expired"); process.exit(0); }, 4000);
  `;
  for (const mode of ["timeout", "cancel"]) {
    const marker = path.join(root, mode);
    await writeFile(marker, "starting");
    const script = `
      require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}, process.argv[1]], {
        stdio: ["ignore", "inherit", "inherit"]
      }).unref();
      require("node:fs").writeFileSync(process.argv[1], "spawned");
      // On Windows the wrapper can close its pipes on exit despite the live helper.
      // Keep it alive until the deadline there. POSIX also exercises timeout after exit.
      if (process.platform === "win32" || process.argv[2] === "cancel") setTimeout(() => {}, 10000);
    `;
    const controller = new AbortController();
    const reason = new Error("cancel while wrapper is running");
    const pending = runCompiler(process.execPath, ["-e", script, marker, mode], {
      timeoutMs: mode === "timeout" ? 1000 : 10000, signal: controller.signal,
    });
    const abort = mode === "cancel" ? setTimeout(() => controller.abort(reason), 1000) : undefined;
    try {
      await assert.rejects(pending, error => mode === "timeout" ? error.code === "LNV102" : error === reason);
      assert.equal(await readFile(marker, "utf8"), "spawned");
      assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    } finally {
      clearTimeout(abort);
      await rm(marker, { force: true });
    }
  }
});
