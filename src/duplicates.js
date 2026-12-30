/* llmnav/1 module
id=llmnav.reuse.duplicates
role=Report exact function body matches between changed symbol cards and existing implementations before regenerating the index.
owns=change-scoped duplicate warnings|body range checks|non-production exclusions
excludes=call evidence|reuse approval|source mutation
search=duplicate body scan|copied function warnings|changed implementation clones
invariant=Only current source ranges can produce warnings and a body match never proves a call.
rel=workflow>llmnav.index.changes
rel=workflow>llmnav.declaration.extract
rel=workflow>llmnav.structure.python
stability=contract
*/

import path from "node:path";
import { throwIfAborted } from "./abort.js";
import { analyzePython } from "./adapters/python.js";
import { createCardBindingLookup } from "./analysis.js";
import { analysisFilePattern } from "./analysis-languages.js";
import { NON_PRODUCTION_PATH_PATTERN } from "./audit.js";
import { compareCardIndexes } from "./changes.js";
import { extractSourceDeclarations } from "./declaration.js";
import { scanProject } from "./project.js";
import { withProjectSnapshot } from "./search.js";
import { compareText, sha256 } from "./util.js";
import { validateProject } from "./validator.js";

const python = analysisFilePattern("python");
const braceLanguages = ["javascript", "typescript", "go", "rust"].map(analysisFilePattern);

function category(file) {
  const name = file.relativePath;
  if (/(?:^|\/)generated\/|\.(?:generated|gen)\./iu.test(name) ||
    /^\s*(?:\/\/|#|\/\*)\s*(?:@generated\b|code generated\b.*do not edit)/imu.test(file.source.slice(0, 1024))) return "generated";
  if (NON_PRODUCTION_PATH_PATTERN.test(name) || /(?:^|\/)(?:examples?\/|test_[^/]+\.py$)|_test\.py$/iu.test(name)) return "testOrExample";
  return null;
}

function bodyCategory(text) {
  if (text.length <= 96 && /^(?:return\s+)?(?:await\s+)?[\w$.]+\(\s*(?:[\w$.]+\s*,\s*)*[\w$.]*\s*\)\s*;?$/u.test(text)) return "delegation";
  return text.length < 12 ? "short" : null;
}

async function pythonRanges(root, files, options) {
  const ranges = new Map();
  if (!options.pythonCommand || !files.length) return ranges;
  const raw = await analyzePython(root, files.map(file => file.absolutePath), {
    pythonCommand: options.pythonCommand, bodyRanges: true, signal: options.signal, timeoutMs: options.timeoutMs,
  });
  for (const file of files) {
    if (raw.configHashes[file.relativePath] !== file.contentHash) throw new Error("Source changed during Python analysis: " + file.relativePath);
    ranges.set(file.relativePath, []);
  }
  for (const item of raw.declarations) {
    if (item.kind === "function" || item.kind === "method") ranges.get(item.path).push(item);
  }
  return ranges;
}

function functions(file, ranges) {
  if (python.test(file.relativePath)) return ranges.get(file.relativePath) ?? [];
  return extractSourceDeclarations(file.source, file.relativePath, { bodyRanges: true }).filter(item =>
    item.kind === "function" || (item.kind === "variable" && item.bodyStart &&
      /=>\s*$/u.test(file.source.slice(item.offset, item.bodyStart - 1))));
}

function byLocation(a, b) {
  return compareText(a.path, b.path) || a.line - b.line || compareText(a.symbol, b.symbol);
}

export async function reviewDuplicates(root, options = {}) {
  const { pythonCommand, signal, timeoutMs } = options;
  if (pythonCommand !== undefined && (typeof pythonCommand !== "string" || !pythonCommand.trim())) {
    throw new TypeError("Specify a Python executable or omit pythonCommand.");
  }
  root = path.resolve(root);
  return withProjectSnapshot(root, options, async baseline => {
    if (!baseline.view) throw new Error("A compatible generated baseline is required. Generate before editing.");
    const project = await scanProject(root, { signal, registry: baseline.registry });
    const errors = validateProject(project).filter(item => item.severity === "error");
    if (errors.length) throw new Error(errors.map(item => item.code + ": " + item.message).join("; "));
    const cards = project.records.map(record => ({ id: record.card.id, hashes: { body: record.bodyHash } }));
    const changes = new Map(compareCardIndexes(baseline.index, { cards })
      .filter(item => item.change !== "removed" && item.dimensions.includes("body")).map(item => [item.id, item.change]));
    const changed = new Set(project.records.filter(record => record.block.scope === "symbol" && changes.has(record.card.id))
      .map(record => record.card.id));
    const counts = { changed: changed.size, compared: 0, existing: 0, unavailable: 0 };
    const excluded = { generated: 0, testOrExample: 0, delegation: 0, short: 0 };
    const report = { schemaVersion: 1, advisory: true, repositoryId: baseline.index.repositoryId, counts, excluded, warnings: [] };
    if (!changed.size) return report;

    const previousFiles = new Map(baseline.navigation.sources);
    const bind = createCardBindingLookup(project.records);
    const patterns = [...braceLanguages, python].filter(pattern =>
      project.records.some(record => changed.has(record.card.id) && pattern.test(record.relativePath)));
    const files = project.fileRecords.filter(file => patterns.some(pattern => pattern.test(file.relativePath)));
    const ranges = await pythonRanges(root, files.filter(file => python.test(file.relativePath)), { pythonCommand, signal, timeoutMs });
    const existing = new Map(), targets = [];
    const pending = new Set(changed);
    for (const file of files) {
      throwIfAborted(signal);
      const name = file.relativePath;
      const unchanged = previousFiles.get(name) === file.contentHash;
      const group = category(file);
      for (const item of functions(file, ranges)) {
        const record = bind({ ...item, path: name });
        const id = record?.card.id ?? null;
        const target = changed.has(id);
        // A declaration without a card has no baseline identity in an edited file.
        if (!target && !unchanged && !id) continue;
        const { bodyStart, bodyEnd } = item;
        if (!Number.isSafeInteger(bodyStart) || !Number.isSafeInteger(bodyEnd) ||
          bodyStart <= item.offset || bodyEnd < bodyStart || bodyEnd > file.source.length) continue;
        if (target && !pending.delete(id)) continue;
        const body = file.source.slice(bodyStart, bodyEnd).trim();
        const reason = group ?? bodyCategory(body);
        if (reason) { excluded[reason]++; continue; }
        const language = item.language ?? "python";
        const key = language + ":" + sha256(body);
        const location = { id, path: name, line: item.line, symbol: item.symbol, language };
        if (target) {
          counts.compared++;
          targets.push({ key, location });
        } else {
          counts.existing++;
          const list = existing.get(key) ?? [];
          list.push(location);
          existing.set(key, list);
        }
      }
    }
    counts.unavailable = pending.size;
    for (const key of new Set(targets.map(item => item.key))) existing.get(key)?.sort(byLocation);
    for (const { key, location } of targets.sort((a, b) => byLocation(a.location, b.location))) {
      const matches = existing.get(key);
      if (matches) report.warnings.push({ target: location, change: changes.get(location.id),
        matches: matches.slice(0, 10), total: matches.length });
    }
    return report;
  });
}
