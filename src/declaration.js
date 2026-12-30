/* llmnav/1 module
id=llmnav.declaration.extract
role=Attach symbol cards to language declarations and derive structural metadata without executing source.
owns=declaration attachment|signature extraction|import extraction|source declaration candidates
excludes=semantic card parsing|type-system resolution
search=declaration extraction|symbol attachment|body hash
invariant=String literals and comments do not create false declarations or imports.
rel=workflow>llmnav.project.scan
stability=architecture
*/

import path from "node:path";
import { buildLiteralMask } from "./parser.js";
import { DECLARATION_SCAN_POLICY } from "./policy.js";
import { buildLineStarts, lineAtOffsetFromStarts, normalizeNewlines, sha256 } from "./util.js";

const DECLARATION_PATTERNS = {
  javascript: [
    { kind: "function", pattern: /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\b/u },
    { kind: "class", pattern: /^(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)\b/u },
    { kind: "interface", pattern: /^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)\b/u },
    { kind: "type", pattern: /^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\b/u },
    { kind: "variable", pattern: /^(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\b/u },
    { kind: "enum", pattern: /^(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)\b/u },
  ],
  go: [
    { kind: "function", pattern: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "type", pattern: /^type\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "variable", pattern: /^(?:var|const)\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
  ],
  rust: [
    { kind: "function", pattern: /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "struct", pattern: /^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "enum", pattern: /^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "trait", pattern: /^(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "impl", pattern: /^impl(?:<[^>]+>)?\s+([^\s{]+)\b/u },
  ],
  python: [
    { kind: "function", pattern: /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "class", pattern: /^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
  ],
  generic: [
    { kind: "class", pattern: /^(?:public\s+|private\s+|protected\s+|internal\s+|static\s+|final\s+|abstract\s+)*(?:class|interface|enum|struct|trait)\s+([A-Za-z_][A-Za-z0-9_]*)\b/u },
    { kind: "function", pattern: /^(?:public\s+|private\s+|protected\s+|internal\s+|static\s+|final\s+|async\s+)*(?:[A-Za-z_][\w<>?\[\],.]*\s+)+([A-Za-z_][A-Za-z0-9_]*)\s*\(/u },
  ],
};
const JAVASCRIPT_REGEX_PREFIX_KEYWORDS = new Set([
  "case", "delete", "do", "else", "in", "instanceof", "new", "return", "throw", "typeof", "void", "yield",
]);
// A brace group at depth zero that closes onto one of these characters annotates or initializes
// the declaration instead of forming its body. "(" is excluded on purpose: a closing brace followed
// by "(" is an automatically-inserted-semicolon call, not a type continuation.
const DECLARATION_CONTINUATION_CHARACTERS = new Set(["[", "{", "}", ")", "]", ",", ":", ".", "=", "|", "&", "<", ">", "?"]);

export function createDeclarationScanContext(source) {
  return {
    lineStarts: buildLineStarts(source),
    remainingScanUnits: Math.max(1, source.length * DECLARATION_SCAN_POLICY.workUnitsPerCharacter),
  };
}

export function findAttachedDeclaration(source, block, filePath, scanContext = createDeclarationScanContext(source)) {
  return attach(source, block, filePath, scanContext);
}

function attach(source, block, filePath, scanContext, range) {
  if (block.scope !== "symbol") return null;
  const window = source.slice(block.end, block.end + DECLARATION_SCAN_POLICY.attachmentWindowCharacters);
  const skipped = skipTrivia(window);
  const candidate = window.slice(skipped);
  const extension = path.extname(filePath).toLowerCase();
  const family = languageFamily(extension);
  const language = languageName(extension);
  const patterns = DECLARATION_PATTERNS[family] ?? DECLARATION_PATTERNS.generic;
  const firstLines = normalizeNewlines(candidate).split("\n").slice(0, DECLARATION_SCAN_POLICY.signatureLines).join("\n");
  const collapsed = firstLines.replace(/\s+/gu, " ").trim();

  for (const definition of patterns) {
    const match = candidate.match(definition.pattern);
    if (!match) continue;
    const declarationOffset = block.end + skipped;
    const signature = extractSignature(collapsed, language);
    const exported = isExportedDeclaration(language, match[1], signature);
    const endOffset = findDeclarationEnd(source, declarationOffset, family, scanContext, range);
    if (endOffset === null) return null;
    return {
      symbol: match[1],
      kind: definition.kind,
      line: lineAtOffsetFromStarts(scanContext.lineStarts, declarationOffset),
      signature,
      language,
      exported,
      visibility: exported ? "public" : language === "typescript" || language === "javascript" ? "module" : "private",
      receiver: language === "go" ? extractGoReceiver(candidate) : null,
      offset: declarationOffset,
      endOffset,
      bodyHash: sha256(normalizeNewlines(source.slice(declarationOffset, endOffset)).trimEnd()),
    };
  }
  return null;
}

// Heuristic declaration discovery shares the same syntax, literal masking and
// aggregate work budget as annotated declaration attachment. No source writes.
export function extractSourceDeclarations(source, filePath, { bodyRanges = false } = {}) {
  const mask = buildLiteralMask(source, filePath);
  const extension = path.extname(filePath).toLowerCase();
  const patterns = DECLARATION_PATTERNS[languageFamily(extension)] ?? DECLARATION_PATTERNS.generic;
  const scanContext = createDeclarationScanContext(source);
  const declarations = [];
  for (const match of source.matchAll(/^[ \t]*(?=\S)/gmu)) {
    const offset = match.index + match[0].length;
    if (mask[offset] === 1) continue;
    const candidate = source.slice(offset, offset + DECLARATION_SCAN_POLICY.attachmentWindowCharacters);
    if (!patterns.some(definition => definition.pattern.test(candidate))) continue;
    const range = bodyRanges ? {} : undefined;
    const declaration = attach(source, { scope: "symbol", end: offset }, filePath, scanContext, range);
    if (declaration) {
      const header = normalizeNewlines(source.slice(declaration.offset,
        Math.min(declaration.endOffset, declaration.offset + DECLARATION_SCAN_POLICY.attachmentWindowCharacters)))
        .split("\n").slice(0, DECLARATION_SCAN_POLICY.signatureLines).join(" ").replace(/\s+/gu, " ").trim();
      declarations.push({ ...declaration, ...range, signature: extractSignature(header, declaration.language) });
    }
    if (scanContext.remainingScanUnits === 0) break;
  }
  return declarations;
}

function skipTrivia(value) {
  let remaining = value;
  let consumed = 0;
  for (;;) {
    const before = remaining;
    const whitespace = remaining.match(/^\s+/u)?.[0] ?? "";
    consumed += whitespace.length;
    remaining = remaining.slice(whitespace.length);

    const blockComment = remaining.match(/^\/\*(?!\s*llmnav\/)[\s\S]*?\*\//u)?.[0];
    if (blockComment) {
      consumed += blockComment.length;
      remaining = remaining.slice(blockComment.length);
      continue;
    }

    const lineComment = remaining.match(/^(?:\/\/|#|--)\s*(?!llmnav\/).*?(?:\r?\n|$)/u)?.[0];
    if (lineComment) {
      consumed += lineComment.length;
      remaining = remaining.slice(lineComment.length);
      continue;
    }

    const attribute = remaining.match(/^(?:@[A-Za-z_$][\w$]*(?:\([^\n]*\))?|#\[[^\]]+\])\s*(?:\r?\n)?/u)?.[0];
    if (attribute) {
      consumed += attribute.length;
      remaining = remaining.slice(attribute.length);
      continue;
    }

    if (remaining === before) break;
  }
  return consumed;
}

function extractSignature(collapsed, language) {
  if (!collapsed) return "";
  const end = language === "python" ? findPythonHeaderEnd(collapsed) : findSignatureEnd(collapsed);
  return collapsed.slice(0, end).trim().replace(/[;:]$/u, "");
}

function findPythonHeaderEnd(value) {
  let state = "normal";
  let escaped = false;
  let parentheses = 0;
  let brackets = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (state !== "normal") {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === state) state = "normal";
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      state = character;
    } else if (character === "(") {
      parentheses += 1;
    } else if (character === ")") {
      parentheses = Math.max(0, parentheses - 1);
    } else if (character === "[") {
      brackets += 1;
    } else if (character === "]") {
      brackets = Math.max(0, brackets - 1);
    } else if (character === ":" && parentheses === 0 && brackets === 0) {
      return index;
    }
  }
  return Math.min(value.length, 500);
}

function findSignatureEnd(value) {
  let state = "normal";
  let escaped = false;
  let parentheses = 0;
  let brackets = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (state !== "normal") {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === state) state = "normal";
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      state = character;
      continue;
    }
    if (character === "(") {
      parentheses += 1;
      continue;
    }
    if (character === ")") {
      parentheses = Math.max(0, parentheses - 1);
      continue;
    }
    if (character === "[") {
      brackets += 1;
      continue;
    }
    if (character === "]") {
      brackets = Math.max(0, brackets - 1);
      continue;
    }
    if (parentheses !== 0 || brackets !== 0) continue;
    if (character === "=" && value[index + 1] === ">") return index;
    if (character !== "{") continue;
    const close = findSignatureBraceEnd(value, index);
    if (close < 0) return index;
    if (!DECLARATION_CONTINUATION_CHARACTERS.has(nextSignatureCharacter(value, close + 1))) return index;
    index = close;
  }
  return Math.min(value.length, 500);
}

function findSignatureBraceEnd(value, open) {
  let depth = 0;
  let state = "normal";
  let escaped = false;
  for (let index = open; index < value.length; index += 1) {
    const character = value[index];
    if (state !== "normal") {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === state) state = "normal";
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      state = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function nextSignatureCharacter(value, offset) {
  let cursor = offset;
  while (cursor < value.length && value[cursor] === " ") cursor += 1;
  return value[cursor] ?? "";
}

function languageFamily(extension) {
  if ([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".svelte", ".astro", ".vue"].includes(extension)) {
    return "javascript";
  }
  if (extension === ".go") return "go";
  if (extension === ".rs") return "rust";
  if (extension === ".py") return "python";
  return "generic";
}

function languageName(extension) {
  if ([".ts", ".tsx", ".mts", ".cts"].includes(extension)) return "typescript";
  if ([".js", ".jsx", ".mjs", ".cjs", ".svelte", ".astro", ".vue"].includes(extension)) return "javascript";
  if (extension === ".go") return "go";
  if (extension === ".rs") return "rust";
  if (extension === ".py") return "python";
  return "generic";
}

function isExportedDeclaration(language, symbol, signature) {
  if (language === "typescript" || language === "javascript") return /^export\s+/u.test(signature);
  if (language === "go") return /^[A-Z]/u.test(symbol);
  if (language === "rust") return /^pub(?:\([^)]*\))?\s+/u.test(signature);
  if (language === "python") return !symbol.startsWith("_");
  return /^(?:public|export)\s+/u.test(signature);
}

function extractGoReceiver(candidate) {
  const match = candidate.match(/^func\s+\(([^)]*)\)\s*/u);
  if (!match) return null;
  const parts = match[1].trim().split(/\s+/u);
  return (parts.at(-1) ?? "").replace(/^\*+/u, "") || null;
}

function findDeclarationEnd(source, start, family, scanContext, range) {
  if (family === "python") return findPythonDeclarationEnd(source, start, scanContext);
  let state = "normal";
  let escaped = false;
  let regexCharacterClass = false;
  let braces = 0;
  let parentheses = 0;
  let brackets = 0;
  let openedBody = false;
  let bodyStart = null;

  for (let index = start; index < source.length; index += 1) {
    if (!consumeDeclarationScan(scanContext)) return null;
    const character = source[index];
    const next = source[index + 1];
    if (state === "line-comment") {
      if (character === "\n") state = "normal";
      continue;
    }
    if (state === "block-comment") {
      if (character === "*" && next === "/") {
        state = "normal";
        index += 1;
      }
      continue;
    }
    if (state !== "normal") {
      if (state === "regex") {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === "[") regexCharacterClass = true;
        else if (character === "]") regexCharacterClass = false;
        else if (character === "/" && !regexCharacterClass) state = "normal";
        continue;
      }
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === state) {
        state = "normal";
      }
      continue;
    }
    if (character === "/" && next === "/") {
      state = "line-comment";
      index += 1;
      continue;
    }
    if (character === "/" && next === "*") {
      state = "block-comment";
      index += 1;
      continue;
    }
    if (family === "javascript" && character === "/" && canStartJavaScriptRegex(source, start, index)) {
      state = "regex";
      regexCharacterClass = false;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      if (family === "rust" && character === "'" && !looksLikeRustCharacterLiteral(source, index)) continue;
      state = character;
      continue;
    }
    if (character === "(") parentheses += 1;
    if (character === ")") parentheses = Math.max(0, parentheses - 1);
    if (character === "[") brackets += 1;
    if (character === "]") brackets = Math.max(0, brackets - 1);
    if (character === "{") {
      braces += 1;
      if (range && braces === 1 && parentheses === 0 && brackets === 0) bodyStart = index + 1;
      if (!openedBody && parentheses === 0 && brackets === 0) openedBody = true;
    } else if (character === "}" && braces > 0) {
      braces -= 1;
      if (!openedBody || braces !== 0) continue;
      const next = nextSignificantCharacter(source, index + 1, scanContext);
      if (next.exhausted) return null;
      if (!DECLARATION_CONTINUATION_CHARACTERS.has(next.character)) {
        if (range && bodyStart !== null) { range.bodyStart = bodyStart; range.bodyEnd = index; }
        return index + 1;
      }
      // This brace group closed a type annotation or an initializer, not the declaration body.
      index = next.offset - 1;
    } else if (character === ";" && braces === 0 && parentheses === 0 && brackets === 0) {
      return index + 1;
    } else if (character === "\n" && braces === 0 && parentheses === 0 && brackets === 0) {
      const continuation = declarationContinuesBefore(source, start, index, scanContext);
      const next = nextSignificantCharacter(source, index + 1, scanContext);
      if (continuation === null || next.exhausted) return null;
      if (next.character !== "{" && !continuation) return index;
    }
  }
  return source.length;
}

function findPythonDeclarationEnd(source, start, scanContext) {
  const declarationLineStart = source.lastIndexOf("\n", start - 1) + 1;
  const baseIndent = indentationWidth(source.slice(declarationLineStart, start));
  let cursor = source.indexOf("\n", start);
  if (cursor < 0) return source.length;
  cursor += 1;
  let bodyStarted = false;
  while (cursor < source.length) {
    const lineEnd = source.indexOf("\n", cursor);
    const end = lineEnd < 0 ? source.length : lineEnd + 1;
    if (!consumeDeclarationScan(scanContext, Math.max(1, end - cursor))) return null;
    const line = source.slice(cursor, lineEnd < 0 ? source.length : lineEnd);
    if (/^\s*(?:#.*)?$/u.test(line)) {
      cursor = end;
      continue;
    }
    const indent = indentationWidth(line.match(/^[ \t]*/u)?.[0] ?? "");
    if (indent > baseIndent) bodyStarted = true;
    else if (bodyStarted) return cursor;
    cursor = end;
  }
  return source.length;
}

function consumeDeclarationScan(scanContext, units = 1) {
  if (scanContext.remainingScanUnits < units) {
    scanContext.remainingScanUnits = 0;
    return false;
  }
  scanContext.remainingScanUnits -= units;
  return true;
}

function indentationWidth(value) {
  let width = 0;
  for (const character of value) width += character === "\t" ? 8 - (width % 8) : 1;
  return width;
}

function canStartJavaScriptRegex(source, start, offset) {
  let cursor = offset - 1;
  while (cursor >= start && /\s/u.test(source[cursor])) cursor -= 1;
  if (cursor < start) return true;
  const previous = source[cursor];
  if (/[=(:,!&|?{};\[]/u.test(previous)) return true;
  if (!/[A-Za-z]/u.test(previous)) return false;
  const wordEnd = cursor + 1;
  while (cursor >= start && /[A-Za-z]/u.test(source[cursor])) cursor -= 1;
  return JAVASCRIPT_REGEX_PREFIX_KEYWORDS.has(source.slice(cursor + 1, wordEnd));
}

function declarationContinuesBefore(source, start, offset, scanContext) {
  let cursor = offset - 1;
  while (cursor >= start && /\s/u.test(source[cursor])) {
    if (!consumeDeclarationScan(scanContext)) return null;
    cursor -= 1;
  }
  if (cursor < start) return false;
  const character = source[cursor];
  if (/[=|&,([{]/u.test(character)) return true;
  return character === ">" && source[cursor - 1] === "=";
}

function nextSignificantCharacter(source, offset, scanContext) {
  let cursor = offset;
  for (;;) {
    while (cursor < source.length && /\s/u.test(source[cursor])) {
      if (!consumeDeclarationScan(scanContext)) return { character: "", offset: cursor, exhausted: true };
      cursor += 1;
    }
    if (source[cursor] === "/" && source[cursor + 1] === "/") {
      const lineEnd = source.indexOf("\n", cursor);
      if (lineEnd < 0) return { character: "", offset: source.length, exhausted: false };
      cursor = lineEnd + 1;
      continue;
    }
    if (source[cursor] === "/" && source[cursor + 1] === "*") {
      const blockEnd = source.indexOf("*/", cursor + 2);
      if (blockEnd < 0) return { character: "", offset: source.length, exhausted: false };
      cursor = blockEnd + 2;
      continue;
    }
    return { character: source[cursor] ?? "", offset: cursor, exhausted: false };
  }
}

function looksLikeRustCharacterLiteral(source, offset) {
  return /^'(?:\\.|[^'\\\r\n])'/u.test(source.slice(offset));
}

export function extractImports(source, filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const results = new Set();
  const normalized = normalizeNewlines(source);
  if ([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".svelte", ".astro", ".vue"].includes(extension)) {
    for (const specifier of staticModuleSpecifiers(normalized)) results.add(specifier);
    const isCodeAt = createJavaScriptCodeCursor(normalized);
    const dynamic = /\b(?:require|import)\s*\(\s*["']([^"']+)["']\s*\)/gu;
    for (const match of normalized.matchAll(dynamic)) {
      if (match[1] && isCodeAt(match.index ?? 0)) results.add(match[1]);
    }
  } else if (extension === ".go") {
    for (const match of normalized.matchAll(/^[ \t]*(?:import\s+)?(?:[A-Za-z_][\w]*\s+)?"([^"]+)"/gmu)) {
      results.add(match[1]);
    }
  } else if (extension === ".rs") {
    for (const match of normalized.matchAll(/^\s*(?:use|mod)\s+([^;]+);/gmu)) results.add(match[1].trim());
  } else if (extension === ".py") {
    for (const match of normalized.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gmu)) {
      results.add(match[1] ?? match[2]);
    }
  }
  return [...results].sort();
}

// Share each quote/semicolon boundary across all preceding declaration heads.
// Failed re-exports must not restart a full-suffix search for every export.
function* staticModuleSpecifiers(source) {
  const heads = /^[ \t]*(import|export)(?=\s)/gmu;
  const boundaries = /[;"']/gu;
  const quotes = /["']/gu;
  const isCodeAt = createJavaScriptCodeCursor(source);
  const matchedEnd = { import: 0, export: 0 };
  let boundary = null;
  let closing = null;
  let whitespaceStart = 0;
  let fromStart = -1;
  for (const head of source.matchAll(heads)) {
    const kind = head[1];
    if (head.index < matchedEnd[kind] || !isCodeAt(head.index)) continue;
    const keywordEnd = head.index + head[0].length;
    while (boundary === null || boundary.index < keywordEnd) {
      boundary = boundaries.exec(source);
      if (boundary === null) return;
      if (boundary[0] === ";") continue;
      quotes.lastIndex = boundary.index + 1;
      closing = quotes.exec(source);
      whitespaceStart = boundary.index;
      while (whitespaceStart > 0 && /\s/u.test(source[whitespaceStart - 1])) whitespaceStart--;
      fromStart = whitespaceStart - 4;
    }
    if (boundary[0] === ";" || closing === null || closing.index === boundary.index + 1) continue;
    const sideEffect = kind === "import" && whitespaceStart <= keywordEnd;
    const fromClause = fromStart >= keywordEnd + 2 && source.slice(fromStart, whitespaceStart) === "from" &&
      /\s/u.test(source[fromStart - 1]);
    if (!sideEffect && !fromClause) continue;
    matchedEnd[kind] = closing.index + 1;
    yield source.slice(boundary.index + 1, closing.index);
  }
}

// Each matchAll iterator yields ascending offsets. Keep lexical state local to
// that pattern and source, so prefixes are scanned once instead of per match.
function createJavaScriptCodeCursor(source) {
  let state = "normal";
  let escaped = false;
  let index = 0;
  return targetOffset => {
    for (; index < targetOffset; index += 1) {
      const character = source[index];
      const next = source[index + 1];
      if (state === "line-comment") {
        if (character === "\n") state = "normal";
        continue;
      }
      if (state === "block-comment") {
        if (character === "*" && next === "/") {
          state = "normal";
          index += 1;
        }
        continue;
      }
      if (state !== "normal") {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === state) state = "normal";
        continue;
      }
      if (character === "/" && next === "/") {
        state = "line-comment";
        index += 1;
      } else if (character === "/" && next === "*") {
        state = "block-comment";
        index += 1;
      } else if (character === '"' || character === "'" || character === "`") {
        state = character;
      }
    }
    return state === "normal";
  };
}
