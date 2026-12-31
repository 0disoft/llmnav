# Gradual migration

## Upgrading to 1.29.0

No runtime migration is required. The [version comparison](benchmarking.md#버전별-재사용과-인계-비교) runs from a source checkout. Existing pilot commands and standalone scoring remain available.

## Upgrading to 1.28.0

No receipt migration is required. Use `resume --summary --group-by-reason` or `groupByReason: true` for [grouped actions](handoff.md). Remove the option when returning to 1.27.0. Default summaries keep their original shape.

## Upgrading to 1.27.0

Existing branch records need no migration. New [branch choices](merge.md) can link a plan and optional failure. Handle the additional `plan-conflict` finding and optional side-specific `reuse` results. Older clients cannot evaluate these links. Omit the new input fields on downgrade and preserve the original receipts for review with 1.27.0.

## Upgrading to 1.26.0

No data migration is required. Enable `--explain-evidence` or `explainEvidence: true` for [analysis details](reuse.md). Remove the option before using older clients or servers. Stored graph inputs and receipts remain compatible.

## Upgrading to 1.25.0

The existing `phraseCandidates: true` session option and `mcp --phrase-candidates` flag remain opt-in. Large sessions can report more full scans during preparation. Do not rely on filtering starting on a specific query. No tool, receipt or index format changes are required. To roll back, disable the option or restore 1.24.0 and regenerate the cache.

## Upgrading to 1.24.0

Keep original receipts and test logs. Before regenerating, use `llmnav revalidate <scope-receipt> --mode full` to replay an old scope and `llmnav resume <handoff-receipt>` to inspect each step. A conflicting saved success now requires review. Regenerating can change the selected view. Select explicitly and verify again when stale. No receipt migration is needed. If returning to 1.23.0, regenerate its cache and manually review positive reuse reports because that release can accept a contradictory status.

## Upgrading to 1.23.0

Regenerate the baseline before editing. Add `--normalized` only if the consumer accepts the optional `normalizedWarnings` list. To roll back, remove the option, restore 1.22.0 and regenerate. No changes to receipts or source cards are required.

## Upgrading to 1.22.0

Regenerate the project cache after updating. The default tool list stays unchanged. Enable [pre-edit comparisons](agent-integration.md#pre-edit-comparisons) only for trusted hosts allowed to read local decision history. To roll back, remove the host option or flag, reinstall 1.21.0 and regenerate. No record migration is needed.

## Upgrading to 1.21.0

Update the package and regenerate the project cache. Original receipts and the existing recall index still work. Only an explicit paged rebuild writes the compact v2 recall index. To roll back, stop using the new options, restore 1.20.0 and regenerate. Earlier readers ignore v2 and scan within their original limits. You can rebuild the old index if the history fits. Never delete original receipts to reset a cursor.

## Upgrading to 1.20.0

From 1.19.0, update the package and regenerate the local cache. No receipt, host or primary index conversion is required. The default reuse candidate response is unchanged. To roll back, remove the optional history flags and API options, restore 1.19.0 and regenerate.

## Upgrading to 1.19.0

From 1.17.0, 1.16.0, 1.15.0, 1.14.0, 1.13.0, 1.12.0, 1.11.0, 1.10.0, 1.9.0 or 1.9.0-alpha.1, update the package and regenerate the cache. From 0.x, migrate the host and CLI together using the selection steps below. Pin `llmnav@0.20.11` if you still depend on ID-only calls. The following sections trace the changes introduced during development.

## 1.2 reuse preview

No card, registry, selection receipt or primary-index conversion is needed. Regenerate with the preview. Older patches can only be observed with a previous selection, never credited as planned work. To roll back, disable the optional reuse tool, preserve the local reuse folder, restore 1.1 and regenerate. See [reuse review](reuse.md).

## 1.1 selection history preview

Regenerate the cache after upgrading. Keep `.llmnav/ids.jsonl` and the existing source cards intact. The selection commands only read lifecycle records. Existing 1.0 refs work as review inputs. A ref alone cannot restore an earlier role or constraint. To retain that evidence for future work, use `remember` while the ref still matches the current card.

Keep `.llmnav/local/` out of version control. Save the returned receipt ID in the local handoff or use [recall](cli.md#llmnav-recall) with a current reference. Only explicitly saved selections persist under `.llmnav/local/selections/`. The records contain project details, have no automatic expiry, and are separate from generated caches. A local digest detects changes to stored bytes, not the identity of their author.

To roll back, stop calling the selection commands and disable the optional review tool. Preserve or move the local selections directory for later use. Restore the 1.0 preview and regenerate its cache. No source, registry or verification receipt rewrite is necessary. The original ref still fails when stale. Removing a selection record prevents further comparison using that receipt.

## 기존 호출 진단

`llmnav migrate --check --json`의 `clientWarnings`는 package.json 스크립트와 관리 블록 안의 `--view` 없는 show/context 호출을 찾아요. AGENTS.md, CLAUDE.md, Copilot, Cursor와 .llmnav/AGENT_INSTRUCTIONS.md를 확인해요. 파일당 1 MiB까지 읽고 링크는 따라가지 않아요. 경고에는 실행문이나 파일 내용을 싣지 않아요.

`required`와 `ok`는 생성 파일의 이관 상태를 나타내요. `--write`도 클라이언트 코드를 수정하지 않아요. 경고가 남으면 `doctor`의 `navigation-client` 항목이 실패해요. 동적으로 조립하는 호출, 외부 호스트와 ESM 소비자는 실제 입력으로 별도 검사하세요.

## 1.0.0-alpha.1 selection preview

LLMNav 1.19.0 requires a selected view on follow-up lookups. Keep a working 0.x environment available for rollback.

1. Save your dependency lock, host wrapper, tool definitions, managed instructions and any uncommitted edits. Test in a separate checkout. Keep the existing `llmnav/1` cards, ID registry, order, config and schema 1 primary index contract.
2. Install `llmnav@1.19.0` and its matching host together. Run `llmnav migrate --check` and inspect generated changes. Run `llmnav migrate --write` after validation. Refresh only the instruction adapters used by the project. Review managed blocks and run `llmnav doctor`. Cache migration cannot rewrite external consumers.
3. Find old show/context calls in scripts, editor tasks, session wrappers, tool transcripts and prompt templates. Keep the ref returned by the selected query hit. When only an old ID survives, treat the previous choice as unverified. Review the current candidate with `resolve` before making a new selection.
4. Check schema 9 through `llmnav tools --json` or the MCP initialize capability `experimental.llmnav.toolSchemaVersion`. Check the required ref property on both tools. Reject a missing or incompatible version in the host. Standard MCP clients that omit this optional extension still receive strict input validation. The MCP protocol and operation response versions are unchanged.
5. Try an unchanged selection, then edit its source and confirm that follow-up fails. Rebuild the generated evidence, review what changed and explicitly select again. Never refresh a view inside a retry loop.

| Consumer | 0.x | 1.19.0 |
| --- | --- | --- |
| CLI | `show <id>`, `context <id>` | Copy `<repo/id> --view <view>` from query or `resolve <id>` into either command. |
| ESM | `showProjectCard(root, id)`, `buildContext(root, id)` | Pass the selected hit's ref instead of id. For an intentional current lookup use `await resolveProjectRef(root, id)`. |
| Session | `session.show(id)`, `session.context(id)` | Keep the ref from session.query or session.resolve. Pass that exact object to show/context even after refresh. |
| Agent | `{id}` | Use `{ref}` with llmnav_show and llmnav_context. Only llmnav_resolve accepts a bare semantic ID for explicit selection. |

A ref contains repo, id and an opaque view bound to the selection. Views depend on the primary index, effective graph, configuration, lexical aliases, lifecycle records, imported graph inputs and generated source inventory. They contain no wall clock or absolute checkout path. The same content can reproduce the same view. Deleting and recreating byte-identical files cannot be distinguished from leaving them untouched. A view grants no authority. External nodes describe the imported graph only.

A plain query searches the generated snapshot and may yield a null ref when evidence is unavailable. Pure index queries return unbound candidates. Synchronous sessions read their pinned snapshot until refresh. Async show/context, resolve and source-backed queries compare live inputs against the selected inventory. This conservative check reads the entire configured source set and may reject unrelated edits. It is not an atomic guard on a later editor write. Source-backed queries discard all windows on mismatch. Missing evidence requires regeneration. Changed content requires a review. CLI exit codes are 2 for invalid arguments and 1 for unsuccessful lookups. Agent codes are LNVAP002 for invalid input, LNVAP412 for stale selection and LNVAP428 for unverifiable evidence.

### Rollback

Stop the 1.x server and restore the old package, host, tool definitions, lock and managed instructions together. Keep 1.x refs separate from old ID-only records. Regenerate the cache using the restored version with `llmnav generate --full`, run `llmnav doctor`, and verify a known query. Restore a saved worktree if necessary. Do not edit generated schema versions by hand.

## Upgrade to 0.7

No source-card migration is required. Keep every `llmnav/1` comment and the existing `.llmnav/cache/index.json` consumer contract.

Upgrade and regenerate:

```sh
npm install --save-dev llmnav@^0.7.0
npx llmnav init --agents all
npx llmnav migrate --check
npx llmnav migrate --write
npx llmnav doctor
```

The migration planner preserves the `llmnav/1` source comments and schemaVersion 1 primary-index contract. It reports incompatible or missing generated formats before applying a full transactional regeneration from canonical source. Initialization refreshes the managed agent protocol so structured-tool hosts learn the trusted-root boundary. Volatile `state/`, `.transactions/`, and `generation-transaction.json` remain ignored.

Review `migrate --check --json` during the first upgrade. Exit status 1 means generated formats need migration or source validation prevents a safe write. `migrate --write` stages and verifies a complete replacement before swapping the cache, and a repeated write is a no-op. Existing cards are reported as added only when no previous compatible primary index exists. `LNV009` remains a non-failing contract-fingerprint review signal.

Do not delete `index.json`, rewrite semantic IDs, or copy generated paths or graph edges into comments. The migration command never edits source cards or the semantic ID registry; it upgrades disposable generated formats from their canonical inputs.

## Do not annotate the whole repository

The fastest way to destroy LLMNav's value is a campaign that adds a card to every declaration. It creates search-term competition, maintenance burden, and larger prompts before the repository has evidence that those cards help.

Adopt it in measured layers.

## Phase 1: baseline

Collect 20 to 50 historical coding tasks before adding cards.

Record:

* first correct file or symbol rank
* number of files opened
* grep or search calls before the correct location
* uncached input tokens when available
* task success and test result

These tasks become the first `.llmnav/eval/queries.jsonl` entries.

## Phase 2: architecture cards

Add one `module` card to each domain boundary that agents routinely confuse.

Prioritize ownership and exclusions. A strong module card prevents an agent from entering an adjacent service with similar vocabulary.

Generate the repository core catalog and update agent instructions.

## Phase 3: high-cost behavioral boundaries

Add `symbol` or `file` cards to:

* authentication and authorization flows
* money and credit accounting
* privacy access and deletion
* migrations and compatibility boundaries
* external provider orchestration
* event consumers with idempotency requirements
* concurrency-sensitive state transitions
* algorithms with non-obvious invariants

Require test relations for auth, money, and privacy cards.

## Phase 4: aliases

Read failed and low-ranked historical queries. Add aliases when the task language uses product terminology, local language, abbreviations, or retired names that source identifiers do not contain.

Do not add aliases for every synonym an LLM can invent. Add phrases observed in real tasks.

## Phase 5: search gates

Turn `llmnav eval` into a required CI check after the benchmark contains representative tasks.

The initial default gates are not sacred. Raise them when the repository's query set is broad enough that a higher score reflects real navigation quality.

## Phase 6: selective expansion

Add cards only when one of these is true:

* repeated task queries fail to retrieve a boundary
* a high fan-in symbol is hard to identify by name
* a serious bug was caused by an unstated invariant
* agents repeatedly edit the wrong adjacent module
* a semantic workflow or fallback is invisible to syntax

A missing card should have a concrete navigation failure behind it.

## Existing JSDoc and docstrings

Keep human-facing API documentation. LLMNav sits before it and serves a different purpose.

```ts
/* llmnav/1 symbol
id=auth.session.rotate
role=Rotate one refresh-token family atomically and reject replayed tokens.
search=refresh token|token rotation|replay detection
stability=contract
*/
/** Rotates a refresh token and returns its replacement. */
export async function rotateSession() {}
```

Do not copy full JSDoc into `role`. Do not add LLMNav fields to generated API documentation unless the output has a clear consumer.

## Renames and moves

Keep the semantic ID unchanged.

Run generation to update path, line, signature, structure hash, and body hash.

A rename that leaves behavior intact should usually produce no semantic hash change.

## Splits and merges

When one capability splits, mark the old registry record as replaced.

```json
{"id":"billing.credit.charge","state":"replaced","by":["billing.credit.reserve","billing.credit.capture"]}
```

A multi-target replacement is intentionally ambiguous. `show` reports every candidate and `context` requires the caller to choose one; LLMNav never treats array order as semantic priority. Use `redirect` when exactly one successor should resolve automatically.

When an old name redirects to one capability:

```json
{"id":"auth.session.renew","state":"redirect","to":"auth.session.rotate"}
```

Never assign a retired ID to unrelated new code.

## 1.2 to 1.3

Failure links are opt-in and local. Never infer a rule from earlier receipts. Check for `llmnav_failure` in the schema 9 tool list before use. To roll back, stop recording and reviewing failure links. Keep original selections, plans and verification receipts intact. See [failure review](failure.md).

## 1.3 to 1.4

Local handoffs are optional. Import a Markdown task list as unverified items and check for `llmnav_resume` in the schema 9 tool list before use. Previous clients can ignore handoffs. Retain the readable list and original verification evidence when rolling back. See [session recovery](handoff.md).

## 1.4 to 1.5

Import old exception lists as unverified handoff items. Approvals and revocations stay local and must be retained together. Check tools/list for the optional schema 9 tool `llmnav_exception`. On rollback, stop applying these exceptions and return to manual review. See [design exception review](exception.md).

## 1.5 to 1.6

Start recording a shared selection before parallel work. Do not reconstruct missing ancestry. Check tools/list for optional `llmnav_merge`. On rollback, skip merge review and preserve the base, both branches and resolution receipts together. See [merge review](merge.md).

## 1.6 to 1.7

Qualified graph names remain candidates. Opt in with a trusted host list and a joint test. Only use the optional schema 9 tool `llmnav_combination` when advertised. On rollback or disconnection, withhold external approvals and keep the local combination records, original verification and logs. See [joint verification](combination.md).

## 1.7 to 1.8

Replay selected existing receipts with `decision-index`. Start in comparison mode and check for the optional schema 9 tool `llmnav_revalidate`. On rollback, bypass `.llmnav/local/revalidation/` and use the original individual review commands. See [decision revalidation](revalidation.md).

## 1.8 → 1.9

기존 영수증과 색인, 기본 전체 대조 방식은 그대로 유지돼요. [반복 검증 캐시](decision-cache.md)는 선택 사항이에요. 1.8로 돌아갈 때는 호스트에서 `decisionCache`와 `cacheScope` 및 새 API import를 제거하거나 MCP 실행 옵션에서 `--decision-cache`를 빼고 이전 버전으로 재시작하세요. 저장된 기록을 변환할 필요가 없어요.
