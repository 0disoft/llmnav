import { resolveProjectRef } from "../src/search.js";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initializeProject } from "../src/initializer.js";
import { approximateTokens, createTokenBudget } from "../src/util.js";
import { buildContext, createProjectSession } from "../src/search.js";

test("root-only context and show defer graph adjacency until expansion, then reuse it", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-context-limits-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "package.json"), '{"name":"context-limits"}\n');
  await writeFile(path.join(root, "src/routes.js"), Array.from({ length: 100 }, (_, i) =>
    `/* llmnav/1 symbol\nid=route.part${i}\nrole=Handle route part ${i}.\nrel=workflow>route.part${(i + 1) % 100}\nstability=contract\n*/\nexport function part${i}() {}\n`).join("\n"));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const graph = JSON.parse(await readFile(path.join(root, ".llmnav/cache/graph.json"), "utf8"));
  assert.ok(graph.edges.length >= 100);
  const originalSort = Array.prototype.sort;
  let sortedEdges = 0;
  // Serial within this test file, as in graph-search.test.js; always restore.
  Array.prototype.sort = function (compare) {
    if (typeof this[0]?.from === "string" && typeof this[0]?.to === "string") sortedEdges += this.length;
    return originalSort.call(this, compare);
  };
  try {
    const session = await createProjectSession(root);
    assert.equal(session.show(session.resolve("route.part0")).card.id, "route.part0");
    for (const options of [{ depth: 8, maxEdges: 0 }, { depth: 0, maxEdges: 24 }]) {
      const direct = await buildContext(root, await resolveProjectRef(root, "route.part0"), options);
      assert.deepEqual(direct.included, ["route.part0"]);
      assert.deepEqual(direct.includedEdges, []);
      assert.deepEqual(session.context(session.resolve("route.part0"), options), direct);
    }
    const rootOnlySortedEdges = sortedEdges;
    const expanded = session.context(session.resolve("route.part0"), { maxEdges: 1 });
    assert.ok(expanded.included.length > 1);
    assert.equal(expanded.includedEdges.length, 1);
    const afterFirstExpansion = sortedEdges;
    assert.deepEqual(session.context(session.resolve("route.part0"), { maxEdges: 1 }), expanded);
    session.query("route.part0");
    context.diagnostic(JSON.stringify({ edges: graph.edges.length, rootOnlySortedEdges,
      firstExpansionSortedEdges: afterFirstExpansion - rootOnlySortedEdges,
      repeatedExpansionSortedEdges: sortedEdges - afterFirstExpansion }));
    assert.equal(rootOnlySortedEdges, 0);
    assert.equal(afterFirstExpansion, graph.edges.length);
    assert.equal(sortedEdges, afterFirstExpansion);

    const ref = await resolveProjectRef(root, "route.part0");
    const direct = await buildContext(root, ref);
    assert.deepEqual(direct, session.context(ref));
    assert.deepEqual(new Set(direct.included), new Set(["route.part0", "route.part1", "route.part99"]));
    assert.equal(sortedEdges - afterFirstExpansion, 2, "only the incoming and outgoing root edges need sorting");
    const beforeDeeper = sortedEdges;
    const deeper = await buildContext(root, ref, { depth: 2 });
    assert.deepEqual(deeper, session.context(ref, { depth: 2 }));
    assert.ok(sortedEdges - beforeDeeper <= 6, "two hops need only the root and its two neighbors on the ring");
    const beforeLimited = sortedEdges;
    const limited = await buildContext(root, ref, { depth: 8, maxEdges: 1 });
    assert.deepEqual(limited, session.context(ref, { depth: 8, maxEdges: 1 }));
    assert.equal(sortedEdges - beforeLimited, 2, "stop preparing relationships once the edge limit is reached");
    assert.ok(deeper.included.includes("route.part2") && deeper.included.includes("route.part98"));

    const queryFirst = await createProjectSession(root);
    queryFirst.query("route.part0");
    const afterQuery = sortedEdges;
    const distant = queryFirst.resolve("route.part50");
    assert.deepEqual(new Set(queryFirst.context(distant).included), new Set(["route.part49", "route.part50", "route.part51"]));
    assert.equal(sortedEdges, afterQuery, "a query must cache neighbors beyond its own seeds");
  } finally { Array.prototype.sort = originalSort; }
});

test("incremental budgets match whole-text rounding and leave room after rejected cards", () => {
  const header = "llmnav-context/1 root=route.part0 depth=1\n";
  const parts = ["결제🙂", "a", "한", "x".repeat(1000), "graph route\n", "다음\n\n"];
  for (let budget = approximateTokens(header); budget <= 40; budget++) {
    const append = createTokenBudget(header, budget);
    let text = header;
    for (const part of parts) {
      const fits = approximateTokens(text + part) <= budget;
      assert.equal(append(part), fits);
      if (fits) text += part;
    }
  }
});

test("wide graph and legacy contexts scan text linearly while retaining exact budget boundaries", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-wide-context-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "package.json"), '{"name":"wide-context"}\n');
  await writeFile(path.join(root, "src/routes.js"), Array.from({ length: 101 }, (_, i) =>
    `/* llmnav/1 symbol\nid=route.part${i}\nrole=Handle route part ${i} 결제 처리 🙂.\n${i ? "rel=workflow>route.part0\n" : ""}stability=contract\n*/\nexport function part${i}(${i ? "" : "parameter".repeat(70)}) {}\n`).join("\n"));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  for (const graph of [true, false]) {
    if (!graph) await rm(path.join(root, ".llmnav/cache/graph.json"));
    const session = await createProjectSession(root);
    const ref = session.resolve("route.part0");
    const pack = budget => session.context(ref, { depth: 1, maxEdges: 100, budget });
    const original = String.prototype.charCodeAt;
    let scans = 0;
    let full;
    try {
      String.prototype.charCodeAt = function (index) {
        scans++;
        return original.call(this, index);
      };
      full = pack(100000);
    } finally {
      String.prototype.charCodeAt = original;
    }
    assert.equal(full.included.length, 101);
    assert.equal(full.includedEdges.length, graph ? 100 : 0);
    assert.ok(scans <= full.text.length * 3, `Scanned ${scans} units for ${full.text.length} output units`);
    const clipped = pack(128);
    assert.deepEqual(clipped.included, ["route.part0"]);
    assert.deepEqual(clipped.includedEdges, []);
    assert.ok(clipped.text.endsWith("…"));
    assert.ok(approximateTokens(clipped.text) <= 128);
    const exact = approximateTokens(full.text + (graph ? "\n" : "\n\n"));
    assert.deepEqual(pack(exact), { ...full, budget: exact });
    const shorter = pack(exact - 1);
    assert.deepEqual(shorter.included, graph ? full.included : full.included.slice(0, -1));
    assert.deepEqual(shorter.includedEdges, full.includedEdges.slice(0, -1));
  }
});
