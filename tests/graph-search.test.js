import { resolveProjectRef } from "../src/search.js";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { evaluateProject } from "../src/evaluation.js";
import { generateProject } from "../src/generator.js";
import { initializeProject } from "../src/initializer.js";
import { findGraphNode, GRAPH_SCHEMA_VERSION, resolveGraphNode } from "../src/graph.js";
import { buildInvertedIndex } from "../src/inverted-index.js";
import { sha256 } from "../src/util.js";
import { buildContext, createProjectSession, loadSearchData, queryPreparedIndex, queryProject, showProjectCard } from "../src/search.js";

test("evaluation ranks the same graph neighbors as project queries and sessions", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-eval-graph-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"eval-graph"}\n');
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src", "navigation.ts"), [
    "/* llmnav/1 symbol\nid=navigation.seed\nrole=Own cobalt routing.\nsearch=cobalt request|cobalt route\nstability=contract\n*/\nexport function seed() {}",
    "/* llmnav/1 symbol\nid=navigation.neighbor\nrole=Own bronze fallback.\nsearch=bronze fallback|bronze route\nstability=contract\n*/\nexport function neighbor() {}",
    "",
  ].join("\n"));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  await mkdir(path.join(root, ".llmnav", "imports"));
  await writeFile(path.join(root, ".llmnav", "imports", "graph.json"), `${JSON.stringify({
    schemaVersion: 1,
    repositoryId: "eval-graph",
    definitions: [],
    references: [{ from: "navigation.seed", to: "navigation.neighbor", kind: "calls", confidence: 0.9 }],
  })}\n`);
  const configPath = path.join(root, ".llmnav", "config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.graph.indexFiles = [".llmnav/imports/graph.json"];
  await writeFile(configPath, `${JSON.stringify(config)}\n`);
  assert.equal((await generateProject(root)).ok, true);
  const graph = JSON.parse(await readFile(path.join(root, ".llmnav", "cache", "graph.json"), "utf8"));
  assert.ok(graph.edges.some((edge) => edge.from === "eval-graph/navigation.seed" && edge.to === "eval-graph/navigation.neighbor"));
  const queryPath = path.join(root, ".llmnav", "eval", "queries.jsonl");
  await writeFile(queryPath, '{"query":"cobalt","expected":["navigation.seed"]}\n');

  const actual = (await queryProject(root, "cobalt")).map((item) => item.id);
  const session = await createProjectSession(root);
  const evaluation = await evaluateProject(root);
  assert.deepEqual(actual, ["navigation.seed", "navigation.neighbor"]);
  assert.deepEqual(session.query("cobalt").map((item) => item.id), actual);
  assert.deepEqual(evaluation.cases[0].actual, actual);
  assert.equal(evaluation.status, "passed");
  assert.equal(evaluation.minimumCases, 0);

  const insufficient = await evaluateProject(root, { minimumCases: 2 });
  assert.equal(insufficient.status, "insufficient");
  assert.equal(insufficient.ok, false);
  assert.equal(insufficient.metrics.total, 1);

  await writeFile(queryPath, '{"query":"cobalt","expected":["missing.id","navigation.seed"]}\n');
  const alternatives = await evaluateProject(root, { minimumCases: 1 });
  assert.equal(alternatives.status, "passed");
  assert.equal(alternatives.cases[0].rank, 1);

  await writeFile(queryPath, '{"query":"cobalt","expected":["navigation.seed"]}\n' +
    '{"query":"nonexistentzzzxxyy","expectNoResults":true}\n');
  const withNoResult = await evaluateProject(root, { minimumCases: 2 });
  assert.equal(withNoResult.status, "passed");
  assert.deepEqual(withNoResult.cases[1].actual, []);
  assert.equal(withNoResult.cases[1].passAt5, true);
  assert.equal(withNoResult.metrics.positiveTotal, 1);
  assert.equal(withNoResult.metrics.negativeTotal, 1);
  assert.equal(withNoResult.metrics.negativePassed, 1);
  assert.equal(withNoResult.metrics.recallAt1, 1);

  await writeFile(queryPath, '{"query":"cobalt","expected":["navigation.seed"]}\n' +
    '{"query":"cobalt","expectNoResults":true}\n');
  const falseNoResult = await evaluateProject(root, { minimumCases: 2 });
  assert.equal(falseNoResult.status, "failed");
  assert.equal(falseNoResult.metrics.negativePassed, 0);
  assert.equal(falseNoResult.metrics.recallAt1, 1);

  await writeFile(queryPath, '{"query":"nonexistentzzzxxyy","expectNoResults":true}\n');
  assert.equal((await evaluateProject(root, { minimumCases: 1 })).status, "failed");

  await writeFile(queryPath, '{"query":"cobalt","expected":["missing.id"]}\n');
  assert.equal((await evaluateProject(root, { minimumCases: 1 })).status, "failed");

  await writeFile(queryPath, "");
  const empty = await evaluateProject(root);
  assert.equal(empty.status, "unmeasured");
  assert.equal(empty.ok, true);
  assert.equal((await evaluateProject(root, { minimumCases: 1 })).ok, false);

  await writeFile(queryPath, '{"query":"cobalt","expected":[42]}\n');
  const invalid = await evaluateProject(root);
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.ok, false);
  await writeFile(queryPath, '{"query":"cobalt","expected":["navigation.seed"],"expectNoResults":true}\n');
  assert.equal((await evaluateProject(root)).status, "invalid");
  await assert.rejects(() => evaluateProject(root, { minimumCases: -1 }), /minimumCases/u);
});

test("adds confidence-weighted graph neighbors without replacing lexical seeds", () => {
  const index = {
    schemaVersion: 1,
    repositoryId: "graph-search",
    cards: [
      indexedCard("auth.session.rotate", "Rotate a refresh credential atomically."),
      indexedCard("auth.session.revoke", "Revoke the token family after replay."),
    ],
  };
  const searchIndex = buildInvertedIndex(index).searchIndex;
  const graph = {
    schemaVersion: 1,
    repositoryId: "graph-search",
    sourceHash: "fixture",
    nodes: [],
    edges: [{
      id: "edge-1",
      from: "graph-search/auth.session.rotate",
      to: "graph-search/auth.session.revoke",
      kind: "calls",
      confidence: 0.75,
      provenance: { type: "generated-index", source: "fixture.json", path: null, line: null, generator: "fixture" },
    }],
  };
  const withoutGraph = queryPreparedIndex(index, searchIndex, "rotate refresh credential", { top: 5 });
  const metrics = {};
  const withGraph = queryPreparedIndex(index, searchIndex, "rotate refresh credential", { top: 5, graph, metrics });
  assert.equal(withoutGraph.some((item) => item.id === "auth.session.revoke"), false);
  assert.equal(withGraph[0].id, "auth.session.rotate");
  assert.ok(withGraph.some((item) => item.id === "auth.session.revoke" && item.reasons.includes("graph-out:calls@0.75")));
  assert.equal(metrics.graphEdgesVisited, 1);
  const [outbound] = graph.edges;
  const inbound = { ...outbound, id: "inbound", from: outbound.to, to: outbound.from };
  const unrelated = Array.from({ length: 200 }, (_, i) => ({
    ...outbound, id: "other-" + i, from: "graph-search/other." + i, to: outbound.to,
  }));
  const expanded = { ...graph, edges: [inbound, ...unrelated, outbound] };
  const originalSort = Array.prototype.sort;
  let unrelatedSorted = false;
  try {
    Array.prototype.sort = function (compare) {
      if (this.includes(unrelated[0])) unrelatedSorted = true;
      return originalSort.call(this, compare);
    };
    const hits = queryPreparedIndex(index, searchIndex, "rotate refresh credential", { graph: expanded, metrics });
    assert.equal(metrics.graphEdgesVisited, 2);
    assert.ok(hits[1].reasons.includes("graph-in:calls@0.75"));
    assert.ok(hits[1].reasons.includes("graph-out:calls@0.75"));
    assert.equal(unrelatedSorted, false);
  } finally { Array.prototype.sort = originalSort; }
  graph.edges[0].confidence = 0;
  const changedGraph = queryPreparedIndex(index, searchIndex, "rotate refresh credential", { top: 5, graph });
  assert.equal(changedGraph.some((item) => item.id === "auth.session.revoke"), false);
});

test("sessions sort graph edges once per snapshot and refresh neighbor results", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-session-graph-reuse-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"session-graph"}\n');
  await mkdir(path.join(root, "src"));
  const sourcePath = path.join(root, "src", "auth.ts");
  const source = [
    sourceCard("auth.session.rotate", "rotateSession").replace("stability=contract", "rel=workflow>auth.session.revoke\nstability=contract"),
    sourceCard("auth.session.revoke", "revokeSession"),
    sourceCard("auth.session.verify", "verifySession"),
  ].join("\n");
  await writeFile(sourcePath, source);
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  await writeFile(path.join(root, ".llmnav", "lexicon.json"),
    '{"version":1,"aliases":{"retire credentials":"auth.session.rotate"}}\n');
  const { repositoryId } = JSON.parse(await readFile(path.join(root, ".llmnav/config.json"), "utf8"));
  assert.deepEqual(Object.keys(await loadSearchData(root)).sort(), ["graph", "index", "lexicon", "searchIndex"]);
  const originalSort = Array.prototype.sort;
  const originalEvery = Array.prototype.every;
  let graphSorts = 0, graphValidations = 0;
  // Node's mock.method rejects array targets, including Array.prototype.
  // This file runs tests serially; restore instrumentation before the next test.
  Array.prototype.sort = function (compare) {
    if (this.length && typeof this[0]?.from === "string" && typeof this[0]?.to === "string") graphSorts += 1;
    return originalSort.call(this, compare);
  };
  Array.prototype.every = function (predicate, thisArg) {
    if (this.length && typeof this[0]?.from === "string" && typeof this[0]?.to === "string") graphValidations++;
    return originalEvery.call(this, predicate, thisArg);
  };
  let session;
  try {
    session = await createProjectSession(root);
    assert.equal(graphSorts, 0, "a snapshot alone does not need adjacency");
    const initialValidations = graphValidations;
    assert.equal(initialValidations, 1, "prepare graph validation only once while loading the snapshot");
    const first = session.query("auth.session.rotate");
    assert.equal(graphSorts, 1, "the first graph query prepares adjacency");
    assert.deepEqual(session.query("auth.session.rotate"), first);
    first[0].card.id = "caller.modified";
    first[0].card.rel.length = 0;
    session.show(session.resolve("auth.session.rotate")).card.id = "caller.modified.again";
    assert.equal(session.query("auth.session.rotate")[0].id, "auth.session.rotate");
    assert.equal(session.show(session.resolve("auth.session.rotate")).card.id, "auth.session.rotate");
    assert.equal(session.show(session.resolve(`${repositoryId}/auth.session.rotate`)).card.id, "auth.session.rotate");
    assert.deepEqual(session.context(session.resolve("auth.session.rotate"), { maxEdges: 1 }).included, ["auth.session.rotate", "auth.session.revoke"]);
    session.context(session.resolve("auth.session.rotate"), { maxEdges: 1 });
    assert.equal(graphSorts, 1);
    assert.equal(graphValidations, initialValidations, "show and context must reuse snapshot validation");
  } finally {
    Array.prototype.sort = originalSort;
    Array.prototype.every = originalEvery;
  }
  for (const query of ["auth.session.rotate", "session.rot", "retire credentials"]) {
    const metrics = {};
    const prepared = session.query(query, { metrics });
    assert.deepEqual(prepared, await queryProject(root, query));
    assert.equal(prepared[0]?.id, "auth.session.rotate");
    assert.ok(metrics.idDocumentsScanned < 3, `${query} scanned every card ID`);
  }
  await writeFile(sourcePath, source.replace("rel=workflow>auth.session.revoke", "rel=workflow>auth.session.verify"));
  assert.equal((await generateProject(root)).ok, true);
  assert.deepEqual(session.context(session.resolve("auth.session.rotate"), { maxEdges: 1 }).included, ["auth.session.rotate", "auth.session.revoke"]);
  await session.refresh();
  assert.deepEqual(session.context(session.resolve("auth.session.rotate"), { maxEdges: 1 }).included, ["auth.session.rotate", "auth.session.verify"]);
});

test("packs graph neighbors and edge evidence within explicit bounds", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-graph-context-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"graph-context"}\n');
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src", "auth.ts"), `${sourceCard("auth.session.rotate", "rotateSession")}\n${sourceCard("auth.session.revoke", "revokeSession")}\n`);
  const initialized = await initializeProject(root, { agents: ["none"] });
  assert.equal(initialized.ok, true);
  await mkdir(path.join(root, ".llmnav", "imports"), { recursive: true });
  await writeFile(path.join(root, ".llmnav", "imports", "graph.json"), `${JSON.stringify({
    schemaVersion: 1,
    repositoryId: "graph-context",
    definitions: [{ id: "other/external.capability", symbol: "externalCapability", path: "src/external.ts", line: 7, kind: "function" }],
    references: [{ from: "auth.session.rotate", to: "auth.session.revoke", kind: "calls", confidence: 0.9 }],
  }, null, 2)}\n`);
  const configPath = path.join(root, ".llmnav", "config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.graph.indexFiles = [".llmnav/imports/graph.json"];
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  const generated = await generateProject(root);
  assert.equal(generated.ok, true);

  const packed = await buildContext(root, await resolveProjectRef(root, "auth.session.rotate"), { depth: 1, budget: 2500, maxEdges: 1 });
  assert.deepEqual(packed.included, ["auth.session.rotate", "auth.session.revoke"]);
  assert.equal(packed.includedEdges.length, 1);
  assert.match(packed.text, /graph graph-context\/auth\.session\.rotate -\[calls confidence=0\.90 provenance=generated-index\]-> graph-context\/auth\.session\.revoke/u);

  const external = await showProjectCard(root, await resolveProjectRef(root, "external.capability"));
  assert.equal(external.card, null);
  assert.equal(external.node.key, "other/external.capability");
  const externalContext = await buildContext(root, await resolveProjectRef(root, "other/external.capability"), { depth: 0, budget: 500, maxEdges: 0 });
  assert.deepEqual(externalContext.included, ["other/external.capability"]);
  assert.match(externalContext.text, /def externalCapability src\/external\.ts:7 kind=function/u);
});

function indexedCard(id, role) {
  return {
    id,
    role,
    search: [],
    owns: [],
    excludes: [],
    invariant: [],
    effect: [],
    risk: [],
    rel: [],
    stability: "contract",
    imports: [],
    boundaries: [],
    location: { path: "src/auth.ts", startLine: 1, endLine: 1, symbol: null, kind: null, declarationLine: null, signature: null },
    hashes: { semantic: id, structure: id, body: id },
  };
}

test("legacy context respects edge limits when the graph is missing or malformed", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-legacy-context-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"legacy-context"}\n');
  await mkdir(path.join(root, "src"));
  const cards = [
    sourceCard("auth.session.rotate", "rotateSession").replace("stability=contract", "rel=workflow>auth.session.revoke\nrel=test>auth.session.verify\nstability=contract"),
    sourceCard("auth.session.revoke", "revokeSession"),
    sourceCard("auth.session.verify", "verifySession"),
  ];
  await writeFile(path.join(root, "src", "auth.ts"), cards.join("\n"));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const graphPath = path.join(root, ".llmnav", "cache", "graph.json");
  for (const malformed of [false, true]) {
    if (malformed) await writeFile(graphPath, "{");
    else await rm(graphPath);
    assert.deepEqual((await buildContext(root, await resolveProjectRef(root, "auth.session.rotate"), { depth: 8, maxEdges: 0 })).included, ["auth.session.rotate"]);
    assert.equal((await buildContext(root, await resolveProjectRef(root, "auth.session.rotate"), { depth: 8, maxEdges: 1 })).included.length, 2);
    assert.deepEqual((await buildContext(root, await resolveProjectRef(root, "auth.session.revoke"), { depth: 8, maxEdges: 0 })).included, ["auth.session.revoke"]);
    assert.equal((await buildContext(root, await resolveProjectRef(root, "auth.session.revoke"), { depth: 8, maxEdges: 1 })).included.length, 2);
  }
});

test("each query hashes the index and graph once and rechecks both on the next request", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-query-digests-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "package.json"), '{"name":"query-digests"}');
  await writeFile(path.join(root, "src/auth.ts"), sourceCard("auth.session.rotate", "rotateSession"));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const files = await Promise.all(["index.json", "graph.json"].map(file =>
    readFile(path.join(root, ".llmnav/cache", file), "utf8")));
  const update = context.mock.method(Object.getPrototypeOf(createHash("sha256")), "update");
  try {
    for (const count of [1, 2]) {
      const [hit] = await queryProject(root, "rotate");
      assert.equal(hit.ref.id, "auth.session.rotate");
      for (const text of files) {
        assert.equal(update.mock.calls.filter(call => call.arguments[0] === text).length, count);
      }
    }
  } finally { update.mock.restore(); }
});

test("hash-matched graphs with invalid nodes fall back without breaking navigation or rewriting artifacts", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-invalid-graph-node-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "package.json"), '{"name":"invalid-graph-node"}\n');
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src/auth.ts"), [
    sourceCard("auth.session.rotate", "rotateSession").replace("stability=contract", "rel=workflow>auth.session.revoke\nstability=contract"),
    sourceCard("auth.session.revoke", "revokeSession"),
  ].join("\n"));
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const graphPath = path.join(root, ".llmnav/cache/graph.json");
  const manifestPath = path.join(root, ".llmnav/cache/manifest.json");
  const graph = JSON.parse(await readFile(graphPath, "utf8"));
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const initial = await loadSearchData(root);
  const expected = queryPreparedIndex(initial.index, initial.searchIndex, "rotate", { lexicon: initial.lexicon });
  const node = graph.nodes[0];
  for (const candidate of [null, { ...node, semanticId: null }, { ...node, definitions: [null] }]) {
    const graphText = JSON.stringify({ ...graph, nodes: [candidate] });
    manifest.files[".llmnav/cache/graph.json"] = sha256(graphText);
    const manifestText = JSON.stringify(manifest);
    await writeFile(graphPath, graphText);
    await writeFile(manifestPath, manifestText);
    assert.equal((await loadSearchData(root)).graph, null);
    assert.deepEqual((await queryProject(root, "rotate")).map(({ ref, ...hit }) => hit), expected);
    const session = await createProjectSession(root);
    assert.deepEqual((session.query("rotate")).map(({ ref, ...hit }) => hit), expected);
    assert.equal(session.show(session.resolve("auth.session.rotate")).card.id, "auth.session.rotate");
    const packed = session.context(session.resolve("auth.session.rotate"), { depth: 1, maxEdges: 1 });
    assert.deepEqual(packed.included, ["auth.session.rotate", "auth.session.revoke"]);
    assert.deepEqual(packed.includedEdges, []);
    assert.equal(await readFile(graphPath, "utf8"), graphText);
    assert.equal(await readFile(manifestPath, "utf8"), manifestText);
  }
});

test("graph node resolution caches lookups and hands out detached candidates", () => {
  const node = (key, semanticId) => ({
    key,
    repositoryId: key.slice(0, key.indexOf("/")),
    semanticId,
    role: null,
    location: null,
    definitions: [],
    external: key.startsWith("other/"),
  });
  const graph = {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    repositoryId: "demo",
    sourceHash: "fixture",
    nodes: [
      node("demo/core.target", "core.target"),
      node("demo/extra.one", "extra.one"),
      node("demo/alpha", "dup.thing"),
      node("other/beta", "dup.thing"),
    ],
    edges: [],
  };

  assert.deepEqual(resolveGraphNode(graph, "core.target", "demo"), {
    state: "resolved",
    id: "demo/core.target",
    candidates: ["demo/core.target"],
    node: graph.nodes[0],
  });
  assert.equal(findGraphNode(graph, "demo/extra.one"), graph.nodes[1]);
  assert.equal(findGraphNode(graph, "demo/missing.thing"), null);

  const ambiguous = resolveGraphNode(graph, "dup.thing", "demo");
  assert.deepEqual(ambiguous.candidates, ["demo/alpha", "other/beta"]);
  ambiguous.candidates.push("mutated");
  assert.deepEqual(resolveGraphNode(graph, "dup.thing", "demo").candidates, ["demo/alpha", "other/beta"]);
  assert.equal(resolveGraphNode(graph, "demo/extra.one", "demo").state, "resolved");
});

function sourceCard(id, symbol) {
  return `/* llmnav/1 symbol\nid=${id}\nrole=Execute ${id} deterministically.\nsearch=${id.replaceAll(".", " ")}|session contract\nstability=contract\n*/\nexport function ${symbol}(): void {}`;
}
