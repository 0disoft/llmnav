// Use the installed compiler's AST, independently of the LLMNav tokenizer.
// Only names and measurements leave the temporary project.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { generateProject, reviewDuplicates } from "../src/index.js";
import { sha256 } from "../src/util.js";

const nested = process.argv.includes("--nested");

async function functions(name) {
  const text = await readFile(new URL("../node_modules/typescript/lib/" + name + ".js", import.meta.url), "utf8");
  const file = ts.createSourceFile(name + ".js", text, ts.ScriptTarget.Latest, true);
  const results = new Map();
  function collect(node) {
    if (!ts.isFunctionDeclaration(node) || !node.name || !node.body || node.asteriskToken) return ts.forEachChild(node, collect);
    if (nested) ts.forEachChild(node, collect);
    const body = node.body.getText(file);
    if (body.length < 80 || body.length > 4000 || body.includes("llmnav/1")) return;
    const kinds = [], ids = [];
    function visit(child) {
      kinds.push(child.kind);
      if (ts.isIdentifier(child)) ids.push(child.text);
      ts.forEachChild(child, visit);
    }
    visit(node.body);
    const signature = text.slice(node.name.end, node.body.getStart(file));
    results.set(node.name.text, { body, signature, kinds: kinds.join(","), ids, name: node.name.text });
  }
  collect(file);
  return results;
}

const compiler = await functions("_tsc"), library = await functions("typescript");
const positives = [];
for (const [name, a] of compiler) {
  const b = library.get(name);
  if (!b || a.kinds !== b.kinds || a.body === b.body) continue;
  if (a.body.replace(/\b([\w$]+?)\d+\b/gu, "$1") !== b.body.replace(/\b([\w$]+?)\d+\b/gu, "$1")) continue;
  if (a.ids.some((id, i) => id !== b.ids[i])) positives.push([a, b]);
}
const positiveNames = new Set(positives.map(([a]) => a.name));
const negatives = [];
const groups = new Map();
for (const item of library.values()) {
  if (positiveNames.has(item.name)) continue;
  const previous = groups.get(item.kinds);
  if (previous && previous.body !== item.body && previous.name.replace(/\d+$/u, "") !== item.name.replace(/\d+$/u, "")) {
    negatives.push([previous, item]);
    groups.delete(item.kinds);
  } else groups.set(item.kinds, item);
}

const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-normalized-"));
try {
  assert.ok(positives.length >= 100 && negatives.length >= 100);
  const pairs = [...positives.slice(0, 100), ...negatives.slice(0, 100)];
  assert.equal(pairs.length, 200);
  const declaration = (item, i) => "function " + item.name + i + item.signature + item.body + "\n";
  await mkdir(path.join(root, ".llmnav"));
  await writeFile(path.join(root, ".llmnav/config.json"), '{"repositoryId":"controls"}');
  for (const [i, [a]] of pairs.entries()) await writeFile(path.join(root, "base" + i + ".js"), declaration(a, i));
  assert.ok((await generateProject(root)).ok);
  for (const [i, [, b]] of pairs.entries()) {
    const card = "/* llmnav/1 symbol\nid=controls.case" + i + "\nrole=Review a compiler function.\nstability=contract\n*/\n";
    await writeFile(path.join(root, "case" + i + ".js"), card + declaration(b, i));
  }
  const exact = await reviewDuplicates(root);
  const { normalizedWarnings, ...unchanged } = await reviewDuplicates(root, { normalized: true });
  assert.deepEqual(unchanged, exact);
  assert.equal(exact.counts.changed, pairs.length);
  let hits = 0, falsePositives = 0;
  for (const warning of normalizedWarnings) {
    const i = Number(warning.target.id.slice("controls.case".length));
    const correct = i < 100 && warning.matches.some(m => m.path === "base" + i + ".js" && m.symbol === pairs[i][0].name + i);
    if (correct) hits++;
    falsePositives += warning.total - Number(correct);
  }
  const precision = hits / (hits + falsePositives), recall = hits / 100;
  console.log({ nested, independentlyReviewed: false, version: ts.version, corpus: sha256(JSON.stringify(pairs)), counts: exact.counts,
    positivePairs: 100, negativePairs: 100, hits, falsePositives, precision, recall });
  assert.ok(precision >= 0.9 && recall >= 0.7);
} finally {
  await rm(root, { recursive: true, force: true });
}
