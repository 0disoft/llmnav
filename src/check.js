/* llmnav/1 module
id=llmnav.project.check
role=Check semantic cards and compiler graph inputs against the same project scan.
owns=check diagnostics|check ordering|check counts
excludes=output formatting|session registry selection|cache generation
search=project check|graph diagnostics|card validation
rel=workflow>llmnav.project.scan
rel=workflow>llmnav.rules.validate
rel=workflow>llmnav.graph.import
stability=architecture
*/

import { loadProjectGraphInputs } from "./graph-input.js";
import { scanProject } from "./project.js";
import { countDiagnostics, validateProject } from "./validator.js";

export async function checkProject(root, options = {}) {
  const project = await scanProject(root, options);
  const graphInputs = await loadProjectGraphInputs(project, options);
  const diagnostics = [...validateProject(project), ...graphInputs.diagnostics].sort(compareDiagnostics);
  const counts = countDiagnostics(diagnostics);
  return { ok: counts.error === 0, counts, diagnostics, cardCount: project.records.length };
}

function compareDiagnostics(left, right) {
  return left.file.localeCompare(right.file, "en") || left.line - right.line || left.column - right.column ||
    left.code.localeCompare(right.code, "en") || left.message.localeCompare(right.message, "en");
}
