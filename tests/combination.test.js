import { summarizeHandoff, rememberSelection, recordHandoff, createDecisionCache, buildDecisionIndex, revalidateDecisions } from "../src/index.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { captureCombination, executeAgentOperation, generateProject, getVerification, recordCombination,
  recordVerification, resolveProjectRef, reviewCombination } from "../src/index.js";
import { createMcpServer } from "../src/mcp.js";

const code = (repo, version) => "/* llmnav/1 symbol\nid=api." + repo + "\nrole=Compute " + repo +
  " amount.\nstability=contract\n*/\nexport function amount() { return " + version + "; }\n";

async function fixture(t) {
  const parent = await mkdtemp(path.join(os.tmpdir(), "llmnav-joint-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const at = (...parts) => path.join(parent, ...parts);
  const root = at("shop"), repositories = [], members = [];
  for (const repo of ["shop", "tax", "fees"]) {
    const location = at(repo);
    await mkdir(at(repo, ".llmnav"), { recursive: true });
    await writeFile(at(repo, ".llmnav", "config.json"), JSON.stringify({ repositoryId: repo }));
    await writeFile(at(repo, "api.mjs"), code(repo, 1));
    await writeFile(at(repo, "version.txt"), "one");
    if (repo === "shop") await writeFile(at(repo, "integration.mjs"),
      "import {amount as tax} from '../tax/api.mjs'; import {amount as fee} from '../fees/api.mjs'; " +
      "import {amount} from './api.mjs'; if (tax()+fee()+amount() !== 3) throw Error('wrong total'); console.log('passed');\n");
    assert.equal((await generateProject(location)).ok, true);
    const ref = await resolveProjectRef(location, "api." + repo);
    repositories.push({ root: location, repo, identity: "org/" + repo });
    members.push({ ref, role: repo === "shop" ? "consumer" : "provider",
      files: repo === "shop" ? ["integration.mjs", "version.txt"] : ["version.txt"] });
  }
  const input = { members, completeInputs: true };
  const options = { repositories };
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    [fileURLToPath(new URL("../bin/llmnav.js", import.meta.url)), ...args, "--json"], { cwd: root, encoding: "utf8" }));
  const verify = async (snapshot, outcome = "passed") => {
    const command = [process.execPath, "integration.mjs"];
    await writeFile(at("shop", "result.log"), execFileSync(command[0], command.slice(1), { cwd: root }));
    return (await recordVerification(root, { snapshot, command, outcome, evidence: ["result.log"] })).id;
  };
  return { at, root, input, options, cli, verify };
}

test("joint verification uses complete source coverage without exposing oversized details", async t => {
  const { at, root, input, options } = await fixture(t);
  const { combination, snapshot } = await captureCombination(root, input, options);
  await writeFile(at("shop", "large.log"), "pass");
  const { id } = await recordVerification(root, { snapshot, command: Array(17).fill("x".repeat(3900)),
    outcome: "passed", evidence: ["large.log"] });
  const summary = await getVerification(root, id, { context: { combination }, details: true, metadataBudget: 64000 });
  assert.equal(summary.applicability, "matches");
  assert.equal(summary.detailsOmitted, true);
  assert.equal(summary.receipt, undefined);
  const { receipt } = await recordCombination(root, { combination, verification: id }, options);
  assert.equal((await reviewCombination(root, receipt, options)).applicable, true);
  await writeFile(at("shop", "large.log"), "changed");
  assert.equal((await reviewCombination(root, receipt, options)).applicable, false);
});

test("combination snapshot preserves the selected source, explicit files and CLI inputs", async t => {
  const { at, input, options, cli } = await fixture(t);
  const host = at("shop", "host.json");
  await writeFile(host, JSON.stringify(options.repositories));
  await writeFile(at("shop", "members.json"), JSON.stringify(input));
  for (const file of ["api.mjs", "version.txt", "members.json", "host.json"]) {
    const before = await readFile(at("shop", file));
    assert.throws(() => cli("combination-snapshot", "--repositories", host, "--file", "members.json", "--output", "./" + file),
      { status: 2, stderr: /--output must differ/u });
    assert.deepEqual(await readFile(at("shop", file)), before);
  }
});

test("sorted contract combination requires live inputs in all three repositories across CLI, ESM and MCP", async t => {
  const { at, root, input, options, cli, verify } = await fixture(t);
  await writeFile(at("host.json"), JSON.stringify(options.repositories));
  await writeFile(at("shop", "members.json"), JSON.stringify(input));
  const host = ["--repositories", at("host.json")];
  const { combination } = cli("combination-snapshot", ...host, "--file", "members.json", "--output", "before.json");
  const snapshot = JSON.parse(await readFile(at("shop", "before.json"), "utf8"));
  assert.deepEqual(snapshot.context, { combination });
  const reversed = await captureCombination(root, { ...input, members: [...input.members].reverse() },
    { repositories: [...options.repositories].reverse() });
  assert.equal(reversed.combination, combination);
  const verification = await verify(snapshot);
  const saved = cli("combination-record", ...host, "--combination", combination, "--verification", verification);
  assert.deepEqual(saved, await recordCombination(root, { combination, verification }, options));
  const { receipt } = saved;
  const review = () => reviewCombination(root, receipt, options);
  const expected = await review();
  const ref = input.members.find(member => member.role === "consumer").ref;
  const { receipt: selection } = await rememberSelection(root, ref);
  const handoff = await recordHandoff(root, [{ title: "Shop", ref, selection, verification }]);
  const summary = repositories => summarizeHandoff(root, handoff.receipt, { evidence: { combination: receipt }, repositories });
  assert.equal((await summary()).combination, null);
  const linked = await summary(options.repositories);
  assert.deepEqual(linked.combination, expected);
  assert.deepEqual(linked.complete, []);
  assert.ok(!JSON.stringify(linked).includes(root));
  const scope = await buildDecisionIndex(root, [{ kind: "combination", receipt }], options);
  assert.equal(scope.complete, true);
  assert.equal((await revalidateDecisions(root, scope.receipt, options)).checks.length, 0);
  const decisionCache = createDecisionCache();
  const cacheScope = { principal: "tester", authority: "three-repos", environment: "test" };
  const cached = (bindings = options.repositories) => revalidateDecisions(root, scope.receipt,
    { decisionCache, cacheScope, repositories: bindings });
  assert.equal((await cached()).cache.reused, 0);
  assert.equal((await cached([...options.repositories].reverse())).cache.reused, 1);
  const remapped = options.repositories.map(item => ({ ...item, identity: "other/" + item.repo }));
  assert.equal((await cached(remapped)).checks[0].status, "unknown");
  assert.equal((await cached(remapped)).cache.reused, 0);
  assert.equal(expected.status, "matches");
  assert.equal(expected.provenance, "caller-reported");
  assert.deepEqual(expected.members.map(row => row.ref.repo), ["fees", "shop", "tax"]);
  assert.deepEqual(cli("combination-review", receipt, ...host), expected);
  const server = createMcpServer({ root, ...options });
  const output = await server.handleMessage({ jsonrpc: "2.0", method: "tools/call", id: 1,
    params: { name: "llmnav_combination", arguments: { receipt } } });
  assert.deepEqual(JSON.parse(output.result.content[0].text).data, expected);
  const blocked = await executeAgentOperation(root, "llmnav_combination", { receipt, ...options });
  assert.equal(blocked.error.code, "LNVAP002");
  assert.equal((await reviewCombination(root, receipt)).applicable, false);
  const raw = await readFile(at("shop", ".llmnav/local/combinations/inputs/" + combination + ".json"), "utf8");
  assert.ok(!raw.includes("org/fees") && !raw.includes(root));
  for (const repo of ["fees", "tax"]) assert.ok(!(await readdir(at(repo, ".llmnav"))).includes("local"));
  await writeFile(at("fees", "version.txt"), "two");
  assert.equal((await summary(options.repositories)).combination, null);
  const invalidated = await cached();
  assert.equal(invalidated.cache.reused, 0);
  assert.equal(invalidated.evidence[0].repo, "fees");
  assert.equal(invalidated.evidence[0].path, "version.txt");
  const changed = await revalidateDecisions(root, scope.receipt, options);
  const explanation = await revalidateDecisions(root, scope.receipt, { ...options, explain: true });
  assert.deepEqual(explanation.guidance, [{ input: "file", action: "rerun-tests", decisions: ["combination:" + receipt] }]);
  for (const repo of options.repositories) assert.ok(!JSON.stringify(explanation).includes(repo.root));
  assert.equal(changed.mode, "compare");
  assert.equal(changed.checks[0].status, "unknown");
  assert.equal((await review()).status, "unknown");
  await writeFile(at("fees", "version.txt"), "one");
  await writeFile(at("tax", "api.mjs"), code("tax", 2));
  assert.equal((await review()).applicable, false);
  const stale = await revalidateDecisions(root, scope.receipt, { ...options, explain: true });
  assert.deepEqual(stale.guidance, [{ input: "stale-view", action: "regenerate", decisions: ["combination:" + receipt] }]);
  await generateProject(at("tax"));
  assert.equal((await review()).applicable, false);
  await writeFile(at("tax", "api.mjs"), code("tax", 1));
  await generateProject(at("tax"));
  assert.deepEqual(await review(), expected);
  await rename(at("fees"), at("offline"));
  assert.deepEqual((await review()).members, []);
  assert.equal((await cached()).mode, "full");
  assert.equal((await revalidateDecisions(root, scope.receipt, options)).mode, "full");
  assert.equal((await getVerification(root, verification, { context: { combination } })).applicability, "matches");
  await rename(at("offline"), at("fees"));
  await writeFile(at("fees", ".llmnav/generation-transaction.json"), "{}");
  assert.equal((await review()).applicable, false);
  assert.equal(await readFile(at("fees", ".llmnav/generation-transaction.json"), "utf8"), "{}");
  await rm(at("fees", ".llmnav/generation-transaction.json"));
  assert.deepEqual(await review(), expected);
  await writeFile(at("shop", "result.log"), "modified");
  assert.equal((await review()).status, "unknown");
});

test("repository collisions, incomplete coverage and unrelated verifications never match", async t => {
  const { at, root, input, options, verify } = await fixture(t);
  const { combination, snapshot } = await captureCombination(root, input, options);
  const verification = await verify(snapshot);
  const { receipt } = await recordCombination(root, { combination, verification }, options);
  const [shop, tax, fees] = options.repositories;
  await cp(at("tax"), at("clone"), { recursive: true });
  for (const repositories of [[shop, tax], [shop, tax, fees, tax], [shop, tax, { ...fees, identity: tax.identity }],
    [shop, { ...tax, root: at("clone") }, fees], [shop, { ...tax, identity: "new" }, fees],
    [shop, { ...tax, root: fees.root }, fees], [shop, { ...tax, root: fees.root }, { ...fees, root: tax.root }]]) {
    const result = await reviewCombination(root, receipt, { repositories });
    assert.equal(result.status, "unknown");
    assert.equal(result.applicable, false);
  }
  for (const patch of [{ completeInputs: false }, { members: input.members.slice(1) },
    { members: [...input.members, input.members[1]] }, { repositories: options.repositories }]) {
    await assert.rejects(captureCombination(root, { ...input, ...patch }, options));
  }
  for (const id of [await verify(snapshot, "failed"), await verify({ ...snapshot, context: {} }),
    await verify({ ...snapshot, completeInputs: false }), await verify({ ...snapshot,
      sourceHashes: { "api.mjs": snapshot.sourceHashes["api.mjs"] } })]) {
    await assert.rejects(recordCombination(root, { combination, verification: id }, options));
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(reviewCombination(root, receipt, { ...options, signal: controller.signal }), { name: "AbortError" });
  await writeFile(at("shop", ".llmnav/local/combinations/inputs/" + combination + ".json"), "{}");
  assert.equal((await reviewCombination(root, receipt, options)).applicable, false);
});

test("one-sided rollback remains unknown until the entire tested state returns", async t => {
  const { root, input, options, at, verify } = await fixture(t);
  const { combination, snapshot } = await captureCombination(root, input, options);
  const verification = await verify(snapshot);
  const { receipt } = await recordCombination(root, { combination, verification }, options);
  const review = () => reviewCombination(root, receipt, options);
  const results = [];
  async function observe(scenario, hosts = options) {
    const { applicable } = await reviewCombination(root, receipt, hosts);
    results.push({ caseId: scenario, scenario, applicable });
  }
  async function update(repo, version) {
    await writeFile(at(repo, "api.mjs"), code(repo, version));
    await generateProject(at(repo));
  }
  await update("shop", 2);
  await observe("consumer");
  await update("tax", 2);
  assert.equal((await review()).applicable, false);
  await update("shop", 1);
  await observe("partialRollback");
  await update("tax", 1);
  await observe("restored");
  await observe("collision", { repositories: [...options.repositories, options.repositories[1]] });
  await rename(at("fees"), at("detached"));
  await observe("offline");
  await rename(at("detached"), at("fees"));
  await update("fees", 3);
  await observe("provider");
  const { evaluateCombinations } = await import("../benchmarks/combination-evaluation.js");
  const score = evaluateCombinations(results);
  assert.equal(score.falseMatches, 0);
  assert.equal(score.missedRestorations, 0);
  assert.equal(score.meetsSafetyTarget, true);
  assert.equal(evaluateCombinations(results.slice(1)).meetsSafetyTarget, false);
  assert.throws(() => evaluateCombinations([...results, results[0]]), TypeError);
  results[0].applicable = true;
  assert.equal(evaluateCombinations(results).falseMatches, 1);
  results[2].applicable = false;
  assert.equal(evaluateCombinations(results).missedRestorations, 1);
});

test("joint replay isolates host authority, cancellation and a provider lock acquired mid-read", async t => {
  const { at, root, input, options, verify } = await fixture(t);
  const { combination, snapshot } = await captureCombination(root, input, options);
  const result = await recordCombination(root, { combination, verification: await verify(snapshot) }, options);
  const scope = await buildDecisionIndex(root, [{ kind: "combination", receipt: result.receipt }], options);
  const cacheScope = { principal: "reader", authority: "trusted", environment: "test" };
  const decisionCache = createDecisionCache({ sampleEvery: 1 });
  const run = extra => revalidateDecisions(root, scope.receipt, { ...options, decisionCache, cacheScope, ...extra });
  assert.equal((await run()).checks[0].status, "matches");
  assert.equal((await run({ cacheScope: { ...cacheScope, authority: "other" } })).cache.reused, 0);
  const restricted = await run({ repositories: options.repositories.filter(item => item.repo !== "tax") });
  assert.equal(restricted.mode, "full");
  assert.equal(restricted.checks[0].status, "unknown");
  const providerFile = await realpath(at("tax", "api.mjs"));
  const inject = change => {
    let reads = 0;
    return { async readFile(name, ...args) {
      const text = await readFile(name, ...args);
      if (name === providerFile && ++reads === 2) await change();
      return text;
    } };
  };
  const controller = new AbortController();
  const reason = new Error("stop joint replay");
  await assert.rejects(run({ io: inject(() => controller.abort(reason)), signal: controller.signal }), error => error === reason);
  const lock = at("tax", ".llmnav/generation.lock");
  const blocked = await run({ io: inject(() => writeFile(lock, "busy", { flag: "wx" })) });
  assert.equal(blocked.mode, "full");
  assert.equal(blocked.checks[0].status, "unknown");
  assert.equal(await readFile(lock, "utf8"), "busy");
  await rm(lock);
  const recovered = await run();
  assert.equal(recovered.cache.sampled, true);
  assert.deepEqual(recovered.checks, scope.checks);
});
