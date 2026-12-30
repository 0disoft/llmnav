/* llmnav/1 module
id=llmnav.agent.mcp
role=Serve the stable agent tool schema and operation protocol over the Model Context Protocol stdio transport.
owns=JSON-RPC framing|capability negotiation|tool listing|tool call mapping|index snapshot reuse
excludes=agent tool schemas|operation execution|provider SDK transport|index preparation
search=mcp server|model context protocol|json rpc stdio|agent tool transport|session snapshot reuse
invariant=Input failure or frame overflow cancels active requests and output waits, and owned transport listeners are released on exit.
rel=workflow>llmnav.agent.tool-schema
rel=workflow>llmnav.agent.protocol
stability=contract
*/

import { stat } from "node:fs/promises";
import { on } from "node:events";
import path from "node:path";
import readline from "node:readline";
import { Transform } from "node:stream";
import { AGENT_TOOL_SCHEMA_VERSION, executeAgentOperation, getAgentToolDefinitions, validateAgentOperationInput } from "./agent-protocol.js";
import { createIoError, DEFAULT_REQUEST_TIMEOUT_MS, toErrorPayload, withDeadline } from "./errors.js";
import { createProjectSession } from "./search.js";
import { PACKAGE_VERSION } from "./spec.js";
import { abortable, assertAbortSignal, createAbortError, throwIfAborted } from "./abort.js";
import { loadConfig } from "./config.js";
import { createSourcePreparation } from "./mcp-refresh.js";
import { MAX_TIMER_DELAY_MS } from "./runtime.js";
import { MCP_TRANSPORT_LIMITS } from "./policy.js";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const MCP_SERVER_NAME = "llmnav";

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

// Artifacts a prepared session depends on; the stamp decides when it reloads.
// The registry is included because active-ID merges rewrite it without a generation.
const SESSION_CACHE_FILES = ["manifest.json", "index.json", "search-index.json", "graph.json"];

// Review reloads current registry and source under its own lock, without auto-generation.
const SESSION_INDEPENDENT_TOOLS = new Set(["llmnav_discover", "llmnav_history", "llmnav_verification", "llmnav_reselect", "llmnav_reuse", "llmnav_failure", "llmnav_resume", "llmnav_exception", "llmnav_merge", "llmnav_combination", "llmnav_revalidate"]);

export function createMcpServer(options = {}) {
  const root = options.root;
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("createMcpServer requires a project root path.");
  }
  const session = options.session ?? null;
  const sessionCache = options.session === undefined
    ? createSessionCache(root, {
      createSession: options.createSession,
      loadTimeoutMs: options.sessionLoadTimeoutMs,
      signal: options.signal,
      scheduler: options.scheduler,
      autoGenerate: options.autoGenerate,
    })
    : null;
  const tools = getAgentToolDefinitions().map(definition => toMcpTool(definition, options.autoGenerate === true));
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 0 || requestTimeoutMs > MAX_TIMER_DELAY_MS) {
    throw new TypeError(`createMcpServer requires a non-negative integer requestTimeoutMs: ${requestTimeoutMs}.`);
  }

  return {
    status() { return sessionCache?.status() ?? { phase: "ready", error: null }; },
    async handleLine(line) {
      if ((typeof line === "string" || Buffer.isBuffer(line)) && Buffer.byteLength(line) > MCP_TRANSPORT_LIMITS.maxFrameBytes) {
        return failure(null, INVALID_REQUEST, oversizedFrameError().message);
      }
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return failure(null, PARSE_ERROR, "Parse error: the line is not valid JSON.");
      }
      return handleMessage(message, root, session, sessionCache, tools, requestTimeoutMs, options);
    },
    async handleMessage(message) {
      return handleMessage(message, root, session, sessionCache, tools, requestTimeoutMs, options);
    },
  };
}

async function handleMessage(message, root, session, sessionCache, tools, requestTimeoutMs, options) {
  if (message === null || typeof message !== "object" || Array.isArray(message)) {
    return failure(null, INVALID_REQUEST, "Invalid Request: expected a JSON-RPC object.");
  }
  const notification = !Object.hasOwn(message, "id");
  const id = notification ? null : message.id;
  if (message.jsonrpc !== "2.0") {
    return failure(id, INVALID_REQUEST, "Invalid Request: jsonrpc must be \"2.0\".");
  }
  if (typeof message.method !== "string" || message.method.length === 0) {
    return failure(id, INVALID_REQUEST, "Invalid Request: method must be a non-empty string.");
  }
  if (notification) return null;

  if (message.method === "initialize") {
    const requested = message.params?.capabilities?.experimental?.llmnav?.toolSchemaVersion;
    if (requested !== undefined && requested !== AGENT_TOOL_SCHEMA_VERSION) {
      return failure(id, INVALID_PARAMS, "Incompatible LLMNav tool schema. Update the host and server together.");
    }
    return success(id, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: { tools: {}, experimental: { llmnav: { toolSchemaVersion: AGENT_TOOL_SCHEMA_VERSION } } },
      serverInfo: { name: MCP_SERVER_NAME, version: PACKAGE_VERSION },
    });
  }
  if (message.method === "ping") return success(id, {});
  if (message.method === "tools/list") return success(id, { tools });

  if (message.method === "tools/call") {
    return callTool(id, message.params, root, session, sessionCache, requestTimeoutMs, options);
  }

  return failure(id, METHOD_NOT_FOUND, `Method not found: ${message.method}`);
}

async function callTool(id, params, root, session, sessionCache, requestTimeoutMs, options) {
  if (!hasToolName(params)) {
    return failure(id, INVALID_PARAMS, "Invalid params: tools/call requires a tool name.");
  }
  const input = params.arguments === undefined ? {} : params.arguments;
  let envelope;
  const controller = new AbortController();
  try {
    throwIfAborted(options.signal);
    const operation = Promise.resolve().then(async () => {
      const invalid = validateAgentOperationInput(params.name, input);
      if (invalid !== null) return invalid;
      const activeSession = SESSION_INDEPENDENT_TOOLS.has(params.name)
        ? null : await resolveSession(session, sessionCache, controller.signal);
      throwIfAborted(controller.signal);
      return executeAgentOperation(root, params.name, input, {
        ...(activeSession === null ? {} : { session: activeSession }),
        repositories: options.repositories,
        decisionCache: options.decisionCache,
        cacheScope: options.cacheScope,
        signal: controller.signal,
      });
    });
    envelope = await withDeadline(`${params.name} request`, requestTimeoutMs, operation, options);
  } catch (error) {
    controller.abort(error);
    return failure(
      id,
      INTERNAL_ERROR,
      error instanceof Error ? error.message : String(error),
      toErrorPayload(error),
    );
  } finally {
    controller.abort();
  }
  return success(id, {
    content: [{ type: "text", text: JSON.stringify(envelope) }],
    isError: envelope.ok !== true,
  });
}

function hasToolName(params) {
  return params !== null && typeof params === "object" && !Array.isArray(params) &&
    typeof params.name === "string" && params.name.length > 0;
}

async function resolveSession(session, sessionCache, signal) {
  if (sessionCache === null) return session;
  // A failed snapshot load is reported by the caller: reusing a stale snapshot
  // silently answers with data that no longer matches the repository.
  return sessionCache.current({ signal });
}

export function createSessionCache(root, dependencies = {}) {
  const createSession = dependencies.createSession ?? createProjectSession;
  const prepare = dependencies.prepare ?? (dependencies.autoGenerate === true ? createSourcePreparation(root) : null);
  let phase = "idle";
  let lastError = null;
  const readStamp = dependencies.sessionStamp ?? sessionStamp;
  const timeoutMs = dependencies.loadTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new TypeError("Session loadTimeoutMs must be an integer between 0 and 2147483647.");
  }
  assertAbortSignal(dependencies.signal);
  let session = null;
  let stamp = null;
  let loading = null;
  return {
    status() { return { phase, error: lastError }; },
    current(options = {}) {
      assertAbortSignal(options.signal);
      throwIfAborted(options.signal);
      throwIfAborted(dependencies.signal);
      loading ??= startLoad();
      // A request may stop waiting without cancelling other subscribers.
      return options.signal === undefined ? loading.promise : abortable(loading.promise, options.signal);
    },
  };

  function startLoad() {
    const forcePreparation = phase === "error";
    phase = "checking";
    lastError = null;
    const controller = new AbortController();
    const onAbort = () => controller.abort(createAbortError(dependencies.signal));
    dependencies.signal?.addEventListener("abort", onAbort);
    if (dependencies.signal?.aborted) onAbort();
    const record = { promise: null };
    const work = Promise.resolve().then(() => load(controller.signal, forcePreparation));
    record.promise = withDeadline("MCP session load", timeoutMs, work, {
      signal: controller.signal, scheduler: dependencies.scheduler,
    }).catch(error => {
      controller.abort(error);
      // Detach a possibly half-refreshed instance before admitting a new load.
      session = null;
      stamp = null;
      phase = "error";
      lastError = toErrorPayload(error);
      throw error;
    }).finally(() => {
      dependencies.signal?.removeEventListener?.("abort", onAbort);
      if (loading === record) loading = null;
    });
    return record;
  }

  async function load(signal, forcePreparation) {
    if (prepare !== null) {
      phase = "preparing";
      await abortable(prepare({ signal, ...(forcePreparation ? { force: true } : {}) }), signal);
      throwIfAborted(signal);
    }
    phase = "loading";
    const previous = session;
    const previousStamp = stamp;
    const nextStamp = await abortable(readStamp(root, undefined, { signal }), signal);
    throwIfAborted(signal);
    const next = previous ?? await createSession(root, { signal });
    if (previous !== null && nextStamp !== previousStamp) await previous.refresh({ signal });
    // A late completion from an abandoned load cannot publish its snapshot.
    throwIfAborted(signal);
    session = next;
    stamp = nextStamp;
    phase = "ready";
    return session;
  }
}

/**
 * Identify the cache generation a prepared session was loaded from.
 *
 * Nanosecond modification/change timestamps and the file index distinguish
 * same-size edits, including in-place rewrites that restore modification time.
 * `statFile` is injectable for tests.
 */
export async function sessionStamp(root, statFile = statCacheFile, options = {}) {
  const { config } = await loadConfig(root, options);
  const cacheDirectory = config.generation.cacheDirectory.replaceAll("\\", "/");
  const files = [
    ...SESSION_CACHE_FILES.map((name) => `${cacheDirectory}/${name}`),
    ".llmnav/config.json",
    ".llmnav/lexicon.json",
    ".llmnav/ids.jsonl",
  ];
  const parts = [`cache=${cacheDirectory}`];
  for (const relativePath of files) {
    const name = path.posix.basename(relativePath);
    let info;
    try {
      info = await abortable(statFile(path.join(root, relativePath)), options.signal);
    } catch (error) {
      // A stat that fails for any reason other than absence must not look like a
      // missing artifact, or the session silently stops noticing regeneration.
      throwIfAborted(options.signal);
      throw createIoError("stat", name, error);
    }
    parts.push(info === null ? `${name}:missing` : `${name}:${info.mtimeNs}:${info.ctimeNs}:${info.size}:${info.ino}`);
  }
  return parts.join("|");
}

async function statCacheFile(filePath) {
  try {
    return await stat(filePath, { bigint: true });
  } catch (error) {
    // Absence is the only failure that means "missing"; sessionStamp wraps the rest.
    if (error && typeof error === "object" && error.code === "ENOENT") return null;
    throw error;
  }
}

function toMcpTool(definition, autoGenerate) {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    // Session-independent reads never auto-generate an index. Other operations can write generated
    // cache files only when the host explicitly opts into automatic generation.
    annotations: {
      readOnlyHint: !autoGenerate || SESSION_INDEPENDENT_TOOLS.has(definition.name),
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  };
}

function success(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function failure(id, code, message, data = undefined) {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export async function serveMcpStdio(options = {}) {
  assertAbortSignal(options.signal);
  throwIfAborted(options.signal);
  const controller = new AbortController();
  const server = createMcpServer({ ...options, signal: controller.signal });
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const framedInput = boundedFrameInput();
  const framedInputClosed = new Promise(resolve => framedInput.once("close", resolve));
  const reader = readline.createInterface({ input: framedInput, crlfDelay: Infinity });
  const stop = (reason) => { controller.abort(reason); reader.close(); };
  const onAbort = () => stop(createAbortError(options.signal));
  const onClose = () => stop(closedOutputError());
  const onError = (error) => stop(error);
  try {
    options.signal?.addEventListener("abort", onAbort);
    // The iterator cannot surface read failures while its body awaits a tool or drain.
    reader.on("error", onError);
    framedInput.on("error", onError);
    input.on("error", onError);
    output.on("close", onClose);
    output.on("error", onError);
    if (options.signal?.aborted) onAbort();
    if (output.destroyed || output.closed || output.writableEnded) onClose();
    if (input.errored) onError(input.errored);
    throwIfAborted(controller.signal);
    // readline's default iterator queues 1024 lines. Pause earlier while a
    // request or output drain is pending; the current chunk may still emit lines.
    const lines = on(reader, "line", {
      close: ["close"],
      highWaterMark: MCP_TRANSPORT_LIMITS.lineHighWaterMark,
      lowWaterMark: MCP_TRANSPORT_LIMITS.lineHighWaterMark,
    });
    input.pipe(framedInput);
    for await (const [line] of lines) {
      throwIfAborted(controller.signal);
      if (line.trim().length === 0) continue;
      const response = await server.handleLine(line);
      if (response !== null) await writeWithBackpressure(output, `${JSON.stringify(response)}\n`, controller.signal);
    }
    throwIfAborted(controller.signal);
  } catch (error) {
    if (error && typeof error === "object" && error.code === "EPIPE") return 0;
    throw error;
  } finally {
    controller.abort();
    reader.close();
    input.unpipe(framedInput);
    framedInput.destroy();
    await framedInputClosed;
    input.removeListener("error", onError);
    framedInput.removeListener("error", onError);
    reader.removeListener("error", onError);
    options.signal?.removeEventListener?.("abort", onAbort);
    output.removeListener("close", onClose);
    output.removeListener("error", onError);
  }
  return 0;
}

// This stream owns only its byte counter. Reject before readline retains or
// decodes an oversized frame; CR, LF and split CRLF delimiters reset the budget.
function boundedFrameInput() {
  let bytes = 0;
  return new Transform({
    decodeStrings: false,
    transform(chunk, _encoding, callback) {
      const text = typeof chunk === "string";
      for (const unit of chunk) {
        const delimiter = text ? unit === "\r" || unit === "\n" : unit === 13 || unit === 10;
        bytes = delimiter ? 0 : bytes + (text ? Buffer.byteLength(unit) : 1);
        if (bytes > MCP_TRANSPORT_LIMITS.maxFrameBytes) return callback(oversizedFrameError());
      }
      callback(null, chunk);
    },
  });
}

function oversizedFrameError() {
  return Object.assign(new Error(`MCP frame exceeds the ${MCP_TRANSPORT_LIMITS.maxFrameBytes}-byte input limit.`), {
    code: "LLMNAV_MCP_FRAME_LIMIT",
  });
}

function closedOutputError() {
  return Object.assign(new Error("MCP output is closed."), { code: "EPIPE" });
}

async function writeWithBackpressure(output, text, signal) {
  let onDrain, onClose, onError, onAbort;
  try {
    await new Promise((resolve, reject) => {
      onDrain = resolve;
      onClose = () => reject(closedOutputError());
      onError = reject;
      onAbort = () => reject(createAbortError(signal));
      // Subscribe before writing: custom streams can close or drain synchronously.
      output.once("drain", onDrain);
      output.once("close", onClose);
      output.once("error", onError);
      signal.addEventListener("abort", onAbort);
      if (signal.aborted) return onAbort();
      if (output.destroyed || output.closed || output.writableEnded) return onClose();
      if (output.write(text) === true) resolve();
    });
  } finally {
    output.removeListener("drain", onDrain);
    output.removeListener("close", onClose);
    output.removeListener("error", onError);
    signal.removeEventListener("abort", onAbort);
  }
}
