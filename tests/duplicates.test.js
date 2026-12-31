import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateProject, reviewDuplicates } from "../src/index.js";

const cli = fileURLToPath(new URL("../bin/llmnav.js", import.meta.url));
const body = 'return x * 37 + adjust("a } b");';
const header = id => "/* llmnav/1 symbol\nid=fees." + id + "\nrole=Compute the service charge.\nstability=contract\n*/\n";
const fn = (id, code = body) => header(id) + "export function " + id + "(x) { " + code + " }\n";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-duplicates-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (name, source) => {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, source);
  };
  await write(".llmnav/config.json", '{"repositoryId":"fees"}');
  const generate = async () => {
    const result = await generateProject(root);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  };
  return { root, write, generate };
}

test("the previous index bounds targets and only existing implementations supply matches", async t => {
  const { root, write, generate } = await fixture(t);
  await write("lib.js", fn("provider") + fn("old", "return x - 15;") + fn("untouched"));
  await write("plain.js", "function helper(x) { " + body + " }\n");
  await assert.rejects(reviewDuplicates(root), /No generated index/u);
  await generate();
  const index = path.join(root, ".llmnav/cache/index.json");
  const original = await readFile(index);
  await write("lib.js", fn("provider") + fn("old") + fn("untouched").replace("service", "new service"));
  await write("consumer.js", fn("added") + fn("different", body.replace("37", "38")));
  const report = await reviewDuplicates(root);
  assert.equal(report.advisory, true);
  assert.equal(report.counts.changed, 3);
  assert.deepEqual(report.warnings.map(w => [w.target.id, w.change]), [["fees.added", "added"], ["fees.old", "modified"]]);
  for (const warning of report.warnings) {
    assert.deepEqual(warning.matches.map(m => m.id), ["fees.provider", "fees.untouched", null]);
    assert.equal(warning.matches[2].symbol, "helper");
    assert.equal(warning.total, 3);
  }
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [cli, "duplicates", "--json"], { cwd: root })), report);
  assert.deepEqual(await readFile(index), original);
  await assert.rejects(readFile(path.join(root, ".llmnav/local/recall-index.json")), { code: "ENOENT" });
  await generate();
  assert.deepEqual((await reviewDuplicates(root)).warnings, []);
});

test("separate exclusions and incomplete ranges do not produce call or duplicate claims", async t => {
  const { root, write, generate } = await fixture(t);
  await write("provider.js", fn("base") + fn("forward", "return shared(x);"));
  await generate();
  await write("generated/mirror.js", fn("generated"));
  await write("sample.js", "// @generated\n" + fn("machine"));
  await write("examples/example.js", fn("example"));
  await write("mirror.test.js", fn("test"));
  await write("other.js", fn("proxy", "return shared(x);") + fn("small", "return 1;") +
    fn("literal", body.replace("a } b", "a  } b")) + fn("operator", body.replace("*", "+")) +
    fn("call", body.replace("adjust", "another")) + fn("expr", "return x + 9;"));
  const result = await reviewDuplicates(root);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.excluded, { generated: 2, testOrExample: 2, delegation: 2, short: 1 });
  assert.equal(result.counts.compared, 4);
});

test("body ranges exclude type literals, destructuring and default objects, and remain language-specific", async t => {
  const { root, write, generate } = await fixture(t);
  const ts = (id, args) => header(id) + "export function " + id + "(" + args + "): { total: number } { return { total: x * 100 }; }\n";
  await write("base.ts", ts("typed", "x: number"));
  await write("base.go", "package fees\nfunc Standard(x int) int { return x * 100 + 8 }\n");
  await write("base.rs", "fn original(x: i32) -> i32 { x * 100 + 80 }\n");
  await generate();
  await write("other.ts", ts("copy", "{x}: {x: number} = {x: 0}"));
  await write("other.go", "package fees\n" + header("second") + "func Second(x int) int { return x * 100 + 8 }\n");
  await write("other.rs", header("rust") + "fn next(x: i32) -> i32 { x * 100 + 80 }\n");
  await write("different.js", fn("js", "return x * 100 + 8"));
  const result = await reviewDuplicates(root);
  assert.deepEqual(result.warnings.map(w => w.target.language), ["go", "rust", "typescript"]);
});

const python = ["python3", "python"].find(name => spawnSync(name, ["--version"], { windowsHide: true }).status === 0);
test("Python ranges are opt-in, UTF-16 safe and never attest a call", { skip: !python }, async t => {
  const { root, write, generate } = await fixture(t);
  const py = id => "# llmnav/1 symbol\n# id=fees." + id + "\n# role=Calculate order charges.\n# stability=contract\n# /llmnav\n";
  const code = '    unit = "한글😀"\n    return len(unit) + x * 3\n';
  await write("rules.py", 'raise Exception("never import this file")\ndef original(x):\n' + code);
  await generate();
  await write("fees.py", py("copy") + "async def copied(x):\n" + code + py("other") + "def other(x):\n" + code.replace("* 3", "* 4"));
  const disabled = await reviewDuplicates(root);
  assert.equal(disabled.counts.unavailable, 2);
  assert.deepEqual(disabled.warnings, []);
  const report = await reviewDuplicates(root, { pythonCommand: python });
  assert.equal(report.warnings.length, 1);
  assert.equal(report.warnings[0].target.id, "fees.copy");
  assert.equal(report.warnings[0].matches[0].symbol, "original");
  assert.doesNotMatch(JSON.stringify(report), /calls|reuse-supported|possible-duplicate|한글/u);
  await write("rules.py", "def broken(:\n");
  await assert.rejects(reviewDuplicates(root, { pythonCommand: python }), /PY_SYNTAX/u);
});

test("two new copies alone are not an existing provider, and match lists are stable and bounded", async t => {
  const { root, write, generate } = await fixture(t);
  for (let n = 11; n >= 0; n--) await write("lib" + n + ".js", "export const fee = x => { " + body + " };\n");
  await generate();
  const novel = "return calculate(x) * 137;";
  await write("edit.js", fn("one", novel) + fn("two", novel) + fn("copy"));
  const report = await reviewDuplicates(root);
  assert.equal(report.warnings.length, 1);
  assert.equal(report.warnings[0].target.id, "fees.copy");
  assert.equal(report.warnings[0].matches.length, 10);
  assert.equal(report.warnings[0].total, 12);
  const names = report.warnings[0].matches.map(match => match.path);
  assert.deepEqual(names, [...names].sort());
  await assert.rejects(reviewDuplicates(root, { signal: AbortSignal.abort() }), { name: "AbortError" });
  await write(".llmnav/cache/index.json", "{}");
  await assert.rejects(reviewDuplicates(root), /Incompatible primary index/u);
});

test("normalized warnings require consistent renames and keep exact evidence separate", async t => {
  const { root, write, generate } = await fixture(t);
  const original = 'const fee = x.price * 37; return adjust(fee, x, "x } fee", /fee+/g);';
  const copy = 'const cost = y.price * 37; return adjust(cost, y, "x } fee", /fee+/g);';
  const renamed = (id, text) => fn(id, text).replace("(x)", "(y)");
  await write("base.js", fn("original", original) + fn("same", original));
  await generate();
  assert.deepEqual((await reviewDuplicates(root, { normalized: true })).normalizedWarnings, []);
  await write("other.js", renamed("copy", copy) + fn("exact", original) +
    renamed("literal", copy.replace("x } fee", "y } cost")) + renamed("numeric", copy.replace("37", "38")) +
    renamed("operator", copy.replace("*", "+")) + renamed("call", copy.replace("adjust", "charge")) +
    renamed("member", copy.replace(".price", ".rate")) + renamed("regex", copy.replace("/fee+", "/cost+")) +
    renamed("binding", copy.replace("cost, y", "cost, cost")) + fn("format", original.replace(" * ", "*")));
  await write("examples/skip.js", renamed("skip", copy));
  const exact = await reviewDuplicates(root);
  assert.equal(Object.hasOwn(exact, "normalizedWarnings"), false);
  const result = await reviewDuplicates(root, { normalized: true });
  const { normalizedWarnings, ...unchanged } = result;
  assert.deepEqual(unchanged, exact);
  assert.deepEqual(exact.warnings.map(w => w.target.id), ["fees.exact"]);
  assert.deepEqual(normalizedWarnings.map(w => w.target.id), ["fees.copy"]);
  assert.deepEqual(normalizedWarnings[0].matches.map(m => m.id), ["fees.original", "fees.same"]);
  assert.doesNotMatch(JSON.stringify(result), /x [}] fee|adjust/u);
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [cli, "duplicates", "--normalized", "--json"], { cwd: root })), result);
  await assert.rejects(reviewDuplicates(root, { normalized: 1 }), TypeError);
  await generate();
  assert.deepEqual((await reviewDuplicates(root, { normalized: true })).normalizedWarnings, []);
});

test("normalized matches respect language boundaries and cap location lists", async t => {
  const { root, write, generate } = await fixture(t);
  await write("base.ts", Array.from({ length: 12 }, (_, i) =>
    "function base" + i + "(x: number) { const fee = x * 42; return fee + x; }\n").join(""));
  await write("base.go", "package fees\nfunc Original(x int) int { fee := x * 42; return fee + x }\n");
  await write("base.rs", 'fn original(x: i32) -> i32 { let fee = x * 42; log(r#"x"#); fee + x }\n');
  await generate();
  await write("next.js", fn("cross", "const cost = x * 42; return cost + x;"));
  await write("next.ts", header("ts") + "function next(y: number) { const cost = y * 42; return cost + y; }\n");
  await write("next.go", "package fees\n" + header("go") + "func Next(y int) int { cost := y * 42; return cost + y }\n");
  await write("next.rs", header("rs") + 'fn next(y: i32) -> i32 { let cost = y * 42; log(r#"x"#); cost + y }\n');
  const result = await reviewDuplicates(root, { normalized: true });
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.normalizedWarnings.map(w => [w.target.language, w.total]), [["go", 1], ["rust", 1], ["typescript", 12]]);
  assert.deepEqual(result.normalizedWarnings[2].matches.map(m => m.line), Array.from({ length: 10 }, (_, i) => i + 1));
});

test("normalized Python preserves floor division, string contents and indentation", { skip: !python }, async t => {
  const { root, write, generate } = await fixture(t);
  await write("base.py", 'def base(x):\n    fee = x // 17\n    if fee:\n        log("fee")\n    return fee\n');
  await generate();
  const py = id => "# llmnav/1 symbol\n# id=fees." + id + "\n# role=Calculate order charges.\n# stability=contract\n# /llmnav\n";
  const code = '(y):\n    cost = y // 17\n    if cost:\n        log("fee")\n    return cost\n';
  await write("next.py", py("ok") + "def ok" + code + py("number") + "def number" + code.replace("17", "18") +
    py("nested") + "def nested" + code.replace("    return", "        return"));
  const report = await reviewDuplicates(root, { normalized: true, pythonCommand: python });
  assert.deepEqual(report.normalizedWarnings.map(w => w.target.id), ["fees.ok"]);
});

test("renamed callees require repeated consistent calls and matching member evidence", async t => {
  const { root, write, generate } = await fixture(t);
  const original = "if (x.bad) warn(x.code); return warn(x.detail);";
  await write("base.js", fn("base", original) + fn("plain", "warn(x); return warn(x * 2);"));
  await generate();
  await write("cases.js", fn("renamed", original.replaceAll("warn", "report")) +
    fn("partial", original.replace("warn", "report")) +
    fn("field", original.replaceAll("warn", "report").replace("detail", "reason")) +
    fn("weak", "report(x); return report(x * 2);"));
  const result = await reviewDuplicates(root, { normalized: true });
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.normalizedWarnings.map(w => w.target.id), ["fees.renamed"]);
});
