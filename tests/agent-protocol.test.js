import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  AGENT_OPERATION_ERROR_CODES,
  executeAgentOperation,
  getAgentToolDefinitions,
} from "../src/agent-protocol.js";
import { AUDIT_PRIORITIES, auditProject } from "../src/audit.js";
import { initializeProject } from "../src/initializer.js";
import { createMcpServer } from "../src/mcp.js";
import { sha256 } from "../src/util.js";
import { createProjectSession } from "../src/search.js";

test("operation cancellation prevents dispatch and reaches session handlers", async () => {
  const controller = new AbortController();
  let called = 0;
  const session = { query: (task, options) => {
    called += 1;
    assert.equal(options.signal, controller.signal);
    return [];
  } };
  assert.equal((await executeAgentOperation(".", "llmnav_query", { task: "auth" }, { session, signal: controller.signal })).ok, true);
  controller.abort();
  assert.equal((await executeAgentOperation(".", "llmnav_query", { task: "auth" }, { session, signal: controller.signal })).ok, false);
  assert.equal(called, 1);
});

test("publishes stable provider-neutral tool definitions", () => {
  const definitions = getAgentToolDefinitions();
  assert.deepEqual(definitions.map((item) => item.name), [
    "llmnav_verification",
    "llmnav_history",
    "llmnav_query",
    "llmnav_resolve",
    "llmnav_show",
    "llmnav_context",
    "llmnav_check",
    "llmnav_explain",
    "llmnav_audit",
    "llmnav_discover",
    "llmnav_reselect",
    "llmnav_reuse",
    "llmnav_failure",
    "llmnav_resume",
    "llmnav_exception",
    "llmnav_merge",
    "llmnav_combination",
    "llmnav_revalidate",
  ]);
  assert.ok(definitions.every((item) => item.schemaVersion === 9));
  const auditTool = definitions.find((item) => item.name === "llmnav_audit");
  assert.deepEqual(auditTool.inputSchema.required, []);
  assert.deepEqual(auditTool.inputSchema.properties.priority.enum, [...AUDIT_PRIORITIES]);
  assert.equal(auditTool.inputSchema.properties.top.default, 10);
  assert.ok(definitions.every((item) => item.inputSchema.additionalProperties === false));
  assert.ok(definitions.every((item) => !Object.hasOwn(item.inputSchema.properties, "root")));

  definitions[0].description = "mutated consumer copy";
  assert.notEqual(getAgentToolDefinitions()[0].description, definitions[0].description);
});

test("schema 9 definitions and invalid-input envelopes match the 1.10.0 wire contract", async () => {
  const definitions = getAgentToolDefinitions();
  assert.equal(sha256(JSON.stringify(definitions)), "dac9564a16239098ba94aab243c9e08a1a36e5ce9916f565f4fd6944c36b6b1a");
  for (const { name } of definitions) {
    assert.deepEqual(await executeAgentOperation(".", name, { root: "." }), {
      schemaVersion: 1, operation: name.slice("llmnav_".length), ok: false, data: null,
      error: { code: "LNVAP002", message: "Unknown input field(s): root." },
    });
  }
});

test("MCP validates before preparing one shared session and bypasses it for independent reads", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-tool-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await createProject(root);
  const ref = (await executeAgentOperation(root, "llmnav_resolve", { id: "auth.session.rotate" })).data;
  const receipt = "0".repeat(64);
  const task = "refresh token", file = "src/rotate.ts";
  let loads = 0;
  const server = createMcpServer({ root, autoGenerate: true, createSession(...args) {
    loads++;
    return createProjectSession(...args);
  } });
  async function call(operation, input) {
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "llmnav_" + operation, arguments: input } });
    const result = JSON.parse(response.result.content[0].text);
    assert.equal(result.operation, operation);
    assert.equal(result.schemaVersion, 1);
    return result;
  }
  for (const [key, input] of Object.entries({ query: { task, includeSource: true }, show: { ref, members: true },
    reselect: { ref, receipt }, reuse: { ref }, resume: { receipt: "invalid" } })) {
    assert.equal((await call(key, input)).error.code, "LNVAP002", key);
  }
  assert.equal(loads, 0);
  const independent = {
    discover: { task }, history: { file }, verification: { id: receipt }, reselect: { ref },
    reuse: { ref, selection: receipt }, failure: { ref, approach: "fix", conditions: "test" },
    resume: { receipt }, exception: { receipt, consumer: ref, provider: { ...ref, id: "auth.other" }, relation: "calls" },
    merge: { left: receipt, right: "1".repeat(64), ref }, combination: { receipt }, revalidate: { receipt },
  };
  const files = () => readdir(path.join(root, ".llmnav"), { recursive: true }).then(names => names.sort());
  const before = await files();
  for (const [key, input] of Object.entries(independent)) {
    const result = await call(key, input);
    assert.notEqual(result.error?.code, "LNVAP002", key);
    assert.equal(loads, 0, key);
  }
  assert.deepEqual(await files(), before);
  const project = { query: { task }, resolve: { id: ref.id }, show: { ref }, context: { ref }, check: {}, explain: { file }, audit: {} };
  assert.deepEqual(Object.keys({ ...independent, ...project }).sort(),
    getAgentToolDefinitions().map(d => d.name.slice("llmnav_".length)).sort());
  for (const [key, input] of Object.entries(project)) {
    assert.equal((await call(key, input)).ok, true, key);
    assert.equal(loads, 1, key);
  }
});

test("executes bounded operations through one deterministic envelope", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-agent-protocol-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createProject(root);

  const query = await executeAgentOperation(root, "llmnav_query", { task: "replayed refresh token", top: 3 });
  assert.equal(query.ok, true);
  assert.equal(query.operation, "query");
  assert.equal(query.data[0].id, "auth.session.rotate");

  const show = await executeAgentOperation(root, "llmnav_show", { ref: query.data[0].ref });
  assert.equal(show.ok, true);
  assert.equal(show.data.card.id, "auth.session.rotate");

  const packed = await executeAgentOperation(root, "llmnav_context", {
    ref: query.data[0].ref,
    depth: 0,
    budget: 256,
    maxEdges: 0,
  });
  assert.equal(packed.ok, true);
  assert.deepEqual(packed.data.included, ["auth.session.rotate"]);

  const checked = await executeAgentOperation(root, "llmnav_check", { paths: ["src"] });
  assert.equal(checked.ok, true);
  assert.equal(checked.data.counts.error, 0);
  assert.equal(checked.data.cardCount, 1);

  const explained = await executeAgentOperation(root, "llmnav_explain", { file: "src/rotate.ts" });
  assert.equal(explained.ok, true);
  assert.equal(explained.operation, "explain");
  assert.equal(explained.data.status, "candidate");
  assert.equal(explained.data.navigationCards[0].id, "auth.session.rotate");
});

test("check resolves relations against the session registry snapshot", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-agent-check-session-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createProject(root);
  const session = await createProjectSession(root);
  const first = session.registrySnapshot();
  const second = session.registrySnapshot();
  assert.notEqual(first, second, "registry snapshots are detached copies");
  assert.deepEqual(first.records, second.records);

  let snapshots = 0;
  const stub = {
    ...session,
    registrySnapshot() {
      snapshots += 1;
      return first;
    },
  };
  const checked = await executeAgentOperation(root, "llmnav_check", { paths: ["src"] }, { session: stub });
  assert.equal(checked.ok, true);
  assert.equal(checked.data.cardCount, 1);
  assert.equal(snapshots, 1, "check reuses the prepared registry instead of rereading it");
});

test("returns bounded audit candidates with deterministic priority ordering", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-agent-audit-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createAuditProject(root);

  const audit = await auditProject(root);
  const result = await executeAgentOperation(root, "llmnav_audit", {});
  assert.equal(result.ok, true);
  assert.equal(result.operation, "audit");
  assert.equal(result.data.repositoryId, audit.repositoryId);
  assert.deepEqual(result.data.summary, audit.summary);
  assert.equal(result.data.minimumPriority, "low");
  assert.equal(result.data.matched, audit.candidates.length);
  assert.equal(result.data.truncated, false);
  assert.deepEqual(result.data.candidates.map((item) => item.path), audit.candidates.map((item) => item.path));
  assert.equal(result.data.candidates[0].priority, "high");
  for (const candidate of result.data.candidates) {
    assert.deepEqual(Object.keys(candidate), ["path", "priority", "score", "reasons", "suggestedCoverageRule"]);
  }

  const bounded = await executeAgentOperation(root, "llmnav_audit", { top: 1 });
  assert.equal(bounded.data.candidates.length, 1);
  assert.equal(bounded.data.truncated, audit.candidates.length > 1);

  const high = await executeAgentOperation(root, "llmnav_audit", { priority: "high" });
  assert.equal(high.data.minimumPriority, "high");
  assert.deepEqual(
    high.data.candidates.map((item) => item.path),
    audit.candidates.filter((item) => item.priority === "high").map((item) => item.path),
  );

  const unknownPriority = await executeAgentOperation(root, "llmnav_audit", { priority: "urgent" });
  assert.equal(unknownPriority.ok, false);
  assert.equal(unknownPriority.error.code, "LNVAP002");
  assert.match(unknownPriority.error.message, /must be one of: high, medium, low/u);

  const zeroTop = await executeAgentOperation(root, "llmnav_audit", { top: 0 });
  assert.equal(zeroTop.error.code, "LNVAP002");
});

test("returns stable protocol failures for invalid input and missing IDs", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-agent-errors-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await createProject(root);

  const unknownField = await executeAgentOperation(root, "llmnav_query", { task: "token", root: "elsewhere" });
  assert.equal(unknownField.ok, false);
  assert.equal(unknownField.error.code, "LNVAP002");
  assert.match(unknownField.error.message, /Unknown input field/u);

  const invalidBound = await executeAgentOperation(root, "llmnav_context", { id: "auth.session.rotate", depth: 9 });
  assert.equal(invalidBound.error.code, "LNVAP002");

  const missing = await executeAgentOperation(root, "llmnav_resolve", { id: "missing.capability" });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "LNVAP404");

  for (const options of [{}, { session: await createProjectSession(root) }]) {
    const missingContext = await executeAgentOperation(root, "llmnav_resolve", { id: "missing.capability" }, options);
    assert.equal(missingContext.ok, false);
    assert.equal(missingContext.error.code, "LNVAP404");
    assert.match(missingContext.error.message, /Unknown or inactive semantic ID/u);
  }

  await writeFile(path.join(root, ".llmnav", "ids.jsonl"), [
    '{"id":"auth.session.rotate","state":"active"}',
    '{"id":"other.capability","state":"active"}',
    '{"id":"old.capability","state":"replaced","by":["auth.session.rotate","other.capability"]}',
    "",
  ].join("\n"));
  for (const options of [{}, { session: await createProjectSession(root) }]) {
    const ambiguousShow = await executeAgentOperation(root, "llmnav_resolve", { id: "old.capability" }, options);
    assert.equal(ambiguousShow.error.code, "LNVAP409");
  }

  const unknown = await executeAgentOperation(root, "provider_specific_tool", {});
  assert.equal(unknown.error.code, "LNVAP001");
});

test("keeps the documented envelope shape and error code table", async () => {
  assert.deepEqual(AGENT_OPERATION_ERROR_CODES, {
    unknownOperation: "LNVAP001",
    invalidInput: "LNVAP002",
    notFound: "LNVAP404",
    ambiguous: "LNVAP409",
    stale: "LNVAP412",
    unknown: "LNVAP428",
    internal: "LNVAP500",
  });

  const unknown = await executeAgentOperation(".", "nope", {});
  assert.deepEqual(unknown, {
    schemaVersion: 1,
    operation: "unknown",
    ok: false,
    data: null,
    error: { code: "LNVAP001", message: 'Unknown agent operation "nope".' },
  });

  const invalid = await executeAgentOperation(".", "llmnav_query", {});
  assert.equal(invalid.ok, false);
  assert.equal(invalid.operation, "query");
  assert.equal(invalid.data, null);
  assert.deepEqual(invalid.error, { code: "LNVAP002", message: "Missing required input field(s): task." });
});

test("maps handler outcomes and thrown errors onto the operation envelope", async t => {
  const empty = await executeAgentOperation(".", "llmnav_query", { task: "anything" }, { session: { query: () => [] } });
  assert.deepEqual(empty, { schemaVersion: 1, operation: "query", ok: true, data: [], error: null });

  const throwing = { query() { throw new Error("snapshot store unavailable"); } };
  const internal = await executeAgentOperation(".", "llmnav_query", { task: "token" }, { session: throwing });
  assert.equal(internal.ok, false);
  assert.equal(internal.error.code, "LNVAP500");
  assert.equal(internal.error.message, "snapshot store unavailable");
  assert.equal(internal.data, null);
  assert.deepEqual(internal.error.data, { code: null, retryable: false, cause: [] });

  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-envelope-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await createProject(root);
  const session = await createProjectSession(root);
  const ref = session.resolve("auth.session.rotate");
  const ambiguousResult = { resolvedFrom: { state: "ambiguous" } };
  session.show = () => ambiguousResult;
  const ambiguous = await executeAgentOperation(root, "llmnav_show", { ref }, { session });
  assert.deepEqual(ambiguous, {
    schemaVersion: 1,
    operation: "show",
    ok: false,
    data: ambiguousResult,
    error: {
      code: "LNVAP409",
      message: "Ambiguous semantic ID auth.session.rotate; qualify or replace it with one candidate.",
    },
  });

  const cycleResult = { resolvedFrom: { state: "cycle" } };
  session.show = () => cycleResult;
  const cycle = await executeAgentOperation(root, "llmnav_show", { ref }, { session });
  assert.equal(cycle.error.code, "LNVAP500");
  assert.match(cycle.error.message, /Registry cycle prevents resolving semantic ID auth\.session\.rotate/u);
  assert.equal(cycle.data, cycleResult);

  const missingResult = { resolvedFrom: { state: "missing" } };
  session.show = () => missingResult;
  const missing = await executeAgentOperation(root, "llmnav_show", { ref }, { session });
  assert.equal(missing.error.code, "LNVAP404");
  assert.equal(missing.data, missingResult);
});

async function createAuditProject(root) {
  await writeFile(path.join(root, "package.json"), '{"name":"agent-audit-fixture","main":"src/main.ts"}\n');
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src", "main.ts"), "export function boot(): void {}\n");
  await writeFile(
    path.join(root, "src", "billing.ts"),
    "export function charge(): void {}\nexport function refund(): void {}\n",
  );
  const initialized = await initializeProject(root, { agents: ["none"] });
  assert.equal(initialized.ok, true);
}

async function createProject(root) {
  await writeFile(path.join(root, "package.json"), '{"name":"agent-protocol-fixture"}\n');
  await mkdir(path.join(root, "src"));
  await writeFile(
    path.join(root, "src", "rotate.ts"),
    `/* llmnav/1 symbol
id=auth.session.rotate
role=Rotate one refresh-token family and reject replayed tokens.
search=refresh token|token rotation|replay detection
stability=contract
*/
export function rotateSession(): void {}
`,
  );
  const initialized = await initializeProject(root, { agents: ["none"] });
  assert.equal(initialized.ok, true);
}

test("reuse candidate access requires explicit host consent for both listing and execution", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "llmnav-tool-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const name = "llmnav_reuse_candidates";
  const input = { targetId: "fees.checkout", task: "calculate fee" };
  const defaults = getAgentToolDefinitions();
  const enabled = getAgentToolDefinitions({ reuseCandidates: true });
  assert.deepEqual(enabled.slice(0, -1), defaults);
  assert.equal(enabled.at(-1).name, name);
  assert.deepEqual(enabled.at(-1).inputSchema.required, ["targetId", "task"]);
  assert.deepEqual(getAgentToolDefinitions({ reuseCandidates: "true" }), defaults);
  assert.equal((await executeAgentOperation(root, name, input)).error.code, "LNVAP001");
  const request = (server, method, params) => server.handleMessage({ jsonrpc: "2.0", id: 1, method, params });
  const call = async (server, args) => JSON.parse((await request(server, "tools/call",
    { name, arguments: args })).result.content[0].text);
  const options = { root, autoGenerate: true };
  const disabled = createMcpServer(options);
  options.reuseCandidates = true;
  assert.equal((await call(disabled, { ...input, reuseCandidates: true })).error.code, "LNVAP001");
  const server = createMcpServer(options);
  const old = (await request(disabled, "tools/list")).result.tools;
  const tools = (await request(server, "tools/list")).result.tools;
  assert.equal(old.length, defaults.length);
  assert.deepEqual(tools.slice(0, -1), old);
  assert.equal(tools.at(-1).name, name);
  assert.equal(tools.at(-1).annotations.readOnlyHint, true);
  for (const patch of [{ root: ".." }, { repositories: [] }, { rebuildIndex: true }, { reuseCandidates: true },
    { limit: 0 }, { limit: 1025 }, { indexed: 1 }, { targetId: "../other" }, { approach: "only" }, { task: " " }]) {
    assert.equal((await call(server, { ...input, ...patch })).error.code, "LNVAP002");
  }
  await writeFile(path.join(root, "fee.js"), "export function calculateFee() {}\n");
  const result = await call(server, { ...input, explain: true, limit: 1024 });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.history.mode, "missing-index");
  assert.equal(result.data.history.limit, 1024);
  assert.deepEqual(await readdir(root), ["fee.js"]);
  await mkdir(path.join(root, ".llmnav"));
  const journal = path.join(root, ".llmnav/generation-transaction.json");
  await writeFile(journal, "pending");
  const busy = await call(server, input);
  assert.equal(busy.ok, false);
  assert.match(busy.error.message, /generation is in progress/u);
  assert.equal(await readFile(journal, "utf8"), "pending");
});
