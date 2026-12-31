# CLI reference

## Global behavior

Repository commands accept `--root <path>`. Without it, the CLI searches ancestors for `.llmnav`; when none exists, it falls back to the nearest `package.json` or `.git` boundary. The repository-independent `tools` command does not accept a root.

Commands with structured results accept `--json`.

| Status | Meaning |
| ---: | --- |
| 0 | success |
| 1 | validation, generation, evaluation, integrity, or lookup failure |
| 2 | invalid command usage |
| 86 | test-only injected process interruption during a cache transaction |

Unknown options, missing option values, and invalid integer values fail instead of being ignored.

## `llmnav init`

```sh
llmnav init [--agents <adapters>] [--package-scripts] [--force]
```

Creates project configuration, schema, registry, lexicon, evaluation file, agent protocol, deterministic cache, volatile state ignore rules, and transaction ignore rules.

The initial repository ID comes from the package name, or the directory name when no package name is available. A numeric leading character receives a `repository-` prefix; identifiers longer than 64 characters are shortened with a deterministic hash suffix. Existing valid short-name IDs keep their previous spelling. Normal initialization preserves an existing configuration; edit its `repositoryId` explicitly if an earlier initialization left an invalid ID.

`--agents` accepts `agents`, `claude`, `copilot`, `cursor`, a comma-separated combination, `all`, or `none`. The default is `agents`.

Unknown adapters and combinations of `none` with any other adapter fail with usage status 2 before initialization creates or changes files. This also applies to `--force` and `--package-scripts`; correct the adapter selection and rerun the command. Other filesystem or generation failures can still happen after bootstrap writes.

If `package.json` exists, it must contain a JSON object. With `--package-scripts`, its `scripts` must be an object, absent, or null. Invalid input fails with status 2 before bootstrap writes, including under `--force`; the diagnostic names the field without echoing the manifest contents. Correct the manifest and rerun initialization. A missing manifest still allows initialization using the directory name and does not create a package file.

`--package-scripts` adds `llmnav:audit`, `llmnav:check`, `llmnav:format`, `llmnav:generate`, and `llmnav:eval` to an existing package.json. The audit script gates only high-priority candidates.

`--force` refreshes configuration templates, schema, managed agent blocks, and `.llmnav/.gitignore`. It never resets semantic ID history, catalog order, aliases, evaluation cases, or source cards.

Bootstrap writes and the generation that follows share one generation lock, so concurrent `init` or `generate` runs in the same repository serialize instead of overwriting each other's files. A waiting `init` re-reads the package manifest and the selected agent instruction files after it acquires the lock, and rejects invalid input before writing. If a run is interrupted, rerun the same `init`; it reclaims a lock whose owner process is gone and removes it. This recovery covers the bootstrap point and the generation lock, and it is not a full bootstrap rollback: an interrupted run can leave atomic temp fragments behind, and power loss, external editors, and phases outside this lock remain outside its scope.

## `llmnav audit`

```sh
llmnav audit [--summary] [--output path] [--fail-on none|high|medium|low] [--json]
```

Reads the selected source set and ranks files that lack file or module cards. Signals include root and nested-package entrypoints, public re-exports, generated command/route/schema/migration/event boundaries, Rust/Tauri runtime boundaries, import fan-in, exported declarations, and source size. Declaration files are omitted; dependency caches, test support code, broad utilities, and pure re-export barrels are excluded or penalized. Candidates whose penalties reduce their score to zero are omitted.

The command never modifies source, configuration, registries, or generated caches. Its output is advisory and exits with status 0 by default. `--fail-on high` fails only for high candidates; `medium` fails for high or medium; `low` fails for any candidate. Invalid thresholds exit with status 2.

JSON output uses schemaVersion 1, repository-relative paths, deterministic ordering, explainable `reasons` and `signals`, and a path-specific `suggestedCoverageRule` for high and medium candidates. Reviewed `audit.dispositions` appear separately as `suppressed` or `stale`; only active candidates participate in `--fail-on`. Stale reasons are `file-not-scanned`, `already-carded`, or `not-a-candidate`. `--summary` omits candidate and disposition details but retains their counters. `--output <path>` writes the selected report inside the repository and emits only a compact confirmation envelope to stdout; escaping paths and symbolic-link traversal are rejected. Suggestions require human or agent review: LLMNav cannot infer a durable role, ownership boundary, invariant, or semantic ID from structure alone.

## `llmnav explain`

```sh
llmnav explain <file> [--json]
```

Explains one repository-relative or repository-contained absolute file path without modifying the repository. The result distinguishes active candidates, reviewed suppressions, direct cards, package-level module coverage, files with no ranked audit signal, files excluded from the scanned source set, and stale dispositions. Candidate results retain the audit's representative path, priority, score, reasons, signals, and suggested coverage rule; this matters for Go packages, where the requested file and representative candidate can differ.

The recommendation is deliberately bounded. It may ask for card review, disposition review, stale-disposition cleanup, or no action, but it never invents a semantic ID or writes a source comment. A file outside the repository or an invalid positional argument exits with status 2. A valid path that is not in the scanned source set returns its explanation and exits with status 1.

## `llmnav check`

```sh
llmnav check [paths...] [--format text|json|github|sarif|editor]
```

Validates syntax, canonical key order, required fields, IDs, role quality, search phrase limits, controlled effects and risks, relation targets, registry consistency, configured coverage, block size, comment ratio, and symbol attachment.

Passing paths restricts source parsing, but project-level relation and registry checks are most reliable on a full scan.

`--format github` emits workflow commands suitable for GitHub Actions annotations.

`--format sarif` emits a deterministic SARIF 2.1.0 log with one rule per LLMNav diagnostic code and repository-relative artifact locations. The command exit status still depends on LLMNav errors, not on the selected serialization.

`--format editor` emits schemaVersion 1 documents with repository-relative paths, zero-based ranges, numeric and textual severity, code, source, and message. Editors bind paths to workspace URIs themselves.

## `llmnav format`

```sh
llmnav format [paths...] [--check]
```

Canonicalizes key order, list serialization, spacing, and terminators. The formatter refuses to rewrite malformed cards, unknown fields, overlapping blocks, or duplicate scalar fields.

`--check` reports files that would change and exits with status 1 without writing.

## `llmnav generate`

```sh
llmnav generate [--check] [--full] [--json]
llmnav index [--check] [--full] [--json]
```

`index` remains an alias for `generate`.

Generation performs these operations:

1. Recover an interrupted cache transaction when a journal exists.
2. Reuse unchanged parsed files from `file-state.json`.
3. Parse changed files and validate the complete project.
4. Reuse unchanged card search documents from `search-index.json`.
5. Build every deterministic artifact in memory.
6. Write and verify a complete staging cache.
7. Replace the live cache through a recoverable directory transaction.
8. Persist volatile stat hints after the deterministic cache commits.

`--check`, also accepted as `--verify`, performs no writes and fails when generated artifacts differ. It still validates whether a pending transaction must be recovered before reading the cache.

`--full` bypasses `file-state.json`, `search-index.json`, and `graph-state.json` accelerators and rebuilds every derived artifact from canonical source. CI, release, and trust-boundary verification should use `--full --check`; incremental mode remains the default for local iteration.

Generation stops before cache mutation when semantic validation contains errors.

### JSON output

```json
{
  "ok": true,
  "changedFiles": [],
  "changedCards": [],
  "affectedCatalogs": [],
  "incremental": {
    "enabled": true,
    "files": {
      "totalFiles": 120,
      "parsedFiles": 1,
      "reusedFiles": 119,
      "reusedFilesByStat": 119,
      "reusedFilesByHash": 0,
      "deletedFiles": 0,
      "bytesRead": 824,
      "cardsParsed": 2,
      "cardsReused": 418
    },
    "cards": {
      "totalCards": 420,
      "reusedCards": 419,
      "indexedCards": 1,
      "removedCards": 0,
      "changedIds": ["billing.credit.reserve"],
      "removedIds": []
    },
    "graph": {
      "totalPartitions": 420,
      "reusedPartitions": 419,
      "rebuiltPartitions": 1,
      "removedPartitions": 0
    }
  },
  "transaction": {
    "committed": true,
    "skipped": false,
    "recovered": false,
    "recoveryAction": "none"
  },
  "diagnostics": []
}
```

`changedCards` is sorted by semantic ID. Each record identifies `added`, `modified`, or `removed` and lists changed `semantic`, `structure`, and `body` hash dimensions.

`affectedCatalogs` contains only repository, module, agent-context, or prompt-prefix catalogs whose generated bytes changed. Generic cache files remain visible through `changedFiles`.

A no-op generation returns zero parsed files, zero indexed cards, and `transaction.skipped=true` when volatile stat hints are available and current.

## `llmnav query`

```sh
llmnav query "<task language>" [--top <n>] [--json]
```

Ranks cards using exact ID matching, multilingual aliases, pre-tokenized deterministic posting lists, inverse document frequency, exact phrase bonuses, and one-hop semantic relation expansion.

Only query text is tokenized per invocation. Card fields are read from `search-index.json`. A missing or incompatible search index is rebuilt in memory from the v0.1-compatible `index.json`.

The ranker uses no network calls, embeddings, model API, or hosted service. `--top` is bounded from 1 to 100.

Before reading the cache, `query` waits for an active generation lock and then recovers an abandoned transaction if necessary. It never rolls back a live writer or observes an uncommitted cache as authoritative.

## `llmnav resolve`

Run `llmnav resolve <semantic-id> [--json]` to explicitly select a current local or qualified ID. For an existing search result use its selection directly. Text output supplies the qualified ID and the `--view` argument. JSON exposes `{repo,id,view}` on resolve and `ref` on each query hit. A null ref requires regeneration. For show and context, missing or malformed selection arguments exit 2. Stale or unverifiable selections exit 1. See [migration](migration.md).

## `llmnav remember`

Save the local card selected by query or resolve before switching tasks. Copy its qualified ID and view. The command checks the live source and prints a receipt ID. Saving identical evidence again returns the same receipt. Normal queries never save history.

```sh
llmnav remember <repo/id> --view <view> --json
```

## `llmnav recall`

Find saved work without knowing a receipt ID. Use the local repository, semantic ID and view returned together by `query` or `resolve`.

```sh
llmnav recall <repo/id> --view <view> --json
llmnav recall <repo/id> --view <view> --kind handoff --top 3
llmnav recall <repo/id> --view <view> --limit 512 --rebuild-index
```

The default is three results (1–100). Filter by `handoff`, `reuse` (review report), `plan` or `selection`. Current-view matches sort first, then those four kinds in that order, then receipt ID ascending. Records have no reliable creation time. The order does not indicate recency. A planned target that did not yet exist has a null view. A handoff with only unlinked checklist text cannot be found by semantic ID.

These are historical leads. Check the exact receipt with `resume`, `reselect` or a fresh reuse review before relying on it. A matching view alone never establishes that tests still apply. Commands, logs, step titles and reasons are omitted.

The default limit is 256 (1–1024), applied separately to directory entries and distinct records including dependencies. An incomplete lookup exits successfully with a warning. Check `incomplete` before treating an empty result as absence. Raise the limit when `limitReached` is true. A damaged or missing dependency can exclude an entire record. A partial scan never replaces the index.

Only `--rebuild-index` writes `.llmnav/local/recall-index.json`. This optional file maps local IDs to receipt keys. A missing, damaged or outdated index falls back to scanning. Even indexed hits require original evidence. Delete just this file to revert to scanning. Keep the original receipts private and intact.

### Page through large histories

```sh
llmnav recall <repo/id> --view <view> --paged --top 20 --limit 512 --json
llmnav recall <repo/id> --view <view> --cursor <nextCursor> --top 20 --limit 512 --json
llmnav recall <repo/id> --view <view> --paged --rebuild-index --json
```

Use `--paged` for the first page. Repeat the same ID, view and kind with the returned cursor until `nextCursor` is null, even when a page has no matches. Do not repeat `--rebuild-index`. Pages follow sorted kind and receipt keys, independent of view rank. Each page reports its own match count in `total` and remains incomplete while a cursor exists. Check `skipped` on **every** page. A changed file list, target or candidate sequence invalidates the cursor. Discard earlier pages and restart. Records are verified when visited, so edits to an already visited file require a fresh lookup.

Each page inventories up to 16,384 directory entries and verifies up to `--limit` distinct records including dependencies. If a single receipt cannot fit, retry that page with a higher limit. Only the explicit paged rebuild reads the full catalog (up to 32,768 distinct records with dependencies) before returning the first page. It stores positions in the fingerprinted, sorted list, subject to the same 1 MiB index cap. Missing evidence or an oversized index prevents replacement. For a rejected receipt, check the reported kind, ID and linked evidence before rebuilding. Malformed cursor or limit arguments exit with status 2. A changed inventory requires restarting from the first page. A missing or invalid index allows read-only paging by scan. Rebuilding may take longer than an ordinary lookup.

## `llmnav reselect`

```sh
llmnav reselect <receipt> --json
llmnav reselect <receipt> --choose <repo/id> --candidate-view <reviewed-view> --json
llmnav reselect <repo/id> --view <old-view> --json
```

The first form only compares. Inspect the previous contract, changed fields, file move, body change and direct predecessors. A split can converge back to one candidate. Even a single redirect needs explicit confirmation. Copy both choice arguments from the same reviewed candidate. The second form records a new selection with its parent. If the candidate changed, inspect the new report before deciding. Use the last form for an older reference without a receipt. Historical details remain unknown, and an explicit choice can record only the parent ref.

Review returns exit 0 for candidates and 1 for a cycle or unavailable selection. Invalid arguments exit 2. There is no implicit fallback to a search match. See [the selection API](api.md#selection-history) and [rollback](migration.md#11-selection-history-preview).

JSON inputs for decision, combination, merge, exception and handoff commands must be readable repository files. Missing files and malformed JSON produce a usage error (exit 2). Use `--repositories` with a separate absolute path to a host-controlled JSON array. The one-shot `revalidate` command accepts only compare, incremental or full. Use a dedicated `mcp --decision-cache` process for repeated cached requests.

## Decision revalidation

```sh
llmnav decision-index --file decisions.json [--repositories <absolute-file>]
llmnav revalidate <receipt> [--mode compare|incremental|full] [--repositories <absolute-file>] [--explain]
```

Use `--explain` for affected decision IDs and next actions. The default compares selective checks with a full replay. Inspect the returned mode and reason for fallback. See [decision scope and results](revalidation.md).

## Joint repository verification

```sh
llmnav combination-snapshot --repositories <absolute-file> --file members.json --output snapshot.json
llmnav combination-record --repositories <absolute-file> --combination <id> --verification <id>
llmnav combination-review <receipt> --repositories <absolute-file>
```

The host controls the repository list. Use the captured snapshot with record-verification before combination-record. Check applicability and all returned refs. See [joint verification](combination.md).

## Merge review

```sh
llmnav merge-base <repo/id> --view <view>
llmnav merge-branch --file choice.json
llmnav merge-review --file merge.json
llmnav merge-resolve --file resolution.json
```

Review returns JSON and can report `undetermined` without a command error. Resolution requires an explicit decision with two verified parents. See [merge inputs and limitations](merge.md).

## Design exceptions

```sh
llmnav exception-import --file legacy.md
llmnav exception-approve --file approval.json
llmnav exception-review --file review.json
llmnav exception-revoke <receipt>
```

The import produces an unverified handoff. Review exits zero for a completed check even when the decision is inapplicable. See [input formats and review results](exception.md).

## `llmnav handoff` and `llmnav resume`

```sh
llmnav snapshot <files...> --selection <receipt> --view <post-edit-view> --complete-inputs --output <file>
llmnav handoff --file <steps.json>
llmnav handoff --file <list.md> --markdown
llmnav resume <handoff-receipt>
llmnav resume <handoff-receipt> --summary [--group-by-reason] [--file <evidence.json>] [--repositories <absolute-file>]
llmnav resume <repo/id> --view <view> --summary [--group-by-reason]
```

Save a local list and recheck each step against current files. Markdown imports start unverified. See [step formats and examples](handoff.md).

## `llmnav failure-record` and `llmnav failure-review`

```sh
llmnav failure-record <repo/id> --view <view> --approach <key> --conditions <key> --kind <functional|environment> --reuse-plan <id> --verification <id>
llmnav failure-review <repo/id> --view <view> --approach <key> --conditions <key>
```

Both commands print JSON. A warning exits zero. See [recording and reviewing failures](failure.md).

## `llmnav duplicates`

```sh
llmnav duplicates [--normalized] [--python <executable>] [--json]
```

Add `--normalized` to receive `normalizedWarnings` for consistent identifier renames. Exact matches stay in `warnings`. Review both lists manually. This command cannot establish equivalent behavior.

Run after editing and **before regenerating** the baseline index. This optional JSON report looks for exact function bodies copied into added or modified symbol cards. Use a trusted Python 3.9+ executable to include Python AST ranges. Warnings are advisory and exit successfully. A missing or incompatible baseline, invalid cards or failed Python analysis stops the check. See [scope and exclusions](reuse.md).

## `llmnav reuse-candidates`

```sh
llmnav reuse-candidates <target-id> "<task>" [--limit 256] [--indexed] [--explain] [--explain-evidence] [--approach <key> --conditions <key>] [--json]
```

Compare up to three local providers before editing. Use `--explain` to see history coverage. If `history.limitReached` is true, raise `--limit` (1–1024, default 256) to inspect more local records. The candidate count stays capped at three. With `--indexed`, check the full catalog for a matching index before applying the record limit to relevant histories. Without a usable index this falls back to the original bounded scan. The JSON response separates current contracts, historical reasons, compiler evidence and missing evidence. Source declarations never become automatic choices. Review a candidate and pass its current ref to `remember` before using `reuse-plan`. See the [reuse guide](reuse.md).

## `llmnav reuse-plan` and `llmnav reuse-review`

```sh
llmnav reuse-plan <target-id> --selection <receipt> --decision <reuse|extend|new> --reason <text> [--eligibility <eligible|forbidden|unknown>]
llmnav snapshot <files...> --reuse-plan <plan> --complete-inputs --output <snapshot.json>
llmnav reuse-review <repo/id> --view <view> --reuse-plan <plan> [--verification <receipt>] [--record | --explain-evidence]
llmnav reuse-review <repo/id> --view <view> --selection <receipt> [--record | --explain-evidence]
```

Use the current selection receipt before editing. After editing, refresh the compiler analysis and index, then explicitly resolve the target. Snapshot only complete test inputs with the complete flag. Attach the resulting snapshot and test log via record-verification. The plan ID becomes the verification context. Historical observations use the last form. A successful review exits zero even for warnings. Only --record persists a report. See [the detailed workflow](reuse.md).

## `llmnav show`

```sh
llmnav show <repo/id> --view <view> [--metadata] [--members] [--top 10] [--offset 0] [--metadata-budget 4000] [--json]
```

Prints one compact card. Redirected registry IDs resolve to their active target. Qualified and unique external workspace IDs resolve to generated graph definitions when no local card exists. Ambiguous unqualified workspace IDs fail and report the qualified candidates.

`--metadata` requests optional compiler metadata generated by `analyze --metadata`. `--members` lists direct members instead of the declaration. Follow `nextOffset` to retrieve more records. `--metadata-budget` limits the compact JSON metadata page in UTF-8 bytes, excluding the ordinary result and pretty-print whitespace; it defaults to 4,000 bytes and permits 256–64,000. `--top` permits 1–100, defaulting to 10, and `--offset` starts at zero. Paging options require `--metadata`. See [compiler metadata](precise-analysis.md#opt-in-declaration-metadata) for omissions and freshness limits.

## `llmnav context`

```sh
llmnav context <repo/id> --view <view> [--depth <n>] [--budget <tokens>] [--max-edges <n>] [--json]
```

Resolves redirected IDs, traverses confidence-ordered outgoing and incoming graph edges breadth-first, and emits cards until the approximate token budget is reached. `--max-edges` defaults to 24 and can be set to zero to disable graph edge traversal. When no compatible graph is available, source-card semantic relations remain the fallback.

Depth defaults to 1 and is bounded from 0 to 8. Budget defaults to 2,500 approximate tokens and is bounded from 128 to 100,000. The root card is retained even when it must be truncated.

## `llmnav eval`

```sh
llmnav eval [--diagnose] [--file <queries.jsonl>] [--top <n>] [--json]
```

Runs records in this format:

```json
{"query":"task language","expected":["one.id","another.id"]}
```

Reports Recall@1, Recall@5, and mean reciprocal rank. Gates come from `.llmnav/config.json`. The selected query file must remain inside the repository and cannot traverse a symbolic link.

An empty query file succeeds with zero metrics. It is not evidence of search quality.

### Diagnosing misses

Use `llmnav eval --diagnose --json` or `evaluateProject(root, { diagnose: true })`. Cases that miss first place include a `diagnostic` with a reason and the matching local alias targets. Default output, recall, MRR and exit status stay the same.

| Reason | What to check |
|---|---|
| `unknown-expected-id` | None of the accepted IDs exist in the current index. Check the query file and generated index. |
| `alias-target-mismatch` | A matching alias points only to other IDs. Check for retired IDs or ambiguous wording. |
| `rank-displaced` | The accepted card ranked below first place. The diagnostic checks up to 100 results and reports its rank separately. |
| `no-alias-match` | No results and no matching alias. Review the terminology before adding a phrase. |
| `excluded-scope-miss` | An explicit `excludes:` query searches only exclusion text and bypasses aliases. |
| `unexpected-result` | A case marked `expectNoResults` returned a candidate. Inspect the actual IDs. |
| `expected-not-found` | Other evidence was insufficient to identify the cause within the search limit. |

For example, if your project has a reviewed card named `orders.refund.check`, add a phrase to the existing `aliases` object in `.llmnav/lexicon.json` as shown below. Use your own ID. A Korean phrase can match inside a sentence, so avoid ambiguous single words. The evaluator never writes aliases.

```json
{"version":1,"aliases":{"환불 자격":"orders.refund.check"}}
```

Include unrelated queries alongside positive cases in your local evaluation file. All no-result checks must pass and the evaluation needs at least one positive case.

```jsonl
{"query":"반품한 주문의 환불 자격을 판단해 줘","expected":["orders.refund.check"]}
{"query":"수영장 입장 자격","expectNoResults":true}
```

## `llmnav doctor`

```sh
llmnav doctor [--json]
```

Checks:

* configuration and Node.js version
* interrupted transaction recovery
* required control and generated files
* primary index and inverted-index consistency
* file-state schema compatibility
* manifest hashes
* generated-file drift against a full source rebuild
* unreplaced release metadata in the LLMNav repository itself

`doctor` may perform transaction recovery, but it does not regenerate stale cache content.

## `llmnav migrate`

```sh
llmnav migrate [--check] [--json]
llmnav migrate --write [--json]
```

The default and `--check` modes inspect the primary index, search accelerator, file state, graph, graph state, prompt-prefix bundle, and manifest against the formats supported by the installed LLMNav version. They also perform a full source reconstruction in check mode. No generated artifacts are committed. Exit status 1 means migration is required or source validation blocks a safe migration.

`--write` first builds the same plan from canonical source. If source validation succeeds and migration is required, it performs a full regeneration through the normal generation lock, staging verification, directory transaction, rollback, and interrupted-process recovery boundaries. It never rewrites source cards or reassigns semantic IDs. Repeating `--write` after a successful migration makes no changes and exits successfully.

`--check` and `--write` are mutually exclusive. Review JSON `formats`, `changedFiles`, and `diagnostics` before applying an upgrade in automation.

## `llmnav spec`

```sh
llmnav spec [--json]
```

Prints the active source specification version, canonical key order, stability values, effect vocabulary, risk vocabulary, and semantic relation types. The package version is separate from the `llmnav/1` source grammar version.

## `llmnav tools`

```sh
llmnav tools [--reuse-candidates] [--json]
```

Prints the 18 default provider-neutral tool definitions. Add `--reuse-candidates` to append `llmnav_reuse_candidates`. Listing it does not enable execution. Start MCP with the same flag or [enable it at the host](agent-integration.md#pre-edit-comparisons). Each definition carries schemaVersion 9; JSON output wraps the ordered definitions in a schemaVersion 1 command envelope. Tool inputs reject unknown fields and never accept a repository root; a trusted host binds repository scope when it calls the library dispatcher. MCP/provider-neutral `llmnav_query` additionally supports [bounded cross-file source windows](api.md#agent-operation-protocol); these parameters do not change CLI `query` options.

## `llmnav mcp`

```sh
llmnav mcp [--root <path>] [--auto-generate] [--repositories <absolute-file>] [--decision-cache] [--phrase-candidates] [--explain-revalidation] [--reuse-candidates]
```

Use [decision caching](decision-cache.md) only in a dedicated single-user MCP process.

Serves the same tool definitions and operation envelope over the Model Context Protocol stdio transport as newline-delimited JSON-RPC 2.0 on stdout. The server answers `initialize`, `ping`, `tools/list`, and `tools/call` with protocol version 2024-11-05, accepts notifications silently, and never writes diagnostics to stdout, so a host can parse every line as protocol traffic. Each `tools/call` result carries the schemaVersion 1 agent operation envelope as text content and sets `isError` whenever `ok` is false. Malformed frames return JSON-RPC parse or invalid-request errors and leave the session alive. The server prepares one index snapshot and reloads it only when `.llmnav/cache` artifacts change, so repeated calls avoid re-reading the cache while a regenerated index is still visible on the next call.

## `llmnav bundle`

```sh
llmnav bundle [--json]
```

Loads `.llmnav/cache/prompt-prefix.json`, rejects incompatible or manifest-mismatched content, and prints its package, repository, and module cache partitions. Text output is a compact ID, scope, estimated-token, and hash summary. JSON output returns the complete deterministic bundle including partition content.

## `llmnav editor`

```sh
llmnav editor vscode
```

Prints a schemaVersion 1 editor integration envelope containing a VS Code `tasks.json` configuration. The command is repository-independent and does not write `.vscode` files. Merge the returned task into an existing configuration when necessary.

Use `--explain-revalidation` to include [next actions](revalidation.md) in revalidation responses without changing tool inputs.

Use `--phrase-candidates` for repeated sparse searches in large projects. It is off by default. In sessions with at least 1,000 cards, the eighth eligible search starts a temporary filter. Searches use the full scan until the filter is ready. Preparation continues between requests. No index files or MCP tool schemas change. See [measurements](benchmarking.md#session-phrase-search).

Use `llmnav mcp --auto-generate` for on-request source freshness. Without the flag the host runs generation explicitly. See [editor integration](editor-integration.md#source-freshness-for-mcp).

## Discover live source

```sh
llmnav discover "rotate session" --top 5 --json
llmnav discover "rotateSession" --top 1 --include-source --source-budget 4000 --json
```

Works before initialization or generation. Searches selected source paths, heuristic declaration names and signatures. Use identifiers in the repository language; JSON results distinguish `file` and `declaration` sources. Review source behavior before adding a semantic card. The corresponding provider-neutral operation is `llmnav_discover` with `{ task, top? }`.

`--include-source` includes live source excerpts so a useful result can replace the next file read. `--source-budget` bounds excerpt text across all results in UTF-8 bytes (default 4,000; range 256–16,000), excluding JSON metadata. Start with `--top 1`; increase it for ambiguity. Excerpts carry one-based line coordinates, `scope` and `truncated`. Heuristic declaration spans and file/compiler windows do not certify semantic completeness. Read more when needed. Existing calls omit excerpts. MCP uses `{ task, top: 1, includeSource: true, sourceBudget: 4000 }`.

## Compiler analysis

`llmnav analyze --language <typescript|javascript|go|python|rust> [--explain-evidence] [--project tsconfig.json] [--typescript <compiler.js>] [--python python] [--allow-errors] [--metadata] [--output .llmnav/imports/code.json] [--json]` runs opt-in analysis. It writes only with `--output`. Adding `--explain-evidence` prints the JSON result including analyzer capabilities and gaps even when writing a file. The file contains only the importable graph. `--metadata` emits optional schema 3 types, signatures, parameters and ownership; Python/Rust are explicitly partial syntax analyses. `discover --precise` requires configured, fresh saved inputs. See [analysis support](precise-analysis.md).

## Local history and verification

`llmnav history <file> --json` reads the last file commit/date and current staged, unstaged and untracked state. It does not assign dates to functions. `llmnav snapshot <files...> --output <snapshot.json>` captures declared inputs before a check; `llmnav record-verification --file <manifest.json>` retains the caller-reported result and evidence. `llmnav verification <id> [--details] [--metadata-budget 4000] --json` checks current applicability. See [receipt manifests, limits and unknown states](local-evidence.md).
