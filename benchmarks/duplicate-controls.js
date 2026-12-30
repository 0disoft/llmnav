// Use an independent parser to select real bodies and construct paired controls.
// The copied functions are parsed as text only. No sample is imported or invoked.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { generateProject, reviewDuplicates } from "../src/index.js";
import { compareText, sha256 } from "../src/util.js";

const source = fileURLToPath(new URL("../src/", import.meta.url));
const operators = new Map([["===", "!=="], ["!==", "==="], ["+", "-"], ["<", ">"], ["&&", "||"], ["||", "&&"]]);

function mutation(body, file) {
  const start = body.getStart(file);
  function visit(node) {
    const text = node.getText(file);
    let replacement;
    if (ts.isNumericLiteral(node)) replacement = "17329";
    if (ts.isStringLiteral(node)) replacement = '"different-value"';
    if (ts.isBinaryExpression(node.parent) && node === node.parent.operatorToken) replacement = operators.get(text);
    if (ts.isCallExpression(node.parent) && node === node.parent.expression && ts.isIdentifier(node)) replacement = "differentCall";
    if (replacement && replacement !== text) {
      const original = body.getText(file);
      return original.slice(0, node.getStart(file) - start) + replacement + original.slice(node.end - start);
    }
    return ts.forEachChild(node, visit);
  }
  return visit(body);
}

async function samples() {
  const unique = new Map();
  for (const name of (await readdir(source)).sort()) {
    if (!name.endsWith(".js")) continue;
    const file = ts.createSourceFile(name, await readFile(path.join(source, name), "utf8"), ts.ScriptTarget.Latest, true);
    for (const node of file.statements) {
      if (!ts.isFunctionDeclaration(node) || !node.name || !node.body || node.asteriskToken) continue;
      const original = node.body.getText(file);
      if (original.length < 120 || original.length > 2000 || original.includes("llmnav/1")) continue;
      const variant = mutation(node.body, file);
      if (!variant) continue;
      const key = sha256(original);
      const header = file.text.slice(node.name.end, node.body.getStart(file));
      const prefix = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ? "async " : "";
      unique.set(key, { key, original, variant, header, prefix, origin: name + "/" + node.name.text });
    }
  }
  return [...unique.values()].sort((a, b) => compareText(a.key, b.key)).slice(0, 50);
}

const cases = await samples();
assert.equal(cases.length, 50);
const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-duplicate-controls-"));
try {
  await mkdir(path.join(root, ".llmnav"));
  await writeFile(path.join(root, ".llmnav/config.json"), '{"repositoryId":"controls"}');
  const expected = new Map();
  for (const [i, item] of cases.entries()) {
    const declaration = (name, body) => item.prefix + "function " + name + item.header + body + "\n";
    await writeFile(path.join(root, "source" + i + ".js"), declaration("original" + i, item.original));
    expected.set("controls.copy" + i, "original" + i);
  }
  assert.ok((await generateProject(root)).ok);
  for (const [i, { prefix, header, original, variant }] of cases.entries()) {
    const declaration = (name, body) => "/* llmnav/1 symbol\nid=controls." + name +
      "\nrole=Evaluate an isolated implementation.\nstability=contract\n*/\n" + prefix + "function " + name + header + body + "\n";
    const text = declaration("copy" + i, original) + declaration("variant" + i, variant);
    assert.equal(ts.createSourceFile("pair.js", text, ts.ScriptTarget.Latest).parseDiagnostics.length, 0);
    await writeFile(path.join(root, "pair" + i + ".js"), text);
  }
  const report = await reviewDuplicates(root);
  const hits = report.warnings.filter(w => w.matches.some(match => expected.get(w.target.id) === match.symbol));
  const precision = report.warnings.length ? hits.length / report.warnings.length : null;
  const recall = hits.length / expected.size;
  const negativeWarnings = report.warnings.filter(w => w.target.id.startsWith("controls.variant")).length;
  console.log(JSON.stringify({ mode: "constructed", independentlyReviewed: false, pairs: cases.length,
    corpus: sha256(JSON.stringify(cases)), counts: report.counts, hits: hits.length, negativeWarnings, precision, recall }, null, 2));
  assert.equal(report.counts.changed, 100);
  assert.ok(precision >= 0.9 && recall >= 0.7);
} finally { await rm(root, { recursive: true, force: true }); }
