export type LlmnavScope = "file" | "module" | "symbol";
export type LlmnavStability = "architecture" | "contract" | "implementation";
export type DiagnosticSeverity = "error" | "warning" | "info";
export type AuditPriority = "high" | "medium" | "low";
export type AuditDispositionStaleReason = "file-not-scanned" | "already-carded" | "not-a-candidate";
export type FileExplanationStatus = "candidate" | "suppressed" | "carded" | "covered" | "not-candidate" | "not-scanned" | "stale-disposition";

export interface LlmnavCard {
  scope: LlmnavScope;
  id: string;
  role: string;
  owns: string[];
  excludes: string[];
  search: string[];
  invariant: string[];
  effect: string[];
  risk: string[];
  rel: string[];
  stability: LlmnavStability | "";
  unknown?: Array<{ key: string; value: string; line: number }>;
}

export interface LlmnavEntry {
  key: string;
  value: string;
  line: number;
  order: number;
}

export interface LlmnavBlock {
  specVersion: string;
  filePath: string;
  scope: LlmnavScope;
  card: LlmnavCard;
  entries: LlmnavEntry[];
  syntaxErrors: Array<{ line: number; message: string }>;
  style: "block" | "html" | "line";
  prefix: string | null;
  indent: string;
  raw: string;
  start: number;
  end: number;
  startLine: number;
  endLine: number;
  newline: string;
}

export interface Declaration {
  kind: string;
  symbol: string;
  signature: string;
  language: "typescript" | "javascript" | "go" | "rust" | "python" | "generic";
  exported: boolean;
  visibility: "public" | "module" | "private";
  receiver: string | null;
  line: number;
  offset: number;
  endOffset: number;
  bodyHash: string;
}

export interface DetectedBoundary {
  kind: "artifact" | "command" | "event" | "migration" | "route" | "runtime" | "schema";
  confidence: "high" | "medium";
  evidence: string[];
}

export interface Diagnostic {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  file: string;
  line: number;
  column: number;
}

export interface AuditCandidate {
  path: string;
  priority: AuditPriority;
  score: number;
  reasons: string[];
  signals: {
    packageEntrypoint: boolean;
    publicApi: boolean;
    exportedDeclarations: number;
    importedBy: number;
    boundaries: DetectedBoundary["kind"][];
    largeSource: boolean;
    broadUtility: boolean;
    nonProduction: boolean;
    reexportBarrel: boolean;
  };
  suggestedCoverageRule: null | {
    name: string;
    match: [string];
    scope: "module";
    requiredFields: ["owns", "search"];
  };
}

export interface AuditResult {
  schemaVersion: 1;
  repositoryId: string;
  summary: {
    analyzedFiles: number;
    cardedFiles: number;
    filesWithoutModuleCards: number;
    candidates: number;
    high: number;
    medium: number;
    low: number;
    coverageSuggestions: number;
    suppressedCandidates: number;
    staleDispositions: number;
  };
  candidates: AuditCandidate[];
  dispositions: Array<
    | { path: string; reason: string; status: "suppressed"; priority: AuditPriority; score: number }
    | { path: string; reason: string; status: "stale"; staleReason: AuditDispositionStaleReason }
  >;
}

export interface AuditCandidateSelection {
  candidates: AuditCandidate[];
  matched: number;
  truncated: boolean;
}

export interface FileExplanationResult {
  schemaVersion: 1;
  repositoryId: string;
  path: string;
  moduleKey: string | null;
  status: FileExplanationStatus;
  navigationCards: Array<{ id: string; scope: LlmnavScope; path: string }>;
  coverageCards: Array<{ id: string; scope: "file" | "module"; path: string }>;
  candidate: AuditCandidate | null;
  disposition: AuditResult["dispositions"][number] | null;
  reasons: string[];
  recommendation: {
    action: "review-card" | "review-or-disposition" | "keep-or-review-disposition" | "keep-current-coverage" | "no-card-needed" | "check-scan-configuration" | "remove-or-review-disposition";
    message: string;
  };
}

export interface IndexedLocation {
  path: string;
  startLine: number;
  endLine: number;
  symbol: string | null;
  kind: string | null;
  declarationLine: number | null;
  signature: string | null;
  language: Declaration["language"] | null;
  exported: boolean | null;
  visibility: Declaration["visibility"] | null;
  receiver: string | null;
}

export interface IndexedCard extends Omit<LlmnavCard, "unknown"> {
  location: IndexedLocation;
  imports: string[];
  boundaries: DetectedBoundary[];
  hashes: {
    semantic: string;
    structure: string;
    body: string;
  };
}

export interface LlmnavIndex {
  schemaVersion: 1;
  specVersion: string;
  generatedBy: string;
  repositoryId: string;
  contractFingerprints?: ContractFingerprints;
  sourceHash: string;
  cards: IndexedCard[];
}

export interface ContractFingerprint {
  sha256: string;
  count?: number;
}

export interface ContractFingerprints {
  schemaVersion: 1;
  exportedApi: ContractFingerprint;
  configuration: ContractFingerprint;
}

export interface ContractFingerprintChange {
  kind: "exportedApi" | "configuration";
  previous: string | null;
  current: string | null;
}

export interface SearchDocument {
  hash: string;
  phrases: string[];
  terms: Array<[token: string, sparseFieldCounts: number[]]>;
  tokens: string[];
}

export type CompactSearchDocument = [hash: string, phrases: string[]];
export type CompactSearchPosting = [cardIndex: number, sparseFieldCounts: number[]];

export interface LlmnavSearchIndex {
  schemaVersion: 2;
  encoding: "compact-v1";
  tokenizerVersion: number;
  repositoryId: string;
  cardSetHash: string;
  documentCount: number;
  fieldOrder: string[];
  cardIds: string[];
  tokens: string[];
  documents: CompactSearchDocument[];
  postings: CompactSearchPosting[][];
}

export interface SearchIndexStats {
  previousUsable: boolean;
  totalCards: number;
  reusedCards: number;
  indexedCards: number;
  removedCards: number;
  changedIds: string[];
  removedIds: string[];
  tokenCount: number;
}

export interface SearchMetrics {
  queryTokens?: number;
  documentTokenizations?: number;
  postingVisits?: number;
  phraseDocumentsScanned?: number;
  idDocumentsScanned?: number;
  graphEdgesVisited?: number;
  idNormalizations?: number;
  lookupBuilds?: number;
  graphValidations?: number;
}

export interface SearchResult {
  id: string;
  score: number;
  reasons: string[];
  role: string;
  location: IndexedLocation;
  card: IndexedCard;
}

export interface NavigationRef {
  readonly repo: string;
  readonly id: string;
  readonly view: string;
}
export class NavigationRefError extends Error {
  constructor(reason: "invalid" | "unknown" | "stale");
  readonly reason: "invalid" | "unknown" | "stale";
  readonly exitCode: 1 | 2;
}
export type DecisionRef = { receipt: string } & (
  { kind: "failure"; scenario: string; view: string } |
  { kind: "verification" | "reuse" | "handoff" | "exception" | "merge" | "combination" }
);
export type DecisionCheck = DecisionRef & { status: string; digest: string };
export type DecisionOptions = GenerationLockOptions & { repositories?: RepositoryBinding[]; now?: () => number };
export interface DecisionCache {
  clear(): void;
  disable(): void;
  status(): { enabled: boolean; size: number };
}
export interface DecisionCacheScope { principal: string; authority: string; environment: string }
export interface DecisionCacheOptions { decisionCache?: DecisionCache; cacheScope?: DecisionCacheScope }
export function createDecisionCache(options?: { capacity?: number; sampleEvery?: number }): DecisionCache;
export type RevalidationMode = "compare" | "incremental" | "full" | "cached";
export function buildDecisionIndex(root: string, items: DecisionRef[], options?: DecisionOptions): Promise<{
  receipt: string; index: string | null; complete: boolean; checks: DecisionCheck[];
}>;
export function revalidateDecisions(root: string, receipt: string, options?: DecisionOptions & DecisionCacheOptions & { mode?: RevalidationMode; explain?: boolean; readOnly?: boolean }): Promise<{
  schemaVersion: 1; advisory: true; receipt: string; total: number; mode: RevalidationMode; reason: string | null;
  checks: DecisionCheck[]; skipped: DecisionRef[]; changed: string[]; shadowCount: number; missed: string[];
  guidance?: { input: string; decisions: string[]; action: "human-review" | "check-bindings" | "reviewSelection" | "review-contract" | "rerun-tests" | "review-evidence" | "rebuild-index" | "retry-full" | "regenerate" | "review-cache" | "restore-file" }[];
  cache?: { reused: number; replayed: number; sampled: boolean };
  evidence?: { key: string; kind: string; path?: string; repo?: string; decisions: string[] }[];
}>;

export interface RepositoryBinding { repo: string; identity: string; root: string }
export interface CombinationMember { role: "consumer" | "provider"; ref: NavigationRef; files?: string[] }
export type CombinationOptions = GenerationLockOptions & { repositories: RepositoryBinding[] };
export interface CombinationResult {
  schemaVersion: 1; combination: string; verification: string; provenance: "caller-reported";
}
export function captureCombination(root: string, input: { completeInputs: true; members: CombinationMember[] },
  options: CombinationOptions): Promise<{ combination: string; snapshot: VerificationSnapshot }>;
export function recordCombination(root: string, input: { combination: string; verification: string },
  options: CombinationOptions): Promise<{ receipt: string; record: CombinationResult }>;
export function reviewCombination(root: string, receipt: string, options?: CombinationOptions): Promise<{
  schemaVersion: 1; receipt: string; advisory: true;
} & ({ status: "unknown"; applicable: false; members: [] } |
  (CombinationResult & { status: "matches"; applicable: true; members: Omit<CombinationMember, "files">[] }))>;

export type MergeSelection = SelectionEvidence & { hashes: IndexedCard["hashes"] };
export interface BranchLinks {
  plan?: string;
  failure?: { receipt: string; scenario: string };
}
export type BranchReuse = { status: "unknown" } | {
  status: "recorded"; plan: string; decision: ReuseIntent["decision"]; eligibility: NonNullable<ReuseIntent["eligibility"]>;
  reason: string; provider: NavigationRef; current: ReuseCandidate | null;
  failure: null | { status: "unknown" | "stale" } | { status: "warning" | "historical"; receipt: string;
    scenario: string; kind: "functional" | "environment"; verification: string; provenance: "caller-reported" };
};
export interface BranchChoice extends BranchLinks {
  base: string; ref: NavigationRef; provider?: NavigationRef;
  exception?: { receipt: string; relation: ExceptionScope["relation"] } | null;
}
export interface MergeInput { left: string; right: string; ref: NavigationRef }
export type MergeFinding = "possible-duplicate" | "divergent-implementation" | "different-provider" | "divergent-provider" | "exception-conflict" | "plan-conflict";
export type MergeDecision = { decision: "select" | "keep-independent"; reason: string };
export interface MergeEndpoint { ref: NavigationRef; state: "retained" | "changed" | "missing"; changed: string[] }
export interface MergeSide extends MergeEndpoint {
  reuse?: BranchReuse;
  path: string; added: boolean; provider: MergeEndpoint | null; exception: NonNullable<BranchChoice["exception"]> | null;
}
export type MergeReport = { schemaVersion: 1; advisory: true; parents: [string, string]; findings: MergeFinding[] } & (
  { status: "undetermined"; reason: string } |
  { status: "review"; base: string; anchor: NavigationRef; left: MergeSide; right: MergeSide; ref: NavigationRef;
    responsibility: "owns" | "role" | null }
);
export type MergeReceipt<T> = { receipt: string; record: { schemaVersion: 1; selection: MergeSelection } & T };
export function recordMergeBase(root: string, ref: NavigationRef, options?: GenerationLockOptions):
  Promise<MergeReceipt<{ kind: "base"; ids: string[] }>>;
export function recordBranchChoice(root: string, input: BranchChoice, options?: GenerationLockOptions):
  Promise<MergeReceipt<BranchLinks & { kind: "branch"; base: string; provider: MergeSelection | null; exception: NonNullable<BranchChoice["exception"]> | null }>>;
export function reviewMerge(root: string, input: MergeInput, options?: GenerationLockOptions): Promise<MergeReport>;
export function resolveMerge(root: string, input: MergeInput & MergeDecision, options?: GenerationLockOptions):
  Promise<MergeReceipt<MergeDecision & { kind: "resolution"; base: string; parents: [string, string]; findings: MergeFinding[] }>>;

export interface ExceptionScope {
  consumer: NavigationRef;
  provider: NavigationRef;
  relation: "calls" | "policy" | "workflow" | "fallback" | "mirror" | "migration" | "test" | "replaces" | "deprecated-by";
}
export interface ExceptionApproval extends ExceptionScope {
  reviewer: string; reason: string; expiresAt: string; files?: string[];
}
export type ExceptionOptions = GenerationLockOptions & { now?: () => number };
export function approveException(root: string, input: ExceptionApproval, options?: ExceptionOptions): Promise<{
  receipt: string; record: Omit<ExceptionApproval, "files"> & { schemaVersion: 1; approvedAt: string;
    evidence: { consumer: string; provider: string; relation: string; dependencies: { path: string; hash: string }[] } };
}>;
export function reviewException(root: string, input: ExceptionScope & { receipt: string }, options?: ExceptionOptions): Promise<{
  schemaVersion: 1; receipt: string; advisory: true; applicable: boolean;
  status: "applicable" | "scope-mismatch" | "expired" | "revoked" | "unverified" |
    "consumer-changed" | "provider-changed" | "relation-changed" | "dependencies-changed";
  approved: ExceptionScope; current: ExceptionScope; expiresAt: string; reviewer: string; reason: string;
}>;
export function revokeException(root: string, receipt: string, options?: ExceptionOptions): Promise<{ receipt: string; status: "revoked" }>;

export type HandoffStep = { title: string } & (
  { report: string; selection?: never; verification?: never; ref?: never; unverified?: never } |
  { selection: string; ref: NavigationRef; verification: string; report?: never; unverified?: never } |
  { unverified?: true; report?: never; selection?: never; verification?: never }
);
export interface HandoffReceipt {
  receipt: string;
  record: { schemaVersion: 1; repo: string; steps: HandoffStep[] };
}
export function recordHandoff(root: string, steps: HandoffStep[], options?: GenerationLockOptions): Promise<HandoffReceipt>;
export function importHandoff(root: string, file: string, options?: GenerationLockOptions): Promise<HandoffReceipt>;
export function resumeHandoff(root: string, receipt: string, options?: GenerationLockOptions): Promise<{
  schemaVersion: 1; receipt: string; advisory: true;
  steps: Array<{ title: string; status: "complete" | "review" | "pending"; reason: string;
    selectedRef?: NavigationRef; targetRef?: NavigationRef; verification?: string; report?: string; provenance?: "caller-reported";
    selection?: string; ref?: NavigationRef; unverified?: true }>;
}>;

export interface HandoffEvidence {
  scope?: string;
  failure?: FailureProposal;
  merge?: MergeInput;
  combination?: string;
}
export type HandoffSummaryStep = Awaited<ReturnType<typeof resumeHandoff>>["steps"][number] & { position: number };
export interface HandoffActionGroup {
  status: "review" | "pending";
  reason: string;
  action: string;
  items: { receipt: string; position: number; title: string }[];
}
export interface HandoffSummary {
  groups?: HandoffActionGroup[];
  schemaVersion: 1; advisory: true; receipt: string;
  complete: HandoffSummaryStep[];
  review: (HandoffSummaryStep & { action: string })[];
  next: HandoffSummaryStep[];
  guidance: { scope: string; input: string; action: string }[];
  warnings: Awaited<ReturnType<typeof reviewFailure>>["warnings"];
  merge: null | { planUnavailable?: true; ref: NavigationRef; parents: [string, string]; findings: MergeFinding[];
    exceptions: { receipt: string; status: string; consumer: NavigationRef; provider: NavigationRef | null }[] };
  combination: Extract<Awaited<ReturnType<typeof reviewCombination>>, { applicable: true }> | null;
  unavailable: (keyof HandoffEvidence)[];
}
export function summarizeHandoff(root: string, receipt: string, options?: DecisionOptions & { evidence?: HandoffEvidence; groupByReason?: boolean }): Promise<HandoffSummary>;
export function findHandoffSummaries(root: string, ref: NavigationRef, options?: GenerationLockOptions & { groupByReason?: boolean }): Promise<{
  groups?: HandoffActionGroup[]; lookup: RecallResult; summaries: HandoffSummary[];
}>;

export interface FailureProposal { ref: NavigationRef; approach: string; conditions: string }
export interface FailureRecord {
  schemaVersion: 1;
  provenance: "caller-reported";
  scenario: string;
  kind: "functional" | "environment";
  plan: string;
  verification: string;
  selectedRef: NavigationRef;
  targetRef: NavigationRef;
}
export function recordFailure(root: string, input: FailureProposal & Pick<FailureRecord, "plan" | "verification" | "kind">,
  options?: GenerationLockOptions): Promise<{ receipt: string; record: FailureRecord }>;
export function reviewFailure(root: string, input: FailureProposal, options?: GenerationLockOptions): Promise<{
  schemaVersion: 1; advisory: true; retryAllowed: true; status: "warning" | "no-match" | "stale" | "unknown";
  warnings: (FailureRecord & { receipt: string; decision: ReuseIntent["decision"] })[];
}>;

export interface DuplicateLocation {
  id: string | null;
  path: string;
  line: number;
  symbol: string;
  language: "javascript" | "typescript" | "go" | "rust" | "python";
}
export interface DuplicateReview {
  schemaVersion: 1;
  advisory: true;
  repositoryId: string;
  counts: { changed: number; compared: number; existing: number; unavailable: number };
  excluded: { generated: number; testOrExample: number; delegation: number; short: number };
  warnings: Array<{
    target: DuplicateLocation & { id: string };
    change: "added" | "modified";
    matches: DuplicateLocation[];
    total: number;
  }>;
  normalizedWarnings?: DuplicateReview["warnings"];
}
export function reviewDuplicates(root: string, options?: GenerationLockOptions & {
  normalized?: boolean;
  pythonCommand?: string;
}): Promise<DuplicateReview>;

export interface ReuseCandidate {
  ref: NavigationRef;
  path: string;
  role: string;
  owns: string[];
  excludes: string[];
  searchReasons: string[];
  previous: Array<{
    kind: "selection" | "plan" | "reuse";
    receipt: string;
    provider: NavigationRef;
    selection: string;
    sameView: boolean;
    decision?: ReuseIntent["decision"];
    eligibility?: ReuseIntent["eligibility"];
    reason?: string;
  }>;
  morePrevious: boolean;
  graph: ReuseObservation["graph"];
  missing: ("target-card" | "provider-definition" | "target-definition" | "confirmed-call" | "call-resolution" | "plan-reason")[];
}
export function findReuseCandidates(root: string, input: { task: string; targetId: string } & (
  { approach: string; conditions: string } | { approach?: never; conditions?: never }
), options?: GenerationLockOptions & { limit?: number; indexed?: boolean; explain?: boolean; explainEvidence?: boolean }): Promise<{
  schemaVersion: 1;
  advisory: true;
  targetId: string;
  targetRef: NavigationRef | null;
  candidates: ReuseCandidate[];
  historyIncomplete: boolean;
  history?: {
    mode: "scan" | "used" | "missing-index" | "excluded";
    limit: number;
    scanned: number;
    limitReached: boolean;
    skipped: number;
  };
  failureReview: Awaited<ReturnType<typeof reviewFailure>> | null;
  declarations: SourceCandidate[];
}>;

export interface ReuseIntent {
  selection: string;
  targetId: string;
  decision: "reuse" | "extend" | "new";
  reason: string;
  eligibility?: "eligible" | "forbidden" | "unknown";
}
export interface AdapterEvidence {
  language: AnalysisResult["language"] | null;
  precision: "compiler" | "syntax" | "unknown";
  supports: ("definitions" | "references" | "calls")[];
  calls: number;
  uncertainCalls: number;
  references: number;
  gaps: ("syntax-only" | "unsupported-generator" | "diagnostics" | "no-confirmed-call" | "source-coverage" |
    "repository-mismatch" | "provider-definition" | "target-definition" | "low-confidence" | "call-site" | "reference-only")[];
}

export interface ReuseObservation {
  provider: SelectionEvidence | null;
  target: SelectionEvidence | null;
  providerBody: string | null;
  targetBody: string | null;
  graph: {
    evidence?: {
      adapters: Array<AdapterEvidence & { file: string }>;
      gaps: ("graph-unavailable" | "no-analysis" | "no-confirmed-call" | "call-resolution")[];
    };
    providerDefinitions: number; targetDefinitions: number; calls: number; uncertainCalls: number; references: number; imports: number;
    sites: { path: string; line: number; generator: string }[];
  } | null;
}
export type ReuseInput = { ref: NavigationRef } & (
  { plan: string; verification?: string; selection?: never } | { selection: string; plan?: never; verification?: never }
);
export interface ReuseReport {
  schemaVersion: 1;
  advisory: true;
  plan: string | null;
  selection: string;
  decision: ReuseIntent["decision"] | null;
  eligibility: NonNullable<ReuseIntent["eligibility"]>;
  reason: string | null;
  selectedRef: NavigationRef;
  before: ReuseObservation | null;
  after: ReuseObservation;
  test: { id: string | null; status: "missing" | "unknown" | "stale" | "passed" | "failed"; provenance?: "caller-reported" };
  signals: { targetChanged: boolean; providerChanged: boolean; addedCall: boolean; duplicate: boolean } | null;
  status: "historical" | "needs-review" | "provider-unavailable" | "forbidden-call" | "possible-duplicate" |
    "test-failed" | "no-change" | "reuse-supported" | "extension-supported" | "separate-implementation";
}
export function planReuse(root: string, input: ReuseIntent, options?: GenerationLockOptions): Promise<{
  receipt: string; record: Required<ReuseIntent> & { schemaVersion: 1; before: ReuseObservation };
}>;
export function reviewReuse(root: string, input: ReuseInput, options?: GenerationLockOptions & { explainEvidence?: boolean }): Promise<ReuseReport>;
export function recordReuse(root: string, input: ReuseInput, options?: GenerationLockOptions): Promise<{ receipt: string; record: ReuseReport }>;

export interface SelectionEvidence {
  ref: NavigationRef;
  contract: Pick<LlmnavCard, "role" | "scope" | "stability" | "owns" | "excludes" | "invariant" | "effect" | "risk" | "rel">;
  path: string;
  bodyHash: string;
}
export interface SelectionReceipt {
  receipt: string;
  record: SelectionEvidence & { schemaVersion: 1; parentRef: NavigationRef | null; parentReceipt: string | null };
}
export interface SelectionReview {
  previous: {
    ref: NavigationRef;
    receipt: string | null;
    contract: SelectionEvidence["contract"] | null;
    path: string | null;
    bodyHash: string | null;
  };
  status: "review" | "cycle" | "unavailable";
  split: boolean;
  unavailable: { id: string; reason: "missing" | "retired" }[];
  candidates: (SelectionEvidence & {
    predecessors: string[];
    changedFields: (keyof SelectionEvidence["contract"])[] | null;
    moved: boolean | null;
    bodyChanged: boolean | null;
  })[];
}
export type RecallKind = "handoff" | "reuse" | "plan" | "selection";
export interface RecallResult {
  nextCursor?: string | null;
  ref: NavigationRef;
  advisory: true;
  index: "scan" | "used" | "rebuilt";
  incomplete: boolean;
  limitReached: boolean;
  skipped: number;
  scanned: number;
  total: number;
  candidates: Array<{
    kind: RecallKind;
    receipt: string;
    view: string | null;
    sameView: boolean;
    summary: string;
  }>;
}
export function recallRecords(root: string, ref: NavigationRef, options?: GenerationLockOptions & {
  kind?: RecallKind; limit?: number; top?: number; rebuildIndex?: boolean; paged?: boolean; cursor?: string;
}): Promise<RecallResult>;

export function rememberSelection(root: string, ref: NavigationRef, options?: GenerationLockOptions): Promise<SelectionReceipt>;
export function reviewSelection(root: string, previous: NavigationRef | string, options?: GenerationLockOptions): Promise<SelectionReview>;
export function reselectProjectRef(root: string, previous: NavigationRef | string, choice: NavigationRef, options?: GenerationLockOptions): Promise<SelectionReceipt>;

export interface ProjectSearchResult extends SearchResult {
  ref: NavigationRef | null;
}
export function resolveProjectRef(root: string, id: string, options?: GenerationLockOptions): Promise<NavigationRef>;

export interface ProjectSession {
  root: string;
  query(query: string, options?: { top?: number; metrics?: SearchMetrics; signal?: AbortSignalLike }): ProjectSearchResult[];
  resolve(id: string): NavigationRef;
  show(ref: NavigationRef, options?: ShowOptions): ShowResult;
  registrySnapshot(): Registry;
  context(ref: NavigationRef, options?: GenerationLockOptions & { depth?: number; budget?: number; maxEdges?: number }): { id: string; depth: number; budget: number; maxEdges: number; included: string[]; includedEdges: string[]; text: string };
  refresh(options?: GenerationLockOptions): Promise<ProjectSession>;
}

export interface ProjectSessionWithPromptBundle extends ProjectSession {
  promptBundle: PromptPrefixBundle;
  generationHash: string;
  refresh(options?: GenerationLockOptions): Promise<ProjectSessionWithPromptBundle>;
}

export interface RegistryRecord {
  id: string;
  state: "active" | "redirect" | "replaced" | "retired" | string;
  to?: string;
  by?: string[];
}

export interface Registry {
  registryPath: string;
  records: RegistryRecord[];
  byId: Map<string, RegistryRecord>;
}

export interface LlmnavConfig {
  $schema?: string;
  version: 1;
  repositoryId: string;
  sourceRoots: string[];
  includeExtensions: string[];
  excludeDirectories: string[];
  excludeFiles: string[];
  coverageRules: Array<Record<string, unknown>>;
  audit: {
    dispositions: Array<{ path: string; reason: string }>;
  };
  graph: {
    indexFiles: string[];
  };
  lint: {
    maxRoleLength: number;
    maxSearchTerms: number;
    minSearchTerms: number;
    maxInvariants: number;
    maxEffects: number;
    maxRelations: number;
    maxBlockBytes: Record<LlmnavScope, number>;
    maxSemanticRatio: number;
    minimumSourceBytesForRatio: number;
    searchTermSaturation: number;
    minimumCardsForSaturation: number;
    genericSearchTerms: string[];
    vagueRoleWords: string[];
    strictRisks: string[];
    additionalEffects: string[];
    additionalRisks: string[];
    additionalRelations: string[];
    requireCanonicalOrder: boolean;
    requireCanonicalFormatting: boolean;
  };
  generation: {
    cacheDirectory: string;
    moduleDepth: number;
    searchShardSize: number;
    repositoryCatalogStabilities: LlmnavStability[];
    moduleCatalogStabilities: LlmnavStability[];
  };
  evaluation: {
    queryFile: string;
    minimumRecallAt1: number;
    minimumRecallAt5: number;
  };
}

export interface AgentToolDefinition {
  schemaVersion: 9;
  name: "llmnav_verification" | "llmnav_history" | "llmnav_query" | "llmnav_resolve" | "llmnav_show" | "llmnav_context" | "llmnav_check" | "llmnav_explain" | "llmnav_audit" | "llmnav_discover" | "llmnav_reselect" | "llmnav_reuse" | "llmnav_failure" | "llmnav_resume" | "llmnav_exception" | "llmnav_merge" | "llmnav_combination" | "llmnav_revalidate" | "llmnav_reuse_candidates";
  description: string;
  inputSchema: {
    type: "object";
    additionalProperties: false;
    properties: Record<string, unknown>;
    required: string[];
  };
}

export interface AgentOperationResult<T = unknown> {
  schemaVersion: 1;
  operation: "verification" | "history" | "query" | "resolve" | "reselect" | "reuse" | "failure" | "resume" | "exception" | "merge" | "combination" | "revalidate" | "reuse_candidates" | "show" | "context" | "check" | "explain" | "audit" | "discover" | "unknown";
  ok: boolean;
  data: T | null;
  error: { code: string; message: string; data?: unknown } | null;
}

export interface PromptPrefixPartition {
  id: string;
  cacheScope: "package" | "repository" | "module";
  contentType: string;
  contentHash: string;
  estimatedTokens: number;
  cacheBoundaryAfter: true;
  content: string;
}

export interface PromptPrefixBundle {
  schemaVersion: 1;
  repositoryId: string;
  bundleHash: string;
  assembly: {
    basePartitionIds: string[];
    modulePartitionIds: string[];
    volatileContextAfter: true;
  };
  partitions: PromptPrefixPartition[];
}

export interface EditorDiagnosticDocument {
  path: string;
  diagnostics: Array<{
    range: { start: { line: number; character: number }; end: { line: number; character: number } };
    severity: 1 | 2 | 3;
    level: DiagnosticSeverity;
    code: string;
    source: "llmnav";
    message: string;
  }>;
}

export interface EditorDiagnosticReport {
  schemaVersion: 1;
  source: "llmnav";
  coordinateBase: 0;
  counts: { error: number; warning: number; info: number };
  documents: EditorDiagnosticDocument[];
}

export interface ProjectFileRecord {
  absolutePath: string;
  relativePath: string;
  source: string | null;
  contentHash: string;
  bodyHash: string;
  sourceBytes: number;
  semanticBytes: number;
  blocks: LlmnavBlock[];
  imports: string[];
}

export interface ProjectRecord {
  root: string;
  absolutePath: string;
  relativePath: string;
  source: string | null;
  bodyHash: string;
  imports: string[];
  block: LlmnavBlock;
  card: LlmnavCard;
  declaration: Declaration | null;
}

export interface ModuleResolution {
  schemaVersion: 1;
  goModules: Array<{ directory: string; modulePath: string }>;
}

export interface ScannedProject {
  root: string;
  config: LlmnavConfig;
  configPath: string;
  files: string[];
  fileRecords: ProjectFileRecord[];
  records: ProjectRecord[];
  registry: Registry;
  sourceBytes: number;
  semanticBytes: number;
  moduleResolution?: ModuleResolution;
  graphInputs?: GraphInputIndex[];
}

export interface CodeParameter {
  name: string;
  type: string | null;
  typeOrigin: "declared" | "inferred" | "unknown";
  optional: boolean;
  variadic: boolean;
}

export interface CodeMetadata {
  language: "typescript" | "javascript" | "go" | "python" | "rust";
  precision?: "syntax" | "compiler";
  category: "module" | "type" | "function" | "method" | "field" | "parameter" | "variable" | "constant" | "binding";
  owner: string | null;
  status: "available" | "partial";
  type: string | null;
  typeOrigin: "declared" | "inferred" | "unknown";
  signatures: string[];
  parameters: CodeParameter[];
}

export interface GraphDefinition {
  id: string;
  symbol: string;
  path: string;
  line: number | null;
  kind: string | null;
  metadata?: CodeMetadata;
}

export interface GraphReference {
  from: string;
  to: string;
  kind: string;
  path: string | null;
  line: number | null;
  confidence: number;
}

export interface GraphInputIndex {
  file: string;
  contentHash: string | null;
  schemaVersion: 1 | 2 | 3;
  repositoryId: string;
  generator: string | null;
  definitions: GraphDefinition[];
  references: GraphReference[];
}

export interface GraphProvenance {
  type: "source-card" | "local-import" | "generated-index" | string;
  source: string;
  path: string | null;
  line: number | null;
  generator: string | null;
}

export interface GraphNode {
  key: string;
  repositoryId: string;
  semanticId: string;
  role: string | null;
  location: IndexedLocation | null;
  external: boolean;
  unresolved: boolean;
  definitions: Array<{
    symbol: string;
    path: string;
    line: number | null;
    kind: string | null;
    metadata?: CodeMetadata;
    provenance: Omit<GraphProvenance, "path" | "line">;
  }>;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: string;
  confidence: number;
  provenance: GraphProvenance;
}

export interface RepositoryGraph {
  schemaVersion: 1;
  repositoryId: string;
  sourceHash: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: { nodeCount: number; edgeCount: number; unresolvedNodeCount: number; importedIndexCount: number };
}

export interface GraphStatePartition {
  key: string;
  inputHash: string;
  outputHash: string;
  nodes: Array<Omit<GraphNode, "unresolved">>;
  edges: GraphEdge[];
}

export interface RepositoryGraphState {
  schemaVersion: 1;
  repositoryId: string;
  resolutionHash: string;
  partitions: GraphStatePartition[];
}

export interface IncrementalGraphStats {
  totalPartitions: number;
  reusedPartitions: number;
  rebuiltPartitions: number;
  removedPartitions: number;
}

export interface SerializedFileStateRecord {
  path: string;
  contentHash: string;
  sourceBytes: number;
  semanticBytes: number;
  imports: string[];
  blocks: LlmnavBlock[];
  declarations: Array<Declaration | null>;
}

export interface LlmnavFileState {
  schemaVersion: number;
  indexerVersion: number;
  files: SerializedFileStateRecord[];
}

export interface IncrementalFileStats {
  totalFiles: number;
  parsedFiles: number;
  reusedFiles: number;
  reusedFilesByStat: number;
  reusedFilesByHash: number;
  deletedFiles: number;
  bytesRead: number;
  cardsParsed: number;
  cardsReused: number;
}

export interface ChangedCardRecord {
  id: string;
  change: "added" | "modified" | "removed";
  dimensions: Array<"semantic" | "structure" | "body">;
  previous: Record<string, unknown> | null;
  current: Record<string, unknown> | null;
}

export interface AffectedCatalogRecord {
  file: string;
  kind: "repository" | "module" | "agent-context" | "prompt-prefix";
  id: string;
}

export interface AffectedBoundaryRecord {
  id: string;
  change: ChangedCardRecord["change"];
  dimensions: ChangedCardRecord["dimensions"];
  modules: string[];
  boundaries: DetectedBoundary[];
  relatedIds: string[];
  dependentIds: string[];
}

export interface TransactionResult {
  committed: boolean;
  skipped: boolean;
  recovered: boolean;
  recoveryAction: string;
  transactionId?: string;
  replacedExisting?: boolean;
}

/**
 * Structural subset of the platform AbortSignal so declarations do not require @types/node.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: "abort", listener: () => void): void;
  removeEventListener?(type: "abort", listener: () => void): void;
}

/** Optional host scheduling hooks; omitted methods use the platform scheduler. */
export interface Scheduler {
  now?(): number;
  setTimeout?(callback: () => void, milliseconds: number): unknown;
  clearTimeout?(timer: unknown): void;
}

export interface ReadOptions {
  signal?: AbortSignalLike;
  readPolicy?: ReadPolicy;
  io?: {
    readFile?(path: string, encoding: "utf8", options?: { signal: AbortSignalLike }): Promise<string>;
    readBytes?(path: string, options?: { signal: AbortSignalLike }): Promise<Uint8Array>;
  };
}

export interface ReadPolicy {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?(): number;
  retryWhen?(error: unknown): boolean;
  scheduler?: Scheduler;
}

/** Idempotent reads only; defaults to a 15-second total deadline and zero retries. */
export function runRead<T>(label: string, read: (options: { signal: AbortSignalLike }) => T | Promise<T>, options?: ReadPolicy & { signal?: AbortSignalLike }): Promise<T>;

export const ABORT_ERROR_NAME: string;
export function createAbortError(signal?: AbortSignalLike): Error;
export function throwIfAborted(signal?: AbortSignalLike): void;

/** One link in a wrapped failure's cause chain. */
export interface ErrorCauseLink {
  name: string | null;
  code: string | null;
  message: string;
  errors?: ErrorCauseLink[][];
}

/** Machine-readable failure details carried by MCP and agent envelopes. */
export interface ErrorPayload {
  code: string | null;
  retryable: boolean;
  cause: ErrorCauseLink[];
  errors?: ErrorCauseLink[][];
}

export const ERROR_CODES: {
  readonly ioRead: string;
  readonly ioWrite: string;
  readonly timeout: string;
};
export const DEFAULT_REQUEST_TIMEOUT_MS: number;

export class LlmnavError extends Error {
  constructor(message: string, options?: {
    code?: string | null;
    operation?: string | null;
    retryable?: boolean;
    cause?: unknown;
  });
  name: "LlmnavError";
  code: string | null;
  operation: string | null;
  retryable: boolean;
}

export function isAbortError(error: unknown): boolean;
export function errorCode(error: unknown): string | null;
export function isRetryableError(error: unknown): boolean;
export function createIoError(operation: string, target: string, cause: unknown): Error;
export function causeChain(error: unknown): ErrorCauseLink[];
export function toErrorPayload(error: unknown): ErrorPayload;
export function withDeadline<T>(
  operation: string,
  timeoutMs: number,
  promise: Promise<T>,
  options?: { signal?: AbortSignalLike; scheduler?: Scheduler },
): Promise<T>;

export interface Runtime {
  now(): number;
  pid: number;
  randomHex(bytes: number): string;
  sleep(milliseconds: number): Promise<void>;
  env(): Record<string, string | undefined>;
  isProcessAlive(pid: number): boolean;
}

export interface GenerationLock {
  root: string;
  lockPath: string;
  ownerId: string;
  runtime: Runtime;
}

export interface GenerationLockOptions extends ReadOptions {
  timeoutMs?: number;
  pollMs?: number;
  delays?: number[];
  ownerId?: string;
  runtime?: Runtime;
  signal?: AbortSignalLike;
  scheduler?: Scheduler;
}

export const DEFAULT_RUNTIME: Runtime;

export function createRuntime(overrides?: Partial<Runtime>): Runtime;

export class TransactionAbortError extends Error {
  name: "TransactionAbortError";
  code: "LLMNAV_ABORTED";
  phase: string;
  exitCode: number;
}

export interface GenerationResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  changedFiles: string[];
  changedCards: ChangedCardRecord[];
  affectedBoundaries: AffectedBoundaryRecord[];
  affectedCatalogs: AffectedCatalogRecord[];
  project: ScannedProject;
  counts: { error: number; warning: number; info: number };
  artifacts?: Map<string, string>;
  index?: LlmnavIndex;
  searchIndex?: LlmnavSearchIndex;
  graph?: RepositoryGraph;
  incremental: {
    enabled: boolean;
    files: IncrementalFileStats;
    cards: SearchIndexStats | null;
    graph: IncrementalGraphStats | null;
    statHintsPersisted?: boolean;
    statHintsError?: string | null;
  };
  transaction: TransactionResult;
}

export interface MigrationFormatRecord {
  id: string;
  path: string;
  status: "current" | "missing" | "incompatible";
  expected: string;
  detail: string | null;
}

export interface MigrationResult {
  schemaVersion: 1;
  ok: boolean;
  mode: "check" | "write";
  required: boolean;
  applied: boolean;
  changedFiles: string[];
  formats: MigrationFormatRecord[];
  previousFormats?: MigrationFormatRecord[];
  clientWarnings?: string[];
  diagnostics: Diagnostic[];
  transaction: TransactionResult;
}

export interface EvaluationResult {
  ok: boolean;
  status: "invalid" | "unmeasured" | "insufficient" | "passed" | "failed";
  minimumCases: number;
  errors: string[];
  cases: Array<{
    query: string;
    expected: string[];
    expectNoResults: boolean;
    actual: string[];
    rank: number | null;
    passAt1: boolean;
    passAt5: boolean;
    diagnostic?: {
      reason: "unexpected-result" | "unknown-expected-id" | "rank-displaced" | "excluded-scope-miss" |
        "alias-target-mismatch" | "no-alias-match" | "expected-not-found";
      aliasTargets: string[];
      rank?: number;
    };
  }>;
  metrics: {
    total: number;
    positiveTotal: number;
    negativeTotal: number;
    negativePassed: number;
    recallAt1: number;
    recallAt5: number;
    meanReciprocalRank: number;
  };
  thresholds?: LlmnavConfig["evaluation"];
}

export const AGENT_PROTOCOL: string;
export const AUDIT_PRIORITIES: readonly AuditPriority[];
export const AUDIT_SCHEMA_VERSION: 1;
export const FILE_EXPLANATION_SCHEMA_VERSION: 1;
export const AGENT_OPERATION_SCHEMA_VERSION: 1;
export const AGENT_TOOL_SCHEMA_VERSION: 9;
export const BOUNDARY_KINDS: readonly DetectedBoundary["kind"][];
export const GRAPH_INPUT_SCHEMA_VERSION: 2;
export const MIGRATION_REPORT_SCHEMA_VERSION: 1;
export const EDITOR_DIAGNOSTIC_SCHEMA_VERSION: 1;
export const EDITOR_INTEGRATION_SCHEMA_VERSION: 1;
export const GRAPH_SCHEMA_VERSION: 1;
export const GRAPH_STATE_SCHEMA_VERSION: 1;
export const PROMPT_BUNDLE_SCHEMA_VERSION: 1;
export const SARIF_SCHEMA: string;
export const SARIF_VERSION: "2.1.0";
export const SEARCH_SHARD_ENCODING: "card-range-v1";
export const SEARCH_SHARD_SCHEMA_VERSION: 1;
export const CONTRACT_FINGERPRINT_SCHEMA_VERSION: 1;
export const FILE_STATE_SCHEMA_VERSION: number;
export const SOURCE_INDEXER_VERSION: number;
export const SEARCH_INDEX_ENCODING: "compact-v1";
export const SEARCH_INDEX_SCHEMA_VERSION: 2;
export const SEARCH_FIELD_ORDER: readonly string[];
export const SEARCH_FIELD_WEIGHTS: Readonly<Record<string, number>>;
export const TOKENIZER_VERSION: number;
export const TRANSACTION_SCHEMA_VERSION: number;
export const TRANSACTION_ABORT_EXIT_CODE: number;

export function installAgentInstructions(root: string, adapters?: string[]): Promise<string[]>;
export function diagnosticsToEditor(diagnostics: Diagnostic[]): EditorDiagnosticReport;
export function renderEditorDiagnostics(diagnostics: Diagnostic[]): string;
export function getEditorIntegration(name: "vscode"): { schemaVersion: 1; editor: "vscode"; target: ".vscode/tasks.json"; config: Record<string, unknown> };
export function getAgentToolDefinitions(options?: { reuseCandidates?: boolean }): AgentToolDefinition[];
export function executeAgentOperation(root: string, name: string, input?: Record<string, unknown>, options?: GenerationLockOptions & DecisionCacheOptions & { reuseCandidates?: boolean; explain?: boolean; session?: ProjectSession; repositories?: RepositoryBinding[] }): Promise<AgentOperationResult>;
export function buildPromptPrefixBundle(input: { repositoryId: string; toolDefinitions: AgentToolDefinition[]; agentProtocol: string; repositoryCore: string; modules?: Array<{ id: string; content: string }> }): PromptPrefixBundle;
export function isCompatiblePromptPrefixBundle(bundle: unknown, repositoryId?: string): bundle is PromptPrefixBundle;
export function loadPromptPrefixBundle(root: string): Promise<PromptPrefixBundle>;
export function renderPromptPrefixBundle(bundle: PromptPrefixBundle): string;
export function detectBoundaries(record: ProjectRecord): DetectedBoundary[];
export function normalizeGraphInput(value: unknown, file?: string, contentHash?: string | null): GraphInputIndex;
export function loadGraphInputs(root: string, config: LlmnavConfig, options?: ReadOptions): Promise<{ indexes: GraphInputIndex[]; diagnostics: Diagnostic[] }>;
export function buildRepositoryGraph(project: ScannedProject, index: LlmnavIndex): RepositoryGraph;
export function buildRepositoryGraphIncremental(project: ScannedProject, index: LlmnavIndex, previousState?: RepositoryGraphState | null): {
  graph: RepositoryGraph;
  state: RepositoryGraphState;
  stats: IncrementalGraphStats;
};
export function compatibleGraphState(state: unknown, repositoryId?: string): state is RepositoryGraphState;
export function isCompatibleRepositoryGraph(graph: unknown, repositoryId?: string): graph is RepositoryGraph;
export function renderRepositoryGraph(graph: RepositoryGraph): string;
export function renderGraphState(state: RepositoryGraphState): string;
export function renderGraphNode(node: GraphNode): string;
export function resolveGraphNode(graph: RepositoryGraph | null | undefined, id: string, localRepositoryId?: string): {
  state: "resolved" | "ambiguous" | "missing";
  id: string;
  candidates: string[];
  node: GraphNode | null;
};
export function diagnosticsToSarif(diagnostics: Diagnostic[]): Record<string, unknown>;
export function buildSearchShards(index: LlmnavIndex, searchIndex: LlmnavSearchIndex, shardSize: number): {
  manifest: null | {
    schemaVersion: 1;
    encoding: "card-range-v1";
    repositoryId: string;
    sourceCardSetHash: string;
    shardSize: number;
    shardCount: number;
    shards: Array<{ file: string; firstId: string; lastId: string; cardCount: number; cardSetHash: string; sha256: string }>;
  };
  shards: Map<string, string>;
};
export function buildContractFingerprints(project: ScannedProject, cards: IndexedCard[]): ContractFingerprints;
export function compareContractFingerprints(previous: ContractFingerprints | null | undefined, current: ContractFingerprints | null | undefined): ContractFingerprintChange[];
export function compareCardIndexes(previousIndex: LlmnavIndex | null, currentIndex: LlmnavIndex): ChangedCardRecord[];
export function describeAffectedBoundaries(changedCards: ChangedCardRecord[], config: LlmnavConfig, previousIndex: LlmnavIndex | null, currentIndex: LlmnavIndex): AffectedBoundaryRecord[];
export function describeAffectedCatalogs(changedFiles: string[], cacheDirectory: string, config: LlmnavConfig, previousIndex: LlmnavIndex | null, currentIndex: LlmnavIndex): AffectedCatalogRecord[];
export function loadConfig(root: string, options?: ReadOptions): Promise<{ config: LlmnavConfig; configPath: string }>;
export function validateConfig(config: LlmnavConfig, configPath?: string): void;
export function auditProject(root: string, options?: ReadOptions & { ioConcurrency?: number }): Promise<AuditResult>;
export function auditHasFindings(result: AuditResult, minimumPriority?: AuditPriority | "none"): boolean;
export function selectAuditCandidates(result: AuditResult, minimumPriority?: AuditPriority, top?: number): AuditCandidateSelection;
export function explainProjectFile(root: string, file: string, options?: ReadOptions & { ioConcurrency?: number }): Promise<FileExplanationResult>;
export function findAttachedDeclaration(source: string, block: LlmnavBlock, filePath: string): Declaration | null;
export function extractImports(source: string, filePath: string): string[];
export function doctorProject(root: string, options?: { ioConcurrency?: number }): Promise<{ ok: boolean; checks: Array<{ name: string; ok: boolean; message: string }> }>;
export function migrateProject(root: string, options?: { write?: boolean; failpoint?: string; renameOptions?: Record<string, unknown>; lockOptions?: GenerationLockOptions; runtime?: Runtime; signal?: AbortSignalLike; onTransactionPhase?: (phase: string) => void | Promise<void> }): Promise<MigrationResult>;
export function evaluateProject(root: string, options?: { top?: number; file?: string; minimumCases?: number; diagnose?: boolean }): Promise<EvaluationResult>;
export function collectSourceFiles(root: string, config: LlmnavConfig, requestedPaths?: string[], options?: ReadOptions & { ioConcurrency?: number }): Promise<string[]>;
export function findProjectRoot(start?: string): Promise<string>;
export function formatProject(root: string, options?: { check?: boolean; paths?: string[]; lockOptions?: GenerationLockOptions }): Promise<{ ok: boolean; changedFiles: string[]; errors: Array<{ file: string; line: number; message: string }> }>;
export function buildArtifacts(project: ScannedProject, order: string[], options?: { previousSearchIndex?: LlmnavSearchIndex | null; previousGraphState?: RepositoryGraphState | null; fileState?: LlmnavFileState }): Map<string, string>;
/** Generated card imports are independent of the supplied project records. */
export function buildArtifactSet(project: ScannedProject, order: string[], options?: { previousSearchIndex?: LlmnavSearchIndex | null; previousGraphState?: RepositoryGraphState | null; fileState?: LlmnavFileState }): { artifacts: Map<string, string>; index: LlmnavIndex; searchIndex: LlmnavSearchIndex; searchStats: SearchIndexStats; fileState: LlmnavFileState; graph: RepositoryGraph; graphState: RepositoryGraphState; graphStats: IncrementalGraphStats; promptBundle: PromptPrefixBundle; moduleManifest: Array<{ id: string; file: string; cards: number }> };
export function generateProject(root: string, options?: ReadOptions & { check?: boolean; incremental?: boolean; useStatHints?: boolean; paths?: string[]; ioConcurrency?: number; failpoint?: string; renameOptions?: Record<string, unknown>; lockOptions?: GenerationLockOptions; runtime?: Runtime; signal?: AbortSignalLike; onTransactionPhase?: (phase: string) => void | Promise<void> }): Promise<GenerationResult>;
export function renderCompactCard(card: IndexedCard): string;
export function renderSemanticCard(card: IndexedCard): string;
export function scanProjectIncremental(root: string, options?: ReadOptions & { paths?: string[]; useStatHints?: boolean; previousState?: LlmnavFileState; ioConcurrency?: number }): Promise<{ project: ScannedProject; fileState: LlmnavFileState; stats: IncrementalFileStats; statHints: unknown; hintsPath: string }>;
export function buildFileStateFromProject(project: ScannedProject): LlmnavFileState;
export function renderFileState(fileState: LlmnavFileState): string;
export function usableFileState(value: unknown): value is LlmnavFileState;
export function initializeProject(root: string, options?: { force?: boolean; packageScripts?: boolean; agents?: string[] }): Promise<{ ok: boolean; changed: string[]; generated: GenerationResult }>;
/** Returned phrase and posting arrays are independent of the previous index. */
export function buildInvertedIndex(index: LlmnavIndex, previous?: LlmnavSearchIndex | null): { searchIndex: LlmnavSearchIndex; stats: SearchIndexStats };
export function buildSearchDocument(card: IndexedCard, hash?: string): SearchDocument;
export function isCompatibleSearchIndex(searchIndex: unknown, repositoryId?: string): searchIndex is LlmnavSearchIndex;
export function renderSearchIndex(searchIndex: LlmnavSearchIndex): string;
export function searchCardSetHash(cards: IndexedCard[]): string;
export function searchDocumentHash(card: IndexedCard): string;
export function verifySearchIndex(index: LlmnavIndex, searchIndex: LlmnavSearchIndex): boolean;
export function canonicalizeSource(source: string, filePath?: string): { source: string; changed: boolean; blocks: LlmnavBlock[]; errors: Array<{ line: number; message: string }> };
export function cardToCanonicalObject(card: LlmnavCard): Record<string, string | string[]>;
export function formatLlmnavBlock(block: LlmnavBlock): string;
export function parseLlmnavBlocks(source: string, filePath?: string): LlmnavBlock[];
export function scanProject(root: string, options?: ReadOptions & { paths?: string[]; ioConcurrency?: number; registry?: Registry }): Promise<ScannedProject>;
export function ensureActiveIds(root: string, registry: Registry, ids: string[], options?: { lockOwnerId?: string; lockOptions?: GenerationLockOptions }): Promise<{ records: RegistryRecord[]; changed: boolean }>;
export function mergeActiveIds(registry: Registry, ids: string[]): { records: RegistryRecord[]; changed: boolean };
export function renderRegistryRecords(records: RegistryRecord[]): string;
export function loadRegistry(root: string, options?: ReadOptions): Promise<Registry>;
export function resolveRegistryId(registry: Registry, id: string): { id: string; state: string; [key: string]: unknown };
export function buildContext(root: string, ref: NavigationRef, options?: GenerationLockOptions & { depth?: number; budget?: number; maxEdges?: number }): Promise<{ id: string; depth: number; budget: number; maxEdges: number; included: string[]; includedEdges: string[]; text: string }>;
export function createProjectSession(root: string, options: GenerationLockOptions & { phraseCandidates?: boolean; withPromptBundle: true }): Promise<ProjectSessionWithPromptBundle>;
export function createProjectSession(root: string, options?: GenerationLockOptions & { phraseCandidates?: boolean; withPromptBundle?: false }): Promise<ProjectSession>;
export function loadSearchData(root: string, options?: GenerationLockOptions): Promise<{ index: LlmnavIndex; searchIndex: LlmnavSearchIndex; lexicon: { version?: number; aliases: Record<string, string | string[]> }; graph: RepositoryGraph | null }>;
export function queryIndex(index: LlmnavIndex, query: string, options?: { signal?: AbortSignalLike; top?: number; lexicon?: { aliases: Record<string, string | string[]> }; invertedIndex?: LlmnavSearchIndex; metrics?: SearchMetrics; graph?: RepositoryGraph | null }): SearchResult[];
/** Borrows index cards and locations; metrics is an intentional output object. */
export function queryPreparedIndex(index: LlmnavIndex, searchIndex: LlmnavSearchIndex, query: string, options?: { top?: number; lexicon?: { aliases: Record<string, string | string[]> }; metrics?: SearchMetrics; graph?: RepositoryGraph | null; signal?: AbortSignalLike }): SearchResult[];
export function queryIndexLegacy(index: LlmnavIndex, query: string, options?: { top?: number; lexicon?: { aliases: Record<string, string | string[]> } }): SearchResult[];
export function queryProject(root: string, query: string, options?: GenerationLockOptions & { top?: number }): Promise<ProjectSearchResult[]>;
export interface ShowOptions extends GenerationLockOptions {
  /** History is queried separately through getFileHistory, preserving synchronous session show. */
  metadata?: boolean;
  members?: boolean;
  top?: number;
  offset?: number;
  metadataBudget?: number;
}
export interface CodeMetadataPage {
  status: "available" | "unavailable";
  scope: "definition" | "members";
  byteBudget: number;
  total: number;
  offset: number;
  items: Array<{ id: string; symbol: string; path: string; line: number | null; kind: string | null; metadata: CodeMetadata; provenance: Omit<GraphProvenance, "path" | "line"> } | { id: string; detailOmitted: true }>;
  nextOffset: number | null;
  truncated: boolean;
  requiredBytes?: number;
}
export interface ShowResult {
  card: IndexedCard | null;
  node: GraphNode | null;
  resolvedFrom: unknown;
  metadata?: CodeMetadataPage;
}
export function showProjectCard(root: string, ref: NavigationRef, options?: ShowOptions): Promise<ShowResult>;
export function tokenize(value: string): string[];
export function normalizeSearchText(value: string): string;
export function commitGeneratedCache(root: string, cacheDirectory: string, artifacts: Map<string, string>, options?: Record<string, unknown>): Promise<TransactionResult>;
export function recoverGenerationTransaction(root: string, options?: { cacheDirectory?: string; renameOptions?: Record<string, unknown>; lockOptions?: Record<string, unknown> }): Promise<{ recovered: boolean; action: string }>;
export function acquireGenerationLock(root: string, options?: GenerationLockOptions): Promise<GenerationLock>;
export function releaseGenerationLock(lock: GenerationLock): Promise<void>;
export function withGenerationLock<T>(root: string, callback: (lock: GenerationLock) => T | Promise<T>, options?: GenerationLockOptions): Promise<T>;
export function renameWithRetry(source: string, destination: string, options?: Record<string, unknown>): Promise<void>;
export function removeWithRetry(target: string, options?: Record<string, unknown>): Promise<void>;
export function countDiagnostics(diagnostics: Diagnostic[]): { error: number; warning: number; info: number };
export function diagnostic(severity: DiagnosticSeverity, code: string, message: string, file: string, line?: number, column?: number): Diagnostic;
export function validateProject(project: ScannedProject): Diagnostic[];

export * from "./spec.js";

export interface SourceCandidate {
  source: "file" | "declaration" | "compiler";
  precision?: "syntax";
  analyzer?: string;
  id?: string;
  compiler?: string;
  path: string;
  line: number;
  cardIds: string[];
  score: number;
  reasons: string[];
  symbol?: string;
  signature?: string;
  kind?: string;
  language?: string;
  sourceExcerpt?: { scope: "declaration" | "window"; startLine: number; endLine: number; text: string; truncated: boolean };
}

/** Read live source paths and heuristic declarations without requiring generated indexes. */
export function discoverProject(root: string, query: string, options?: ReadOptions & { paths?: string[]; ioConcurrency?: number; top?: number; precise?: boolean; includeSource?: boolean; sourceBudget?: number }): Promise<{
  schemaVersion: 1;
  repositoryId: string;
  results: SourceCandidate[];
  matched: number;
  truncated: boolean;
}>;

export interface CompilerGraphInput {
  schemaVersion: 2 | 3;
  repositoryId: string;
  generator: string;
  sourceHashes: Record<string, string>;
  definitions: Array<{ id: string; symbol: string; path: string; line: number; kind: string; metadata?: CodeMetadata }>;
  references: Array<{ from: string; to: string; kind: string; path: string; line: number; confidence: number }>;
}
export interface AnalysisResult {
  evidence?: AdapterEvidence;
  schemaVersion: 1;
  language: "typescript" | "javascript" | "go" | "python" | "rust";
  precision?: "syntax" | "compiler";
  limitations?: string[];
  compiler: { name: string; version: string };
  diagnostics: Array<unknown>;
  counts: { definitions: number; references: number; cardBindings: number };
  graph: CompilerGraphInput;
}
export function analyzeProject(root: string, options: ReadOptions & { language: AnalysisResult["language"]; explainEvidence?: boolean; project?: string; typescriptPath?: string; allowErrors?: boolean; metadata?: boolean; timeoutMs?: number; goCommand?: string; pythonCommand?: string }): Promise<AnalysisResult>;
export function writeAnalysis(root: string, relativeOutput: string, result: AnalysisResult, options?: ReadOptions): Promise<string>;

export interface FileHistory {
  schemaVersion: 1;
  scope: "file";
  path: string;
  status: "available" | "unknown";
  head: string | null;
  lastChange: { commit: string; committedAt: string; scope: "file" } | null;
  reason?: "not-a-git-repository";
  historyComplete?: boolean;
  consistency?: "best-effort";
  symbolHistory?: "unknown";
  dirty?: { staged: boolean; unstaged: boolean; untracked: boolean };
  indexHash?: string | null;
  worktreeHash?: string | null;
}
export function getFileHistory(root: string, file: string, options?: ReadOptions & { gitCommand?: string; timeoutMs?: number }): Promise<FileHistory>;

export interface VerificationSnapshot {
  schemaVersion: 1;
  capturedAt: string;
  scope: "explicit-files";
  completeInputs: boolean;
  sourceHashes: Record<string, string>;
  environment: Record<string, string>;
  context: Record<string, string>;
}
export interface VerificationReceipt {
  schemaVersion: 1;
  provenance: "caller-reported";
  snapshot: VerificationSnapshot;
  command: string[];
  outcome: "passed" | "failed" | "unknown";
  startedAt: string;
  finishedAt: string;
  evidence: Array<{ path: string; sha256: string }>;
  recordingSourceMatch: "matches" | "stale";
}
export interface VerificationStatus {
  schemaVersion: 1;
  id: string;
  status: "available" | "unknown";
  applicability: "matches" | "stale" | "unknown";
  outcome?: VerificationReceipt["outcome"];
  provenance?: "caller-reported";
  scope?: "explicit-files";
  startedAt?: string;
  finishedAt?: string;
  sourceCount?: number;
  sourceMatch?: "matches" | "stale";
  environmentMatch?: "matches" | "stale" | "unknown";
  evidenceMatch?: "matches" | "stale" | "unknown";
  receipt?: VerificationReceipt;
  detailsOmitted?: boolean;
  requiredBytes?: number;
  reason?: "receipt-not-found";
}
export function captureVerificationSnapshot(root: string, paths: string[], options?: ReadOptions & { now?: () => number; context?: Record<string, string>; completeInputs?: boolean }): Promise<VerificationSnapshot>;
export function recordVerification(root: string, input: { snapshot: VerificationSnapshot; command: string[]; outcome: VerificationReceipt["outcome"]; evidence?: string[] }, options?: ReadOptions & { now?: () => number }): Promise<{ id: string; path: string; receipt: VerificationReceipt }>;
export function getVerification(root: string, id: string, options?: ReadOptions & { context?: Record<string, string>; details?: boolean; metadataBudget?: number }): Promise<VerificationStatus>;
