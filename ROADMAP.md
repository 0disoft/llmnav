# Roadmap

## 1.20–1.29

See the [1.29 release review](docs/1.29-release-review.md) for implementation status, compatibility checks, measurements and outstanding independent assessments. The earlier milestones below document the original plan.

## 0.1 — semantic foundation

Implemented:

* `llmnav/1` parser and formatter
* semantic validation and stable diagnostics
* persistent ID registry and append-only catalog order
* deterministic JSON, JSONL, repository, and module catalogs
* local multilingual lexical retrieval
* bounded semantic relation context
* search regression evaluation
* agent instruction adapters
* zero-runtime-dependency npm CLI

## 0.2 — deterministic incremental core

Implemented:

* persistent deterministic inverted index
* no per-query card retokenization
* file-level parsed-state reuse
* card-level posting-list updates
* transactionally staged cache generation
* rollback and interrupted-process recovery
* Windows transient rename and removal retries plus a mandatory Windows CI matrix
* changed-card and affected-catalog JSON output
* large fixture accuracy, speed, and memory regression gates
* fresh-process query and regeneration benchmark reports
* npm pack installation smoke test
* v0.1 index-schema and `llmnav/1` source compatibility

## 0.3 — stronger local structure

Implemented:

* exported API and configuration contract fingerprints
* route, event, schema, migration, and command-boundary detection
* language-aware TypeScript and Go declaration enrichers
* selective body hashes at declaration granularity
* richer affected-boundary reports
* SARIF diagnostic output
* sharded generated search artifacts for very large monorepos

## 0.4 — repository graphs

Implemented:

* optional import of generated definition and reference indexes
* edge provenance and confidence
* graph-aware ranking and bounded context packing
* workspace and cross-repository semantic ID resolution
* incremental graph invalidation

## 0.5 — agent protocol integrations

Implemented:

* stable tool-schema adapters over existing query, show, context, and check operations
* prompt-prefix bundle generation with explicit cache partitions
* editor integrations and diagnostics
* provider-neutral integration examples

## 0.6 — annotation coverage audit

Implemented:

* deterministic read-only discovery of unannotated architectural boundary candidates
* explainable priority signals for package entrypoints, public APIs, structural boundaries, fan-in, exports, and source size
* false-positive penalties for declaration files, test support code, broad utilities, and re-export barrels
* opt-in `--fail-on high|medium|low` CI enforcement
* path-specific coverage-rule suggestions without automatic source annotation
* audit guidance in generated agent instructions and package scripts

## 0.7 — generated-format migration

Implemented:

* read-only compatibility reports for the primary index and generated accelerators
* full migration plans reconstructed from canonical repository source
* explicit transactional writes with staging verification, rollback, and interrupted-process recovery
* validation blocking before mutation and idempotent repeated writes
* public CLI, ESM API, TypeScript declarations, and migration documentation

## Original 1.0 criteria

The `llmnav/1` source protocol and schemaVersion 1 primary index already have compatibility guarantees. A 1.0 release requires evidence from multiple TypeScript, Go, Rust, Python, and mixed-language repositories, migration tooling, benchmark fixtures with published methodology, sustained Windows and Linux verification, and no unresolved high-severity parser or transaction ambiguity.

In progress:

* Generated-format migration tooling and the public support and deprecation policy are implemented for the current formats.
* A read-only cross-repository conformance matrix measures validation, retrieval, audit, repeatability, and cache freshness without averaging weak repositories away.
* The [1.x release review](docs/1.x-release-review.md) covers four repositories and five languages. Workduck required a full cache rebuild in a disposable checkout. Report initial and post-migration results separately.
* Stable promotion remains gated on deprecation windows, sustained Windows and Linux verification and measured coding outcomes.

## Non-goals

LLMNav will not become a general documentation generator, a source-of-truth call graph maintained by comments, an autonomous code modification service, a hosted source-ingestion platform, or a mandatory embedding database.
