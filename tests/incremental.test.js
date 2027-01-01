import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { generateProject } from "../src/generator.js";
import { scanProject } from "../src/project.js";
import { buildFileStateFromProject, scanProjectIncremental, SOURCE_INDEXER_VERSION } from "../src/incremental.js";
import { sha256, stableStringify } from "../src/util.js";
import { changeSyntheticCard, createSyntheticProject } from "./helpers/synthetic.js";


test("card structure tracks signature changes but ignores line shifts", async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-card-structure-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createSyntheticProject(root, { fileCount: 1, cardsPerFile: 1 });
  const file = path.join(root, "src", "fixture-000000.ts");
  const source = await readFile(file, "utf8");
  const first = (await generateProject(root)).index.cards[0];

  await writeFile(file, "\n" + source);
  const shifted = (await generateProject(root)).index.cards[0];
  assert.equal(shifted.location.declarationLine, first.location.declarationLine + 1);
  assert.equal(shifted.hashes.structure, first.hashes.structure);

  await writeFile(file, "\n" + source.replace("(): number", "(value: number): number"));
  const result = await generateProject(root);
  const updated = result.index.cards[0];
  assert.match(updated.location.signature, /value: number/u);
  assert.notEqual(updated.hashes.structure, shifted.hashes.structure);
  assert.ok(result.changedCards[0].dimensions.includes("structure"));
});

test("file and card indexes update incrementally without changing deterministic output", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-incremental-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const fixture = await createSyntheticProject(root, { fileCount: 80, cardsPerFile: 5 });

  const first = await generateProject(root);
  assert.equal(first.ok, true);
  assert.equal(first.incremental.files.parsedFiles, fixture.fileCount);
  assert.equal(first.incremental.cards.indexedCards, fixture.cardCount);
  assert.equal(first.incremental.graph.rebuiltPartitions, fixture.cardCount);

  const noop = await generateProject(root);
  assert.equal(noop.ok, true);
  assert.equal(noop.changedFiles.length, 0);
  assert.equal(noop.incremental.files.parsedFiles, 0);
  assert.equal(noop.incremental.files.reusedFilesByStat, fixture.fileCount);
  assert.equal(noop.incremental.cards.indexedCards, 0);
  assert.equal(noop.incremental.graph.reusedPartitions, fixture.cardCount);
  assert.equal(noop.incremental.graph.rebuiltPartitions, 0);
  assert.equal(noop.transaction.skipped, true);

  const touchedPath = path.join(root, "src", "fixture-000017.ts");
  const touchedTime = new Date(Date.now() + 10_000);
  await utimes(touchedPath, touchedTime, touchedTime);
  const hashReuse = await generateProject(root);
  assert.equal(hashReuse.ok, true);
  assert.equal(hashReuse.incremental.files.parsedFiles, 0);
  assert.equal(hashReuse.incremental.files.reusedFilesByHash, 1);
  assert.equal(hashReuse.incremental.files.reusedFilesByStat, fixture.fileCount - 1);
  assert.equal(hashReuse.incremental.cards.indexedCards, 0);
  assert.equal(hashReuse.incremental.graph.reusedPartitions, fixture.cardCount);
  assert.equal(hashReuse.transaction.skipped, true);

  const changed = await changeSyntheticCard(root, 17, 2);
  const incremental = await generateProject(root);
  assert.equal(incremental.ok, true);
  assert.equal(incremental.incremental.files.parsedFiles, 1);
  assert.equal(incremental.incremental.files.reusedFiles, fixture.fileCount - 1);
  assert.equal(incremental.incremental.cards.indexedCards, 1);
  assert.equal(incremental.incremental.cards.reusedCards, fixture.cardCount - 1);
  assert.ok(incremental.changedCards.some((item) => item.id === changed.id && item.dimensions.includes("semantic")));
  assert.ok(incremental.affectedCatalogs.some((item) => item.kind === "module"));

  const incrementalIndex = await readFile(path.join(root, ".llmnav", "cache", "index.json"), "utf8");
  const incrementalSearch = await readFile(path.join(root, ".llmnav", "cache", "search-index.json"), "utf8");
  const incrementalGraph = await readFile(path.join(root, ".llmnav", "cache", "graph.json"), "utf8");
  const incrementalGraphState = await readFile(path.join(root, ".llmnav", "cache", "graph-state.json"), "utf8");
  const fullCheck = await generateProject(root, { incremental: false, check: true });
  assert.equal(fullCheck.ok, true, fullCheck.changedFiles.join(", "));
  assert.equal(await readFile(path.join(root, ".llmnav", "cache", "index.json"), "utf8"), incrementalIndex);
  assert.equal(await readFile(path.join(root, ".llmnav", "cache", "search-index.json"), "utf8"), incrementalSearch);
  assert.equal(fullCheck.artifacts.get(".llmnav/cache/graph.json"), incrementalGraph);
  assert.equal(fullCheck.artifacts.get(".llmnav/cache/graph-state.json"), incrementalGraphState);
});

test("incremental generation discards file state from an older source indexer", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-incremental-version-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const fixture = await createSyntheticProject(root, { fileCount: 4, cardsPerFile: 2 });

  const first = await generateProject(root);
  assert.equal(first.ok, true);

  const statePath = path.join(root, ".llmnav", "cache", "file-state.json");
  const state = JSON.parse(await readFile(statePath, "utf8"));
  state.indexerVersion = SOURCE_INDEXER_VERSION - 1;
  await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);

  const rebuilt = await generateProject(root);
  assert.equal(rebuilt.ok, true);
  assert.equal(rebuilt.incremental.files.parsedFiles, fixture.fileCount);
  assert.equal(rebuilt.incremental.files.reusedFiles, 0);
  assert.equal(rebuilt.incremental.files.cardsParsed, fixture.cardCount);

  const persisted = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(persisted.indexerVersion, SOURCE_INDEXER_VERSION);
  const fullCheck = await generateProject(root, { incremental: false, check: true });
  assert.equal(fullCheck.ok, true, fullCheck.changedFiles.join(", "));
  assert.equal(fullCheck.index.sourceHash, rebuilt.index.sourceHash);
});

test("restored file state cannot reuse stat hints from a newer generation", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-incremental-rollback-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createSyntheticProject(root, { fileCount: 2, cardsPerFile: 5 });
  const cacheRoot = path.join(root, ".llmnav", "cache");
  const statePath = path.join(cacheRoot, "file-state.json");
  const manifestPath = path.join(cacheRoot, "manifest.json");
  const hintPath = path.join(root, ".llmnav", "state", "stat-hints.json");

  assert.equal((await generateProject(root)).ok, true);
  const oldState = await readFile(statePath, "utf8");
  const oldManifest = await readFile(manifestPath, "utf8");
  await changeSyntheticCard(root, 0, 1);
  assert.equal((await generateProject(root)).ok, true);
  const expectedIndex = await readFile(path.join(cacheRoot, "index.json"), "utf8");
  const currentHints = JSON.parse(await readFile(hintPath, "utf8"));
  assert.equal(currentHints.fileStateHash, sha256(await readFile(statePath, "utf8")));

  await writeFile(statePath, oldState);
  await writeFile(manifestPath, oldManifest);
  const recovered = await generateProject(root);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.incremental.files.reusedFilesByStat, 0);
  assert.equal(recovered.incremental.files.parsedFiles, 1);
  assert.equal(await readFile(path.join(cacheRoot, "index.json"), "utf8"), expectedIndex);
  assert.equal((await generateProject(root, { incremental: false, check: true })).ok, true);
});

test("file state with an invalid record is reparsed even when its manifest hash matches", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-incremental-shape-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createSyntheticProject(root, { fileCount: 2, cardsPerFile: 5 });
  assert.equal((await generateProject(root)).ok, true);
  const cacheRoot = path.join(root, ".llmnav", "cache");
  const statePath = path.join(cacheRoot, "file-state.json");
  const manifestPath = path.join(cacheRoot, "manifest.json");
  const state = JSON.parse(await readFile(statePath, "utf8"));
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  state.files[0].contentHash = "invalid";
  const damagedState = stableStringify(state);
  await writeFile(statePath, damagedState);
  manifest.files[".llmnav/cache/file-state.json"] = sha256(damagedState);
  await writeFile(manifestPath, stableStringify(manifest));

  const repaired = await generateProject(root);
  assert.equal(repaired.ok, true);
  assert.equal(repaired.incremental.files.parsedFiles, 2);
  assert.equal(repaired.incremental.files.reusedFiles, 0);
  assert.equal((await generateProject(root, { incremental: false, check: true })).ok, true);
});

test("explicit previous file state remains reusable without a generated manifest", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-incremental-explicit-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createSyntheticProject(root, { fileCount: 2, cardsPerFile: 5 });
  assert.equal((await generateProject(root)).ok, true);
  const cacheRoot = path.join(root, ".llmnav", "cache");
  const previousState = JSON.parse(await readFile(path.join(cacheRoot, "file-state.json"), "utf8"));
  await rm(path.join(cacheRoot, "manifest.json"));

  const scanned = await scanProjectIncremental(root, { previousState, useStatHints: false });
  assert.equal(scanned.stats.parsedFiles, 0);
  assert.equal(scanned.stats.reusedFilesByHash, 2);
});

test("incremental generation serializes file state once and binds hints to the published bytes", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-state-render-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await createSyntheticProject(root, { fileCount: 3, cardsPerFile: 5 });
  for (const phase of ["initial", "unchanged", "modified"]) {
    if (phase === "modified") await changeSyntheticCard(root, 0, 1);
    let renders = 0;
    const stringify = JSON.stringify;
    let result;
    try {
      JSON.stringify = function (value, ...args) {
        if (value?.indexerVersion === SOURCE_INDEXER_VERSION && Array.isArray(value.files)) renders++;
        return stringify(value, ...args);
      };
      result = await generateProject(root);
    } finally {
      JSON.stringify = stringify;
    }
    assert.equal(result.ok, true);
    assert.equal(renders, 1, phase);
    assert.equal(result.incremental.statHintsPersisted, true);
    const scan = await scanProjectIncremental(root);
    const hints = JSON.parse(await readFile(scan.hintsPath, "utf8"));
    const state = await readFile(path.join(root, ".llmnav/cache/file-state.json"), "utf8");
    assert.equal(hints.fileStateHash, sha256(state));
    assert.equal(stableStringify(scan.fileState), state);
    assert.deepEqual(scan.statHints, hints);
    assert.equal(scan.stats.reusedFilesByStat, 3);
  }
});

test("incremental scans avoid copying private arrays but keep caller-owned records isolated", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-scan-ownership-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await createSyntheticProject(root, { fileCount: 3, cardsPerFile: 5 });
  const project = await scanProject(root);
  const previousState = buildFileStateFromProject(project);
  const original = stableStringify(previousState);
  project.fileRecords[0].blocks[0].card.role = "Changed by caller.";
  assert.equal(stableStringify(previousState), original);

  const clone = globalThis.structuredClone;
  for (const options of [{}, { previousState, useStatHints: false }]) {
    let copies = 0;
    let result;
    try {
      globalThis.structuredClone = (value, ...args) => {
        if (Array.isArray(value) && (value[0]?.card?.id || value[0]?.bodyHash)) copies++;
        return clone(value, ...args);
      };
      result = await scanProjectIncremental(root, options);
    } finally {
      globalThis.structuredClone = clone;
    }
    assert.equal(result.stats.parsedFiles, options.previousState ? 0 : 3);
    assert.equal(result.stats.reusedFilesByHash, options.previousState ? 3 : 0);
    assert.equal(copies, 0);
    assert.equal(stableStringify(result.fileState), original);
    result.fileState.files[0].blocks[0].card.role = "Changed after scan.";
    result.fileState.files[0].declarations[0].symbol = "changed";
    assert.equal(stableStringify(previousState), original);
  }
});
