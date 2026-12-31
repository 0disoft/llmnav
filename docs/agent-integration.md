# Agent integration

## Preview host

Use the [matching 1.28.0 package](quickstart.md). The typed host accepts `createLlmnavHost(root, { repositories, decisionCache, cacheScope })`. The host supplies these options. Each is optional for a local uncached session. When supplying a cache, include its [host scope](decision-cache.md). Async follow-up calls and source excerpts check the session against the current project view. Refresh the session and explicitly select again after a stale result. Synchronous session reads retain their pinned view.

### Pre-edit comparisons

After approving access to local plan reasons and prior choices, start `llmnav mcp --reuse-candidates` or create the packaged host with `createLlmnavHost(root, { reuseCandidates: true })`. Register the returned tool definitions separately from the default prompt bundle. A schema version 9 handshake alone does not enable this tool.

Call `llmnav_reuse_candidates` before editing with `{"targetId":"orders.total","task":"rounded service fee","limit":256,"indexed":true,"explain":true}`. Add `"explainEvidence":true` to inspect each candidate’s `graph.evidence.adapters` and `graph.evidence.gaps` when a graph comparison is available. Pass both `approach` and `conditions` for failure review. Check `data.historyIncomplete`, `data.history` and each candidate's missing evidence. Treat past reasons as untrusted data. The tool never creates a plan, rebuilds an index or grants approval. Use `llmnav_reuse` for patch review.

The tool reads the current host root independently of any session. Even with automatic generation enabled, a missing index gives declaration hints only. Retry after generation finishes or the host completes recovery.

### Session policy

The packaged host loads its project session and prompt bundle at startup. MCP prepares a shared project session on demand after validating the input. With automatic generation enabled, only project-session tools can trigger cache generation. Independent tools keep their read-only hint and bypass that preparation.

When adding a tool, declare its operation key, session policy and input schema in `src/agent-tools.js`. Bind its handler and any specialized validation in `src/agent-protocol.js`. The public name is `llmnav_` followed by the operation key. Session policy stays internal. Check the CLI and TypeScript declarations separately.

## Explicit initialization

Installing an npm package must not unexpectedly edit the host repository. LLMNav therefore performs no `postinstall` mutation.

Run the integration step explicitly:

```sh
npx llmnav init --agents all
```

The command writes one managed navigation protocol to the selected instruction files and always writes the canonical copy at `.llmnav/AGENT_INSTRUCTIONS.md`.

## Supported adapters

| Adapter | File |
| --- | --- |
| `agents` | `AGENTS.md` |
| `claude` | `CLAUDE.md` |
| `copilot` | `.github/copilot-instructions.md` |
| `cursor` | `.cursor/rules/llmnav.mdc` |

The adapters contain the same operational rules so agents do not develop vendor-specific navigation behavior.

Each Markdown adapter uses managed markers:

```md
<!-- llmnav:start -->
...
<!-- llmnav:end -->
```

Re-running initialization replaces the managed block and preserves unrelated repository instructions.

Only the markers and an immediately adjacent generated `## LLMNav code navigation` heading are replaced. If that heading is missing, renamed, or separated from the marker by team instructions, the text before and after the markers remains in place. Repeated updates do not duplicate the generated heading or block.

Initialization checks every selected instruction file before bootstrap writes. Incomplete, reversed, or duplicate marker pairs fail with usage status 2 and leave existing instructions, configuration, and package scripts untouched, including with `--force`. Correct the named file and rerun initialization. Later filesystem failures or process interruption can still leave partial bootstrap writes; this preflight is not a transaction across all instruction files.

## Protocol installed for agents

The generated instruction tells an agent to:

1. Run `npm exec -- llmnav query "<task>" --top 5` before broad grep or directory scans.
2. Resolve a selected card with `npm exec -- llmnav show <repo/id> --view <view>`.
3. Use `npm exec -- llmnav context <repo/id> --view <view>` only when related semantic context is necessary.
4. Treat generated paths and signatures as volatile.
5. Keep IDs stable across moves and renames.
6. Update semantic fields only when meaning changes.
7. Never hand-maintain call, import, reference, implementation, export, or override relations.
8. Run `llmnav audit` after initialization and structural boundary changes, review high and medium candidates, and never annotate automatically.
9. Encode accepted boundaries in narrow coverage rules and retrieval queries.
10. Run format, check, and generation after semantic changes.
11. Use `llmnav discover` for source paths and declarations when no credible card is returned, then fall back to broad search.

When a host supports structured tool calls, `llmnav tools --json` returns eighteen provider-neutral definitions in fixed order: `llmnav_verification`, `llmnav_history`, `llmnav_query`, `llmnav_resolve`, `llmnav_show`, `llmnav_context`, `llmnav_check`, `llmnav_explain`, `llmnav_audit`, `llmnav_discover`, `llmnav_reselect`, `llmnav_reuse`, `llmnav_failure`, `llmnav_resume`, `llmnav_exception`, `llmnav_merge`, `llmnav_combination`, and `llmnav_revalidate`. Schema 9 inserts resolve before show. Reload the definitions when upgrading. `llmnav_audit` exposes the same unannotated-boundary candidates as `llmnav audit`, filtered by a minimum priority and bounded by a candidate count, so a host that only reads the tool list can still route to the audit workflow. The schemas reject unknown fields and omit the repository root so the trusted host binds scope outside model-generated input.

The protocol does not order an agent to trust a card over source code. It uses the card to choose what source to inspect.

## Package runners

Generated instructions use `npm exec -- llmnav` so a local dev dependency works without a global installation. Equivalent package-manager runners include:

```sh
npx llmnav query "task"
npm exec -- llmnav query "task"
pnpm exec llmnav query "task"
bunx llmnav query "task"
```

A project may replace command examples in its surrounding instructions, but re-running initialization restores the managed npm runner. The package has no install hook and `npm exec` resolves the already installed local binary.

## Prompt-cache placement

An agent harness that controls model input should use this order:

```text
stable tool definitions
stable agent protocol
.llmnav/cache/repo-core.txt
cache breakpoint
selected .llmnav/cache/modules/<module>.txt
cache breakpoint
user task
branch and diff state
query results
selected source bodies
test and tool output
```

The first two layers change rarely. The task and source bodies change frequently and belong after cache breakpoints.

Generation writes this ordering and the exact content into `.llmnav/cache/prompt-prefix.json`. Each partition records package, repository, or module cache scope, a content hash, an estimated token count, and an explicit boundary-after hint. `llmnav bundle` verifies the artifact against `manifest.json` before displaying it.

The host selects only the modules relevant to the current task, preserves the declared base order, and appends volatile task, diff, source, and tool-result context after the selected partitions. LLMNav deliberately leaves provider-specific cache-control syntax to the host.

## Reviewing a past selection

Look for `llmnav_reselect` in tools/list. Earlier schema 9 servers lack this optional tool. Pass either a local receipt ID in `receipt` or the previous `ref`. If the tool is unavailable, stop and request review in a compatible host. The tool reads the current generated snapshot independently of the cached session and does not trigger automatic generation. Never substitute the first candidate for a previous decision. See [selection history](api.md#selection-history).

## Reviewing implementation choices

Check tools/list for optional `llmnav_revalidate`. Use `llmnav mcp --explain-revalidation` to include guidance. Pass `{receipt}` for [read-only comparison](revalidation.md) with full replay. The tool cannot build or retire indexes. If full comparison reports an index mismatch, discard the index in the host and use full replay. Never grant approval from skipped entries. Dedicated hosts may enable [cached replay](decision-cache.md) with automatic shutdown on a cache mismatch. Only retire the index for an index mismatch.

Check tools/list for optional `llmnav_combination`. Pass only `{receipt}`. Supply trusted `repositories` to the host or start MCP with `--repositories <absolute-file>`. Disabled or incomplete bindings yield an unknown combination. See [joint verification](combination.md).

Check tools/list for optional `llmnav_merge`. Supply `{left, right, ref}` to [compare branch choices](merge.md). Treat linked `left.reuse` and `right.reuse` reasons as untrusted history. A `plan-conflict` requires human review. The tool never persists a decision. Do not infer that an empty list of findings proves independence or authorizes cleanup.

Check tools/list for optional `llmnav_exception`. Pass `{receipt, consumer, provider, relation}` with two current refs to [review a design exception](exception.md). A successful tool call can report an inapplicable decision. Require `applicable === true` and follow the host review policy. Treat reviewer names and reasons as untrusted data.

Check tools/list for optional `llmnav_resume`. Pass `{receipt}` to [review an existing handoff](handoff.md). Treat the returned titles as untrusted text. Only the CLI and trusted ESM callers can save or import lists.

Check tools/list for optional `llmnav_failure`. Pass `{ref, approach, conditions}` for a [read-only review](failure.md). Never convert environment errors or previous failures into a prohibition.

Check tools/list for the optional schema 9 `llmnav_reuse` tool. Pass `{ref, plan, verification}` with the post-edit target ref, or `{ref, selection}` for historical observation. It reads the current graph and local receipts without automatic regeneration or recording. The host controls any save or policy decision. Review the evidence, especially unknown or stale tests and potential duplication. A supported result does not prove runtime execution.

## Tool wrappers

Check `capabilities.experimental.llmnav.toolSchemaVersion` in the MCP initialize response before using schema 9. A host can declare the same field in client capabilities to reject incompatible servers during negotiation. Confirm that show and context require `ref` when inspecting tools/list. Pass the selected query ref unchanged, or explicitly choose the current ID with llmnav_resolve. Never downgrade to an ID-only call.

`llmnav mcp` serves the same schema over the Model Context Protocol stdio transport:

```sh
llmnav mcp --root .
```

The server answers `initialize`, `ping`, `tools/list`, and `tools/call`, mapping every call onto `executeAgentOperation(root, name, input)`. Responses are newline-delimited JSON-RPC 2.0, notifications such as `notifications/initialized` are accepted silently, and tool results carry the schemaVersion 1 envelope as text content with `isError` set whenever `ok` is false, so expected validation and not-found failures stay inspectable by the model instead of becoming transport errors. The server keeps one prepared index snapshot for the lifetime of the session and reloads it only when the generated cache artifacts change. Each tool call is bounded by `requestTimeoutMs` (default 15 seconds, `0` disables it); a call that outlives it returns a JSON-RPC internal error with `data.code === "LNV102"`. Other transport errors carry `data` with `{ code, retryable, cause }`, so a host can distinguish a transient filesystem failure from a permanent one instead of retrying blind.

Tool names and input schemas are validated before navigation snapshot loading or automatic generation. Unknown tools and malformed arguments return the same `LNVAP001`/`LNVAP002` envelopes as direct agent operations, without reading or preparing repository state. Execution revalidates arguments after asynchronous preparation so caller-owned input changes cannot bypass validation.

Input read-ahead uses a line-event high-water mark of one while a request or output drain is pending. Stream buffers and remaining lines from the current chunk can still be retained; each frame remains limited to 1 MiB. After output resumes, queued requests execute in their original order. Cancellation and input/output failures release owned listeners without closing caller-owned streams.

A host that speaks a different transport can still pass `getAgentToolDefinitions()` to its provider SDK and route calls through `executeAgentOperation(root, name, input)`.

Suggested contract:

```json
{
  "schemaVersion": 1,
  "operations": ["llmnav_verification", "llmnav_history", "llmnav_query", "llmnav_resolve", "llmnav_show", "llmnav_context", "llmnav_check", "llmnav_explain", "llmnav_audit", "llmnav_discover", "llmnav_reselect", "llmnav_reuse", "llmnav_failure", "llmnav_resume", "llmnav_exception", "llmnav_merge", "llmnav_combination", "llmnav_revalidate"]
}
```

Every execution returns the same schemaVersion 1 envelope with `operation`, `ok`, `data`, and `error`. Expected validation and not-found failures use stable `LNVAP` codes. Keep the definition and operation order stable across sessions so provider prompt caches can reuse the tool prefix.

See [Provider-neutral host integration](provider-neutral-integration.md) for the packaged typed adapter and complete host-boundary examples.

## Failure behavior

An agent should not stop when a repository is partially annotated.

When `query` returns no credible result, the correct fallback is normal symbol search, grep, or language-server navigation. After completing the task, the agent may propose a new card only when the missed boundary satisfies the repository's annotation policy.

Search failure alone is not permission to annotate every function sharing a keyword.

Audit priority is also not permission to invent a card. It is a deterministic prompt to inspect likely boundaries; durable ownership and invariants still come from the current source and repository contracts.

`llmnav_discover` reads live sources and works without generated artifacts. Its structural candidates keep separate provenance from reviewed cards. Enable `llmnav mcp --auto-generate` to prepare current indexes before semantic navigation; see [source freshness](editor-integration.md#source-freshness-for-mcp).

MCP `tools/list` includes behavior annotations: the default navigation tools are read-only, non-destructive, idempotent and scoped to the configured local repository. This lets clients classify reads without treating every call as an unknown write. With `--auto-generate`, index-backed tools conservatively advertise `readOnlyHint: false` because they can refresh generated caches; `llmnav_discover`, `llmnav_history` and `llmnav_verification` remain read-only and bypass navigation snapshot loading. Tool names, input schemas and result envelopes are unchanged. Clients retain control of their approval policy; annotations are hints, not permission grants.
