import type {
  AgentOperationResult,
  AgentToolDefinition,
  DecisionCacheOptions,
  RepositoryBinding,
  PromptPrefixBundle,
  PromptPrefixPartition,
} from "llmnav";

export interface LlmnavHost {
  toolDefinitions: AgentToolDefinition[];
  basePromptPartitions: PromptPrefixPartition[];
  generationHash: string;
  selectPromptPartitions(moduleIds?: string[]): PromptPrefixPartition[];
  execute(call: { name: string; input?: Record<string, unknown> }): Promise<AgentOperationResult>;
  refresh(): Promise<LlmnavHost>;
}

export function createLlmnavHost(root: string, options?: DecisionCacheOptions & { repositories?: RepositoryBinding[]; reuseCandidates?: boolean }): Promise<LlmnavHost>;
export function selectPromptPartitions(bundle: PromptPrefixBundle, moduleIds?: string[]): PromptPrefixPartition[];
