# Changelog

All notable changes to this project are documented here.

The npm package follows Semantic Versioning. The `llmnav/N` source protocol is versioned independently.

## [1.29.0] — 2027-01-01

- Added paired version comparisons for reuse and handoff studies. Scripted controls, missing reviews and insufficient samples cannot establish model improvements. Receipt formats are unchanged.
- Handoff summaries now require human review for linked plan conflicts and unreadable branch plans. Invalid recall and candidate arguments return CLI status 2. Paged index rebuilds identify the record whose evidence failed validation.

## [1.28.0] — 2027-01-01

- Added optional reason and action groups to single and multi-receipt handoff summaries. Grouped lookups share one source scan while checking each receipt separately.

## [1.27.0] — 2027-01-01

- Merge reviews compare explicitly linked branch plans, failure evidence and current reuse candidates. Conflicting plans can appear alongside duplicate implementations. Review remains read-only.

## [1.26.0] — 2027-01-01

- Added optional analyzer capabilities and evidence gaps to analysis, reuse candidates and read-only reuse reviews. Existing graph files, receipts and reuse decisions stay unchanged.

## [1.25.0] — 2027-01-01

* Build the opt-in session phrase filter in bounded slices. Searches scan all documents until both passes finish. A successful refresh cancels queued work for the previous snapshot.

## [1.24.0] — 2027-01-01

* Share receipt version and integrity checks across handoff and decision replay. Reassess saved reuse claims against the plan, current sources and test evidence before marking a step complete. Existing v1 records need no conversion.

## [1.23.0] — 2027-01-01

* Add opt-in `duplicates --normalized` and `reviewDuplicates(root, { normalized: true })`. Consistent identifier renames produce separate advisory candidates. Exact warnings and the default JSON remain unchanged.

## [1.22.0] — 2027-01-01

* Hosts can opt into the read-only `llmnav_reuse_candidates` tool for pre-edit comparisons. The default 18 tools, generated prompt bundle tool list and schema version 9 stay unchanged.

## [1.21.0] — 2027-01-01

* Page through local history with inventory-bound recall cursors. Build an optional compact index for up to 16,384 directory entries and use it for pre-edit reuse checks with `--indexed`. Existing lookup defaults and original receipts stay unchanged.

## [1.20.0] — 2027-01-01

* Add optional history diagnostics and a configurable lookup limit to `reuse-candidates` and `findReuseCandidates`. Default output, ranking and stored receipts remain unchanged.

## [1.19.0] — 2026-12-31

* Keep unavailable optional reviews separate from handoff completion, check live evidence last and validate both forms of resume options.
* Keep explicit exclusion searches out of reuse recommendations and skip the optional phrase index below 1,000 cards.
* Add opt-in [handoff summaries](docs/handoff.md) with live checks, historical lookup and explicit evidence links. Original receipts, default resume output and MCP schema 9 are unchanged. The 1.18 optimization did not meet its performance gate.

## [1.17.0] — 2026-12-31

* Request [revalidation guidance](docs/revalidation.md) with `revalidate --explain` or `explain: true` in ESM. Use `mcp --explain-revalidation` for MCP. Decision hashes and exit codes are unchanged.

## [1.16.0] — 2026-12-31

* Opt in with `llmnav mcp --phrase-candidates` or `createProjectSession(root, { phraseCandidates: true })` to narrow repeated exact phrase searches in project sessions with bounded in-memory candidate lists. Ranking and generated index formats are unchanged.

## [1.15.0] — 2026-12-31

* Add [duplicates](docs/cli.md#llmnav-duplicates) and `reviewDuplicates` for advisory change-scoped exact body comparisons. Python ranges require an explicit interpreter. Reuse decisions and MCP contracts are unchanged.

## [1.14.0] — 2026-12-31

* Add `reuse-candidates` and `findReuseCandidates` to [review existing providers before editing](docs/reuse.md). Keep selection, plan recording and approval explicit.

## [1.13.0] — 2026-12-31

* Add [recall](docs/cli.md#llmnav-recall) and `recallRecords` for bounded local lookup of saved selections, plans, reviews and handoffs. Optional indexing keeps original receipts unchanged. MCP tool schema 9 is unchanged.

## [1.12.0] — 2026-12-31

* Add opt-in [evaluation diagnostics](docs/cli.md#diagnosing-misses) for local aliases, missing IDs, ranking and unexpected hits. Expand Korean task vocabulary and evaluation cases in this repository only.

## [1.11.0] — 2026-12-31

* Bind tool schemas, operation keys and MCP session requirements together. Reject duplicate or missing handlers at startup. The 18 public tool definitions, tool schema 9 and operation envelope 1 remain unchanged.

## [1.10.0] — 2026-12-31

* Add a [paired reuse pilot](docs/reuse.md) for independent patch review, forbidden calls and repeated session work. Retain legacy 0.20.11 evaluation arrays. Runtime APIs and schemas are unchanged.

## [1.9.0] — 2026-12-30

* Publish the 1.9.0-alpha.1 feature set on the default npm channel. No runtime API changes since that build.
* **Breaking change from 0.x** — pass the selected view with follow-up lookups and upgrade host tools to schema 9. See the [migration guide](docs/migration.md) before upgrading.

## [1.9.0-alpha.1] — 2026-12-30

* Check live session views before async follow-ups and source excerpts. Diagnose ID-only script and managed instruction calls during migration and doctor checks.
* Align the typed host with repository and cache options, identify invalid CLI files and isolate preview releases on the next tag.
* Add opt-in host memory caching for confirmed checks with live evidence hashing, scoped isolation and sampled full replay. A mismatch clears and disables the handle.
* Expose changed evidence and original decision references. Add a dedicated stdio option and a repeat latency benchmark against 1.8.

## [1.8.0-alpha.1] — Unreleased

* Trace local decision receipts, merge parents, verification inputs and host-bound repository combinations. Recheck affected decisions and compare against full replay by default.
* Fall back to full replay for incomplete or cyclic evidence. Retire mismatched derived indexes without modifying original decisions. Add read-only llmnav_revalidate and a synthetic check-count benchmark.

## [1.7.0-alpha.1] — Unreleased

* Capture a sorted combination of host-bound consumer and provider references, contracts and file inputs. Record and recheck local caller-reported integration evidence without writing to providers.
* Add read-only llmnav_combination and evaluate one-sided updates, name collisions, offline providers and rollback. Incomplete combinations return unknown.

## [1.6.0-alpha.1] — Unreleased

* Record a shared selection before parallel work and review two branch choices against a merged target. Report possible duplicate implementations, provider divergence and differences in exception use.
* Save explicit resolutions with both parents. Add read-only llmnav_merge and a clean-merge evaluation script. No automatic code edits or approval transfer.

## [1.5.0-alpha.1] — Unreleased

* Record local design exceptions for two selected implementations and a directed relation. Check evidence, expiry and revocation with explicit fresh refs. Import old exception lists for manual review only.
* Add the read-only llmnav_exception tool and an evaluator for invalid reuse and unnecessary review.

## [1.4.0-alpha.1] — Unreleased

* Save local handoff lists, import unverified Markdown items and resume with live verification checks. Add the optional read-only llmnav_resume tool. No branch or source restoration.
* Evaluate paired session recovery, false completions and unnecessary rework across interruptions, branch changes and partial reversions.

## [1.3.0-alpha.1] — Unreleased

* Link reviewed functional and environment failures to reuse plans, target views and caller-reported test results. Add local failure-record, failure-review and the optional read-only llmnav_failure tool. Retries remain allowed.
* Score repeated failures and blocked corrected retries separately in paired evaluations.

## [1.2.0-alpha.1] — Unreleased

* Compare an explicit pre-edit choice with the resulting target ref, compiler calls and plan-bound verification evidence. Report possible copied bodies separately. Local CLI and ESM recording is opt-in. The additive llmnav_reuse tool only reviews.
* Add paired evaluation of independently reviewed outcomes. No default enforcement or performance claim.

## [1.1.0-alpha.1] — Unreleased

* Add opt-in local selection receipts and explicit review of renamed, split, merged and retired modules. CLI and ESM can record a reviewed choice. MCP and provider-neutral hosts gain a read-only reselect tool. Existing schema 9 inputs and the operation envelope remain unchanged.

## [1.0.0-alpha.1] — Unreleased

* Require a repository-qualified selection and view for CLI, ESM and agent show/context calls. Query results include refs. Resolve explicitly selects a current ID. Tool schema 9 keeps operation envelope 1. Regenerate navigation evidence before using the preview. See [migration](docs/migration.md).

## [0.20.11] — 2026-10-28

### Changed

* Skip graph-bonus adjacency construction when semantic search has no scored seeds. Queries without matching cards previously copied and sorted all graph edges and built both directions of adjacency before returning no results. On a sorted 4,096-edge fixture, an unmatched query now reads edge `from` fields 4,096 times for compatibility validation instead of 20,478 times including expansion. The skipped phase also avoids constructing 8,192 adjacency entries. Endpoint reads are measured by the regression; adjacency-entry counts follow the allocation sites. Nonempty matches still expand graph neighbors and retain their bonus reasons; the regression checks an unmatched query before and after a matching query. Results, scores, ordering, graph compatibility checks and filesystem I/O are unchanged.

## [0.20.10] — 2026-10-28

### Fixed

* Merge configuration keys as own data properties and consult only existing own properties. A JSON `__proto__` member previously changed the merged object's prototype and disappeared from unknown-key validation. It now remains visible to the existing validator and is rejected at the root and nested settings boundaries. Normal partial overrides, cloned arrays and input ownership are preserved; inherited names such as `constructor` no longer enter recursive merging. Tests cover prototype identity, special own keys, unchanged inputs, accepted partial configuration and seven rejected injection locations.

## [0.20.9] — 2026-10-28

### Fixed

* Append parsed list values individually instead of expanding an entire list into function arguments. A source file with 200,000 search values (800,103 bytes, below the 16 MiB parser limit) previously threw `RangeError` before card-size validation. It now reaches the existing `LNV013` size diagnostic. The five list fields preserve trimming, order and duplicates; source and card byte limits remain unchanged. Regression tests cover collection and real project scanning followed by validation.

## [0.20.8] — 2026-10-28

### Fixed

* In MCP auto-generation mode, a failed snapshot load now invalidates preparation readiness for the next request even when source stamps are unchanged. Removing a warmed session's primary index previously left every subsequent request failing until a source edit or server restart. The next request now performs one shared generation, restores the index and reloads the session; healthy unchanged requests still skip generation. The original failing request remains an error, cancellation and deadlines retain their existing owners, and read-only MCP mode never regenerates artifacts. Regression coverage includes real cache deletion, unchanged source bytes, concurrent recovery subscribers and the healthy request after recovery.

## [0.20.7] — 2026-10-28

### Changed

* Bound production query explanation accumulation to the first six distinct reasons per target at both alias collection and score accumulation, rather than retaining every hit until final rendering. Scores still accumulate in their original order, and ranking, relation seeds and displayed explanations remain unchanged. A regression with 4,096 repeated query tokens reduced the largest retained score-reason array from 4,102 entries to 6; alias cases cover 5, 6, 7 and 4,096 normalized matches with duplicate targets. This bounds explanation storage, not total query memory or posting traversal work. Differential checks compare complete results with the unchanged legacy scorer.

## [0.20.6] — 2026-10-28

### Changed

* Keep full-scan declaration line indexes local to one file instead of retaining every index in the parallel read results. Build an index only for a file's first symbol card and reuse its scan budget for subsequent symbol cards. Reachable declaration-index storage changes from O(total source lines) to O(largest file's lines); returned sources, cards and declarations remain unchanged. An isolated Windows/Node v24.18.0 injected-read fixture with 16 files, 200,000 lines per file and 6,400,000 source bytes reduced the additional heap retained after forced GC just before the last source read from 32,595,320 to 643,632 bytes. This measures one scan phase, not total RSS or end-to-end peak memory; source text remains retained by the public scan API. Reproduce the regression gate with `node --test --test-name-pattern="source scan does not retain" tests/performance.test.js`.

## [0.20.5] — 2026-10-28

### Changed

* Index distinct discovery query tokens once and probe candidate vocabularies for long queries instead of scanning every absent term for every declaration. Short queries and dense-match cases retain the query scan; the selection accounts for candidate sorting cost. Restore original query-token order before scoring to preserve addition order, explanations, field precedence, duplicate handling, ranking and excerpts. A synthetic regression with 100 declarations plus one file candidate and 2,000 absent terms removes 606,000 absent-term `Set.has` calls and performs 1,202 candidate-token `Map.has` calls instead. This measures matching work, not end-to-end or agent latency. Filesystem I/O is unchanged; the per-query ordinal map adds O(query token count) storage.

## [0.20.4] — 2026-10-28

### Fixed

* Preserve an existing regular file's ordinary POSIX access bits (`rwx`) when atomically replacing sources, configuration and control files. Previously replacement used `0666 & ~umask`, so formatting could remove executable bits from `0755` scripts or broaden `0600` access to `0644` under umask `0022`. Create the temporary file with the target's access bits and restore them on its open handle after writing to account for restrictive umasks. Permission failures close the handle, retain the original target and clean up the temporary file. New files retain default creation permissions; special set-id bits are not copied. Each existing-file replacement adds one `lstat` and one handle `chmod`, with unchanged O(source bytes) work. Windows regressions verify permission arguments, operation ordering and failure cleanup; the native POSIX mode/umask integration test is skipped on Windows.

## [0.20.3] — 2026-10-28

### Fixed

* Honor the optional `removeEventListener` method in the public `AbortSignalLike` contract when compiler and Git subprocesses close. A supported structural signal without that method previously threw an uncaught `TypeError` from the close event and terminated the host process even after a successful command. An isolated-process regression verifies success, command failure, spawn failure, timeout, cancellation reason identity and the public history API; native signal listener cleanup remains covered. Required signatures and runtime dependencies remain unchanged.

## [0.20.2] — 2026-10-28

### Fixed

* Recheck symbolic-link traversal before enumerating descendant directories and before consuming sources in full scans, incremental scans and formatting. A directory replaced by a Windows junction or POSIX directory symlink after its parent was listed could previously import external source cards and publish a successful index. Deterministic replacement tests cover both pre-directory and post-file enumeration boundaries, reject before external source reads and preserve published state. Each added guard performs up to one `lstat` per relative path component; path checks remain point-in-time checks rather than an OS-atomic filesystem sandbox.

## [0.20.1] — 2026-10-28

### Fixed

* Stop rebuilding retained compiler diagnostics after their 1,048,576 UTF-16 character cap is full. Continue draining stderr, preserving the exact diagnostic prefix, exit errors, Unicode truncation, timeout and cancellation behavior. This removes one prefix concatenation and slice per discarded chunk without adding dependencies or changing subprocess I/O volume. In a local Windows/Node v24.18.0 synthetic test emitting 64 MiB of ASCII stderr, three alternating baseline/current runs reduced median elapsed time from 1,168.96 to 386.23 ms and parent CPU time from 985 to 187 ms. Reproduce with `node benchmarks/compiler-diagnostics.js f2e94a5`; these timings describe diagnostic flooding, not normal compiler throughput.

## [0.20.0] — 2026-10-28

### Added

* Add opt-in live source windows to provider-neutral/MCP `llmnav_query`. `includeSource:true` plus literal `sourceTerms` returns compact semantic cards and bounded code evidence across files in one call. The default 12,000-byte UTF-8 source budget, explicit omissions, source hashes, window merging and bounded retained file/window counts aim to replace follow-up source reads. Default query results and CLI query options remain unchanged. Tool schema version advances to 8; runtime dependencies remain zero.
* Prioritize query-source matches outside literal/comment masks and suppress files matching only much broader terms. Keep bounded per-term path summaries during selection, then reread at most twelve files for focused windows. Report excluded files explicitly and preserve literal-only searches; the selection remains heuristic.

## [0.19.20] — 2026-10-28

### Changed

* Defer session-owned graph adjacency until a query or context actually traverses relationships. Root-only context (`depth:0` or `maxEdges:0`) skips adjacency sorting and legacy reverse-relation construction. The first real traversal still caches adjacency per snapshot, while public mutable graph inputs remain uncached. Outputs, ranking and limits are preserved. A 100-edge regression reduces sorted edges for session setup plus two root-only project contexts from 300 to zero; the first expansion sorts 100 and repeated expansion sorts zero. Graph/index loading and validation costs remain.
* Add a controlled multi-file policy repair evaluation with six accepted agent edits. Required semantic search used 17.0% more total input and 15.8% more elapsed time than the earlier ordinary cohort; uncached input was lower alongside a higher uncontrolled cache share. Document the separate cohorts, preserved repair patches, setup costs and limits of attribution.

## [0.19.19] — 2026-10-28

### Fixed

* Ignore out-of-repository ancestor `package.json` probes during TypeScript configuration resolution without reading them. A parent manifest could previously abort valid package-based config chains, including on Windows CI. Explicit external configuration files and escaping configuration symlinks remain rejected. Regression coverage compares unchanged graphs and diagnostics with absent, valid, and malformed parent manifests and retains the external-config rejection check.
* Canonicalize the TypeScript worker's repository root and selected source paths together with native realpath before checking containment and file identity. The non-native implementation can preserve Windows 8.3 ancestor names such as `RUNNER~1`, making package-based configurations appear to escape the repository. Real directories, directory aliases, and Windows short paths now produce identical declarations, references, diagnostics, and consumed-input hashes; rejected configurations report both requested and physical paths.

## [0.19.18] — 2026-10-28

### Documentation

* Rework the README around live discovery, selective semantic adoption, and task-oriented navigation. Add accessible SVG workflow and real CLI-output illustrations, integration and language support tables, and links to measured evaluation limits. Align the quick start with optional navigation and npm/Bun installation, remove unresolved relation targets from its starter card, add an analyzer selection table, and refresh the FAQ's analysis execution and token-cost guidance. No navigation behavior or public schemas change.

## [0.19.17] — 2026-10-28

### Fixed

* Validate generated graph node identities, roles, and renderable definition fields before accepting a navigation graph. Previously a graph containing `nodes: [null]` passed compatibility checks and then threw a TypeError during node resolution; malformed definition arrays could similarly break context rendering. Invalid graphs now follow the existing optional-graph fallback to reviewed cards, even when the manifest hash matches the file. Regression coverage rejects 14 malformed or sparse node/definition shapes, checks three hash-matched malformed artifacts across project/session navigation, and confirms graph and manifest bytes remain unchanged. Existing snapshot validation reuse, graph ranking, and incremental generation remain covered by related tests.

## [0.19.16] — 2026-10-27

### Fixed

* Reuse bounded selection for semantic search seeds and final ranking instead of sorting every positive match twice. Seed ties retain card order; displayed ties retain semantic-ID order, and relation bonuses still run before final selection. A deterministic 20,000-card fixture with `top: 3` reduced sorted result rows from 40,000 to six. On native Windows, after warmup, median prepared-query time across seven measured runs changed from 138.2 ms to 80.8 ms with identical serialized output SHA-256; these are local fixture timings. Ranking selection now uses O(N log(K + 1)) time and O(K) live selection space for fixed seed count, while the existing score map remains O(N). Regression cases compare against full-sort legacy results for four result limits across token, alias, excluded-scope and unmatched queries, preserve caller inputs, and cap sorted rows at requested results plus three seeds.

## [0.19.15] — 2026-10-27

### Fixed

* Reuse the validated, normalized compiler graph when loading schema 2/3 imports instead of normalizing every definition, reference, and metadata record twice. A deterministic 11,551,400-byte fixture with 20,000 definitions and 40,000 references reduced full-graph sorts from four to two and sorted rows from 120,000 to 60,000. On native Windows, median loader time over five measured runs after warmup changed from 1,242.6 ms to 752.7 ms; serialized output SHA-256 stayed identical and each load still read one graph file and one source file. These are local fixture timings. Regression tests bound full-sort work while preserving schema 1/2/3 output, duplicate references, metadata, content hashes, validation-before-source-I/O, stale-input diagnostics, and cancellation reasons.

## [0.19.14] — 2026-10-27

### Fixed

* Normalize imported compiler source paths before comparing them with scanned-source hashes. External schema 2/3 indexes using safe relative aliases such as `./src/main.ts`, `src/./main.ts`, or `src//main.ts` could previously bypass snapshot consistency and combine old scanned text with newer compiler facts. Accepted path spellings remain supported. Regression coverage checks four spellings across discovery, full/incremental generation, and checks; each operation reuses its two source reads and preserves five published control paths byte-for-byte when snapshots disagree.

## [0.19.13] — 2026-10-27

### Fixed

* Bound live discovery ranking to the requested `top` count using a stable heap. Previously even `top: 1` retained every matched candidate before sorting. A generated 50-file fixture with 20,050 matches and `top: 3` now sorts only three retained candidates with identical results. Scores, path/line/source ordering, encounter-order ties, duplicates, total match counts, and source excerpts remain unchanged. Regression tests compare bounded selection against stable full sorting and cover late winners and input/output isolation. Source scanning and parsing costs are unchanged.

## [0.19.12] — 2026-10-27

### Fixed

* Include filesystem change time in MCP session stamps. Same-size in-place edits that restore modification time now refresh aliases, registry, configuration, and generated artifacts instead of serving stale snapshots indefinitely. Regression coverage checks change-time-only differences for all seven stamped inputs, unchanged-session reuse, unchanged stat counts, and real alias rewrites with restored timestamps on the native filesystem. The change adds no filesystem calls or content hashing.

## [0.19.11] — 2026-10-27

### Fixed

* Restrict optional-source `ENOENT` handling to the initial root probe. A directory disappearing during traversal now fails the scan instead of silently discarding successfully read sibling batches and publishing an incomplete index. A deterministic reproduction previously reported successful generation while dropping one of two cards even though its source still existed. Regression tests remove a directory immediately before reading it, verify byte-for-byte preservation of published control state in full/incremental and serial/parallel modes, and confirm recovery on the next generation. Initially absent optional roots remain supported. The change adds no filesystem calls or retries.

## [0.19.10] — 2026-10-27

### Fixed

* Reject unknown MCP tools and malformed arguments before loading navigation snapshots or preparing source-derived indexes. Share the agent protocol's validator and retain execution-time validation after asynchronous preparation. Previously a query missing its required task could refresh seven generated artifacts before returning `LNVAP002`. Invalid requests now make zero snapshot-load attempts, preserve generated files byte-for-byte and return the same envelopes as direct agent operations. Tests cover automatic generation on/off, unknown tools, missing/null/extra arguments, range and metadata-budget failures, and a subsequent valid request that still refreshes changed source.

## [0.19.9] — 2026-10-27

### Fixed

* Apply input backpressure to the MCP line-event queue while a tool or output drain is pending. Replace readline's default 1,024-line iterator threshold with an explicit high-water mark of one, preserving UTF-8/CRLF framing, request order, cancellation and listener cleanup. In a local reproduction with 2,000 requests carrying 16 KiB of padding per chunk, the first blocked response previously allowed 1,028 requests to be pulled; the new path pulls five (padding payload: 16,842,752 to 81,920 bytes). These counts include stream read-ahead, not measured heap usage; remaining lines in the current chunk and stream buffers still apply. The regression resumes output and checks all 2,000 response IDs in order.

## [0.19.8] — 2026-10-27

### Fixed

* Isolate MCP file-history and verification lookups from navigation snapshot loading. Previously both calls failed without a generated index despite the corresponding API operations succeeding, and automatic generation could unnecessarily prepare caches before these reads. Share the session-independent tool set with read-only annotations. Regression fixtures query a real Git commit, a matching receipt, a missing receipt and invalid input without loading a snapshot or creating generated artifacts, with automatic generation both disabled and enabled. Navigation session loads for these lookups drop from one attempt per call to zero; public tool inputs and result envelopes are unchanged.

## [0.19.7] — 2026-10-27

### Fixed

* Bind schema 2/3 compiler input validation to the source content already scanned by generation, checks and precise discovery. Reuse the freshness read to reject mixed source versions before combining cards, excerpts and compiler definitions. A deterministic reproduction previously returned a `Phantom` result with a `Stable` excerpt and successfully published that mixed index; the regression now rejects precise discovery, full/incremental generation and agent checks while preserving published outputs. Keep byte hashes, legacy decoded-text hashes, schema 1 indexes and public API signatures unchanged. The single-file reproduction still performs two source reads; the snapshot lookup adds O(F) bookkeeping for F scanned files and no additional source I/O.

## [0.19.6] — 2026-10-27

### Fixed

* Reuse graph validation in private navigation snapshots for `show` and `context`, sharing an internal prepared ID resolver and rebuilding it on refresh. Previously every graph ID lookup scanned all edges, and context validated them twice. An instrumented 5,000-edge graph with 200 ID resolutions reduces resolver edge checks from 1,000,000 to 5,000 including preparation; subsequent resolutions perform no edge validation. Keep public `resolveGraphNode` and direct query validation sensitive to caller-owned edge changes. Preserve local-first resolution, ambiguity, detached candidate lists, malformed-graph fallback and snapshot replacement behavior.

## [0.19.5] — 2026-10-27

### Fixed

* Hash selected Go sources from the same buffer passed to the parser, before parsing so partial syntax failures also retain their consumed-version proof. Reuse parent snapshot validation to reject a transient source edit followed by undo (A → B → A). Previously an intermediate `Phantom` declaration could be published with the restored source's hash; the regression now rejects both valid and malformed intermediate sources and preserves existing output. Hashing adds O(S) work over consumed source bytes, a 64-character digest per selected file and no source-content reads. Rerun Go analysis to refresh saved results.

## [0.19.4] — 2026-10-27

### Fixed

* Convert Go declaration byte offsets to JavaScript UTF-16 coordinates using a sparse correction index built from the same source buffer passed to the parser. Keep byte-based compiler keys, ownership, reference targets and physical line numbers unchanged. A regression with 78 Korean characters previously placed the first method at byte offset 445, colliding with a second card's UTF-16 offset and retaining only one of two reviewed IDs; the corrected offset is 289 and both card bindings and the first method's call edge are retained. Index construction costs O(S), conversion costs O(log U) per declaration and storage costs O(U), where S is source bytes and U is multibyte characters; ASCII inputs allocate no correction entries. Source-content read count is unchanged. Rerun Go analysis to repair affected saved bindings.

## [0.19.3] — 2026-10-27

### Fixed

* Hash selected TypeScript source bytes in the same read that supplies compiler text, reusing the configuration snapshot reader and parent validation. Reject intermediate source versions even when an edit is undone before the parent checks the file (A → B → A). A deterministic reproduction previously published a `phantom` function absent from the restored source while claiming its original hash; the regression now rejects that analysis and preserves previously published output. Preserve scanner-owned path casing, UTF-8 BOM and Unicode source hashes. Source-content read count is unchanged; worker hashing adds O(S) work over S consumed source bytes.

## [0.19.2] — 2026-10-27

### Fixed

* Preserve Python physical CR/LF/CRLF lines, Unicode string separators and UTF-8 BOM source offsets when converting AST byte columns to JavaScript UTF-16 positions. Lazily index non-ASCII line corrections instead of re-encoding a line and its prefix for every declaration; dense-line conversion changes from O(D × L) to O(L + D log F), where D is declaration count, L is line length and F is the number of multibyte characters. Profiling a 149,799-byte line with 8,000 declarations reduced UTF-8 re-encoding input from 1,789,914,794 to 149,792 characters. A separate single local end-to-end comparison took 5,331 ms before and 1,149 ms after, with identical output hashes; these timings include interpreter startup and are not latency percentiles.

## [0.19.1] — 2026-10-27

### Fixed

* Move Rust syntax parsing off the calling event loop into one owned Node subprocess per analysis. Reuse compiler-process deadlines, cancellation, exit cleanup and the 32 MiB output cap; bound the worker's V8 old-space heap to 256 MiB. Preserve declaration results, IDs, partial diagnostics and filesystem error codes. Large Rust inputs can no longer postpone the caller's deadline and abort callbacks until synchronous parsing finishes.

## [0.19.0] — 2026-10-27

### Added

* JavaScript analysis through the existing TypeScript compiler adapter, with JSDoc annotations and unknown implicit-any metadata. Python uses an isolated standard AST parser; Rust provides a conservative dependency-free lexical extractor. Syntax analyses expose partial precision and limitations, reuse existing IDs/member pages/freshness proofs, and never claim compiler call resolution.
* Reproducible additional-language and on-demand Git/verification cost measurements. Keep local verification receipts ignored in newly initialized repositories and synchronize history/verification API and CLI documentation.

## [0.18.0] — 2026-10-27

### Added

* Local verification snapshots and immutable caller-reported receipts, with command/environment/evidence links and separate source, evidence, environment and applicability checks. Bounded summaries are available through `verification` and `llmnav_verification`; incomplete declared coverage remains `unknown`.

* On-demand file Git provenance through `history <file>` and `llmnav_history`: last file commit/date, current HEAD, staged/worktree/untracked state, byte hashes and shallow-history limits. Keep volatile evidence outside deterministic indexes and never present file dates as symbol change dates.

## [0.17.0] — 2026-10-27

### Added

* Bounded `show --metadata` and `--members` pages with UTF-8 output budgets, explicit oversized-record omissions and follow-up offsets. Session and MCP show share the same behavior; default navigation responses exclude metadata. Tool definitions advance to schema 6.

* Reproducible fixture, real-declaration and 50,000-member metadata measurements, with analysis/storage overhead, tool-definition growth and token-accounting limits documented in `docs/code-metadata-evaluation.md`. Add representative retrieval queries and preserve the existing semantic-validation query's first-place result.

* Opt-in TypeScript and Go declaration metadata through `analyze --metadata`, including compiler types and origins, signatures, parameters and ownership. Graph input schema 3 carries the optional metadata while existing schema 1/2 inputs and default schema 2 analysis remain supported. Source cards and runtime dependency count remain unchanged.

## [0.16.26] — 2026-10-27

### Fixed

* Resolve block-comment placement through the existing line index and a parse-local indentation cache shared by complete and unterminated C-style and HTML cards. Repeated headers on a long line no longer search backward through the same prefix or recheck its whitespace for every card. A 121,000-character regression with 1,000 headers reduces backward-search span from 110,489,500 characters to zero and whole-prefix regular-expression tests from 1,000 to zero; preserve indentation, raw spans, mixed-style ordering, CRLF and unterminated-card diagnostics.

## [0.16.25] — 2026-10-27

### Fixed

* Snapshot repository-contained package manifests read by the TypeScript compiler through the existing byte-hash configuration reader. Package imports, exports and module-type changes can no longer silently reuse a newly produced graph with stale module resolution. Regressions redirect a package import between two implementations, reject changed or deleted metadata and stale output replacement, and detect a metadata change between compiler use and parent validation. Re-run TypeScript analysis once to add these hashes to existing graph inputs.

## [0.16.24] — 2026-10-27

### Fixed

* Keep first-generation cache recovery and its ID registry and stable order in the same generation even when the journal has not reached committed. Use the cache recovery decision to finalize staged controls or restore previous controls; verify staged control hashes before replacing existing files and retain the journal when installation fails. Regressions cover three interruption phases with and without previous controls, plus resuming after a control rename failure or corrupted stage. Recovery adds one pre-install hash read per remaining staged control; normal generation is unchanged.

## [0.16.23] — 2026-10-27

### Fixed

* Replace static JavaScript/TypeScript import and re-export suffix regex searches with forward-only declaration and delimiter cursors. Semicolon-free exports no longer rescan the remaining file for every declaration; comment and string headers are rejected before matching. Preserve multiline bindings, dynamic imports, CommonJS requires, sorted deduplication and pattern-local match boundaries. Interruptible regressions cover 50,000 exports with no quotes or a shared quote boundary, plus 100,000 comment headers. Advance the source indexer version so cached import lists are reparsed once.

## [0.16.22] — 2026-10-26

### Fixed

* Include the effective module import targets in graph partition dependency hashes. Promoting or demoting a Go package's module card now invalidates dependent import edges even when card IDs and paths stay unchanged. Share deterministic target-ID serialization between file and module lookups; preserve cache reuse when target sets stay unchanged. Regression coverage compares incremental and full graph output across three scope transitions, verifies traversal-order independence and checks unchanged partitions are reused.

## [0.16.21] — 2026-10-26

### Fixed

* Require a matching manifest file hash before reusing persisted search postings in queries, sessions or incremental generation. Structural validation and matching document hashes alone cannot detect altered term weights. Rebuild disposable search accelerators from the primary index during reads, or from source during generation, when integrity cannot be established; manifestless primary indexes remain readable. Regression coverage reproduces a two-card ranking inversion, verifies byte-identical repair and preserves reuse of both unchanged cards on the next generation.

## [0.16.20] — 2026-10-26

### Changed

* Index compiler-to-card bindings by file, symbol, offset and line instead of filtering same-name candidates for each declaration. Count offset/line intersections to preserve OR matching, duplicate ambiguity, primary-location priority, overload-signature fallback and module ownership without materializing candidate unions. Build the indexes per analysis, with no persistent cache. A 1,000-card, 1,000-declaration regression reduces candidate location reads from 1,999,000 to 2,000 while preserving definition IDs and reference targets; TypeScript and Go fixtures cover ambiguous, duplicate, missing and fallback matches.

## [0.16.19] — 2026-10-26

### Changed

* Reuse the parser's existing line-start index for line-comment cards instead of allocating a complete source-line array and a second offset array. Read current lines on demand for header and body scanning while preserving CRLF, EOF offsets, missing-terminator diagnostics and following-card recovery. An allocation regression covers 200,005 source lines and verifies that only the three-line card body is split.

## [0.16.18] — 2026-10-26

### Fixed

* Prevent repeated unterminated LLMNav block and HTML comment openings from causing quadratic full-suffix regexp searches. Scan headers and their nearest terminators with a forward-only cursor, stop a style's completed-block scan when no terminator remains, and retain existing literal masking, syntax diagnostics, offsets, comment casing and card limits. Cover 50,000 unterminated openings per style with an interruptible synchronous timeout and preserve nearest-terminator behavior for nested markers.

## [0.16.17] — 2026-10-26

### Changed

* Validate compiler-graph dependency hashes with bounded concurrent reads instead of serial reads, using the existing `ioConcurrency` option (default 8). Preserve source-set validation before dependency reads, input-order failure reporting, byte/text hash compatibility, safe-path checks and cancellation reasons. Regression coverage verifies 32 reads reach a configured concurrency of 4 without exceeding it, waits for active validation on failure, and stops scheduling after cancellation.

## [0.16.16] — 2026-10-26

### Fixed

* Include schema 2 compiler-graph `sourceHashes` dependencies in MCP automatic refresh stamps, including configuration and lockfiles outside selected source roots. Configuration edits and deletion now trigger freshness validation instead of returning a previously prepared stale graph. Read graph metadata with bounded concurrency, share existing safe-path/hash validation, and preserve LNV014 reporting for malformed indexes. Input-probe failures retain their cause under `LLMNAV_REFRESH_FAILED`; reanalysis and restored inputs recover on later requests. Cover same-size configuration edits, stale-response rejection, deletion, recovery, malformed/unsafe indexes and dependency junctions.

## [0.16.15] — 2026-10-26

### Changed

* Index Go module paths by slash-delimited prefixes once per immutable resolution snapshot instead of filtering every module for every imported package. Preserve longest-prefix selection, duplicate-module priority, segment boundaries and rejection when the selected package is unavailable. A 1,000-module, 200-import regression reduces warm module-path reads from 400,400 to 400 without changing graph output, public signatures or runtime dependencies.

## [0.16.14] — 2026-10-26

### Fixed

* Prefer the implementation declaration when TypeScript overloads share a compiler symbol, restoring reviewed implementation-card bindings, call targets and implementation source locations. Preserve first-signature card bindings when the implementation has no card and keep declaration-only overloads anchored to the first signature. Map every overload declaration to its existing symbol identity, including instantiated generic methods. Cover renamed imports, both overload call forms, outgoing implementation calls, deterministic output and precise discovery without changing the graph schema.

## [0.16.13] — 2026-10-26

### Fixed

* Track the exact configuration bytes read by TypeScript, including transitive `extends` files and package configuration manifests, in compiler graph freshness proofs. Reject changed or deleted configuration before publication and graph loading, detect changes across analysis snapshots, and require configuration paths to stay inside the repository without escaping symlinks. Preserve UTF-8/UTF-16 BOM decoding and the existing graph schema. Cover an alias change that previously kept a stale call target without diagnostics.

## [0.16.12] — 2026-10-26

### Fixed

* Match selected TypeScript files using the compiler host's canonical filename rules. Windows tsconfig paths with different casing no longer silently produce an empty analysis. Preserve scanner-owned path spelling in compiler roots, definitions, module names and diagnostics so source-card bindings and generated semantic IDs remain stable. Cover a two-source fixture whose five definitions, five references and one card binding match the canonical-casing result.

## [0.16.11] — 2026-10-26

### Fixed

* Reject active-ID merges when the current on-disk registry has parse or validation errors instead of falling back to a caller's stale snapshot. Preserve the current file and its lifecycle changes, report registry diagnostics, and release the generation lock so corrected data can be retried. Keep valid merges and the public API signature unchanged.

## [0.16.10] — 2026-10-26

### Fixed

* Assemble formatted source once from original spans and changed cards instead of repeatedly rebuilding the whole file for each card. Preserve parser order, untouched text, invalid cards, error locations, mixed comment styles and LF/CRLF output; skip canonical cards. A 500-card regression reduces cumulative slice lengths from 154,195,000 to 308,390 UTF-16 units. Record a reproducible local 2,000-card benchmark with identical output hashes.

## [0.16.9] — 2026-10-26

### Fixed

* Resolve registry states once per shared redirect or single-target replacement tail during relation validation. Reuse the existing cycle analysis for split replacements while preserving error messages, candidate order and full resolution traces. Scope state caching to each synchronous validation pass so registry changes are visible on the next call. A 2,000-relation shared-chain regression reduces registry lookups from 2,007,000 to 6,001; compare state results against full resolution over 512 small graphs.

## [0.16.8] — 2026-10-26

### Fixed

* Count ASCII units directly during token estimation instead of spreading and filtering whole strings into temporary arrays. Preserve existing UTF-16 non-ASCII weighting, rounding and minimum estimates for prompt partitions and context budgets, while reducing auxiliary counting space from linear to constant. Cover Unicode boundaries and large-input estimation plus trimming under a 64 MiB child heap limit.

## [0.16.7] — 2026-10-26

### Fixed

* Limit MCP request frames to 1 MiB of UTF-8 before readline can accumulate an oversized line. Reject unterminated oversized input without waiting for EOF or a request timeout, cancel active tools and output waits, and close the owned framing stream while preserving caller-owned streams. Preserve CR/LF framing and split UTF-8 decoding; direct handleLine calls reject oversized input before JSON parsing.

## [0.16.6] — 2026-10-26

### Fixed

* Replace runtime glob regular-expression backtracking with bounded finite-state matching for source exclusions and coverage rules. Repeated wildcard near misses can no longer monopolize scanning through combinatorial backtracking. Preserve basename matching, root anchoring, whole-segment double stars, Unicode and literal metacharacters; retain the old translator only as a bounded test oracle.

## [0.16.5] — 2026-10-26

### Fixed

* Enforce the existing 16 MiB source budget during native file reads in full scans, incremental scans and formatting, before allocating a decoded source string. Read at most one extra byte to detect overflow, including files that grow while open, and await owned stream closure on success or failure. Preserve UTF-8/CRLF contents, cancellation, read policies and custom readFile hooks. The parser and reader share one size policy; metadata and generated artifacts retain their existing read behavior.

## [0.16.4] — 2026-10-25

### Fixed

* Propagate MCP input-stream errors to pending tool calls and output backpressure waits instead of leaving the server pending. Reject already-failed input, preserve the original error and remove owned listeners on exit. Regression coverage includes idle reads, blocked output, active requests and previously errored input while retaining ordinary EOF and output-close behavior.

## [0.16.3] — 2026-10-25

### Fixed

* Reject symbolic links and Windows junctions on the configuration path before reading JSON. Live discovery and direct configuration loading no longer read linked external configuration or expose its contents through JSON parse errors. Preserve cancellation priority, missing-file defaults and ordinary configuration validation. This guards existing links; concurrent path replacement remains outside this change.

## [0.16.2] — 2026-10-25

### Fixed

* Scan JavaScript import candidates with a forward-only lexical cursor per regex instead of rescanning each source prefix. Preserve comment/string exclusion, duplicate removal and sorted output. On a local Node 24 microbenchmark with 4,000 imports (118,890 bytes), median extraction time across three trials decreased from 4,684.6 ms to 10.3 ms; tracked-source import results matched across 132 files.

## [0.16.1] — 2026-10-25

### Fixed

* Reject intermediate symbolic links and Windows junctions in configured source roots and explicit source paths before scanning or reading source. Reuse the existing component-wise path guard and retain final-entry link rejection. Regression coverage includes file/directory targets, both input routes, live discovery and ordinary source scans. This closes fixed-link traversal; concurrent path replacement is outside this change's guarantees.

## [0.16.0] — 2026-10-25

### Added

* Opt-in, shared-budget live source excerpts in discovery (`includeSource`, `sourceBudget`; CLI `--include-source`, `--source-budget`). Agents can locate and inspect a candidate in one call instead of immediately rereading the file. Default discovery results and ranking stay unchanged.
* Agent tool schema version 5 describes the optional excerpt inputs; excerpt text uses normalized LF, UTF-8 byte limits and explicit truncation.

### Evaluation

* Add matched before/after coding conditions, independent installation preflights and sanitized item-type and source-payload counters.
* Record 40 coding attempts: bounded excerpts reduced required-navigation total input 7.4%, while neither the required-use nor optional-use cohort established uncached-token savings against ordinary navigation. Preserve all attempts and cache counters in the token cost review.

### Changed

* Installed agent instructions start known-file or exact-identifier work with ordinary bounded reads/searches, use semantic navigation when location or responsibility is unclear, and avoid redundant show/context/file-read calls.

## [0.15.3] — 2026-10-25

### Fixed

* Publish MCP read-only annotations so automatic clients can classify repository reads; distinguish opt-in index generation from live discovery without changing input or result contracts.

### Evaluation

* Add reproducible Serena symbol lookup and controlled model coding pilots on copied TypeScript and Go production source, with mutation controls, independent acceptance checks and sanitized tool metadata.

## [0.15.2] — 2026-10-23

### Fixed

* Exclude LLMNav's runtime scratch, state, transaction and cache directories from source collection, including explicit source paths, so local tooling cannot contaminate generated cache snapshots.
* Canonicalize Go project, package and selected-source identities together so Windows short-path aliases do not trigger false repository-escape errors.

### Documentation

* Add Bun project and global installation instructions, including the Node.js 22 runtime requirement.

## [0.15.1] — 2026-10-23

### Fixed

* Classify TypeScript method receivers as references and unwrap explicit callee expressions when identifying calls.
* Attribute Go local variable initializers to the enclosing callable and recognize generic and parenthesized call targets.

## [0.15.0] — 2026-10-23

### Added

* Opt-in TypeScript Compiler API 5/6 and Go standard-library type-checker adapters through `analyze` and `analyzeProject`, with alias/name/member binding, existing semantic-ID attachment, and generated structural IDs.
* Freshness-proved graph input schema 2; retain schema 1 compatibility and reject stale edited, added or deleted compiler inputs.
* `discover --precise` and `llmnav_discover` `precise` input (tool definition schema 4), returning compiler provenance and IDs usable with existing show/context operations.
* Bounded compiler subprocess deadlines, cancellation and output; atomic analysis publication, optional partial diagnostics, offline Go metadata and no project execution.

## [0.14.0] — 2026-10-23

### Added

* `discover` CLI, `discoverProject` API and appended `llmnav_discover` tool (tool schema version 3) search live paths and heuristic declarations before initialization, with explicit provenance and no generated semantic contracts.
* Opt-in `mcp --auto-generate`: detect source edits, additions, moves, deletion and metadata changes at request boundaries; generate incrementally before loading the shared session. Report preparation status and failures without returning stale data.

### Fixed

* Match Latin aliases at word boundaries while preserving CJK substring aliases.
* Stop excluded-only text from creating normal search hits. Use `excludes: <text>` to inspect excluded responsibilities explicitly, with an `excludes=` reason and no graph expansion.
* Include `.mts` and `.cts` in default source selection, TypeScript declaration/import extraction, and local graph resolution. Declaration files follow the existing `.d.ts` inclusion policy.

## [0.13.5] — 2026-10-23

### Changed

* Reuse module membership and preselected Go import targets instead of rebuilding them for each import, retaining target ordering and edge deduplication.
* Resolve registry paths iteratively and classify all cycle-reaching IDs in one graph pass, preserving replacement ambiguity and the first cycle witness.
* Read each generated artifact once per verification phase with bounded concurrency. Reuse staged exact-byte proofs only within staging; independently recheck installed files before commit and retain deterministic error selection.
* Discover Go module metadata with the configured I/O concurrency limit and avoid revisiting shared ancestor directories.

## [0.13.4] — 2026-10-23

### Fixed

* Bound shared MCP session loads independently of request deadlines; cancel abandoned loads, detach timed-out refreshes, and prevent late snapshot publication.
* Forward cancellation to native file reads and preserve original timeout and shutdown reasons.
* Preserve write, handle-close, and cleanup failures together, serialize bounded aggregate causes, and retain JSON parse causes.

### Added

* `runRead` and optional file `readPolicy` with a 15-second deadline, zero retries by default, and opt-in capped exponential backoff with jitter for transient idempotent reads. Write workflows remain single-attempt.

## [0.13.3] — 2026-10-23

### Fixed

* Serialize generation-lock publication, stale-owner reclamation, and release through a mutation guard so a stale observation cannot displace a live owner; retry transient Windows guard-read sharing errors.
* Serialize formatting with other repository writers and reject source changes detected immediately before replacement with `LLMNAV_WRITE_CONFLICT`.
* Stop MCP stdio waits on cancellation, output closure, or errors, and remove drain, close, error, and abort listeners on every exit.
* Prevent late older session and host refreshes from replacing newer successful snapshots, including prompt partitions and generation hashes.

### Changed

* A dead or unreadable mutation guard requires stopping all LLMNav processes and explicitly removing the guard before retrying. Dead main generation locks remain automatically recoverable.

## [0.13.2] — 2026-10-23

### Fixed

* Detach generated card imports and reused search-index phrase and posting arrays from caller-owned inputs.

### Changed

* Separate lexical scoring, result ranking, artifact assembly, line-card scanning, and relation validation into focused operations while preserving output and error precedence.
* Separate lock publication and committed or interrupted transaction recovery while retaining cleanup and retry behavior.
* Name audit scoring, representative selection, ID matching, declaration scanning, and token estimation policies without changing their values.

## [0.13.1] — 2026-10-23

### Fixed

* Retry transient filesystem errors with the production sleep implementation and reject invalid retry schedules.
* Preserve another writer's temporary file on name collisions; clean only files created by the current atomic write.
* Preserve all rejected values, including undefined, through concurrent work and generation lock cleanup.
* Apply MCP deadlines to session loading and execution, honor cancellation with disabled timers, and reject overflowing timer delays.
* Bound lock polling by elapsed time and propagate cancellation through repository reads and agent operations.
* Refresh MCP sessions after alias or configuration changes and follow configured cache directories.
* Rebuild search data for mutable caller-owned indexes while retaining prepared lookups inside project sessions.

### Added

* Optional scheduler hooks and read I/O hooks for deterministic tests without changing required arguments or result envelopes.

## [0.13.0] — 2026-10-22

### Added

* Accept `ioConcurrency` (default 8) on `generateProject`, `scanProject`, `scanProjectIncremental`, `auditProject`, `collectSourceFiles`, and `doctorProject` to bound how many source reads, directory listings, artifact comparisons, and manifest hash checks run at the same time.

### Performance

* Compare generated files, verify manifest hashes, and read sources with bounded concurrency, so a full rebuild waits less on the filesystem. On a 400-file fixture one full reparse took 590–660 ms at `ioConcurrency: 1` and 335–390 ms at the default limit on one Windows machine; discovery order and generated bytes stay identical at any limit.
* Index dependent cards once per generation instead of scanning every card for each changed card, which keeps a wide refactor from going quadratic.
* Cache card, graph-node, and Go module lookups per immutable snapshot instead of rebuilding them on every query.
* Inspect each audit module and file once, and read workspace `package.json` files concurrently, instead of rescanning them per comparison.

## [0.12.0] — 2026-10-22

### Added

* Export `LlmnavError`, `ERROR_CODES`, `createIoError`, `causeChain`, `toErrorPayload`, `errorCode`, `isAbortError`, `isRetryableError`, and `withDeadline`, so a host can classify a failure as retryable and read its cause instead of parsing a message.
* Add `withDeadline(operation, timeoutMs, promise, { signal })`. A deadline reports a timeout without cancelling the underlying work, and `0` disables it.

### Changed

* `createMcpServer` accepts `requestTimeoutMs` (default 15 seconds, `0` disables it) and answers with a JSON-RPC internal error carrying `data.code === "LNV102"` when one tool call outlives the deadline.
* Report MCP failures as `error.data` holding `{ code, retryable, cause }` rather than a message alone, so a client can tell a transient filesystem failure from a permanent one.
* Treat a cache artifact whose `stat` fails for a reason other than absence as a failure instead of a missing file, so a session no longer freezes on a stale snapshot after a permission or handle error.
* Stop waiting for the generation lock as soon as the caller's `signal` aborts.

### Fixed

* Keep the underlying error as the cause when `index.json` or `manifest.json` is malformed.
* Print the stable error code and, under `LLMNAV_DEBUG=1`, the cause chain from the CLI.

## [0.11.2] — 2026-10-22

### Fixed

* Merge active semantic IDs inside the generation lock and re-read the registry there, so two concurrent generations can no longer drop each other's newly registered IDs.
* Retry releasing the generation lock and force-drop a lock that still names this process, so one failed release cannot block every later generation; when both the generation and the release fail, both errors are reported instead of the release masking the original failure.
* Load one prepared session per concurrent MCP burst and wait for output drain before reading the next request, so bursts no longer multiply index loads and a slow or closed stdout no longer grows an unbounded buffer.
* Remove the partially written temporary file when an atomic write fails, so failed writes leave no orphaned `*.tmp-*` files.
* Resolve relations during agent check against the prepared session registry, include the registry in the MCP session stamp, and plan plus apply a migration under a single generation lock, so checks cannot read a half-swapped registry and a concurrent generation cannot invalidate a migration plan.

## [0.11.1] — 2026-10-22

### Changed

* Split record validation, the agent operation pipeline, generation and commit phases, audit analysis, the incremental scan, and the literal-mask parser into named stages with unchanged output, so diagnostics keep their order, parsed offsets stay identical, and generated artifacts are byte-for-byte the same.
* Centralize search ranking scores, input limits, and audit bounds in `src/policy.js` so the CLI help, the provider-neutral tool schema, and runtime defaults read one source of truth.

### Fixed

* Return detached card objects from `queryIndex`, `queryIndexLegacy`, `queryProject`, and the project session query, so mutating a result can no longer corrupt the cached index snapshot.

## [0.11.0] — 2026-10-22

### Added

* Accept an optional `signal` (`AbortSignal`) on generation, scanning, query, context, audit, and source-collection entry points. Long operations stop at cooperative checkpoints, a cancelled commit rolls the cache back like any other failure, and omitting the signal keeps the previous behavior.
* Export `createAbortError` and `throwIfAborted` so hosts can share one cancellation shape, and preserve an `Error` passed to `controller.abort(error)` unchanged.
* Export `createRuntime` and `DEFAULT_RUNTIME` as one injectable seam for the clock, process id, randomness, sleeping, environment lookup, and process liveness used by generation locks and transaction identifiers.

### Changed

* Match `excludeFiles` globs without `/` against file names at any depth, so the documented defaults such as `*.min.js` also exclude generated bundles inside subdirectories. Patterns with `/` stay anchored at the repository root, and `**` spans directories only when it occupies a whole path segment.
* Reject invalid generation-lock timing options up front and fail immediately on a lock owner record that cannot be read, instead of waiting out the full lock timeout.

### Fixed

* Raise `TransactionAbortError` from an abort failpoint instead of exiting the host process inside the library, while the CLI keeps exit code 86.
* Report the original generation error when the transaction journal itself is corrupt instead of replacing it with a parse error.
* Charge the truncation ellipsis against the token budget and never split a surrogate pair, so bounded prompts stay inside the requested budget.
* Detect a regenerated cache inside the same millisecond in the MCP server by stamping artifacts with nanosecond timestamps and file identity.

## [0.10.1] — 2026-10-22

### Performance

* Keep one prepared index snapshot inside the MCP server and reload it only when the generated cache artifacts change, so repeated `tools/call` requests skip the per-call cache read while a regenerated index is still picked up on the next call.

## [0.10.0] — 2026-10-22

### Added

* Add `llmnav_audit`, a sixth provider-neutral agent tool and MCP tool that returns the unannotated-boundary candidates from `llmnav audit`, filtered by a minimum priority and bounded by a candidate count, with the audit summary and an explicit truncation flag.
* Bump provider-neutral tool definitions to schemaVersion 2 so a host can detect that the stable tool set gained a definition; the operation envelope stays schemaVersion 1.

## [0.9.9] — 2026-10-22

### Added

* Serve the stable agent tool schema over the Model Context Protocol stdio transport with `llmnav mcp`, mapping `initialize`, `ping`, `tools/list`, and `tools/call` onto the existing provider-neutral operation dispatcher and returning the schemaVersion 1 envelope as tool content.

## [0.9.8] — 2026-10-22

### Fixed

* End declaration bodies at the real body brace instead of the first brace of a parameter or return type, so TypeScript object parameters, destructured props, object return types, generic constraints, and Go `interface{}` bodies produce distinct body hashes and appear in generation change reports instead of looking unchanged.
* Keep declaration signatures whole across type annotations, and stop Python signatures at the header colon instead of a brace inside a string literal.
* Serialize initialization and the following generation under one generation lock, so concurrent `init` or `generate` runs cannot overwrite each other, and let a rerun reclaim a lock whose owner process was killed.
* Check all selected agent instruction files before bootstrap writes and reject duplicate closing markers; malformed later adapters no longer leave earlier instructions or forced configuration partially updated.
* Preserve team instructions before managed agent blocks when the generated heading is missing, renamed, or separated from the marker by unrelated text.
* Infer valid repository IDs for numeric-leading and long package names so fresh initialization can generate its first index; preserve existing valid short IDs and distinguish long names with a deterministic suffix.
* Reject invalid agent selections before bootstrap writes and reject `all,none` combinations instead of installing every agent's instructions.
* Validate package JSON and script-object inputs before initialization changes files; preserve existing bootstrap state on invalid forced initialization and avoid echoing malformed manifest contents in diagnostics.

## [0.9.7] — 2026-09-28

### Fixed

* Recognize Go and Rust raw string boundaries before scanning LLMNav cards, preserving real cards and leaving card-shaped literal text untouched.
* Rank evaluation queries with the same repository graph used by project queries and sessions.
* Read prompt bundles under the generation lock and let hosts refresh prompt partitions and search from one generation snapshot.
* Validate the primary index against its manifest before trusting cached search and graph data, while retaining manifestless schema v1 reads.
* Reuse persisted parsed file state only when its manifest hash, record shape, and local stat-hint generation agree; otherwise read source and rebuild safely. Explicit caller-provided state remains reusable.
* Classify missing and ambiguous semantic IDs consistently across show and context agent operations.
* Report whether retrieval evaluation passed, failed, was invalid, or lacks enough cases; allow API callers to require a minimum case count without changing the default CLI exit behavior.
* Evaluate explicit no-result queries separately from positive recall, and require every no-result case to return no cards before evaluation passes.

### Performance

* Narrow session ID substring checks to precomputed candidates and resolve alias targets directly, preserving direct-query results and ranking.

## [0.9.2] — 2026-09-09

### Fixed

* Recognize JavaScript/TypeScript regular-expression literals while masking source strings, so quotes and comment-like text inside regexes do not hide later cards or create false cards. Preserve division expressions and ordinary JSX closing tags.
* Invalidate older parsed-file caches so unchanged consumer files receive the corrected parsing behavior.

## [0.9.1] — 2026-09-07

### Fixed

* Explain unsupported or disallowed hard-link lock publication, preserve its filesystem error, and verify installed host show, bounded context, and refresh operations.
* Prevent inherited npm `allow-scripts` environment policy from breaking isolated package installation smoke checks; installation lifecycle scripts remain disabled.
* Synchronize the public package-version constant with 0.9.1 and check both npm manifests in the normal test suite.
* Publish complete generation lock records atomically, clean up failed preparation, and explain repair of unreadable legacy locks.
* Hold the generation lock throughout search and registry snapshot reads.
* Apply context edge limits when falling back to semantic relations without a usable graph.

### Performance

* Distribute search postings to card-range shards in one pass while preserving byte-identical manifests and artifacts.
* Prepare card lookups, normalized IDs and aliases, and graph validation once per session snapshot; detach query and show results to protect cached state from caller mutation.
* Measure fresh-process session startup, graph-aware query and context latency, and refresh separately, with result parity checks against direct navigation APIs.
* Reuse graph adjacency and traversal ordering within project sessions; refresh rebuilds that state while direct query APIs continue to accept mutable graph inputs.
* Count removed graph partitions with keyed membership instead of scanning all current partitions for each previous key.

## [0.9.0] — 2026-08-15

### Added

* Added `llmnav explain <file>` and `explainProjectFile` to report one file's navigation cards, module coverage, audit score evidence, reviewed disposition, and bounded next action without modifying source.

## [0.8.0] — 2026-08-15

### Added

* Added exact-path audit dispositions with mandatory review reasons, deterministic suppression, and stale-decision reporting so intentional non-cards do not reappear without becoming hidden permanent ignores.

## [0.7.4] — 2026-08-14

### Fixed

* Required npm provenance in package metadata, release validation, and the tag publication workflow so public Trusted Publisher releases fail closed if provenance is disabled.

## [0.7.3] — 2026-08-14

### Fixed

* Resolved repository-local Go module imports for annotation audit fan-in and repository graph edges, grouped Go audit candidates by package, recognized `cmd/*/main.go` entrypoints, suppressed `_test.go` support files, and invalidated graph partitions when module resolution changes.

## [0.7.2] — 2026-08-13

### Added

* Documented pre-1.0 stability classes, a one-minor and 90-day public API deprecation window, generated-format migration guarantees, and the limited security exception.

## [0.7.1] — 2026-08-13

### Fixed

* Revalidated managed-write parent identity and symbolic-link traversal immediately before atomic replacement, preventing a concurrent directory swap from redirecting source formatting or control-file writes outside the repository.

## [0.7.0] — 2026-08-13

### Added

* Added `llmnav migrate --check/--write` and `migrateProject` to report generated-format compatibility and apply full transactional upgrades from canonical source.
* Added migration regression coverage for read-only planning, idempotent writes, validation blocking, and transaction rollback.

## [0.6.6] — 2026-08-12

### Added

* Added a read-only cross-repository conformance matrix with repository-isolated validation, retrieval, audit, repeatability, cache-freshness, and held-language evidence.

### Fixed

* Invalidated parsed file-state caches created by older source indexers so upgraded installations rebuild semantic and declaration hashes from source instead of silently reusing incompatible state.

## [0.6.4] — 2026-08-11

### Fixed

* Rejected symlink and junction traversal across search caches, incremental state, and public registry reads and writes.
* Enforced parser card limits before materialization and replaced repeated interval and line-number scans with bounded indexes.
* Bounded aggregate declaration extraction work per source file, including malformed declarations and whitespace lookahead.

## [0.6.3] — 2026-08-11

### Fixed

* Rejected nested symlink and junction traversal before managed cache, state, schema, and prompt-bundle filesystem operations.
* Replaced per-marker lexical rescans with a bounded single-pass parser classification.
* Required npm release tags to resolve to commits on the protected `origin/main` lineage.

## [0.6.2] — 2026-08-11

### Added

* Added generated boundary signals for persistent dotted JSON filename protocols, versioned schema literals, and TypeScript Tauri invoke adapters.

### Fixed

* Stopped classifying high-fan-in domain contract hubs as broad utilities solely because they export many declarations.
* Made tag-driven publication create an idempotent GitHub Release after npm integrity verification or publication succeeds.

## [0.6.1] — 2026-08-10

### Added

* Added compact `audit --summary` output and repository-contained `audit --output <path>` reports.
* Added nested workspace package entrypoint discovery and Rust/Tauri command, module, and platform-lifecycle signals.

### Fixed

* Excluded Bun and pnpm package-manager caches from default source discovery.

## [0.6.0] — 2026-08-10

### Added

* Added semantic boundaries for configuration, source discovery and formatting, project scanning, declaration extraction, diagnostics, ID lifecycle, and the public protocol specification, with targeted coverage and retrieval regression queries.
* Added a deterministic, read-only `audit` command and public API that ranks likely missing module boundaries, explains every signal, suggests narrow coverage rules, and supports opt-in CI thresholds.
* Added generated agent guidance and an `llmnav:audit` package script so new repositories review coverage after initialization and structural changes.

### Fixed

* Suppressed declaration files and reduced false positives from tests, fixtures, benchmarks, broad utilities, and re-export barrels.

## [0.5.2] — 2026-08-09

### Fixed

* Made tag publication idempotent only when the existing npm tarball integrity matches the tagged package.
* Kept Trusted Publisher OIDC releases compatible with a private source repository by disabling unsupported provenance generation.
* Aligned the package author and MIT copyright holder with the public `0disoft` identity.

## [0.5.1] — 2026-08-09

### Added

* Added canonical-source `generate --full` verification for CI, release, and doctor gates.
* Added repository-scoped generation locking, transaction owner checks, and atomic cache, registry, and stable-order recovery.
* Added reusable project navigation snapshots with explicit refresh for long-lived provider-neutral hosts.
* Added runtime-to-declaration export parity coverage.

### Fixed

* Normalized foreign path separators, encoded SARIF artifact URIs, and blocked cache and staging path escapes.
* Corrected JavaScript import extraction and regex-body scanning, Python declaration body hashing, and Rust lifetime parsing.
* Invalidated pre-fix file-state accelerators so corrected declaration and import data is rebuilt from source.
* Preserved multi-target replacement ambiguity and detected cycles hidden in replacement branches.
* Synchronized public TypeScript declarations with runtime return values and graph-aware options.
* Normalized the npm executable path so current npm clients publish the `llmnav` binary without metadata correction.

## [0.5.0] — 2026-08-09

### Added

* Added stable provider-neutral agent tool schemas and a bounded operation dispatcher for query, show, context, and check.
* Added deterministic prompt-prefix bundles with explicit package, repository, and module cache partitions.
* Added deterministic zero-based editor diagnostics and a generated VS Code task integration.
* Added a runnable typed provider-neutral host example that binds repository authority outside tool input.

## [0.4.0] — 2026-08-09

### Added

* Added strict repository-local imports for generated definition and reference indexes with `LNV014` diagnostics.
* Added deterministic qualified repository graphs with source-card, local-import, and generated-index edge provenance and confidence.
* Added confidence-weighted graph ranking and context packing bounded by depth, token budget, and edge count.
* Added exact qualified and ambiguity-safe workspace semantic ID resolution with external definition rendering.
* Added content-addressed graph partitions with safe incremental invalidation and byte-equivalent full rebuilds.

## [0.3.0] — 2026-08-09

### Added

* Added deterministic exported API and effective configuration fingerprints with `LNV009` drift diagnostics.
* Added TypeScript and Go declaration enrichment, declaration-level body hashes, and generated route, event, schema, migration, and command boundaries.
* Added deterministic affected-boundary reports with modules, relations, and reverse semantic dependents.
* Added deterministic SARIF 2.1.0 diagnostic serialization and `llmnav check --format sarif`.
* Added opt-in deterministic card-range search shards with manifest hashes and transactional stale-shard removal.

### Changed

* Replaced the remaining Korean documentation examples with English equivalents.

### Removed

* Removed the Korean README so the project maintains one canonical English README.

## [0.2.0] — 2026-08-09

### Added

* Deterministic compact `search-index.json` containing a sorted token dictionary, normalized phrase documents, and ordinal posting lists with sparse field vectors.
* Card-level inverted-index updates keyed by deterministic search-document hashes.
* Deterministic `file-state.json` for file-level incremental parsing and card reuse.
* Volatile stat hints under `.llmnav/state/` to skip reading byte-identical files during no-op generation.
* Transactional cache generation through staged writes, manifest verification, directory replacement, rollback, and crash recovery.
* Automatic recovery before `query`, `generate`, and `doctor` read or replace generated cache data.
* Retry handling for Windows-style `EACCES`, `EBUSY`, `EEXIST`, `ENOTEMPTY`, and `EPERM` rename and removal failures.
* Machine-readable `changedCards`, `affectedCatalogs`, incremental metrics, and transaction state in `generate --json` output.
* Large synthetic fixture regression tests for ranking equality, query speed, index size, RSS, and heap use.
* Failure-injection tests before journaling, after moving the old cache, and after installing an uncommitted cache.
* Fresh-process query and regeneration benchmark harness with raw JSON and Markdown reports.
* npm tarball installation smoke test that initializes, generates, queries, validates, and diagnoses a clean project.
* Public ESM exports and TypeScript declarations for the v0.2 indexing and transaction APIs.

### Changed

* `llmnav generate` now performs incremental scanning by default and commits cache changes transactionally.
* `llmnav query` uses the generated inverted index and no longer tokenizes every card for every query.
* `llmnav doctor` validates search-index compatibility, file-state compatibility, manifest hashes, and interrupted transactions.
* Generated artifacts use locale-independent key and path ordering.
* `.llmnav/.gitignore` now excludes volatile stat hints and transaction work directories.
* CI runs the complete suite on Linux and Windows with Node.js 22 and 24, and runs the packed-package smoke test on Node.js 22.

### Compatibility

* The source grammar remains `llmnav/1`.
* `.llmnav/cache/index.json` remains schemaVersion 1 and retains its v0.1 fields.
* Existing v0.1 commands and default text output remain compatible.
* `search-index.json` and `file-state.json` are additive generated artifacts. A missing, malformed, corrupted, or incompatible search index is rebuilt in memory from `index.json`.

## [0.1.0] — 2026-08-09

### Added

* Initial `llmnav/1` source comment specification.
* Zero-runtime-dependency Node.js CLI.
* `init`, `check`, `format`, `generate`, `query`, `show`, `context`, `eval`, `doctor`, and `spec` commands.
* Stable semantic ID registry and append-only catalog ordering.
* Deterministic repository and module catalogs.
* Multilingual aliases and CJK n-gram retrieval.
* Search regression metrics and CI gates.
* Managed instructions for AGENTS.md, Claude Code, GitHub Copilot, and Cursor.
* JavaScript programmatic API and TypeScript declarations.
* Data-loss-resistant formatting that refuses malformed or unknown metadata.
* Strict configuration, registry-state, path-boundary, and CLI option validation.
* Redirect-aware bounded context and monorepo root discovery.
