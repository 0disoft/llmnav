/* llmnav/1 module
id=llmnav.cli.dispatch
role=Expose initialization, validation, generation, search, evaluation, and diagnostics through one CLI.
owns=command dispatch|terminal output|exit codes
excludes=semantic rule definitions|index persistence format
search=llmnav cli|command line|automation interface
rel=workflow>llmnav.project.initialize
rel=workflow>llmnav.rules.validate
rel=workflow>llmnav.search.query
rel=workflow>llmnav.eval.measure
rel=workflow>llmnav.audit.coverage
stability=architecture
*/

import { stat } from "node:fs/promises";
import path from "node:path";
import { getFileHistory } from "./git-history.js";
import { captureVerificationSnapshot, recordVerification, getVerification, readVerificationManifest } from "./verification.js";
import { createDecisionCache } from "./decision-cache.js";
import { buildDecisionIndex, revalidateDecisions } from "./decisions.js";
import { captureCombination, recordCombination, reviewCombination } from "./combination.js";
import { recordMergeBase, recordBranchChoice, reviewMerge, resolveMerge } from "./merge.js";
import { approveException, reviewException, revokeException } from "./exception.js";
import { summarizeHandoff, findHandoffSummaries } from "./resume-summary.js";
import { recordHandoff, resumeHandoff, importHandoff, handoffId } from "./handoff.js";
import { evidencePath, readReceiptText } from "./evidence-files.js";
import { analyzeProject, writeAnalysis } from "./analysis.js";
import { discoverProject } from "./discovery.js";
import { findProjectRoot } from "./files.js";
import { initializeProject } from "./initializer.js";
import { checkProject } from "./check.js";
import { formatProject } from "./formatter.js";
import { generateProject } from "./generator.js";
import { renderCompactCard } from "./card-render.js";
import { recordFailure, reviewFailure } from "./failure.js";
import { reviewDuplicates } from "./duplicates.js";
import { findReuseCandidates, validateCandidateInput } from "./reuse-candidates.js";
import { planReuse, reviewReuse, recordReuse, validateReuseInput } from "./reuse.js";
import { DEFAULT_RECALL_LIMIT, recallRecords, validateRecallOptions, validRecallLimit } from "./recall.js";
import { rememberSelection, reviewSelection, reselectProjectRef } from "./selection.js";
import { NavigationRefError, validateRef } from "./navigation-ref.js";
import { buildContext, queryProject, resolveProjectRef, showProjectCard } from "./search.js";
import { evaluateProject } from "./evaluation.js";
import { doctorProject } from "./doctor.js";
import {
  EFFECT_KINDS,
  KEY_ORDER,
  PACKAGE_VERSION,
  RELATION_KINDS,
  RISK_KINDS,
  SPEC_VERSION,
  STABILITIES,
} from "./spec.js";
import { assertNoSymlinkTraversal, atomicWrite, parseInteger, relativePosix } from "./util.js";
import { diagnosticsToSarif } from "./sarif.js";
import { renderGraphNode } from "./graph.js";
import { getAgentToolDefinitions } from "./agent-protocol.js";
import { serveMcpStdio } from "./mcp.js";
import { loadPromptPrefixBundle } from "./prompt-bundle.js";
import { diagnosticsToEditor, getEditorIntegration } from "./editor.js";
import { AUDIT_PRIORITIES, auditForOutput, auditHasFindings, auditProject, explainProjectFile } from "./audit.js";
import { migrateProject } from "./migration.js";
import { SEARCH_LIMITS } from "./policy.js";

const VALUE_OPTIONS = new Set(["--cursor", "--limit", "--mode", "--repositories", "--combination", "--approach", "--conditions", "--kind", "--selection", "--decision", "--eligibility", "--reason", "--reuse-plan", "--verification", "--choose", "--candidate-view", "--view", "--root", "--format", "--top", "--depth", "--budget", "--max-edges", "--agents", "--file", "--fail-on", "--output", "--language", "--project", "--typescript", "--python", "--source-budget", "--offset", "--metadata-budget"]);

const COMMAND_OPTIONS = Object.freeze({
  "failure-record": new Set(["--root", "--json", "--view", "--approach", "--conditions", "--kind", "--reuse-plan", "--verification"]),
  "failure-review": new Set(["--root", "--json", "--view", "--approach", "--conditions"]),
  duplicates: new Set(["--root", "--json", "--python", "--normalized"]),
  "reuse-candidates": new Set(["--explain-evidence", "--indexed", "--root", "--json", "--limit", "--explain", "--approach", "--conditions"]),
  "reuse-plan": new Set(["--root", "--json", "--selection", "--decision", "--reason", "--eligibility"]),
  "reuse-review": new Set(["--explain-evidence", "--root", "--json", "--reuse-plan", "--selection", "--view", "--verification", "--record"]),
  "decision-index": new Set(["--root", "--repositories", "--file", "--json"]),
  revalidate: new Set(["--root", "--repositories", "--mode", "--explain", "--json"]),
  "combination-snapshot": new Set(["--root", "--repositories", "--file", "--output", "--json"]),
  "combination-record": new Set(["--root", "--repositories", "--combination", "--verification", "--json"]),
  "combination-review": new Set(["--root", "--repositories", "--json"]),
  "merge-base": new Set(["--view", "--root", "--json"]),
  "merge-branch": new Set(["--file", "--root", "--json"]),
  "merge-review": new Set(["--file", "--root", "--json"]),
  "merge-resolve": new Set(["--file", "--root", "--json"]),
  "exception-approve": new Set(["--file", "--root", "--json"]),
  "exception-review": new Set(["--file", "--root", "--json"]),
  "exception-revoke": new Set(["--root", "--json"]),
  "exception-import": new Set(["--file", "--root", "--json"]),
  handoff: new Set(["--file", "--markdown", "--root", "--json"]),
  resume: new Set(["--root", "--json", "--summary", "--group-by-reason", "--view", "--file", "--repositories"]),
  snapshot: new Set(["--selection", "--view", "--reuse-plan", "--root", "--json", "--output", "--complete-inputs"]),
  "record-verification": new Set(["--root", "--json", "--file"]),
  verification: new Set(["--root", "--json", "--details", "--metadata-budget"]),
  history: new Set(["--root", "--json"]),
  init: new Set(["--agents", "--package-scripts", "--force", "--root", "--json"]),
  check: new Set(["--format", "--root", "--json"]),
  format: new Set(["--check", "--root", "--json"]),
  generate: new Set(["--check", "--verify", "--full", "--root", "--json"]),
  index: new Set(["--check", "--verify", "--full", "--root", "--json"]),
  analyze: new Set(["--explain-evidence", "--language", "--project", "--typescript", "--python", "--allow-errors", "--metadata", "--output", "--root", "--json"]),
  discover: new Set(["--precise", "--top", "--root", "--json", "--include-source", "--source-budget"]),
  query: new Set(["--top", "--root", "--json"]),
  recall: new Set(["--paged", "--cursor", "--view", "--kind", "--limit", "--top", "--rebuild-index", "--root", "--json"]),
  remember: new Set(["--view", "--root", "--json"]),
  reselect: new Set(["--view", "--choose", "--candidate-view", "--root", "--json"]),
  resolve: new Set(["--root", "--json"]),
  show: new Set(["--view", "--root", "--json", "--metadata", "--members", "--top", "--offset", "--metadata-budget"]),
  context: new Set(["--view", "--depth", "--budget", "--max-edges", "--root", "--json"]),
  eval: new Set(["--diagnose", "--file", "--top", "--root", "--json"]),
  doctor: new Set(["--root", "--json"]),
  migrate: new Set(["--check", "--write", "--root", "--json"]),
  audit: new Set(["--root", "--json", "--summary", "--fail-on", "--output"]),
  explain: new Set(["--root", "--json"]),
  spec: new Set(["--root", "--json"]),
  tools: new Set(["--json", "--reuse-candidates"]),
  mcp: new Set(["--root", "--auto-generate", "--repositories", "--decision-cache", "--phrase-candidates", "--explain-revalidation", "--reuse-candidates"]),
  bundle: new Set(["--root", "--json"]),
  editor: new Set(["--json"]),
  help: new Set(["--root", "--json"]),
});

export async function runCli(argv) {
  if (argv.length === 0 || hasFlag(argv, "--help") || hasFlag(argv, "-h")) {
    printHelp();
    return 0;
  }
  if (hasFlag(argv, "--version") || hasFlag(argv, "-v") || argv[0] === "version") {
    console.log(PACKAGE_VERSION);
    return 0;
  }

  const command = argv[0];
  const args = argv.slice(1);
  validateOptions(command, args);
  const json = hasFlag(args, "--json");
  if (command === "tools") return runTools(json, args);
  if (command === "mcp") return runMcp(args);
  if (command === "editor") return runEditor(args);
  const rootOption = getOption(args, "--root");
  const root = rootOption ? path.resolve(rootOption) : await findProjectRoot(process.cwd());

  switch (command) {
    case "failure-record":
    case "failure-review": {
      const ids = getPositionals(args);
      if (ids.length !== 1) throw usageError(command + " requires one target ID.");
      const proposal = { ref: parseSelection(ids[0], getOption(args, "--view")),
        approach: getOption(args, "--approach"), conditions: getOption(args, "--conditions") };
      const result = command === "failure-record" ? await recordFailure(root, { ...proposal,
        plan: getOption(args, "--reuse-plan"), verification: getOption(args, "--verification"), kind: getOption(args, "--kind") })
        : await reviewFailure(root, proposal);
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "duplicates": {
      if (getPositionals(args).length) throw usageError("Use duplicates [--normalized] [--python <executable>] [--json].");
      const result = await reviewDuplicates(root, { normalized: hasFlag(args, "--normalized"), pythonCommand: getOption(args, "--python") });
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "reuse-candidates":
    case "reuse-plan":
    case "reuse-review":
      return runReuse(command, root, args);
    case "decision-index": {
      const file = getOption(args, "--file");
      if (!file || getPositionals(args).length) throw usageError("decision-index requires --file.");
      const items = await readCommandJson(root, file, "--file");
      const result = await buildDecisionIndex(root, items, { repositories: await hostRepositories(args) });
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "revalidate": {
      const ids = getPositionals(args);
      if (ids.length !== 1) throw usageError("revalidate requires one decision scope receipt.");
      const mode = getOption(args, "--mode") ?? "compare";
      if (!["compare", "incremental", "full"].includes(mode)) {
        throw usageError("Use --mode compare, incremental or full. For cached replay use llmnav mcp --decision-cache.");
      }
      const result = await revalidateDecisions(root, ids[0], {
        repositories: await hostRepositories(args), mode, explain: hasFlag(args, "--explain"),
      });
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "combination-snapshot":
    case "combination-record":
    case "combination-review": {
      const ids = getPositionals(args);
      if (ids.length !== (command === "combination-review" ? 1 : 0)) throw usageError("Unexpected combination arguments.");
      const options = { repositories: await hostRepositories(args) };
      let result;
      if (command === "combination-snapshot") {
        const file = getOption(args, "--file"), output = getOption(args, "--output");
        if (!file || !output) throw usageError("combination-snapshot requires --file and --output.");
        const input = await readCommandJson(root, file, "--file");
        const { combination, snapshot } = await captureCombination(root, input, options);
        const destination = await writeSnapshot(root, output, snapshot, [file, getOption(args, "--repositories")]);
        result = { combination, path: destination.relative };
      } else if (command === "combination-record") {
        result = await recordCombination(root, { combination: getOption(args, "--combination"),
          verification: getOption(args, "--verification") }, options);
      } else result = await reviewCombination(root, ids[0], options);
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "merge-base": {
      const ids = getPositionals(args);
      if (ids.length !== 1) throw usageError("merge-base requires one qualified ID.");
      const ref = parseSelection(ids[0], getOption(args, "--view"));
      console.log(JSON.stringify(await recordMergeBase(root, ref), null, 2));
      return 0;
    }
    case "merge-branch":
    case "merge-review":
    case "merge-resolve": {
      const file = getOption(args, "--file");
      if (!file || getPositionals(args).length) throw usageError(command + " requires --file.");
      const input = await readCommandJson(root, file, "--file");
      const run = { "merge-branch": recordBranchChoice, "merge-review": reviewMerge, "merge-resolve": resolveMerge };
      console.log(JSON.stringify(await run[command](root, input), null, 2));
      return 0;
    }
    case "exception-approve":
    case "exception-review":
    case "exception-import": {
      const file = getOption(args, "--file");
      if (!file || getPositionals(args).length) throw usageError(command + " requires --file.");
      const operation = command === "exception-approve" ? approveException : reviewException;
      const result = command === "exception-import" ? await importHandoff(root, file) :
        await operation(root, await readCommandJson(root, file, "--file"));
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "exception-revoke": {
      const ids = getPositionals(args);
      if (ids.length !== 1) throw usageError("exception-revoke requires one exception receipt.");
      console.log(JSON.stringify(await revokeException(root, ids[0]), null, 2));
      return 0;
    }
    case "handoff": {
      const file = getOption(args, "--file");
      if (!file || getPositionals(args).length) throw usageError("handoff requires --file <steps.json> or --file <list.md> --markdown.");
      const result = hasFlag(args, "--markdown") ? await importHandoff(root, file) :
        await recordHandoff(root, await readCommandJson(root, file, "--file"));
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "resume": {
      const ids = getPositionals(args);
      if (ids.length !== 1) throw usageError("Use resume <receipt> or resume <repo/id> --view <view> --summary.");
      const summary = hasFlag(args, "--summary");
      const groupByReason = hasFlag(args, "--group-by-reason");
      if (groupByReason && !summary) throw usageError("Use --group-by-reason with --summary.");
      const view = getOption(args, "--view");
      const file = getOption(args, "--file");
      const bindings = getOption(args, "--repositories");
      if (!summary && (file || view || bindings)) throw usageError("Use --summary for lookup or additional evidence.");
      if (view && (file || bindings)) throw usageError("Select a handoff receipt before supplying evidence.");
      if (summary && !view && ids[0].includes("/")) throw usageError("Supply --view from the same query or resolve result as <repo/id>.");
      const result = !summary ? await resumeHandoff(root, ids[0]) :
        view ? await findHandoffSummaries(root, parseSelection(ids[0], view), { groupByReason }) :
          await summarizeHandoff(root, ids[0], { groupByReason, evidence: file ? await readCommandJson(root, file, "--file") : {},
            repositories: await hostRepositories(args) });
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    case "snapshot": {
      const selection = getOption(args, "--selection");
      const targetView = getOption(args, "--view");
      const reusePlan = getOption(args, "--reuse-plan");
      if (reusePlan && !/^[0-9a-f]{64}$/u.test(reusePlan)) throw usageError("Expected a reuse plan receipt.");
      if (selection || targetView) {
        if (reusePlan || !selection || !targetView) throw usageError("Use --selection and --view together without --reuse-plan.");
        handoffId(selection);
        handoffId(targetView);
      }
      const snapshot = await captureVerificationSnapshot(root, getPositionals(args), {
        completeInputs: hasFlag(args, "--complete-inputs"), context: reusePlan ? { reusePlan } : selection ? { selection, targetView } : {},
      });
      const output = getOption(args, "--output");
      if (output) await writeSnapshot(root, output, snapshot);
      console.log(JSON.stringify(output ? { path: output, sourceCount: Object.keys(snapshot.sourceHashes).length } : snapshot, null, json ? 2 : 0));
      return 0;
    }
    case "record-verification": {
      const file = getOption(args, "--file");
      if (!file) throw usageError("record-verification requires --file <manifest.json>.");
      const input = await readVerificationManifest(root, file);
      const recorded = await recordVerification(root, input);
      console.log(JSON.stringify({ id: recorded.id, path: recorded.path }, null, json ? 2 : 0));
      return 0;
    }
    case "verification": {
      const id = getPositionals(args)[0];
      console.log(JSON.stringify(await getVerification(root, id, { details: hasFlag(args, "--details"), metadataBudget: parseCliIntegerOption(args, "--metadata-budget", 4000) }), null, json ? 2 : 0));
      return 0;
    }
    case "history": {
      const file = getPositionals(args)[0];
      if (!file) throw usageError("history requires a repository-relative file path.");
      console.log(JSON.stringify(await getFileHistory(root, file), null, json ? 2 : 0));
      return 0;
    }
    case "init":
      return runInit(root, args, json);
    case "check":
      return runCheck(root, args, json);
    case "format":
      return runFormat(root, args, json);
    case "generate":
    case "index":
      return runGenerate(root, args, json);
    case "analyze":
      return runAnalyze(root, args, json);
    case "discover":
      return runDiscover(root, args, json);
    case "query":
      return runQuery(root, args, json);
    case "recall":
    case "remember":
    case "reselect":
    case "resolve":
    case "show":
    case "context":
      return runSelection(command, root, args, json);
    case "eval":
      return runEval(root, args, json);
    case "doctor":
      return runDoctor(root, json);
    case "migrate":
      return runMigrate(root, args, json);
    case "audit":
      return runAudit(root, args, json);
    case "explain":
      return runExplain(root, args, json);
    case "spec":
      return runSpec(json);
    case "bundle":
      return runBundle(root, json);
    case "help":
      printHelp();
      return 0;
    default:
      console.error(`Unknown command ${JSON.stringify(command)}. Run llmnav --help.`);
      return 2;
  }
}

async function runInit(root, args, json) {
  const agents = (getOption(args, "--agents") ?? "agents").split(",");
  const result = await initializeProject(root, {
    force: hasFlag(args, "--force"),
    packageScripts: hasFlag(args, "--package-scripts"),
    agents,
  });
  if (json) {
    console.log(JSON.stringify({ ok: result.ok, root, changed: result.changed }, null, 2));
  } else {
    console.log(`Initialized LLMNav in ${root}`);
    if (result.changed.length === 0) console.log("No files changed.");
    for (const file of result.changed) console.log(`  wrote ${file}`);
    if (!result.ok) printDiagnostics(result.generated.diagnostics, "text");
    else console.log('First exploration: llmnav discover "<identifier or task>" --top 5');
  }
  return result.ok ? 0 : 1;
}

async function runCheck(root, args, json) {
  const format = json ? "json" : getOption(args, "--format") ?? "text";
  if (!["text", "json", "github", "sarif", "editor"].includes(format)) throw usageError(`Unknown diagnostic format ${JSON.stringify(format)}.`);
  const { ok, counts, diagnostics, cardCount } = await checkProject(root, { paths: getPositionals(args) });
  if (format === "json") {
    console.log(JSON.stringify({ ok, counts, diagnostics }, null, 2));
  } else if (format === "sarif") {
    console.log(JSON.stringify(diagnosticsToSarif(diagnostics), null, 2));
  } else if (format === "editor") {
    console.log(JSON.stringify(diagnosticsToEditor(diagnostics), null, 2));
  } else {
    printDiagnostics(diagnostics, format);
    if (format === "text") {
      console.log(`${counts.error} error(s), ${counts.warning} warning(s), ${cardCount} card(s)`);
    }
  }
  return ok ? 0 : 1;
}

async function runFormat(root, args, json) {
  const check = hasFlag(args, "--check");
  const result = await formatProject(root, { check, paths: getPositionals(args) });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const error of result.errors) console.error(`${error.file}:${error.line}:1 error LNV010 ${error.message}`);
    if (result.changedFiles.length === 0 && result.errors.length === 0) {
      console.log("All LLMNav blocks are canonical.");
    } else {
      for (const file of result.changedFiles) console.log(`${check ? "would format" : "formatted"} ${file}`);
    }
  }
  return result.ok ? 0 : 1;
}

async function runGenerate(root, args, json) {
  const check = hasFlag(args, "--check") || hasFlag(args, "--verify");
  const result = await generateProject(root, { check, incremental: !hasFlag(args, "--full") });
  if (json) {
    console.log(
      JSON.stringify(
        {
          ok: result.ok,
          changedFiles: result.changedFiles,
          changedCards: result.changedCards,
          affectedBoundaries: result.affectedBoundaries,
          affectedCatalogs: result.affectedCatalogs,
          incremental: result.incremental,
          transaction: result.transaction,
          diagnostics: result.diagnostics,
        },
        null,
        2,
      ),
    );
  } else {
    if (result.diagnostics.length > 0) printDiagnostics(result.diagnostics, "text");
    if (result.changedFiles.length === 0 && result.ok) {
      console.log(check ? "Generated LLMNav files are current." : "Generated LLMNav index.");
    } else {
      for (const file of result.changedFiles) console.log(`${check ? "stale" : "generated"} ${file}`);
    }
  }
  return result.ok ? 0 : 1;
}

async function runQuery(root, args, json) {
  const query = getPositionals(args).join(" ").trim();
  if (!query) {
    console.error("query requires search text.");
    return 2;
  }
  const top = parseCliIntegerOption(args, "--top", 5);
  const results = await queryProject(root, query, { top });
  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else if (results.length === 0) {
    console.log("No credible LLMNav candidates found. Try llmnav discover with source identifiers or paths.");
  } else {
    for (const [index, result] of results.entries()) {
      const symbol = result.location?.symbol ? `#${result.location.symbol}` : "";
      const line = result.location?.declarationLine ?? result.location?.startLine ?? 1;
      console.log(`${index + 1}. @${result.id} score=${result.score}`);
      console.log(`   ${result.role}`);
      console.log(`   ${result.location?.path ?? "unknown"}${symbol}:${line}`);
      if (result.ref) console.log("   " + formatRef(result.ref));
      console.log(`   why ${result.reasons.join(", ")}`);
    }
  }
  return 0;
}

async function runAnalyze(root, args, json) {
  const result = await analyzeProject(root, {
    explainEvidence: hasFlag(args, "--explain-evidence"),
    language: getOption(args, "--language"), project: getOption(args, "--project"),
    typescriptPath: getOption(args, "--typescript"), allowErrors: hasFlag(args, "--allow-errors"), metadata: hasFlag(args, "--metadata"),
    pythonCommand: getOption(args, "--python"),
  });
  const output = getOption(args, "--output");
  if (output) await writeAnalysis(root, output, result);
  if (json || !output || result.evidence) console.log(JSON.stringify(result, null, 2));
  else console.log(`Analyzed ${result.language}: ${result.counts.definitions} definitions, ${result.counts.references} references. Wrote ${output}. Add this path to graph.indexFiles and run llmnav generate.`);
  return 0;
}

async function runDiscover(root, args, json) {
  const query = getPositionals(args).join(" ").trim();
  if (!query) { console.error("discover requires search text."); return 2; }
  const top = parseCliIntegerOption(args, "--top", SEARCH_LIMITS.top.default);
  const result = await discoverProject(root, query, { top, precise: hasFlag(args, "--precise"),
    includeSource: hasFlag(args, "--include-source"), sourceBudget: parseCliIntegerOption(args, "--source-budget", undefined) });
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (result.results.length === 0) console.log("No matching source paths or declarations found. Try identifiers in the repository language.");
  else {
    for (const [index, candidate] of result.results.entries()) {
      const symbol = candidate.symbol ? `#${candidate.symbol}` : "";
      console.log(`${index + 1}. [${candidate.source}] ${candidate.path}${symbol}:${candidate.line} score=${candidate.score}`);
      if (candidate.signature) console.log(`   ${candidate.signature}`);
      if (candidate.cardIds.length) console.log(`   cards: ${candidate.cardIds.join(", ")}`);
      if (candidate.sourceExcerpt) {
        const excerpt = candidate.sourceExcerpt;
        console.log(`   source ${excerpt.startLine}-${excerpt.endLine} (${excerpt.scope}${excerpt.truncated ? ", truncated" : ""}):\n${excerpt.text}`);
      }
    }
    console.log("Verify behavior against source; read more if an excerpt is insufficient. Use llmnav explain <path> before adding a durable semantic card.");
  }
  return 0;
}

function formatRef(ref) {
  return ref.repo + "/" + ref.id + " --view " + ref.view;
}

async function runReuse(command, root, args) {
  const ids = getPositionals(args);
  const explainEvidence = hasFlag(args, "--explain-evidence");
  if (command === "reuse-candidates") {
    if (ids.length !== 2) throw usageError('Use reuse-candidates <target-id> "<task>".');
    const limit = getOption(args, "--limit") === undefined ? DEFAULT_RECALL_LIMIT : parseCliIntegerOption(args, "--limit", NaN);
    if (!validRecallLimit(limit)) throw usageError("Use --limit with an integer from 1 to 1024.");
    const input = {
      targetId: ids[0], task: ids[1], approach: getOption(args, "--approach"), conditions: getOption(args, "--conditions"),
    };
    validateUsage(validateCandidateInput, input);
    const result = await findReuseCandidates(root, input, { limit, explainEvidence, indexed: hasFlag(args, "--indexed"), explain: hasFlag(args, "--explain") });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (ids.length !== 1) throw usageError(command + " requires one target ID.");
  const selection = getOption(args, "--selection");
  let result;
  if (command === "reuse-plan") {
    result = await planReuse(root, { selection, targetId: ids[0], decision: getOption(args, "--decision"),
      eligibility: getOption(args, "--eligibility"), reason: getOption(args, "--reason") });
  } else {
    const ref = parseSelection(ids[0], getOption(args, "--view"));
    const input = validateReuseInput({ ref, selection, plan: getOption(args, "--reuse-plan"), verification: getOption(args, "--verification") });
    if (explainEvidence && hasFlag(args, "--record")) throw usageError("Run --explain-evidence separately from --record.");
    result = hasFlag(args, "--record") ? await recordReuse(root, input) : await reviewReuse(root, input, { explainEvidence });
  }
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

function parseSelection(qualified, view) {
  const [repo, ...parts] = (qualified ?? "").split("/");
  return validateRef({ repo, id: parts.join("/"), view });
}

function printReceipt(saved, json) {
  if (json) console.log(JSON.stringify(saved, null, 2));
  else console.log("receipt " + saved.receipt + "\n" + formatRef(saved.record.ref));
  return 0;
}

async function runReselect(root, previous, args, json) {
  const choose = getOption(args, "--choose");
  const view = getOption(args, "--candidate-view");
  if (choose !== undefined || view !== undefined) {
    const choice = parseSelection(choose, view);
    return printReceipt(await reselectProjectRef(root, previous, choice), json);
  }
  const report = await reviewSelection(root, previous);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(report.status + (report.split ? " (split)" : "") + " — no selection recorded");
    console.log("previous " + formatRef(report.previous.ref));
    if (report.previous.path) console.log(report.previous.path);
    console.log(report.previous.contract ? JSON.stringify(report.previous.contract) : "Previous contract unknown.");
    for (const item of report.unavailable) console.log(item.reason + " " + item.id);
    for (const candidate of report.candidates) {
      const { ref, path, changedFields } = candidate;
      console.log(path + " " + JSON.stringify(candidate.contract));
      if (candidate.predecessors.length) console.log("predecessors: " + candidate.predecessors.join(", "));
      console.log("changed fields: " + (changedFields === null ? "unknown" : changedFields.join(", ") || "none"));
      console.log("moved: " + candidate.moved + " body changed: " + candidate.bodyChanged);
      console.log("--choose " + ref.repo + "/" + ref.id + " --candidate-view " + ref.view);
    }
  }
  return report.status === "review" ? 0 : 1;
}

async function runSelection(command, root, args, json) {
  const ids = getPositionals(args);
  try {
    if (ids.length !== 1 || !ids[0].trim()) throw new NavigationRefError("invalid");
    if (command === "resolve") {
      const ref = await resolveProjectRef(root, ids[0]);
      console.log(json ? JSON.stringify(ref) : formatRef(ref));
      return 0;
    }
    const view = getOption(args, "--view");
    if (command === "reselect" && view === undefined) return await runReselect(root, ids[0], args, json);
    const ref = parseSelection(ids[0], view);
    if (command === "recall") {
      const options = {
        paged: hasFlag(args, "--paged") || getOption(args, "--cursor") !== undefined, cursor: getOption(args, "--cursor"),
        kind: getOption(args, "--kind"), top: parseCliIntegerOption(args, "--top", 3),
        limit: parseCliIntegerOption(args, "--limit", DEFAULT_RECALL_LIMIT), rebuildIndex: hasFlag(args, "--rebuild-index"),
      };
      validateUsage(validateRecallOptions, options);
      const result = await recallRecords(root, ref, options);
      if (json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log(`Historical candidates only: ${result.candidates.length}/${result.total} (index=${result.index}). Recheck before use.`);
        for (const item of result.candidates) {
          console.log([item.kind, item.receipt, item.sameView ? "same-view" : "other-view", item.summary].join(" "));
        }
        if (result.nextCursor) console.log("Repeat the lookup without --rebuild-index and add --cursor " + result.nextCursor);
        if (result.limitReached && !result.nextCursor) console.error("Incomplete lookup. Increase --limit if possible (maximum 1024).");
        else if (result.skipped) console.error(`Incomplete lookup. Check ${result.skipped} unreadable local record(s) or dependencies.`);
      }
      return 0;
    }
    if (command === "remember") return printReceipt(await rememberSelection(root, ref), json);
    if (command === "reselect") return await runReselect(root, ref, args, json);
    return await (command === "show" ? runShow : runContext)(root, args, json, ref);
  } catch (error) {
    if (!(error instanceof NavigationRefError)) throw error;
    if (json) console.log(JSON.stringify({ error: { reason: error.reason, message: error.message } }));
    else console.error(error.message);
    return error.exitCode;
  }
}

async function runShow(root, args, json, ref) {
  const result = await showProjectCard(root, ref, {
    metadata: hasFlag(args, "--metadata"), members: hasFlag(args, "--members"),
    ...(getOption(args, "--top") === undefined ? {} : { top: parseCliIntegerOption(args, "--top") }),
    ...(getOption(args, "--offset") === undefined ? {} : { offset: parseCliIntegerOption(args, "--offset") }),
    ...(getOption(args, "--metadata-budget") === undefined ? {} : { metadataBudget: parseCliIntegerOption(args, "--metadata-budget") }),
  });
  if (!result.card && !result.node) {
    if (json) console.log(JSON.stringify(result, null, 2));
    else console.error(`Unknown or inactive semantic ID ${ref.id}.`);
    return 1;
  }
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    const resolvedId = result.card?.id ?? result.node?.key;
    if (result.resolvedFrom) console.log(`resolved ${ref.id} -> ${resolvedId}\n`);
    console.log(result.card ? renderCompactCard(result.card) : renderGraphNode(result.node));
    if (result.metadata) console.log(JSON.stringify(result.metadata));
  }
  return 0;
}

async function runContext(root, args, json, ref) {
  const result = await buildContext(root, ref, {
    depth: parseCliIntegerOption(args, "--depth", SEARCH_LIMITS.depth.default),
    budget: parseCliIntegerOption(args, "--budget", SEARCH_LIMITS.budget.default),
    maxEdges: parseCliIntegerOption(args, "--max-edges", SEARCH_LIMITS.maxEdges.default),
  });
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log(result.text);
  return 0;
}

async function runEval(root, args, json) {
  const result = await evaluateProject(root, {
    diagnose: hasFlag(args, "--diagnose"),
    top: parseCliIntegerOption(args, "--top", SEARCH_LIMITS.top.default),
    file: getOption(args, "--file"),
  });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const error of result.errors) console.error(error);
    for (const item of result.cases) {
      if (item.passAt5 && !item.diagnostic) continue;
      const label = item.passAt5 ? "rank" : "miss";
      const detail = item.diagnostic ? " diagnostic=" + JSON.stringify(item.diagnostic) : "";
      console.error(`${label} ${JSON.stringify(item.query)} expected=${item.expected.join(",")} actual=${item.actual.join(",")}${detail}`);
    }
    console.log(`cases ${result.metrics.total}`);
    console.log(`recall@1 ${(result.metrics.recallAt1 * 100).toFixed(1)}%`);
    console.log(`recall@5 ${(result.metrics.recallAt5 * 100).toFixed(1)}%`);
    console.log(`MRR ${result.metrics.meanReciprocalRank.toFixed(3)}`);
  }
  return result.ok ? 0 : 1;
}

async function runDoctor(root, json) {
  const result = await doctorProject(root);
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const check of result.checks) console.log(`${check.ok ? "ok" : "fail"} ${check.name}: ${check.message}`);
  }
  return result.ok ? 0 : 1;
}

async function runMigrate(root, args, json) {
  if (hasFlag(args, "--check") && hasFlag(args, "--write")) {
    throw usageError("migrate accepts either --check or --write, not both.");
  }
  const result = await migrateProject(root, { write: hasFlag(args, "--write") });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const message of result.clientWarnings) console.error("Warning: " + message);
    for (const format of result.formats) {
      console.log(`${format.status} ${format.id}: ${format.path}${format.detail ? ` (${format.detail})` : ""}`);
    }
    if (result.diagnostics.length > 0) printDiagnostics(result.diagnostics, "text");
    if (result.ok && result.applied) console.log(`Migrated ${result.changedFiles.length} generated file(s) transactionally.`);
    else if (result.ok) console.log("Generated LLMNav formats are current.");
    else if (result.required && result.mode === "check") console.log("Migration is required. Run llmnav migrate --write after reviewing this plan.");
    else if (result.required) console.error("Migration was not applied because source validation failed.");
  }
  return result.ok ? 0 : 1;
}

async function runAudit(root, args, json) {
  const failOn = getOption(args, "--fail-on") ?? "none";
  if (failOn !== "none" && !AUDIT_PRIORITIES.includes(failOn)) {
    throw usageError(`audit --fail-on must be one of none, ${AUDIT_PRIORITIES.join(", ")}.`);
  }
  const outputOption = getOption(args, "--output");
  const outputPath = outputOption ? path.resolve(root, outputOption) : null;
  if (outputPath) {
    try {
      await assertNoSymlinkTraversal(root, outputPath, "audit output file");
    } catch (error) {
      throw usageError(error instanceof Error ? error.message : String(error));
    }
  }
  const result = outputPath ? await auditForOutput(root, outputPath) : await auditProject(root);
  if (!result) throw usageError("Audit --output must differ from the scanned sources and project configuration.");
  const report = { ...result, failOn };
  const selectedReport = hasFlag(args, "--summary")
    ? { schemaVersion: result.schemaVersion, repositoryId: result.repositoryId, summary: result.summary, failOn }
    : report;
  if (outputPath) {
    await atomicWrite(root, outputPath, `${JSON.stringify(selectedReport, null, 2)}\n`);
  }
  if (json) {
    console.log(JSON.stringify(outputPath
      ? { schemaVersion: result.schemaVersion, repositoryId: result.repositoryId, summary: result.summary, failOn, output: relativePosix(root, outputPath) }
      : selectedReport, null, 2));
  } else {
    const { summary } = result;
    console.log(
      `audit files=${summary.analyzedFiles} carded=${summary.cardedFiles} candidates=${summary.candidates} ` +
      `high=${summary.high} medium=${summary.medium} low=${summary.low} ` +
      `suppressed=${summary.suppressedCandidates} stale-dispositions=${summary.staleDispositions}`,
    );
    for (const candidate of result.candidates.filter((item) => item.priority !== "low")) {
      console.log(`${candidate.priority} ${candidate.path} score=${candidate.score} ${candidate.reasons.join(",")}`);
    }
    if (summary.low > 0) console.log(`${summary.low} low-priority candidate(s) are available in --json output.`);
    for (const disposition of result.dispositions.filter((item) => item.status === "stale")) {
      console.log(`stale ${disposition.path} ${disposition.staleReason}: ${disposition.reason}`);
    }
    if (outputPath) console.log(`wrote ${relativePosix(root, outputPath)}`);
  }
  return auditHasFindings(result, failOn) ? 1 : 0;
}

async function runExplain(root, args, json) {
  const files = getPositionals(args);
  if (files.length !== 1) throw usageError("explain requires exactly one file path.");
  let result;
  try {
    result = await explainProjectFile(root, files[0]);
  } catch (error) {
    if ((error instanceof TypeError || error instanceof RangeError) && /^explain (?:requires|path)/u.test(error.message)) {
      throw usageError(error.message);
    }
    throw error;
  }
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`file ${result.path}`);
    console.log(`status ${result.status}`);
    if (result.moduleKey) console.log(`module ${result.moduleKey}`);
    for (const card of result.navigationCards) console.log(`card ${card.scope} @${card.id} ${card.path}`);
    for (const card of result.coverageCards) {
      if (!result.navigationCards.some((item) => item.id === card.id && item.path === card.path)) {
        console.log(`coverage ${card.scope} @${card.id} ${card.path}`);
      }
    }
    if (result.candidate) {
      console.log(`candidate ${result.candidate.priority} ${result.candidate.path} score=${result.candidate.score}`);
      console.log(`why ${result.candidate.reasons.join(",")}`);
      const signals = Object.entries(result.candidate.signals)
        .filter(([, value]) => Array.isArray(value) ? value.length > 0 : Boolean(value))
        .map(([name, value]) => `${name}=${Array.isArray(value) ? value.join("|") : value}`);
      if (signals.length > 0) console.log(`signals ${signals.join(",")}`);
    }
    if (result.disposition) console.log(`disposition ${result.disposition.status}: ${result.disposition.reason}`);
    console.log(`next ${result.recommendation.action}: ${result.recommendation.message}`);
  }
  return result.status === "not-scanned" ? 1 : 0;
}

function runSpec(json) {
  const spec = {
    specVersion: SPEC_VERSION,
    keyOrder: KEY_ORDER,
    stabilities: STABILITIES,
    effects: EFFECT_KINDS,
    risks: RISK_KINDS,
    relations: RELATION_KINDS,
  };
  if (json) console.log(JSON.stringify(spec, null, 2));
  else {
    console.log(`LLMNav/${SPEC_VERSION}`);
    console.log(`keys ${KEY_ORDER.join(" ")}`);
    console.log(`stability ${STABILITIES.join(" ")}`);
    console.log(`effects ${EFFECT_KINDS.join(" ")}`);
    console.log(`risks ${RISK_KINDS.join(" ")}`);
    console.log(`relations ${RELATION_KINDS.join(" ")}`);
  }
  return 0;
}

function runTools(json, args) {
  const definitions = getAgentToolDefinitions({ reuseCandidates: hasFlag(args, "--reuse-candidates") });
  if (json) console.log(JSON.stringify({ schemaVersion: 1, tools: definitions }, null, 2));
  else {
    for (const definition of definitions) console.log(`${definition.name}\t${definition.description}`);
  }
  return 0;
}

async function writeSnapshot(root, output, snapshot, extraInputs = []) {
  const destination = await evidencePath(root, output);
  const inputs = [...Object.keys(snapshot.sourceHashes), ...extraInputs.filter(Boolean)];
  const conflict = () => usageError("Snapshot --output must differ from every input file.");
  if (inputs.some(file => path.resolve(root, file) === destination.absolute)) throw conflict();
  // Different spellings can refer to one file on a case-insensitive volume.
  let existing;
  try { existing = await stat(destination.absolute, { bigint: true }); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (existing) {
    for (const file of inputs) {
      const source = await stat(path.resolve(root, file), { bigint: true });
      if (source.dev === existing.dev && source.ino === existing.ino) throw conflict();
    }
  }
  await atomicWrite(root, destination.absolute, JSON.stringify(snapshot, null, 2) + "\n");
  return destination;
}

async function hostRepositories(args) {
  const file = getOption(args, "--repositories");
  if (!file) return undefined;
  if (!path.isAbsolute(file)) throw usageError("--repositories requires an absolute host-controlled path.");
  const list = await readCommandJson(path.dirname(file), path.basename(file), "--repositories");
  if (!Array.isArray(list)) throw usageError("--repositories requires a JSON array of host bindings.");
  return list;
}

async function readCommandJson(root, file, option) {
  const text = await readReceiptText(root, file, {}, option);
  if (text === null) throw usageError(option + " input file not found: " + file);
  let value;
  try { value = JSON.parse(text); }
  catch { throw usageError(option + " requires valid JSON in " + file + "."); }
  if (!value || typeof value !== "object") throw usageError(option + " requires a JSON object or array in " + file + ".");
  return value;
}

async function runMcp(args) {
  const rootOption = getOption(args, "--root");
  const root = rootOption ? path.resolve(rootOption) : await findProjectRoot(process.cwd());
  const cache = hasFlag(args, "--decision-cache") ? {
    decisionCache: createDecisionCache(),
    cacheScope: { principal: "stdio-client", authority: "dedicated-server", environment: "local" },
  } : {};
  return serveMcpStdio({ root, ...cache, reuseCandidates: hasFlag(args, "--reuse-candidates"), explainRevalidation: hasFlag(args, "--explain-revalidation"), phraseCandidates: hasFlag(args, "--phrase-candidates"), repositories: await hostRepositories(args), autoGenerate: hasFlag(args, "--auto-generate") });
}

async function runBundle(root, json) {
  const bundle = await loadPromptPrefixBundle(root);
  if (json) console.log(JSON.stringify(bundle, null, 2));
  else {
    console.log(`llmnav-prompt-bundle/${bundle.schemaVersion} repository=${bundle.repositoryId} hash=${bundle.bundleHash}`);
    for (const partition of bundle.partitions) {
      console.log(`${partition.id}\tscope=${partition.cacheScope}\ttokens~${partition.estimatedTokens}\tsha256=${partition.contentHash}`);
    }
  }
  return 0;
}

function runEditor(args) {
  const name = getPositionals(args)[0];
  if (!name) throw usageError("editor requires an integration name.");
  console.log(JSON.stringify(getEditorIntegration(name), null, 2));
  return 0;
}

function printDiagnostics(diagnostics, format) {
  for (const item of diagnostics) {
    if (format === "github") {
      const command = item.severity === "error" ? "error" : item.severity === "warning" ? "warning" : "notice";
      console.log(
        `::${command} file=${escapeWorkflow(item.file)},line=${item.line},col=${item.column},title=${item.code}::${escapeWorkflow(item.message)}`,
      );
    } else {
      console.log(`${item.file}:${item.line}:${item.column} ${item.severity} ${item.code} ${item.message}`);
    }
  }
}

function parseCliIntegerOption(args, name, fallback) {
  const value = getOption(args, name);
  if (value === undefined) return fallback;
  if (!/^-?\d+$/u.test(value)) throw usageError(`Option ${name} requires an integer.`);
  const parsed = parseInteger(value, NaN);
  if (!Number.isFinite(parsed)) throw usageError(`Option ${name} exceeds the numeric range.`);
  return parsed;
}

function validateUsage(validate, value) {
  try { validate(value); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw usageError(error.message);
  }
}

function usageError(message) {
  const error = new Error(message);
  error.exitCode = 2;
  return error;
}

function validateOptions(command, args) {
  if (!Object.hasOwn(COMMAND_OPTIONS, command)) return;
  const allowed = COMMAND_OPTIONS[command];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--") break;
    if (!argument.startsWith("--")) continue;
    const separator = argument.indexOf("=");
    const name = separator >= 0 ? argument.slice(0, separator) : argument;
    if (!allowed.has(name)) throw usageError(`Unknown option ${name} for command ${command}.`);
    if (VALUE_OPTIONS.has(name)) {
      const inlineValue = separator >= 0 ? argument.slice(separator + 1) : null;
      if (inlineValue !== null) {
        if (!inlineValue) throw usageError(`Option ${name} requires a value.`);
      } else {
        const next = args[index + 1];
        if (!next || next.startsWith("--")) throw usageError(`Option ${name} requires a value.`);
        index += 1;
      }
    } else if (separator >= 0) {
      throw usageError(`Flag ${name} does not accept a value.`);
    }
  }
}

function getPositionals(args) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--") {
      values.push(...args.slice(index + 1));
      break;
    }
    if (argument.startsWith("--") || argument === "-h" || argument === "-v") {
      const name = argument.split("=", 1)[0];
      if (!argument.includes("=") && VALUE_OPTIONS.has(name)) index += 1;
      continue;
    }
    values.push(argument);
  }
  return values;
}

function optionArguments(args) {
  const end = args.indexOf("--");
  return end === -1 ? args : args.slice(0, end);
}

function getOption(args, name) {
  args = optionArguments(args);
  const exact = args.indexOf(name);
  if (exact >= 0) return args[exact + 1];
  const prefix = `${name}=`;
  const inline = args.find((argument) => argument.startsWith(prefix));
  return inline?.slice(prefix.length);
}

function hasFlag(args, name) {
  const options = optionArguments(args);
  for (let index = 0; index < options.length; index++) {
    if (options[index] === name) return true;
    if (VALUE_OPTIONS.has(options[index]) && !options[index + 1]?.startsWith("--")) index++;
  }
  return false;
}

function escapeWorkflow(value) {
  return String(value).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A").replaceAll(":", "%3A").replaceAll(",", "%2C");
}

function printHelp() {
  console.log(`llmnav ${PACKAGE_VERSION}

Deterministic semantic navigation for LLM coding agents.

Usage
  llmnav init [--agents all|agents,claude,copilot,cursor] [--package-scripts]
  llmnav check [paths...] [--format text|json|github|sarif|editor]
  llmnav format [paths...] [--check]
  llmnav generate [--check] [--full]
  llmnav analyze --language <typescript|javascript|go|python|rust> [--explain-evidence] [--metadata] [--output .llmnav/imports/code.json]
    TypeScript/JavaScript: [--project tsconfig.json] [--typescript path]; Python: [--python python3]
  llmnav discover "<text>" [--top <n>] [--include-source] [--source-budget <bytes>] [--root <path>] [--json]
  llmnav query "<task>" [--top ${SEARCH_LIMITS.top.default}]
  llmnav recall <repo/id> --view <view> [--kind handoff|reuse|plan|selection] [--limit 256] [--top 3] [--paged] [--cursor <token>] [--rebuild-index] [--json]
  llmnav remember <repo/id> --view <view> [--json]
  llmnav reselect <receipt | repo/id --view view> [--choose <repo/id> --candidate-view <view>] [--json]
  llmnav resolve <semantic-id>
  llmnav show <repo/id> --view <view> [--metadata] [--members] [--top 10] [--offset 0] [--metadata-budget 4000]
  llmnav history <file> [--json]
  llmnav failure-record <repo/id> --view <view> --approach <key> --conditions <key> --kind <functional|environment> --reuse-plan <id> --verification <id>
  llmnav failure-review <repo/id> --view <view> --approach <key> --conditions <key>
  llmnav duplicates [--normalized] [--python <executable>] [--json]
  llmnav reuse-candidates <target-id> "<task>" [--limit 256] [--indexed] [--explain] [--explain-evidence] [--approach <key> --conditions <key>] [--json]
  llmnav reuse-plan <target-id> --selection <receipt> --decision <reuse|extend|new> --reason <text> [--eligibility <eligible|forbidden|unknown>]
  llmnav reuse-review <repo/id> --view <view> (--reuse-plan <id> [--verification <id>] | --selection <receipt>) [--record | --explain-evidence]
  llmnav decision-index --file <decisions.json> [--repositories <absolute-file>]
  llmnav revalidate <receipt> [--mode <compare|incremental|full>] [--repositories <absolute-file>] [--explain]
  llmnav combination-snapshot --repositories <absolute-file> --file <members.json> --output <snapshot.json>
  llmnav combination-record --repositories <absolute-file> --combination <id> --verification <id>
  llmnav combination-review <receipt> --repositories <absolute-file>
  llmnav merge-base <repo/id> --view <view>
  llmnav merge-branch --file <choice.json>
  llmnav merge-review --file <merge.json>
  llmnav merge-resolve --file <resolution.json>
  llmnav exception-approve --file <approval.json>
  llmnav exception-review --file <review.json>
  llmnav exception-revoke <receipt>
  llmnav exception-import --file <list.md>
  llmnav handoff --file <steps.json|list.md> [--markdown] [--json]
  llmnav resume <receipt> [--summary [--group-by-reason] [--file <evidence.json>] [--repositories <absolute-file>]] [--json]
  llmnav resume <repo/id> --view <view> --summary [--group-by-reason] [--json]
  llmnav snapshot <file>... [--reuse-plan <id> | --selection <id> --view <view>] [--complete-inputs] [--output <snapshot.json>] [--json]
  llmnav record-verification --file <manifest.json> [--json]
  llmnav verification <receipt-id> [--details] [--metadata-budget 4000] [--json]
  llmnav context <repo/id> --view <view> [--depth ${SEARCH_LIMITS.depth.default}] [--budget ${SEARCH_LIMITS.budget.default}] [--max-edges ${SEARCH_LIMITS.maxEdges.default}]
  llmnav eval [--diagnose] [--file path] [--top ${SEARCH_LIMITS.top.default}]
  llmnav doctor
  llmnav migrate [--check|--write]
  llmnav audit [--summary] [--output path] [--fail-on none|high|medium|low]
  llmnav explain <file>
  llmnav spec
  llmnav tools [--reuse-candidates] [--json]
  llmnav mcp [--root <path>] [--auto-generate] [--repositories <absolute-file>] [--decision-cache] [--phrase-candidates] [--explain-revalidation] [--reuse-candidates]
  llmnav bundle [--json]
  llmnav editor vscode

Global options
  --root <path>    Project root
  --json           Machine-readable output
  --help           Show help
  --version        Show version`);
}
