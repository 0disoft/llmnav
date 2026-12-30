/* llmnav/1 module
id=llmnav.structure.compiler-process
role=Bound opt-in compiler subprocesses and retain cancellation, failure, and exit ownership.
owns=compiler process deadlines|bounded output|process cancellation|exit cleanup
excludes=dependency installation|project execution
search=compiler subprocess|analysis deadline|compiler process failure
invariant=Analysis executes only explicitly selected compiler tooling and never project application code.
rel=workflow>llmnav.structure.analyze
stability=architecture
*/

import { spawn } from "node:child_process";
import { assertAbortSignal, createAbortError, throwIfAborted } from "../abort.js";

const TERMINATION_GRACE_MS = 250;
const STDERR_CHARACTER_LIMIT = 1024 * 1024;

// Compiler processes are opt-in. Observe exit before releasing owned temporary files.
export async function runCompiler(command, args, options = {}) {
  assertAbortSignal(options.signal);
  throwIfAborted(options.signal);
  const timeoutMs = options.timeoutMs ?? 120000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new RangeError("Compiler timeoutMs must be a positive timer-range integer.");
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env ?? process.env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "", errors = "", bytes = 0, failure = null;
    let escalation;
    const running = () => child.exitCode === null && child.signalCode === null;
    // Descendants can keep inherited pipes open after the direct child exits.
    // Drain normal output, but do not wait for those descendants on failure.
    const closePipes = () => {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const stop = error => {
      failure ??= error;
      if (!running()) return closePipes();
      if (escalation) return;
      child.once("exit", closePipes);
      child.kill();
      // A successful signal delivery does not guarantee that the child exits.
      escalation = setTimeout(() => {
        if (running()) child.kill("SIGKILL");
      }, TERMINATION_GRACE_MS);
    };
    const onAbort = () => stop(createAbortError(options.signal));
    const timer = setTimeout(() => stop(Object.assign(new Error("Compiler analysis timed out."), { code: "LNV102" })), timeoutMs);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", error => { failure ??= error; });
    child.stdin.on("error", error => { if (error.code !== "EPIPE") failure ??= error; });
    child.stdout.on("error", stop);
    child.stderr.on("error", stop);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 32 * 1024 * 1024) stop(new Error("Compiler analysis exceeded the 32 MiB output limit."));
      else output += chunk.toString();
    });
    child.stderr.on("data", chunk => {
      const remaining = STDERR_CHARACTER_LIMIT - errors.length;
      if (remaining > 0) errors += chunk.slice(0, remaining);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(escalation);
      options.signal?.removeEventListener?.("abort", onAbort);
      if (failure) reject(failure);
      else if (signal) {
        const detail = errors.trim();
        const message = "Compiler analysis terminated by " + signal + (detail ? ": " + detail : ".");
        reject(Object.assign(new Error(message), { exitCode: code, signal }));
      } else if (code !== 0) reject(Object.assign(new Error(`Compiler analysis exited ${code}: ${errors.trim()}`), { exitCode: code }));
      else resolve(output);
    });
    child.stdin.end(options.input ?? "");
    if (options.signal?.aborted) onAbort();
  });
}
