import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generateProject, recallRecords, rememberSelection, resolveProjectRef } from "../src/index.js";
import { receiptDirectories } from "../src/evidence-files.js";
import { sha256, stableStringify } from "../src/util.js";

const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-recall-pages-"));
try {
  await mkdir(path.join(root, ".llmnav"));
  await writeFile(path.join(root, ".llmnav/config.json"), '{"repositoryId":"demo"}');
  await writeFile(path.join(root, "fee.js"), "/* llmnav/1 symbol\nid=demo.fee\nrole=Calculate tax fees.\nstability=contract\n*/\nexport function fee() { return 1; }\n");
  assert.equal((await generateProject(root)).ok, true);
  const ref = await resolveProjectRef(root, "demo.fee");
  const { receipt } = await rememberSelection(root, ref);
  const dir = path.join(root, receiptDirectories.selection);
  const template = JSON.parse(await readFile(path.join(dir, receipt + ".json"), "utf8"));
  const expected = [receipt];
  for (let start = 1; start < 10000; start += 32) {
    const writes = [];
    for (let i = start; i < Math.min(start + 32, 10000); i++) {
      const id = i % 500 === 0 ? ref.id : "demo.other" + i;
      const text = stableStringify({ ...template, ref: { ...ref, id, view: sha256(String(i)) } });
      const key = sha256(text);
      if (id === ref.id) expected.push(key);
      writes.push(writeFile(path.join(dir, key + ".json"), text, { flag: "wx" }));
    }
    await Promise.all(writes);
  }
  expected.sort();
  async function lookup(mode) {
    const start = performance.now(), found = [];
    let cursor, reads = 0;
    do {
      const page = await recallRecords(root, ref, { paged: true, top: 100, limit: 1024, cursor });
      assert.equal(page.index, mode);
      assert.equal(page.skipped, 0);
      reads += page.scanned;
      found.push(...page.candidates.map(row => row.receipt));
      cursor = page.nextCursor;
    } while (cursor);
    const elapsed = performance.now() - start;
    assert.deepEqual(found, expected);
    assert.equal(reads, mode === "scan" ? 10000 : expected.length);
    return elapsed;
  }
  async function measure(mode) {
    await lookup(mode);
    const times = [];
    for (let i = 0; i < 20; i++) times.push(await lookup(mode));
    times.sort((a, b) => a - b);
    return times[18];
  }
  const scan = await measure("scan");
  const start = performance.now();
  assert.equal((await recallRecords(root, ref, { paged: true, rebuildIndex: true })).index, "rebuilt");
  const build = performance.now() - start;
  const indexed = await measure("used");
  console.log(JSON.stringify({ records: 10000, matches: expected.length, repetitions: 20,
    scanP95Ms: scan, buildMs: build, indexedP95Ms: indexed, reduction: 1 - indexed / scan }));
} finally {
  await rm(root, { recursive: true, force: true });
}
