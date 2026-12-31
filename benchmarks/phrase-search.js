import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectSession } from "../src/search.js";
import { buildSyntheticIndex } from "../tests/helpers/synthetic.js";

async function measure(root, count, enabled) {
  const queries = count
    ? Array.from({ length: 100 }, (_, i) => "code" + String(Math.floor(i * count / 100)).padStart(6, "0"))
    : (await readFile(path.join(root, ".llmnav/eval/queries.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line).query);
  const session = await createProjectSession(root, { phraseCandidates: enabled });
  const digest = createHash("sha256");
  const times = [];
  const metrics = {};
  let scans = 0;
  const run = query => {
    delete metrics.phraseDocumentsScanned;
    const start = performance.now();
    const hits = session.query(query, { top: 100, metrics });
    const elapsed = performance.now() - start;
    digest.update(JSON.stringify(hits.map(({ id, score, reasons }) => [id, score, reasons])));
    return elapsed;
  };
  const first = run(queries[0]);
  const warmup = queries.slice(1, 7).map(run);
  globalThis.gc();
  const baseline = process.memoryUsage().arrayBuffers;
  const start = performance.now();
  warmup.push(...queries.slice(7, 9).map(run));
  if (count === 50000) assert.equal(metrics.phraseDocumentsScanned, count);
  // Allow a long-lived host to finish queued slices. Include mid-build queries in the digest.
  let extraBytes = 0;
  for (let turn = 0; turn < 128; turn++) {
    await nextTurn();
    extraBytes = Math.max(extraBytes, process.memoryUsage().arrayBuffers - baseline);
    if (turn === 4 || turn === 12) warmup.push(run(queries[turn]));
  }
  const preparationMs = performance.now() - start;
  assert.ok(extraBytes <= 16 * 1024 * 1024);
  if (enabled && count) assert.ok(extraBytes > 0);
  for (const query of queries) {
    times.push(run(query));
    scans += metrics.phraseDocumentsScanned ?? 0;
  }
  for (const query of ["operation", "shard", "code000", "없는 항목", "co", "ＣＯＤＥ000000"]) run(query);
  times.sort((a, b) => a - b);
  if (enabled && count) assert.ok(scans < count * queries.length);
  return { first, extraBytes, preparationMs, warmupMax: Math.max(...warmup), p95: times[Math.ceil(times.length * 0.95) - 1],
    peakKiB: process.resourceUsage().maxRSS, scans, digest: digest.digest("hex") };
}

if (process.argv[2] === "worker") {
  console.log(JSON.stringify(await measure(process.argv[3], Number(process.argv[4]), process.argv[5] === "true")));
} else {
  for (const count of process.argv.includes("--large") ? [50000] : [0, 5000, 50000]) {
    const root = count ? await mkdtemp(path.join(tmpdir(), "phrase-")) : process.cwd();
    try {
      if (count) {
        await mkdir(path.join(root, ".llmnav/cache"), { recursive: true });
        await writeFile(path.join(root, ".llmnav/config.json"), '{"repositoryId":"synthetic"}');
        await writeFile(path.join(root, ".llmnav/cache/index.json"), JSON.stringify(buildSyntheticIndex(count)));
      }
      const runs = count === 50000 ? 5 : 1;
      const first = [[], []];
      for (let i = 0; i < runs; i++) {
        const results = (i % 2 ? [true, false] : [false, true]).map(enabled => {
          const child = spawnSync(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), "worker", root, String(count), String(enabled)], { encoding: "utf8" });
          assert.equal(child.status, 0, child.stderr);
          return JSON.parse(child.stdout);
        });
        if (i % 2) results.reverse();
        results.forEach((row, mode) => first[mode].push(row.first));
        assert.equal(results[0].digest, results[1].digest);
        console.log(JSON.stringify({ fixture: count || "repository", full: results[0], candidates: results[1] }));
      }
      if (runs > 1) {
        const [full, candidates] = first.map(times => times.sort((a, b) => a - b)[Math.floor(runs / 2)]);
        console.log(JSON.stringify({ medianFirstMs: { full, candidates }, increasePercent: (candidates / full - 1) * 100 }));
      }
    } finally {
      if (count) await rm(root, { recursive: true, force: true });
    }
  }
}
