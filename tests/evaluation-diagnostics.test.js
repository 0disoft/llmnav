import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateProject } from "../src/evaluation.js";
import { initializeProject } from "../src/initializer.js";
import { createProjectSession } from "../src/search.js";

const repository = fileURLToPath(new URL("../", import.meta.url));

test("diagnostics use the project's own aliases, preserve scope and never change ranks or gates", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-diagnose-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "package.json"), '{"name":"diagnostics"}');
  const ids = ["alpha", "beta", "gamma", "omega", "sigma", "zeta"].map(key => "fixture." + key);
  for (const [i, id] of ids.entries()) {
    await writeFile(path.join(root, "src", i + ".js"), [
      "/* llmnav/1 module", "id=" + id, "role=Calculate the weighted invoice total.",
      "search=invoice calculation|weighted total", "stability=contract", "*/", "export const value = 1;", "",
    ].join("\n"));
  }
  assert.equal((await initializeProject(root, { agents: ["none"] })).ok, true);
  const local = path.join(root, ".llmnav", "lexicon.json");
  assert.deepEqual(JSON.parse(await readFile(local, "utf8")).aliases, {});
  const aliases = { "총액": ids, "결제": ids[1], "청구": "fixture.retired" };
  await writeFile(local, JSON.stringify({ version: 1, aliases }));
  const records = [
    { query: "중복 구현", expected: [ids[0]] },
    { query: "결제를 처리", expected: [ids[0]] },
    { query: "청구 내역", expected: [ids[0]] },
    { query: "목록", expected: ["fixture.missing"] },
    { query: "총액을 계산", expected: ["fixture.missing", ids[5]] },
    { query: "excludes:총액", expected: [ids[0]] },
    { query: "결제", expectNoResults: true },
    { query: "총액", expected: [ids[0]] },
    { query: "excludes:결제", expectNoResults: true },
  ];
  const file = "diagnostics.jsonl";
  await writeFile(path.join(root, file), records.map(item => JSON.stringify(item)).join("\n") + "\n");
  const plain = await evaluateProject(root, { file });
  // Count work for one card across all queries, including the wider diagnostic lookup.
  const normalize = String.prototype.normalize;
  let result, preparations = 0;
  try {
    String.prototype.normalize = function (form) {
      if (form === "NFKC" && String(this) === ids[0]) preparations++;
      return normalize.call(this, form);
    };
    result = await evaluateProject(root, { file, diagnose: true });
  } finally {
    String.prototype.normalize = normalize;
  }
  assert.equal(preparations, 1);
  assert.deepEqual(result.cases.map(item => item.diagnostic?.reason), [
    "no-alias-match", "alias-target-mismatch", "alias-target-mismatch", "unknown-expected-id",
    "rank-displaced", "excluded-scope-miss", "unexpected-result", undefined, undefined,
  ]);
  assert.deepEqual(result.cases[2].diagnostic.aliasTargets, ["fixture.retired"]);
  assert.deepEqual(result.cases[4].diagnostic, { reason: "rank-displaced", rank: 6, aliasTargets: ids });
  assert.equal(result.cases[4].rank, null);
  assert.deepEqual(result.cases[5].diagnostic.aliasTargets, []);
  assert.deepEqual({ ...result, cases: result.cases.map(({ diagnostic, ...item }) => item) }, plain);
  const cli = path.join(repository, "bin", "llmnav.js");
  for (const flags of [[], ["--diagnose"]]) {
    const run = spawnSync(process.execPath, [cli, "eval", "--root", root, "--file", file, "--json", ...flags], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.deepEqual(JSON.parse(run.stdout), flags.length ? result : plain);
  }
});

test("Korean evaluation uses distinct cases and reaches the same targets in a live session", async () => {
  const regular = await evaluateProject(repository);
  assert.equal(regular.metrics.recallAt5, 1);
  assert.equal(regular.ok, true);
  const holdout = await evaluateProject(repository, { file: "benchmarks/korean-holdout.jsonl" });
  const known = new Set(regular.cases.map(item => item.query));
  const session = await createProjectSession(repository);
  for (const item of holdout.cases) {
    assert.ok(!known.has(item.query), item.query);
    known.add(item.query);
    assert.deepEqual(session.query(item.query, { top: 5 }).map(hit => hit.id), item.actual);
  }
  assert.equal(holdout.metrics.positiveTotal, 30);
  assert.equal(holdout.metrics.negativeTotal, 20);
  assert.ok(holdout.metrics.recallAt5 >= 0.9);
  assert.ok(holdout.metrics.negativePassed >= 19);
  assert.equal(session.query("중복 구현")[0].id, "llmnav.reuse.review");
  assert.equal(session.query("작업 재개")[0].id, "llmnav.handoff.resume");
});
