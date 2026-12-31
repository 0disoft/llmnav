import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeProject, executeAgentOperation, findReuseCandidates, generateProject, rememberSelection,
  resolveProjectRef, reviewReuse, writeAnalysis } from "../src/index.js";
import { graphFacts } from "../src/reuse.js";

const pythonCommand = ["python3", "python"].find(name => spawnSync(name, ["--version"]).status === 0);
const examples = {
  javascript: ["js", "export function fee() { return 7; }", "export function apply() { return fee(); }", "export function save() { return fee; }"],
  typescript: ["ts", "export function fee(): number { return 7; }", "export function apply() { return fee(); }", "export function save() { return fee; }"],
  go: ["go", "func fee() int { return 7 }", "func apply() int { return fee() }", "func save() func() int { return fee }"],
  python: ["py", "def fee():\n    return 7", "def apply():\n    return fee()", "def save():\n    return fee"],
  rust: ["rs", "fn fee() -> i32 { 7 }", "fn apply() -> i32 { fee() }", "fn save() -> fn() -> i32 { fee }"],
};
const file = ".llmnav/imports/code.json";
const cli = (root, ...args) => JSON.parse(execFileSync(process.execPath, [
  fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--root", root, "--json",
], { encoding: "utf8" }));

for (const [language, [extension, ...functions]] of Object.entries(examples)) {
  const syntax = language === "python" || language === "rust";
  const unavailable = (language === "python" && !pythonCommand) ||
    (language === "go" && spawnSync("go", ["version"]).status !== 0);
  test(language + " distinguishes a direct fee call from a function value", { skip: unavailable }, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-evidence-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, ".llmnav"));
    await writeFile(path.join(root, ".llmnav/config.json"), JSON.stringify({ repositoryId: "shop", graph: { indexFiles: [file] } }));
    if (language === "go") await writeFile(path.join(root, "go.mod"), "module example.org/shop\n\ngo 1.21\n");
    const ids = ["shop.fee", "shop.apply", "shop.save"];
    const code = functions.map((body, i) => {
      const fields = ["llmnav/1 symbol", "id=" + ids[i], "role=Calculate order charges.", "stability=contract"];
      const card = language === "python" ? fields.map(value => "# " + value).join("\n") + "\n# /llmnav" :
        "/* " + fields.join("\n") + "\n*/";
      return card + "\n" + body + "\n";
    }).join("\n");
    await writeFile(path.join(root, "charges." + extension), (language === "go" ? "package shop\n" : "") + code);
    const result = await analyzeProject(root, { language, pythonCommand, explainEvidence: true });
    const support = syntax ? ["definitions"] : ["definitions", "references", "calls"];
    assert.deepEqual(result.evidence, { language, precision: syntax ? "syntax" : "compiler", supports: support,
      calls: syntax ? 0 : 1, references: syntax ? 0 : 1, uncertainCalls: 0, gaps: syntax ? ["syntax-only"] : [] });
    assert.equal(result.counts.cardBindings, 3);
    await writeAnalysis(root, file, result);
    const original = await readFile(path.join(root, file), "utf8");
    assert.deepEqual(JSON.parse(original), result.graph);
    assert.equal(Object.hasOwn(result.graph, "evidence"), false);
    assert.ok((await generateProject(root)).ok);
    const { receipt: selection } = await rememberSelection(root, await resolveProjectRef(root, ids[0]));
    for (const targetId of ids.slice(1)) {
      const direct = targetId === ids[1];
      const input = { targetId, task: ids[0] };
      const options = { explainEvidence: true };
      const plain = await findReuseCandidates(root, input);
      const explained = await findReuseCandidates(root, input, options);
      const graph = explained.candidates.find(item => item.ref.id === ids[0]).graph;
      const { evidence, ...counts } = graph;
      assert.deepEqual(counts, plain.candidates.find(item => item.ref.id === ids[0]).graph);
      assert.equal(graph.calls, Number(!syntax && direct));
      assert.equal(graph.references, Number(!syntax && !direct));
      assert.equal(graph.uncertainCalls, 0);
      assert.deepEqual(evidence.gaps, graph.calls ? [] : ["no-confirmed-call"]);
      assert.deepEqual(evidence.adapters, [{ ...result.evidence, file, calls: graph.calls, references: graph.references,
        gaps: syntax ? ["syntax-only"] : direct ? [] : ["reference-only"] }]);
      const ref = await resolveProjectRef(root, targetId);
      const report = await reviewReuse(root, { selection, ref }, options);
      assert.equal(report.status, "historical");
      assert.deepEqual(report.after.graph, graph);
      if (language === "javascript" && direct) {
        const agent = await executeAgentOperation(root, "llmnav_reuse_candidates", { ...input, ...options }, { reuseCandidates: true });
        assert.deepEqual(agent.data, explained);
        assert.deepEqual(cli(root, "reuse-candidates", targetId, input.task, "--explain-evidence"), explained);
        assert.deepEqual(cli(root, "reuse-review", ref.repo + "/" + targetId, "--view", ref.view,
          "--selection", selection, "--explain-evidence"), report);
      }
    }
    assert.equal(await readFile(path.join(root, file), "utf8"), original);
  });
}

test("candidate gaps identify why a claimed call is uncertain without changing the original counts", () => {
  const card = id => ({ id, location: { path: id + ".js", symbol: id, declarationLine: 2 } });
  const provider = card("fee"), target = card("apply");
  const definitions = [provider, target].map(({ id, location }) => ({
    id: "shop/" + id, symbol: id, path: location.path, line: 2,
  }));
  const input = { repositoryId: "shop", generator: "llmnav-javascript@1;typescript@6", file,
    evidencePaths: new Set(["fee.js", "apply.js"]), definitions };
  const edge = { from: "shop/apply", to: "shop/fee", kind: "calls", confidence: 1,
    provenance: { type: "generated-index", source: file, path: "apply.js", line: 3 } };
  const index = { repositoryId: "shop" };
  for (const [gap, patch, site = {}, confidence = 1] of [
    ["repository-mismatch", { repositoryId: "other" }],
    ["source-coverage", { evidencePaths: new Set(["fee.js"]) }],
    ["provider-definition", { definitions: definitions.slice(1) }],
    ["target-definition", { definitions: definitions.slice(0, 1) }],
    ["syntax-only", { generator: "llmnav-python-syntax@1;python-ast@3" }],
    ["unsupported-generator", { generator: "llmnav-go@2;future" }],
    ["call-site", {}, { line: null }],
    ["call-site", {}, { path: "other.js" }],
    ["low-confidence", {}, {}, 0.8],
  ]) {
    const claim = { ...edge, confidence, provenance: { ...edge.provenance, ...site } };
    const snapshot = { index, graph: { edges: [claim, claim] } };
    const inputs = [{ ...input, ...patch }];
    const { evidence, ...counts } = graphFacts(snapshot, inputs, provider, target, true);
    assert.deepEqual(counts, graphFacts(snapshot, inputs, provider, target));
    assert.equal(counts.calls, 0);
    assert.equal(counts.uncertainCalls, 2);
    assert.deepEqual(counts.sites, []);
    assert.deepEqual(evidence.gaps, ["no-confirmed-call", "call-resolution"]);
    assert.deepEqual(evidence.adapters[0].gaps, [gap]);
    assert.equal(evidence.adapters[0].uncertainCalls, 2);
  }
  assert.deepEqual(graphFacts({ index }, [], provider, target, true).evidence.gaps, ["graph-unavailable"]);
  assert.deepEqual(graphFacts({ index, graph: { edges: [] } }, [], provider, target, true).evidence.gaps,
    ["no-analysis", "no-confirmed-call"]);
});

test("partial compiler output explains diagnostics and cannot supply confirmed calls", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-partial-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".llmnav"));
  await writeFile(path.join(root, ".llmnav/config.json"), '{"repositoryId":"shop"}');
  await writeFile(path.join(root, "bad.ts"), 'export function fee(): number { return "wrong"; }\nexport function apply() { return fee(); }\n');
  const args = ["analyze", "--language", "typescript", "--allow-errors", "--metadata"];
  const result = cli(root, ...args, "--explain-evidence", "--output", file);
  const { evidence, ...base } = result;
  assert.ok(result.diagnostics.length);
  assert.equal(evidence.calls, 0);
  assert.equal(evidence.uncertainCalls, 1);
  assert.deepEqual(evidence.gaps, ["diagnostics", "no-confirmed-call"]);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, file), "utf8")), result.graph);
  assert.deepEqual(base, cli(root, ...args));
  await assert.rejects(analyzeProject(root, { language: "typescript", explainEvidence: 1 }), TypeError);
  await assert.rejects(findReuseCandidates(root, { task: "fee", targetId: "shop.apply" }, { explainEvidence: "true" }), TypeError);
});
