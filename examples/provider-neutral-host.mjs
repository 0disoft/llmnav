/* llmnav/1 module
id=llmnav.agent.provider-neutral-host
role=Demonstrate a provider-neutral host that binds one trusted repository root to reusable LLMNav tools and prompt partitions.
owns=host-side root binding|project session lifecycle|prompt partition selection
excludes=model provider client|authentication|model-selected repository roots
search=provider neutral host|tool call adapter|project session example
invariant=The host supplies the repository root; model-generated tool input cannot replace it.
rel=workflow>llmnav.agent.protocol
stability=contract
*/

import {
  executeAgentOperation,
  createProjectSession,
  getAgentToolDefinitions,
} from "llmnav";

export async function createLlmnavHost(root, { repositories, decisionCache, cacheScope, reuseCandidates = false } = {}) {
  const toolDefinitions = getAgentToolDefinitions({ reuseCandidates });
  if (!toolDefinitions.some(tool => tool.name === "llmnav_resolve") ||
    !["llmnav_show", "llmnav_context"].every(name =>
      toolDefinitions.some(tool => tool.name === name && tool.inputSchema?.required?.includes("ref"))) ||
    !toolDefinitions.every(tool => tool.schemaVersion === 9)) {
    throw new Error("This host requires LLMNav tool schema 9. Upgrade the host and package together.");
  }
  let session = await createProjectSession(root, { withPromptBundle: true });
  let bundle = session.promptBundle;
  let refreshSequence = 0;
  let publishedRefresh = 0;
  const host = {
    toolDefinitions,
    basePromptPartitions: selectPromptPartitions(bundle),
    generationHash: session.generationHash,
    selectPromptPartitions(moduleIds = []) {
      return selectPromptPartitions(bundle, moduleIds);
    },
    execute(call) {
      return executeAgentOperation(root, call.name, call.input ?? {}, { session, repositories, decisionCache, cacheScope, reuseCandidates });
    },
    async refresh() {
      const sequence = ++refreshSequence;
      const nextSession = await createProjectSession(root, { withPromptBundle: true });
      const nextBundle = nextSession.promptBundle;
      const nextBase = selectPromptPartitions(nextBundle);
      if (sequence < publishedRefresh) return host;
      session = nextSession;
      bundle = nextBundle;
      host.basePromptPartitions = nextBase;
      host.generationHash = nextSession.generationHash;
      publishedRefresh = sequence;
      return host;
    },
  };
  return host;
}

export function selectPromptPartitions(bundle, moduleIds = []) {
  const requested = new Set(moduleIds.map((id) => id.startsWith("module:") ? id : `module:${id}`));
  const available = new Set(bundle.assembly.modulePartitionIds);
  const missing = [...requested].filter((id) => !available.has(id)).sort();
  if (missing.length > 0) throw new Error(`Unknown prompt module partition(s): ${missing.join(", ")}.`);
  return bundle.partitions.filter((partition) =>
    bundle.assembly.basePartitionIds.includes(partition.id) || requested.has(partition.id),
  );
}
