export { ABORT_ERROR_NAME, createAbortError, throwIfAborted } from "./abort.js";
export { getFileHistory } from "./git-history.js";
export { captureVerificationSnapshot, recordVerification, getVerification } from "./verification.js";
export { runRead } from "./read-operation.js";
export {
  causeChain,
  createIoError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  ERROR_CODES,
  errorCode,
  isAbortError,
  isRetryableError,
  LlmnavError,
  toErrorPayload,
  withDeadline,
} from "./errors.js";
export { AGENT_PROTOCOL, installAgentInstructions } from "./agents.js";
export {
  AGENT_OPERATION_SCHEMA_VERSION,
  AGENT_TOOL_SCHEMA_VERSION,
  executeAgentOperation,
  getAgentToolDefinitions,
} from "./agent-protocol.js";
export {
  buildPromptPrefixBundle,
  isCompatiblePromptPrefixBundle,
  loadPromptPrefixBundle,
  PROMPT_BUNDLE_SCHEMA_VERSION,
  renderPromptPrefixBundle,
} from "./prompt-bundle.js";
export { compareCardIndexes, describeAffectedBoundaries, describeAffectedCatalogs } from "./changes.js";
export { loadConfig, validateConfig } from "./config.js";
export {
  AUDIT_PRIORITIES,
  AUDIT_SCHEMA_VERSION,
  FILE_EXPLANATION_SCHEMA_VERSION,
  auditHasFindings,
  auditProject,
  explainProjectFile,
  selectAuditCandidates,
} from "./audit.js";
export { BOUNDARY_KINDS, detectBoundaries } from "./boundaries.js";
export {
  diagnosticsToEditor,
  EDITOR_DIAGNOSTIC_SCHEMA_VERSION,
  EDITOR_INTEGRATION_SCHEMA_VERSION,
  getEditorIntegration,
  renderEditorDiagnostics,
} from "./editor.js";
export { diagnosticsToSarif, SARIF_SCHEMA, SARIF_VERSION } from "./sarif.js";
export { GRAPH_INPUT_SCHEMA_VERSION, loadGraphInputs, normalizeGraphInput } from "./graph-input.js";
export {
  buildRepositoryGraph,
  buildRepositoryGraphIncremental,
  GRAPH_SCHEMA_VERSION,
  GRAPH_STATE_SCHEMA_VERSION,
  compatibleGraphState,
  isCompatibleRepositoryGraph,
  renderGraphState,
  renderGraphNode,
  renderRepositoryGraph,
  resolveGraphNode,
} from "./graph.js";
export {
  buildSearchShards,
  SEARCH_SHARD_ENCODING,
  SEARCH_SHARD_SCHEMA_VERSION,
} from "./search-shards.js";
export {
  buildContractFingerprints,
  compareContractFingerprints,
  CONTRACT_FINGERPRINT_SCHEMA_VERSION,
} from "./contracts.js";
export { findAttachedDeclaration, extractImports } from "./declaration.js";
export { doctorProject } from "./doctor.js";
export { MIGRATION_REPORT_SCHEMA_VERSION, migrateProject } from "./migration.js";
export { evaluateProject } from "./evaluation.js";
export { collectSourceFiles, findProjectRoot } from "./files.js";
export { formatProject } from "./formatter.js";
export {
  buildArtifacts,
  buildArtifactSet,
  generateProject,
  renderCompactCard,
  renderSemanticCard,
} from "./generator.js";
export {
  buildFileStateFromProject,
  FILE_STATE_SCHEMA_VERSION,
  renderFileState,
  scanProjectIncremental,
  SOURCE_INDEXER_VERSION,
  usableFileState,
} from "./incremental.js";
export { initializeProject } from "./initializer.js";
export {
  buildInvertedIndex,
  buildSearchDocument,
  isCompatibleSearchIndex,
  renderSearchIndex,
  SEARCH_FIELD_ORDER,
  SEARCH_FIELD_WEIGHTS,
  SEARCH_INDEX_ENCODING,
  SEARCH_INDEX_SCHEMA_VERSION,
  searchCardSetHash,
  searchDocumentHash,
  verifySearchIndex,
} from "./inverted-index.js";
export {
  canonicalizeSource,
  cardToCanonicalObject,
  formatLlmnavBlock,
  parseLlmnavBlocks,
} from "./parser.js";
export { scanProject } from "./project.js";
export { reviewDuplicates } from "./duplicates.js";
export { findReuseCandidates } from "./reuse-candidates.js";
export { planReuse, reviewReuse, recordReuse } from "./reuse.js";
export { recallRecords } from "./recall.js";
export { rememberSelection, reviewSelection, reselectProjectRef } from "./selection.js";
export { NavigationRefError } from "./navigation-ref.js";
export { ensureActiveIds, loadRegistry, mergeActiveIds, renderRegistryRecords, resolveRegistryId } from "./registry.js";
export {
  buildContext,
  createProjectSession,
  loadSearchData,
  queryIndex,
  queryIndexLegacy,
  queryPreparedIndex,
  queryProject,
  resolveProjectRef,
  showProjectCard,
  tokenize,
} from "./search.js";
export { normalizeSearchText, TOKENIZER_VERSION } from "./tokenizer.js";
export {
  acquireGenerationLock,
  commitGeneratedCache,
  recoverGenerationTransaction,
  releaseGenerationLock,
  removeWithRetry,
  renameWithRetry,
  TransactionAbortError,
  TRANSACTION_ABORT_EXIT_CODE,
  TRANSACTION_SCHEMA_VERSION,
  withGenerationLock,
} from "./transaction.js";
export { createRuntime, DEFAULT_RUNTIME } from "./runtime.js";
export * from "./spec.js";
export { countDiagnostics, diagnostic, validateProject } from "./validator.js";

export { discoverProject } from "./discovery.js";

export { analyzeProject, writeAnalysis } from "./analysis.js";
export { createDecisionCache } from "./decision-cache.js";
export { buildDecisionIndex, revalidateDecisions } from "./decisions.js";
export { captureCombination, recordCombination, reviewCombination } from "./combination.js";
export { recordMergeBase, recordBranchChoice, reviewMerge, resolveMerge } from "./merge.js";
export { approveException, reviewException, revokeException } from "./exception.js";
export { summarizeHandoff, findHandoffSummaries } from "./resume-summary.js";
export { recordHandoff, importHandoff, resumeHandoff } from "./handoff.js";
export { recordFailure, reviewFailure } from "./failure.js";
