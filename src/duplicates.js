/* llmnav/1 module
id=llmnav.reuse.duplicates
role=Report exact and optional identifier-normalized function body matches between changed symbol cards and existing implementations before regenerating the index.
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
import { bodyTokens } from "./parser.js";
import { scanProject } from "./project.js";
import { withProjectSnapshot } from "./search.js";
import { compareText, sha256 } from "./util.js";
import { validateProject } from "./validator.js";

const python = analysisFilePattern("python");
const braceLanguages = ["javascript", "typescript", "go", "rust"].map(analysisFilePattern);

const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u;

function localNames(header, tokens, { language, path }) {
  const names = new Set();
  const signature = [...bodyTokens(header, path)].filter(value => value !== "\n");
  let depth = 0;
  for (const [i, value] of signature.entries()) {
    if (value === "(") depth++;
    if (value === ")") depth--;
    if (!identifier.test(value)) continue;
    if (depth === 1 && ["(", ",", "mut", "*", "**"].includes(signature[i - 1]) && value !== "mut") names.add(value);
    if (!depth && signature[i + 1] === "=>") names.add(value);
  }
  for (const [i, value] of tokens.entries()) {
    if (!identifier.test(value) || [".", "?.", "::"].includes(tokens[i - 1])) continue;
    const prev = tokens[i - 1], next = tokens[i + 1];
    if ([".", "?."].includes(next) && /^[$_\p{Ll}]/u.test(value) && !["this", "super", "self"].includes(value)) names.add(value);
    if (language === "python") {
      if (next === "=" || next === ":=" || prev === "for") names.add(value);
    } else if (language === "go") {
      if (prev === "var" || prev === "const" || next === ":=") names.add(value);
    } else if (language === "rust") {
      if (["let", "mut", "for"].includes(prev) && value !== "mut") names.add(value);
    } else if (["let", "const", "var"].includes(prev) || next === "=>") names.add(value);
  }
  return names;
}

// A single changed call is weak evidence. Require a repeated binding and
// a preserved member name elsewhere in the same structure.
const controlWords = new Set("if for while switch catch with return throw yield await typeof void delete new function match in is not and or elif except assert raise".split(" "));

function repeatedCallees(tokens) {
  const calls = new Map();
  let member = false;
  for (const [i, value] of tokens.entries()) {
    if (!identifier.test(value)) continue;
    if ([".", "?.", "::"].includes(tokens[i - 1])) { member = true; continue; }
    if (tokens[i + 1] === "(" && !controlWords.has(value) && tokens[i - 1] !== "new") {
      calls.set(value, (calls.get(value) ?? 0) + 1);
    }
  }
  if (!member) calls.clear();
  return calls;
}

function normalizedBody(body, location, header) {
  const tokens = [...bodyTokens(body, location.path)];
  const locals = localNames(header, tokens, location);
  const calls = repeatedCallees(tokens);
  const names = new Map();
  const shape = tokens.map((value, i) => {
    const repeated = calls.get(value) >= 2;
    if ((!repeated && (!locals.has(value) || tokens[i + 1] === "(")) ||
      [".", "?.", "::"].includes(tokens[i - 1]) || tokens[i + 1] === "::" || (tokens[i + 1] === ":" && ["{", ","].includes(tokens[i - 1])) ||
      (location.language === "rust" && tokens[i + 1] === "!")) return value;
    if (!names.has(value)) names.set(value, names.size);
    return names.get(value);
  });
  if (!names.size) return null;
  return { key: location.language + ":" + sha256(JSON.stringify(shape)), names: sha256(JSON.stringify([...names.keys()])) };
}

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
  const { pythonCommand, signal, timeoutMs, normalized = false } = options;
  if (typeof normalized !== "boolean") throw new TypeError("Expected a boolean normalized option.");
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
    if (normalized) report.normalizedWarnings = [];
    if (!changed.size) return report;

    const previousFiles = new Map(baseline.navigation.sources);
    const bind = createCardBindingLookup(project.records);
    const patterns = [...braceLanguages, python].filter(pattern =>
      project.records.some(record => changed.has(record.card.id) && pattern.test(record.relativePath)));
    const files = project.fileRecords.filter(file => patterns.some(pattern => pattern.test(file.relativePath)));
    const ranges = await pythonRanges(root, files.filter(file => python.test(file.relativePath)), { pythonCommand, signal, timeoutMs });
    const existing = new Map(), shapes = new Map(), targets = [];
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
        const shape = normalized ? normalizedBody(body, location, file.source.slice(item.offset, bodyStart)) : null;
        if (target) {
          counts.compared++;
          targets.push({ key, location, shape });
        } else {
          counts.existing++;
          const list = existing.get(key) ?? [];
          list.push(location);
          existing.set(key, list);
          if (shape) {
            const group = shapes.get(shape.key) ?? { items: [], counts: new Map() };
            group.items.push({ location, names: shape.names });
            group.counts.set(shape.names, (group.counts.get(shape.names) ?? 0) + 1);
            shapes.set(shape.key, group);
          }
        }
      }
    }
    counts.unavailable = pending.size;
    for (const key of new Set(targets.map(item => item.key))) existing.get(key)?.sort(byLocation);
    for (const key of new Set(targets.map(item => item.shape?.key))) {
      const group = shapes.get(key);
      if (!group) continue;
      const { items } = group;
      items.sort((a, b) => byLocation(a.location, b.location));
      // Skip entire runs of unchanged names without scanning the bucket for each target.
      for (let i = items.length - 1; i >= 0; i--) {
        items[i].next = items[i].names === items[i + 1]?.names ? items[i + 1].next : i + 1;
      }
    }
    for (const { key, location, shape } of targets.sort((a, b) => byLocation(a.location, b.location))) {
      const matches = existing.get(key);
      if (matches) report.warnings.push({ target: location, change: changes.get(location.id),
        matches: matches.slice(0, 10), total: matches.length });
      if (!shape) continue;
      const group = shapes.get(shape.key);
      if (!group) continue;
      const total = group.items.length - (group.counts.get(shape.names) ?? 0);
      if (!total) continue;
      const candidates = [];
      for (let i = 0; i < group.items.length && candidates.length < 10;) {
        const item = group.items[i];
        if (item.names === shape.names) i = item.next;
        else { candidates.push(item.location); i++; }
      }
      report.normalizedWarnings.push({ target: location, change: changes.get(location.id), matches: candidates, total });
    }
    return report;
  });
}
