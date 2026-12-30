/* llmnav/1 module
id=llmnav.eval.cache
role=Compare repeated decision latency and correctness with a separately supplied 1.8 checkout.
owns=cold latency|repeated p95|cache break even
excludes=production workload claims|release authorization
search=decision cache benchmark|repeated validation p95
invariant=Scheduled full replays count toward measured latency and mismatches fail the gate.
rel=workflow>llmnav.decisions.cache
rel=workflow>llmnav.eval.decisions
stability=contract
*/

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDecisionCache, PACKAGE_VERSION, revalidateDecisions } from "../src/index.js";
import { createDecisionWorkload } from "./decision-revalidation.js";

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: values.length, median: sorted[Math.ceil(sorted.length / 2) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1], total: values.reduce((a, b) => a + b, 0) };
}

export async function benchmarkCache(checkout) {
  const old = await import(pathToFileURL(path.resolve(checkout, "src/index.js")).href);
  if (!old.PACKAGE_VERSION.startsWith("1.8.")) throw new Error("Supply a trusted LLMNav 1.8 checkout.");
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-cache-bench-"));
  try {
    const items = await createDecisionWorkload(root);
    const baseline = await old.buildDecisionIndex(root, items);
    const { receipt } = baseline;
    if (!baseline.complete) throw new Error("Incomplete fixture.");
    const cacheScope = { principal: "bench", authority: "local", environment: "fixture" };
    const expected = JSON.stringify((await old.revalidateDecisions(root, receipt, { mode: "full" })).checks);
    const timings = { cold18: [], cold19: [], repeat18: [], repeat19: [], incremental18: [] };
    let mismatches = 0, sampled = 0, hits = 0;
    let decisionCache;
    async function measure(label) {
      const start = performance.now();
      let result;
      if (label.endsWith("19")) {
        if (label === "cold19") decisionCache = createDecisionCache();
        result = await revalidateDecisions(root, receipt, { decisionCache, cacheScope });
      } else {
        result = await old.revalidateDecisions(root, receipt, label === "incremental18" ? { mode: "incremental" } : {});
      }
      timings[label].push(performance.now() - start);
      if (label.endsWith("19")) {
        if (result.mode !== "cached" || JSON.stringify(result.checks) !== expected) mismatches++;
        if (result.cache?.sampled) sampled++;
        hits += result.cache?.reused ?? 0;
      } else if (result.missed.length || result.skipped.length !== items.length) mismatches++;
    }
    for (let i = 0; i < 20; i++) {
      for (const label of i % 2 ? ["cold19", "cold18"] : ["cold18", "cold19"]) await measure(label);
    }
    for (let i = 0; i < 100; i++) {
      const order = ["repeat18", "repeat19", "incremental18"];
      for (let j = 0; j < order.length; j++) await measure(order[(i + j) % order.length]);
    }
    const ms = Object.fromEntries(Object.entries(timings).map(([label, values]) => [label, stats(values)]));
    const repeatReduction = 1 - ms.repeat19.p95 / ms.repeat18.p95;
    const coldOverhead = ms.cold19.median / ms.cold18.median - 1;
    const savedMs = ms.cold18.median + ms.repeat18.total - ms.cold19.median - ms.repeat19.total;
    return { baseline: old.PACKAGE_VERSION, candidate: PACKAGE_VERSION, node: process.version, platform: process.platform,
      decisions: items.length, ms, repeatReduction, coldOverhead, savedMs, mismatches, sampled, hits,
      meetsPointTargets: repeatReduction >= 0.30 && coldOverhead <= 0.10 && savedMs > 0 && !mismatches && sampled > 0 && hits > 0 };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node benchmarks/decision-cache.js <trusted-1.8-checkout>");
  console.log(JSON.stringify(await benchmarkCache(process.argv[2]), null, 2));
}
