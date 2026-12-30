// Standalone process only. Instrument Node file reads separately from timing runs.
import assert from "node:assert/strict";
import streams from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDecisionWorkload } from "./decision-revalidation.js";
import { buildDecisionIndex, revalidateDecisions } from "../src/decisions.js";
import { pathToFileURL } from "node:url";

async function profile(run) {
  const { open, readFile } = fs;
  const { createReadStream } = streams;
  const seen = new Set();
  const metrics = { opens: 0, bytes: 0, repeatedBytes: 0, repeatedReceiptBytes: 0, lockWaitMs: 0 };
  function record(file, bytes) {
    const key = path.resolve(file);
    metrics.opens++;
    metrics.bytes += bytes;
    if (seen.has(key)) {
      metrics.repeatedBytes += bytes;
      if (/\/\.llmnav\/local\/.*\/[a-f0-9]{64}\.json$/u.test(key.split(path.sep).join("/"))) metrics.repeatedReceiptBytes += bytes;
    }
    seen.add(key);
  }
  streams.createReadStream = (file, ...args) => {
    const stream = createReadStream(file, ...args);
    stream.once("close", () => record(file, stream.bytesRead));
    return stream;
  };
  fs.readFile = async (file, ...args) => {
    const value = await readFile(file, ...args);
    record(file, Buffer.byteLength(value));
    return value;
  };
  fs.open = async (file, ...args) => {
    const handle = await open(file, ...args);
    if (args[0] !== "r") return handle;
    const read = handle.read.bind(handle), close = handle.close.bind(handle);
    let bytes = 0;
    handle.read = async (...params) => {
      const value = await read(...params);
      bytes += value.bytesRead;
      return value;
    };
    handle.close = async () => { record(file, bytes); return close(); };
    return handle;
  };
  try {
    syncBuiltinESMExports();
    await run({ sleepImpl: async ms => {
      const start = performance.now();
      await delay(ms);
      metrics.lockWaitMs += performance.now() - start;
    } });
    return metrics;
  } finally {
    streams.createReadStream = createReadStream;
    Object.assign(fs, { open, readFile });
    syncBuiltinESMExports();
  }
}

const parent = await fs.mkdtemp(path.join(tmpdir(), "llmnav-reads-"));
try {
  const repositories = ["shop", "tax"].map(repo => ({ repo, root: path.join(parent, repo), identity: "org/" + repo }));
  const root = repositories[0].root;
  const items = await createDecisionWorkload(root, { shared: true, repositories });
  const baseline = await buildDecisionIndex(root, items, { repositories });
  assert.ok(baseline.complete);
  assert.deepEqual(baseline.checks.map(item => item.status), ["matches", "complete", "complete", "complete", "complete", "reuse-supported"]);
  await fs.writeFile(path.join(root, "run.log"), "changed");
  const implementation = process.argv[2]
    ? (await import(pathToFileURL(path.resolve(process.argv[2], "src/decisions.js")))).revalidateDecisions
    : revalidateDecisions;
  const run = (mode, options) => implementation(root, baseline.receipt, { mode, repositories, ...options });
  const times = [];
  let expected;
  for (let i = 0; i <= 30; i++) {
    const start = performance.now();
    const result = await run("compare");
    times.push(performance.now() - start);
    assert.equal(result.mode, "compare");
    assert.equal(result.shadowCount, items.length);
    assert.deepEqual(result.missed, []);
    assert.equal(result.checks.length, items.length);
    expected ??= (await revalidateDecisions(root, baseline.receipt, { mode: "full", repositories })).checks;
    assert.deepEqual(result.checks, expected);
  }
  const firstMs = times.shift();
  times.sort((a, b) => a - b);
  const start = performance.now();
  const replay = await run("full");
  const fullMs = performance.now() - start;
  assert.deepEqual(replay.checks, expected);
  const full = await profile(options => run("full", options));
  const compare = await profile(options => run("compare", options));
  console.log(JSON.stringify({ decisions: items.length, firstMs, fullMs, repeatP95Ms: times[Math.ceil(times.length * 0.95) - 1],
    repeats: times.length, missed: 0, full, compare, repeatedFraction: compare.repeatedBytes / compare.bytes,
    receiptUpperBound: 2 * full.repeatedReceiptBytes / compare.bytes }, null, 2));
} finally {
  await fs.rm(parent, { recursive: true, force: true });
}
