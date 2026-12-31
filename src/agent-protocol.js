/* llmnav/1 module
id=llmnav.agent.protocol
role=Execute bounded repository navigation operations through one provider-neutral result envelope.
owns=operation validation|operation dispatch|operation handler table|provider-neutral result envelope
excludes=provider SDK transport|repository discovery|source mutation
search=agent tool schema|provider neutral tools|tool dispatcher|agent operation protocol
rel=workflow>llmnav.search.query
rel=workflow>llmnav.rules.validate
rel=workflow>llmnav.audit.coverage
stability=contract
*/

import { decisionId } from "./decision-evidence.js";
import { revalidateDecisions } from "./decisions.js";
import { combinationId, reviewCombination } from "./combination.js";
import { reviewMerge, validateMerge } from "./merge.js";
import { reviewException, validateException } from "./exception.js";
import { handoffId, resumeHandoff } from "./handoff.js";
import { reviewFailure, validateProposal } from "./failure.js";
import { findReuseCandidates, validateCandidateInput } from "./reuse-candidates.js";
import { reviewReuse, validateReuseInput } from "./reuse.js";
import { reviewSelection, validatePrevious } from "./selection.js";
import { discoverProject } from "./discovery.js";
import { checkProject } from "./check.js";
import { NavigationRefError, validateRef } from "./navigation-ref.js";
import { buildContext, queryProject, queryWithSource, resolveProjectRef, verifySessionRef, SemanticIdLookupError, showProjectCard } from "./search.js";
import { getAgentToolContracts } from "./agent-tools.js";
import { auditProject, explainProjectFile, selectAuditCandidates } from "./audit.js";
import { AUDIT_LIMITS, SEARCH_LIMITS } from "./policy.js";
import { toErrorPayload } from "./errors.js";
import { throwIfAborted } from "./abort.js";
import { getFileHistory } from "./git-history.js";
import { getVerification } from "./verification.js";
import { validateMetadataOptions } from "./code-metadata.js";
import { packQuerySource, validateQuerySourceOptions } from "./query-source.js";

export { AGENT_TOOL_SCHEMA_VERSION, getAgentToolDefinitions } from "./agent-tools.js";
export const AGENT_OPERATION_SCHEMA_VERSION = 1;

// Public wire contract: hosts branch on these codes, so keep them in one table.
export const AGENT_OPERATION_ERROR_CODES = Object.freeze({
  unknownOperation: "LNVAP001",
  invalidInput: "LNVAP002",
  notFound: "LNVAP404",
  ambiguous: "LNVAP409",
  stale: "LNVAP412",
  unknown: "LNVAP428",
  internal: "LNVAP500",
});

// resolveRequest owns validation; handlers only execute work and report failure kinds.
const OPERATIONS = bindOperations([
  ["verification", async (input, root, options) => ({ data: await getVerification(root, input.id, { ...options, details: input.details, metadataBudget: input.metadataBudget }) })],
  ["history", async (input, root, options) => ({ data: await getFileHistory(root, input.file, options) })],
  ["query", handleQuery],
  ["discover", handleDiscover],
  ["resolve", async (input, root, options) => {
    const ref = options.session ? options.session.resolve(input.id) : await resolveProjectRef(root, input.id, options);
    if (options.session) await verifySessionRef(root, options.session, ref, options);
    return { data: ref };
  }],
  ["revalidate", async (input, root, options) => ({
    data: await revalidateDecisions(root, input.receipt, { ...options, mode: options.decisionCache ? "cached" : "compare", readOnly: true }),
  })],
  ["combination", async (input, root, options) => ({ data: await reviewCombination(root, input.receipt, options) })],
  ["merge", async (input, root, options) => ({ data: await reviewMerge(root, input, options) })],
  ["exception", async (input, root, options) => ({ data: await reviewException(root, input, options) })],
  ["resume", async (input, root, options) => ({ data: await resumeHandoff(root, input.receipt, options) })],
  ["failure", async (input, root, options) => ({ data: await reviewFailure(root, input, options) })],
  ["reuse_candidates", async (input, root, options) => ({
    data: await findReuseCandidates(root, input, {
      readOnly: true, signal: options.signal, explainEvidence: input.explainEvidence, limit: input.limit, indexed: input.indexed, explain: input.explain,
    }),
  })],
  ["reuse", async (input, root, options) => ({ data: await reviewReuse(root, input, options) })],
  ["reselect", async (input, root, options) => ({ data: await reviewSelection(root, input.receipt ?? input.ref, options) })],
  ["show", handleShow],
  ["context", handleContext],
  ["check", handleCheck],
  ["explain", handleExplain],
  ["audit", handleAudit],
]);

function bindOperations(entries) {
  const handlers = new Map(entries);
  if (handlers.size !== entries.length) throw new Error("Duplicate agent operation handler.");
  const operations = new Map();
  for (const { operation, definition, requiresSession, optIn } of getAgentToolContracts()) {
    const handler = handlers.get(operation);
    if (operations.has(definition.name)) throw new Error("Duplicate agent tool: " + definition.name);
    if (typeof handler !== "function") throw new Error("Missing agent handler: " + operation);
    operations.set(definition.name, { operation, inputSchema: definition.inputSchema, requiresSession, optIn, handler });
    handlers.delete(operation);
  }
  if (handlers.size) throw new Error("Unregistered agent handlers: " + [...handlers.keys()].join(", "));
  return operations;
}

export function requiresProjectSession(name) {
  return OPERATIONS.get(name).requiresSession;
}

// Transports can reject invalid input before preparing repository state.
// Execution revalidates caller-owned arguments after asynchronous preparation.
export function validateAgentOperationInput(name, input = {}, options = {}) {
  return resolveRequest(name, input, options).failure ?? null;
}

export async function executeAgentOperation(root, name, input = {}, options = {}) {
  const request = resolveRequest(name, input, options);
  if (request.failure) return request.failure;
  try {
    throwIfAborted(options.signal);
    if (request.operation === "show" || request.operation === "context") {
      input = { ...input, ref: validateRef(input.ref) };
      if (options.session) await verifySessionRef(root, options.session, input.ref, options);
    }
    const outcome = await request.handler(input, root, options);
    throwIfAborted(options.signal);
    if (outcome.failure) {
      return failure(request.operation, outcome.failure.code, outcome.failure.message, outcome.failure.data ?? null);
    }
    return success(request.operation, outcome.data, outcome.ok !== false);
  } catch (error) {
    if (error instanceof NavigationRefError) {
      return failure(request.operation, AGENT_OPERATION_ERROR_CODES[error.reason] ?? AGENT_OPERATION_ERROR_CODES.invalidInput, error.message, null,
        { reason: error.reason, recovery: "Regenerate if necessary, then explicitly select with llmnav_query or llmnav_resolve." });
    }
    return failure(request.operation, errorCodeFor(error), errorMessage(error), null, toErrorPayload(error));
  }
}

function resolveRequest(name, input, options) {
  const contract = OPERATIONS.get(String(name));
  if (!contract || (contract.optIn && options[contract.optIn] !== true)) {
    return {
      failure: failure(
        "unknown",
        AGENT_OPERATION_ERROR_CODES.unknownOperation,
        `Unknown agent operation ${JSON.stringify(name)}.`,
      ),
    };
  }
  const { operation, inputSchema } = contract;
  const validationError = validateInput(inputSchema, input);
  if (validationError) {
    return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, validationError) };
  }
  if (operation === "revalidate" || operation === "combination" || operation === "resume" || operation === "exception" || operation === "merge") {
    try {
      if (operation === "revalidate") decisionId(input.receipt);
      else if (operation === "combination") combinationId(input.receipt);
      else if (operation === "resume") handoffId(input.receipt);
      else if (operation === "merge") validateMerge(input);
      else validateException(input);
    }
    catch (error) { return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, error.message) }; }
  }
  if (operation === "reuse_candidates") {
    try { validateCandidateInput(input); }
    catch (error) { return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, error.message) }; }
  }
  if (operation === "reuse" || operation === "failure") {
    try { (operation === "reuse" ? validateReuseInput : validateProposal)(input); }
    catch (error) { return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, error.message) }; }
  }
  if (operation === "reselect") {
    try {
      if (Object.hasOwn(input, "ref") === Object.hasOwn(input, "receipt")) throw new TypeError();
      if (Object.hasOwn(input, "ref")) validateRef(input.ref);
      else validatePrevious(input.receipt);
    } catch {
      return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, "Supply exactly one selection receipt or previous ref.") };
    }
  }
  if (operation === "show" || operation === "context") {
    try { validateRef(input.ref); }
    catch (error) { return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, error.message) }; }
  }
  if (operation === "show") {
    try { validateMetadataOptions(input); }
    catch (error) { return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, error.message) }; }
  }
  if (operation === "query") {
    try { validateQuerySourceOptions(input); }
    catch (error) { return { failure: failure(operation, AGENT_OPERATION_ERROR_CODES.invalidInput, error.message) }; }
  }
  return contract;
}

async function handleDiscover(input, root, options) {
  return { data: await discoverProject(root, input.task.trim(), { ...options, top: input.top ?? SEARCH_LIMITS.top.default,
    precise: input.precise === true, includeSource: input.includeSource === true, sourceBudget: input.sourceBudget }) };
}

async function handleQuery(input, root, options) {
  const task = input.task.trim();
  const top = input.top ?? SEARCH_LIMITS.top.default;
  if (input.includeSource) {
    return { data: await queryWithSource(root, task, { ...options, top },
      (cards, files, check) => packQuerySource(root, cards, input, options, files, check)) };
  }
  const data = options.session
    ? await options.session.query(task, { top, ...(options.signal ? { signal: options.signal } : {}) })
    : await queryProject(root, task, { ...options, top });
  return { data };
}

async function handleShow(input, root, options) {
  options = { ...options, metadata: input.metadata, members: input.members, top: input.top, offset: input.offset, metadataBudget: input.metadataBudget };
  const result = options.session
    ? await options.session.show(input.ref, options)
    : await showProjectCard(root, input.ref, options);
  if (result.card || result.node) return { data: result };
  const state = result.resolvedFrom?.state;
  if (state === "ambiguous") {
    return {
      failure: {
        code: AGENT_OPERATION_ERROR_CODES.ambiguous,
        message: `Ambiguous semantic ID ${input.ref.id}; qualify or replace it with one candidate.`,
        data: result,
      },
    };
  }
  if (state === "cycle") {
    return {
      failure: {
        code: AGENT_OPERATION_ERROR_CODES.internal,
        message: `Registry cycle prevents resolving semantic ID ${input.ref.id}.`,
        data: result,
      },
    };
  }
  return {
    failure: {
      code: AGENT_OPERATION_ERROR_CODES.notFound,
      message: `Unknown or inactive semantic ID ${input.ref.id}.`,
      data: result,
    },
  };
}

async function handleContext(input, root, options) {
  const { session, ...executionOptions } = options;
  const contextOptions = {
    ...executionOptions,
    depth: input.depth ?? SEARCH_LIMITS.depth.default,
    budget: input.budget ?? SEARCH_LIMITS.budget.default,
    maxEdges: input.maxEdges ?? SEARCH_LIMITS.maxEdges.default,
  };
  const data = options.session
    ? await options.session.context(input.ref, contextOptions)
    : await buildContext(root, input.ref, contextOptions);
  return { data };
}

async function handleAudit(input, root, options) {
  const minimumPriority = input.priority ?? "low";
  const result = await auditProject(root, options);
  const selected = selectAuditCandidates(result, minimumPriority, input.top ?? AUDIT_LIMITS.top.default);
  return {
    data: {
      repositoryId: result.repositoryId,
      minimumPriority,
      summary: result.summary,
      candidates: selected.candidates.map(toAuditCandidate),
      matched: selected.matched,
      truncated: selected.truncated,
    },
  };
}

async function handleExplain(input, root, options) {
  throwIfAborted(options.signal);
  return { data: await explainProjectFile(root, input.file.trim(), options) };
}

async function handleCheck(input, root, options) {
  const registry = options.session ? options.session.registrySnapshot() : undefined;
  const { ok, ...data } = await checkProject(root, {
    ...options,
    paths: input.paths ?? [],
    ...(registry === undefined ? {} : { registry }),
  });
  return { data, ok };
}

function errorCodeFor(error) {
  if (!(error instanceof SemanticIdLookupError)) return AGENT_OPERATION_ERROR_CODES.internal;
  if (error.reason === "not_found") return AGENT_OPERATION_ERROR_CODES.notFound;
  if (error.reason === "ambiguous") return AGENT_OPERATION_ERROR_CODES.ambiguous;
  return AGENT_OPERATION_ERROR_CODES.internal;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function validateInput(schema, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Operation input must be an object.";
  const keys = Object.keys(input).sort();
  const unknown = keys.filter((key) => !Object.hasOwn(schema.properties, key));
  if (unknown.length > 0) return `Unknown input field(s): ${unknown.join(", ")}.`;
  const missing = schema.required.filter((key) => input[key] === undefined);
  if (missing.length > 0) return `Missing required input field(s): ${missing.join(", ")}.`;
  for (const key of keys) {
    const error = validateProperty(key, input[key], schema.properties[key]);
    if (error) return error;
  }
  return null;
}

function validateProperty(key, value, schema) {
  if (schema.type === "string") {
    if (typeof value !== "string" || value.trim().length < (schema.minLength ?? 0)) return `Input field ${key} must be a non-empty string.`;
    if (schema.enum !== undefined && !schema.enum.includes(value)) {
      return `Input field ${key} must be one of: ${schema.enum.join(", ")}.`;
    }
  } else if (schema.type === "boolean") {
    if (typeof value !== "boolean") return `Input field ${key} must be a boolean.`;
  } else if (schema.type === "integer") {
    if (!Number.isInteger(value) || value < schema.minimum || value > schema.maximum) {
      return `Input field ${key} must be an integer from ${schema.minimum} to ${schema.maximum}.`;
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length < schema.items.minLength)) {
      return `Input field ${key} must be an array of non-empty strings.`;
    }
  }
  return null;
}

function success(operation, data, ok = true) {
  return { schemaVersion: AGENT_OPERATION_SCHEMA_VERSION, operation, ok, data, error: null };
}

function failure(operation, code, message, data = null, details = undefined) {
  const error = details === undefined ? { code, message } : { code, message, data: details };
  return { schemaVersion: AGENT_OPERATION_SCHEMA_VERSION, operation, ok: false, data, error };
}

function toAuditCandidate(candidate) {
  return {
    path: candidate.path,
    priority: candidate.priority,
    score: candidate.score,
    reasons: candidate.reasons,
    suggestedCoverageRule: candidate.suggestedCoverageRule,
  };
}
