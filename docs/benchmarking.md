# Benchmarking navigation impact

## Two benchmark layers

LLMNav measures two different things.

The repository retrieval layer asks whether a task query reaches the correct semantic card quickly and without excessive memory.

The end-to-end agent layer asks whether the coding agent opens less irrelevant source, uses fewer uncached tokens, and still completes the task correctly.

Do not substitute one layer for the other.

## Built-in v0.2 regression suite

Run:

```sh
npm test
```

The large synthetic search test creates 5,000 indexed cards and 50 deterministic queries. It compares the v0.2 prepared inverted-index path with the v0.1-compatible legacy path.

It requires:

* expected first result for every query
* identical ranked-result checksum
* lower elapsed time for the isolated v0.2 query loop
* bounded generated search-index bytes
* bounded RSS and heap use

The incremental source fixture requires a no-op run to parse zero files, a one-file edit to parse one file, and a one-card semantic edit to retokenize one card. It then forces a full rebuild and compares deterministic output bytes.

These tests are regression gates. They do not claim a universal speedup on every repository or machine.

## Reproducible v0.2 measurement

Run:

```sh
npm run benchmark:v0.2
```

The command creates a temporary synthetic repository with 1,000 source files and 5,000 cards by default. It records:

* cold initial generation
* one-file incremental regeneration
* the same change through forced full regeneration
* no-op incremental regeneration
* byte equality between incremental and full cache trees
* fresh-process v0.1-compatible query timing
* fresh-process v0.2 inverted-index query timing
* median and p95 query latency
* RSS, heap, index bytes, and search-index bytes
* exact result checksum equality

The benchmark writes raw JSON under `benchmarks/results/` and regenerates `docs/performance-v0.2.md`.

Environment variables can reduce or expand the fixture during development:

```sh
LLMNAV_BENCH_FILES=500 LLMNAV_BENCH_QUERY_RUNS=5 npm run benchmark:v0.2
```

Published repository results use the defaults. The report states that each query starts a fresh Node.js process and that the operating-system filesystem cache is not flushed. That distinction prevents a warm page cache from being mislabeled as cold disk I/O.

## Graph-aware session lifecycle

`npm run benchmark:navigation` generates a temporary 100-file repository with 1,000 cards and three outgoing semantic relations per card. A fresh worker process measures initial session loading, the first query, 50 repeated queries, 50 bounded graph-context requests, and refresh with unchanged source. Three direct `queryProject` calls provide a filesystem-loading comparison. The report includes medians, p95, memory, operation counters, fixture sizes, and result digests.

The operating-system filesystem cache is not flushed. Module import and process launch costs are excluded from `initialSessionMs` but included in the total `workerWallMs`, which also includes reference checks. Fixture generation is outside both measurements. Query scores and reasons must match the direct graph-aware index path; context must include the requested root and graph evidence within its edge and token limits. CI uses a 100-card fixture to validate these contracts without imposing a machine-specific timing threshold.


### Local baseline before session metadata preparation

Measured on 2026-09-07 with runtime source based on `5b0d837`: Windows x64, Node v24.18.0, AMD Ryzen 5 7430U with Radeon Graphics. This is one local run with an unflushed filesystem cache, not a production latency guarantee.

| Phase | Median or single sample (ms) | p95 (ms) |
| --- | ---: | ---: |
| Initial session load | 141.335 | — |
| First query | 11.113 | — |
| Repeated session query (50) | 3.859 | 7.833 |
| Repeated session context (50) | 2.870 | 5.484 |
| Refresh unchanged source | 70.303 | — |
| Direct query with disk loading (3) | 90.443 | 120.859 |

All 50 query rankings, scores and reasons matched the direct index path. All 50 contexts met the graph and token bounds. Query work still included 50,000 ID scans and 50,000 phrase-document scans; caching adjacency does not eliminate those passes.

Result digests for comparison with subsequent optimization:

```text
query   d7545f3781f705eb2fdb5c7deb14004c7d74f1b9fc81fb21314e00f3f276e272
context 051db2dc2b802eca7a5b3a04a08c38b447ba95659ebc2a8eef2e9b6fb0e1207b
```

### Local session metadata result

On the same fixture and environment, one local run after session metadata preparation measured query median/p95 at 2.883/5.796 ms, with identical query and context digests above. Across 50 queries, ID normalizations, lookup-table builds, and graph validations were all zero; ID and phrase scans remain 50,000 each. The optimization does not narrow substring candidates or change ranking.

Initial loading was 159.667 ms, first query 21.485 ms, refresh 114.610 ms, context median/p95 3.617/8.979 ms, and direct-query median 102.542 ms. Preparation shifts work to loading/refresh and result detachment adds copying. These single-run timings include local load variation; they establish neither a startup improvement nor a production speed guarantee.

## Card-range shard generation

`npm run benchmark:shards` compares one-pass distribution with the pre-optimization per-shard filtering implementation on 2,000 cards and 44,286 postings. It checks exact manifest and artifact bytes. A separate regression instruments posting reads and requires one visit per posting, independent of shard count; the reference visits every posting once per shard.

One Windows x64 / Node v24.18.0 run on 2026-09-07, including serialization but excluding index construction:

| Shard count | Reference (ms) | One pass (ms) |
| --- | ---: | ---: |
| 100 | 503.116 | 169.912 |
| 20 | 247.831 | 170.843 |
| 4 | 157.325 | 191.673 |

These are single in-process samples, with the reference first, not production guarantees. Few shards can be slower because distribution adds bookkeeping. Posting distribution changes from shard-count multiplied scans to one pass, but serialization still costs the output size. Partitioned posting pairs temporarily occupy memory alongside serialized shards; completed partitions are released as serialization progresses. This benchmark does not measure peak memory. Sharding remains disabled by default.

## Measurement integrity

A benchmark result is accepted only after these checks pass:

```text
legacy expected result count equals query count
inverted expected result count equals query count
legacy and inverted result checksums match
incremental and full generated cache trees are byte-identical
reported fixture cardinality matches generated files and cards
```

Wall-clock speed is reported exactly as measured. It is not used to invent a speedup estimate for other hardware.

## Repository search evaluation

The [real TypeScript and Go navigation pilot](real-navigation-pilot.md) compares eight identifier tasks on copied production sources using fixed-string rg, ordinary discovery and compiler discovery. It records declaration/file ranks, lookup and inspection costs, compiler setup and stale-input rejection. Serena and model coding-task comparisons remain held.

The [historical navigation replay pilot](navigation-replay.md) compares six fixed task paraphrases with regex file discovery. It reports candidate ranks and explicit unmeasured agent metrics; it is not a substitute for end-to-end trials.

Add real task descriptions to `.llmnav/eval/queries.jsonl`.

```jsonl
{"query":"duplicate webhook applies payment twice","expected":["billing.payment.apply-provider-event"]}
{"query":"same collapse seed produces a different arena","expected":["game.arena.collapse-sequence"]}
```

Run:

```sh
npx llmnav eval --json
```

Track at least Recall@1, Recall@5, and mean reciprocal rank. Record every acceptable target ID when a task has multiple valid entry points.

## Cross-repository conformance matrix

Run the checked-in read-only matrix from a workspace that contains the configured sibling repositories:

```sh
node benchmarks/run-conformance.js
```

Use `--matrix <path>` to select another checked-in matrix and `--output <path>` to retain a JSON report. The report schema is `benchmarks/conformance-report.schema.json`.

Each repository keeps its own validation counts, retrieval thresholds, Recall@1, Recall@5, MRR, audit summary, repeatability result, and generated-cache freshness result. The harness deliberately does not average retrieval scores across repositories. A large or easy dataset must not hide a failing repository.

Verdicts have asymmetric meaning:

* `pass` requires valid cards, sufficient reviewed queries, repository thresholds, repeatable retrieval, and a source-current generated cache.
* `fail` requires a reproducible validation, retrieval, repeatability, cache-freshness, or measurement failure.
* `held` records missing adoption or insufficient reviewed cases without pretending that unmeasured language coverage passed or failed.

The default matrix currently measures LLMNav and Workduck. Go and Python remain held until their candidate repositories receive reviewed cards and task-language query datasets. Matrix output is navigation evidence, not an end-to-end claim about model tokens or coding-task success.

## End-to-end agent metrics

A successful deployment should reduce exploration cost without reducing task correctness.

| Metric | Meaning |
| --- | --- |
| first correct source time | elapsed time until the agent opens the right declaration |
| files opened | breadth of repository exploration |
| search tool calls | grep, glob, tree, language-server, and LLMNav calls |
| source lines read | code inserted into model context |
| uncached input tokens | new model input processed for the task |
| token cache ratio | cached input divided by total input |
| task success | tests and acceptance criteria pass |
| wrong-edit rate | edits made in an irrelevant boundary |

A request-level cache hit is not enough. Track cached tokens and uncached tokens separately.

## Experimental groups

Compare three configurations.

| Group | Configuration |
| --- | --- |
| `baseline` | current agent instructions and search tools |
| `comments-only` | source cards without generated query or catalog tools |
| `full` | cards, generated catalogs, inverted query, bounded context, and stable prompt placement |

The comments-only group exposes designs that merely add prompt tokens without improving navigation.

## Task set and repetition

Use 30 to 50 historical tasks when possible. Mix bug fixes, feature additions, API changes, refactors, performance work, test failures, migrations, and cross-module workflows.

Agent execution is variable. Repeat tasks with the same model, reasoning configuration, tools, repository state, and timeout policy. Report medians and failure ranges rather than one favorable run.

## Initial deployment gates

These are targets to validate per repository, not measured package guarantees.

| Metric | Initial target |
| --- | ---: |
| Recall@1 | at least 0.75 |
| Recall@5 | at least 0.90 |
| median first correct symbol calls | at most 2 navigation calls |
| median files opened | at most 4 |
| uncached input tokens | at least 40% below baseline |
| first correct symbol time | at least 35% below baseline |
| task success | no decrease from baseline |
| stale semantic metadata failures | zero |

## Failure analysis

Classify every miss before changing ranking weights.

```text
missing card
weak or generic role
missing task-language alias
overloaded search phrase
wrong module boundary
missing semantic relation
declaration attachment failure
generated cache stale
lexical ranker limitation
task legitimately requires broader structural analysis
```

Only measured lexical failures justify adding a more complex retrieval layer.

## Exact body controls

With development dependencies installed, run `node benchmarks/duplicate-controls.js` from the repository checkout. The TypeScript parser selects 50 distinct JavaScript function bodies from this repository. For each, the benchmark creates a renamed exact copy and a similar variant with a changed literal, operator or call target. The originals form a generated baseline in an isolated directory. The functions are never executed.

The result reports the corpus digest, number of comparisons, correct source matches, warnings on variants, precision and recall. These constructed controls test exact matching. They do not measure real-world duplicate intent. The release target of 90% precision and 70% recall on at least 50 independently reviewed copies and 50 independently reviewed near misses still requires a separate labeled sample.

## Receipt replay across releases

Run `node benchmarks/receipt-replay.js` in a full checkout with Git, tar and the locked TypeScript dependency. The script exports the pinned 1.9.0 and 1.19.0–1.23.0 writers into temporary directories. Each writes its own project index, selections, verification records, reuse plan and report, handoffs and decision scopes. The current reader checks 17 cases per writer, including missing and altered bytes, unsupported versions with valid IDs, an environment change and a conflicting report. The script checks receipt contents before and after each replay. Only temporary fixtures are changed. Verification outcomes are fixture data. The test does not run commands from saved records.

## Identifier rename controls

Run `node benchmarks/normalized-duplicates.js` with the locked TypeScript development dependency. The compiler AST selects 100 pairs of same-named functions from the shipped compiler and library with matching node kinds and identifier suffix changes. The 100 negative pairs have different names and bodies but the same sequence of AST kinds. Each original goes into a temporary baseline, then each paired body is attached to an added symbol card. The comparison counts every unexpected source as a false positive and includes missed or excluded targets in the recall denominator. It also checks exact-report equality. These are automatic labels from one package. They do not establish duplicate intent or cross-language accuracy.

With TypeScript 6.0.3 the default run found 93/100, with no unexpected matches. Use `node benchmarks/normalized-duplicates.js --nested` to include functions inside other function declarations during sampling. That stress sample found 83/100 and one unexpected match (98.8% precision). Both runs enforce 90% precision and 70% recall. Single renamed calls remain outside the heuristic. Both samples were used to refine the rules. The two samples overlap and should not be pooled.

## Session phrase search

Run `node benchmarks/phrase-search.js` from the checkout. Each fixture runs in separate Node processes with filtering off and on. The benchmark checks ordered IDs, scores and reasons by digest, including warmup and extra common, short and multilingual probes. It reports first query and maximum warmup latency separately from repeated p95 (milliseconds), process peak RSS (KiB), and document visits in the timed queries. Session loading is outside query timing but included in peak RSS.

Opt in only for long-lived sessions with sparse phrases. Starting in 1.19.0, sessions below 1,000 cards stay on the full scan even when enabled. Four-unit windows use the existing normalized UTF-16 fields. A hash collision can add candidates, but each candidate must still match within one field. Buckets covering more than a quarter of the documents are ignored. With no selective bucket or if typed arrays would exceed 16 MiB, the session scans normally. The eighth qualifying query starts counting windows. A second pass fills the candidate lists. Each slice processes at most 2,048 document visits and 262,144 windows, including any work carried across passes. Synchronous queries advance one slice each. Between requests, Node can run a slice per event-loop turn. The scheduled work does not keep the process alive. Until the complete table is available, every eligible query still scans the full document list. Session refresh cancels pending work when it publishes a new snapshot.

Use `node benchmarks/phrase-search.js --large` for the 50,000-card fixture alone. Five process pairs alternate which mode runs first. Compare the medians of their first query times against the 5% target. The benchmark checks two mid-build probes, allows 128 event-loop turns before the timed series, and compares all result digests. `preparationMs` includes those turns and four foreground searches. `extraBytes` samples ArrayBuffer growth from just before preparation against the 16 MiB filter budget. Process peak RSS also includes parsing, session construction and garbage collection.

Local 1.25.0 results on Node 24.24.0 Linux, 50,000 synthetic cards, median of five process pairs. All pairs agreed on IDs, scores, reasons and order.

| Metric | Full scan | Filter enabled |
| --- | ---: | ---: |
| First query (ms) | 26.96 | 23.21 |
| Slowest foreground warmup query (ms) | 46.25 | 67.07 |
| Warmup interval including background work (ms) | 115.36 | 358.91 |
| Repeated sparse queries p95 (ms) | 27.60 | 0.057 |
| Documents visited over 100 timed queries | 5,000,000 | 1,164 |
| Additional filter buffers (MiB) | 0 | 3.22 |

The first-query median met the 5% budget, but individual pairs exceeded it. The first seven eligible requests do not build the filter. Treat the measured first-query difference as run variation. The 16 MiB limit applies to the filter arrays. Whole-process peak RSS varied between runs and can differ by more than that limit. Preparation still consumes CPU and can make short sessions slower. Keep the option off unless the workload benefits from repeated sparse queries.

Historical 1.16.0 Node 24.24.0 Linux observations before the small-session cutoff, median of three runs per mode. Synthetic queries look up 100 distinct operation codes. The 100-card checkout uses 76 mixed evaluation queries.

| Cards | Full p95 (ms) | Filtered p95 (ms) | Filtered maximum warmup (ms) | Largest paired peak RSS increase |
| --- | ---: | ---: | ---: | ---: |
| 100 | 1.19 | 1.22 | 5.45 | 0.03% |
| 5,000 | 0.99 | 0.034 | 26.13 | 9.98% |
| 50,000 | 21.38 | 0.047 | 174.13 | 0.53% |

All paired result digests matched. The first query does not build the filter, but one 50,000-card pair measured 24.55 ms versus 27.17 ms (+10.7%). First-query variation exceeded the 5% rollout threshold. The option remains off by default. Short sessions may never recover the build cost. These timings do not measure transport, token usage or end-to-end coding tasks.

## 인계 재개 후 첫 행동 조회 시간

`node benchmarks/handoff-groups.js /path/to/1.27.0/bin/llmnav.js`로 이전 CLI와 비교해요. 경로를 생략하면 현재 CLI의 기본 요약과 이유별 묶음을 비교해요. 601개 소스 파일과 인계 3건을 사용하고, 즉시 재개·입력 일부 변경·브랜치 전환을 모사한 소스 변경을 각각 5회씩 실행해요. 매번 새 프로세스를 띄우고 실행 순서를 번갈아 바꿔요.

측정 구간은 CLI 시작부터 JSON을 읽어 첫 행동과 영수증, 순번을 찾을 때까지예요. 각 결과를 예상 행동과 대조하고 두 버전의 요약 및 완료 목록을 확인해요. 사람이 판단하거나 작업을 실행하는 시간은 포함하지 않아요.

## 버전별 재사용과 인계 비교

깨끗한 두 작업본에서 같은 과제를 비교해요. 첫 작업본은 로드맵 기준 1.19.0(`ce6b8c3`), 두 번째는 평가할 버전이에요. [기존 1.19 검수](1.19-release-review.md)에 기록된 실험 커밋과 구분하세요. 다음 명령은 두 버전 모두 후보 조회 시간을 예산에 포함해요.

```sh
git worktree add --detach ../llmnav-base119 ce6b8c3
node benchmarks/reuse-pilot.js ../controls ../llmnav-base119 . --compare-versions
node benchmarks/version-comparison.js ../controls/study.json
```

모델명 없이 실행하면 정해진 패치를 쓰는 대조 실험이에요. 모델 실험은 새 출력 경로를 지정하고 `--compare-versions` 앞에 모델명을 넣으세요. 과제·시도 번호별로 두 버전이 한 쌍을 이루고 모델, 권한, 검사 명령, 제한 시간과 과제 해시가 같아야 해요. 시간 초과와 도구 미사용도 분모에 남아요.

1. 예비 실험 후 각 집단에 필요한 과제 수를 정해 실험 전에 별도로 기록하세요. 담당자가 이 값을 `study.json` 최상위 `minimumTasks`의 `eligible`, `forbidden`, `resume`에 양의 정수로 옮겨요. 반복 시도는 과제 수를 늘리지 않아요. 기본 12개 과제는 예비 실험용이에요.
2. [독립 판정 절차](reuse.md)에 따라 두 사람이 각각 `blind.json`을 검토하고 담당자가 `reviews`를 합쳐요. 의견이 다르면 별도 검토자가 사유와 최종 판정을 추가해요. 도구는 식별자와 판정 형식을 검사해요. 실제 독립성과 표본 계획의 타당성은 담당자가 확인해야 해요.
3. [새 세션 실험](handoff.md)까지 수행했다면 재개 과제의 `tasks[].scenario`에 `immediate`, `branch`, `partial` 중 하나를, 해당 검토 행에 `resumed`와 `falseComplete`를 불리언으로 기록해요. `runs[].firstActionMs`는 첫 유효 행동까지 걸린 시간이고 관측하지 못했으면 `null`이에요. 패치 생성 시간으로 대체하지 마세요.
4. `node benchmarks/version-comparison.js <study.json>`으로 집계해요. `metrics`는 기준·후보 순서로 분자, 분모, 비율과 Wilson 95% 구간을 보여줘요. `resume`은 별도 재개 실험 결과예요. 시나리오나 재개 판정이 빠지면 이 부분은 `null`이에요.

`criteria`는 적절한 재사용률 차이 ≥ 0.15, 중복과 불필요한 재작업의 상대 감소율 각각 ≥ 0.30, 금지 호출 건수 차이 ≤ 0을 검사해요. `status`에서 `met`은 네 기준 충족, `missed`는 기준 미달이나 후보의 중대 위반·완료 오인 관측을 뜻해요. 판정 가능한 실패가 없고 필요한 표본, 검토 또는 분모가 부족하면 `undetermined`예요. 상대 감소율은 기준 건수가 0이면 계산하지 않아요. 네 기준을 충족해도 새 세션 실험 통과나 출시 승인을 의미하지 않아요.
