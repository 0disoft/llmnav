/* llmnav/1 module
id=llmnav.structure.capabilities
role=Describe language adapter capabilities and distinguish compiler evidence from syntax-only declarations.
owns=language file patterns|analysis identifier prefixes|generator precision and supported evidence
excludes=call site validation|reuse decisions
search=analyzer support matrix|syntax-only evidence gaps|unsupported generator
invariant=A recognized generator describes supported evidence but cannot establish an individual call.
rel=workflow>llmnav.structure.analyze
rel=workflow>llmnav.reuse.review
stability=architecture
*/

// Shared selection rules keep producer and freshness checks aligned.
const PATTERNS = { typescript: /\.(?:[cm]?ts|tsx)$/u, javascript: /\.(?:[cm]?js|jsx)$/u, go: /\.go$/u, python: /\.py$/u, rust: /\.rs$/u };
export function analysisFilePattern(language) {
  if (!Object.hasOwn(PATTERNS, language)) throw new TypeError("analyze requires language typescript, javascript, go, python or rust.");
  return PATTERNS[language];
}
export const analysisIdPrefix = language => ({ typescript: "ts", javascript: "js", go: "go", python: "py", rust: "rs" })[language];

// The generator identifies a capability, never proof of a particular call.
export const compilerGenerator = /^llmnav-(javascript|typescript|go)@1;/u;
const syntaxGenerator = /^llmnav-(python|rust)-syntax@1;/u;

export function adapterEvidence(generator) {
  const compiler = compilerGenerator.exec(generator);
  const syntax = syntaxGenerator.exec(generator);
  return {
    language: compiler?.[1] ?? syntax?.[1] ?? null,
    precision: compiler ? "compiler" : syntax ? "syntax" : "unknown",
    supports: compiler ? ["definitions", "references", "calls"] : syntax ? ["definitions"] : [],
    calls: 0, uncertainCalls: 0, references: 0,
    gaps: compiler ? [] : [syntax ? "syntax-only" : "unsupported-generator"],
  };
}

export function explainEvidence(options) {
  if (options.explainEvidence !== undefined && typeof options.explainEvidence !== "boolean") {
    throw new TypeError("Expected a boolean explainEvidence option.");
  }
  return options.explainEvidence === true;
}
