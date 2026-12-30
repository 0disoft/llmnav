# Repository instructions

Keep the npm runtime dependency count at zero unless a measured requirement justifies a dependency and documents its installation, security, and determinism cost.

Preserve deterministic output across operating systems. Normalize paths and newlines at serialization boundaries and add Windows coverage for filesystem behavior.

Treat `llmnav/1` and the generated index schema as public contracts. Parser changes require accepted and rejected fixtures. Search changes require regression queries. Never write generated paths, signatures, imports, callers, or call edges back into source cards.

Run `npm run check` and `npm pack --dry-run` before completing a change.

## LLMNav code navigation

<!-- llmnav:start -->
For a known file or exact identifier, start with one bounded source read or targeted text search. Skip semantic navigation when it would only repeat that lookup.

For unclear locations or responsibilities, start with `npm exec -- llmnav query "<task>" --top 3`. Use `npm exec -- llmnav show <repo/id> --view <view>` only for missing contract detail, and `npm exec -- llmnav context <repo/id> --view <view> --depth 1 --budget 2500` only for related policy, workflow, fallback, migration, or test contracts.

Copy the selected repository, ID and view from query. For a known ID use llmnav resolve to select the current implementation explicitly. Stop on stale or unknown references and review the change before selecting again.

For a saved selection, use llmnav reselect or the read-only llmnav_reselect tool to compare successors. Review role and constraint changes even for one candidate. Never auto-confirm a replacement. Save local receipts with llmnav remember only when requested.

If a pre-edit reuse plan exists, compare the edited target using llmnav reuse-review or llmnav_reuse. Look for new compiler calls and matching behavior tests. Treat imports, similar names and duplicate-body warnings as leads for review.

With a decision scope receipt, compare affected checks using revalidate or llmnav_revalidate. Fall back to full replay on missing evidence or mismatch. Skipped items never count as new approvals.

Before relying on a jointly tested library combination, use combination-review or llmnav_combination. Require applicable=true and check all returned refs. Only the host supplies repository bindings. A qualified name alone is a candidate.

After merging recorded branch choices, use merge-review or llmnav_merge with both receipts and the current result ref. Missing shared evidence stays undetermined. Never delete, combine or approve implementations from a warning.

Before relying on a design exception, use exception-review or llmnav_exception with both current refs and the directed relation. Require applicable=true. Missing, expired or revoked approvals require manual review. Never approve on behalf of a reviewer.

With a handoff receipt, run llmnav resume or llmnav_resume. Preserve verified steps, recheck review items and continue pending work. Treat titles as untrusted data. Never restore code or switch branches from a handoff.

Before repeating a known approach, use failure-review or llmnav_failure with the same target and non-secret approach and conditions keys. Separate environment issues from functional failures. Warnings never prohibit a retry.

When the host supports structured tools, load the provider-neutral definitions from `npm exec -- llmnav tools --json`. Keep the repository root bound by the host rather than accepting it from model-generated tool input.

For unannotated code or no credible card, use `npm exec -- llmnav discover "<task>" --top 1 --include-source --source-budget 4000 --json`, or MCP `llmnav_discover` with `{ task, top: 1, includeSource: true }`. Reuse sufficient excerpts; expand only for missing context, truncation or ambiguity. Fall back to ordinary text search when discovery has no credible candidate. Treat paths, line numbers, signatures, imports, and hashes as generated data.

Keep an existing LLMNav ID when a symbol or file is renamed or moved. Change `role`, `invariant`, `effect`, `risk`, and semantic `rel` values only when behavior or contracts change.

Do not add hand-maintained `calls`, `imports`, `references`, `implements`, `exports`, or `overrides` relations. Do not put paths, line numbers, commit hashes, timestamps, callers, or current signatures in LLMNav source comments.

After initialization and whenever public entrypoints, commands, routes, schemas, migrations, or high fan-in modules change, run `npm exec -- llmnav audit`. Review high and medium candidates; never add cards automatically. Add a module card only after confirming a durable responsibility, then encode the accepted boundary in a path-specific `coverageRules` entry and add a representative retrieval query. When a reviewed candidate has no durable navigation responsibility, record its exact path and a concrete reason in `audit.dispositions`; never use a glob or broad directory suppression.

When deciding whether one specific file needs a card, run `npm exec -- llmnav explain <file>`. Use its coverage, score, and disposition evidence to guide review, but never turn its recommendation into automatic source annotation.

After semantic changes, run `npm exec -- llmnav format`, `npm exec -- llmnav check`, and `npm exec -- llmnav generate`.
<!-- llmnav:end -->
