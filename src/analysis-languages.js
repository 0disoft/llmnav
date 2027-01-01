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
const adapters = {
  typescript: { pattern: /\.(?:[cm]?ts|tsx)$/u, prefix: "ts", precision: "compiler" },
  javascript: { pattern: /\.(?:[cm]?js|jsx)$/u, prefix: "js", precision: "compiler" },
  go: { pattern: /\.go$/u, prefix: "go", precision: "compiler" },
  python: { pattern: /\.py$/u, prefix: "py", precision: "syntax" },
  rust: { pattern: /\.rs$/u, prefix: "rs", precision: "syntax" },
};

export function analysisFilePattern(language) {
  if (!Object.hasOwn(adapters, language)) throw new TypeError("analyze requires language typescript, javascript, go, python or rust.");
  return adapters[language].pattern;
}
export const analysisIdPrefix = language => adapters[language]?.prefix;

function generatorTag(language, precision) {
  return `llmnav-${language}${precision === "syntax" ? "-syntax" : ""}@1;`;
}

export function analysisGenerator(language, { precision, compiler }) {
  return `${generatorTag(language, precision)}${compiler.name}@${compiler.version}`;
}

// Freshness checks recognize either tag for a known language. Only supported pairs establish capabilities.
const generators = new Map();
for (const [language, adapter] of Object.entries(adapters)) {
  for (const precision of ["compiler", "syntax"]) {
    generators.set(generatorTag(language, precision), { language, precision: adapter.precision === precision ? precision : "unknown" });
  }
}

export function identifyGenerator(generator) {
  const value = generator ?? "";
  return generators.get(value.slice(0, value.indexOf(";") + 1)) ?? { language: null, precision: "unknown" };
}

export function adapterEvidence(generator) {
  const { language, precision } = identifyGenerator(generator);
  const compiler = precision === "compiler";
  const syntax = precision === "syntax";
  return {
    language: precision === "unknown" ? null : language,
    precision,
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
