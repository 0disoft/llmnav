/* llmnav/1 module
id=llmnav.search.reference
role=Bind follow-up navigation to the selected repository snapshot and verify live source evidence.
owns=navigation references|snapshot identity|live evidence verification
excludes=search ranking|repository authorization
search=stale navigation reference|selection view|snapshot identity
invariant=An unverifiable selection never silently resolves against the latest implementation.
rel=workflow>llmnav.search.query
stability=contract
*/

import { DEFAULT_IO_CONCURRENCY, mapWithConcurrency } from "./concurrency.js";
import { ID_PATTERN } from "./spec.js";
import { collectSourceFiles } from "./files.js";
import { loadGraphInputs } from "./graph-input.js";
import { assertNoSymlinkTraversal, readSourceText, relativePosix, sha256, stableJson } from "./util.js";
import { throwIfAborted } from "./abort.js";

export class NavigationRefError extends Error {
  constructor(reason) {
    super(reason === "invalid"
      ? "Expected a navigation ref from query or resolve with repo, id and view."
      : "Navigation reference is " + reason + ". Regenerate if necessary, then explicitly select a candidate with query or resolve.");
    this.name = "NavigationRefError";
    this.reason = reason;
    this.exitCode = reason === "invalid" ? 2 : 1;
  }
}

export function validateRef(ref) {
  if (!ref || typeof ref !== "object" || Array.isArray(ref) ||
    Object.keys(ref).length !== 3 || !["repo", "id", "view"].every(key => Object.hasOwn(ref, key) && typeof ref[key] === "string") ||
    !/^[a-z][a-z0-9-]*$/u.test(ref.repo) || !ID_PATTERN.test(ref.id) || !/^[a-f0-9]{64}$/u.test(ref.view)) {
    throw new NavigationRefError("invalid");
  }
  return { repo: ref.repo, id: ref.id, view: ref.view };
}

// This digest establishes content equality, never permission to access a repository.
export function selectionRef(snapshot, repo, id) {
  if (!snapshot.view) throw new NavigationRefError("unknown");
  return { repo, id, view: sha256(JSON.stringify([snapshot.view, repo, id])) };
}

export function selectedId(snapshot, input) {
  const { repo, id, view } = validateRef(input);
  if (selectionRef(snapshot, repo, id).view !== view) throw new NavigationRefError("stale");
  return repo === snapshot.index.repositoryId && snapshot.cardsById.has(id)
    ? id : repo + "/" + id;
}

export function navigationInputs(config, indexes, files) {
  return {
    configHash: sha256(stableJson(config)),
    graphInputs: indexes.map(item => item.contentHash),
    sources: files.map(file => [file.path, file.contentHash]),
  };
}

export function validNavigationInputs(navigation) {
  const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  return hash(navigation?.configHash) &&
    Array.isArray(navigation.graphInputs) && navigation.graphInputs.every(hash) &&
    Array.isArray(navigation.sources) && navigation.sources.every(item =>
      Array.isArray(item) && item.length === 2 && typeof item[0] === "string" && hash(item[1])) &&
    new Set(navigation.sources.map(item => item[0])).size === navigation.sources.length;
}

export async function checkLiveSources(root, snapshot, options, readWindows) {
  const { navigation, config } = snapshot;
  if (!snapshot.view) throw new NavigationRefError("unknown");
  try {
    const inputs = await loadGraphInputs(root, config, options);
    if (inputs.diagnostics.length || stableJson(inputs.indexes.map(item => item.contentHash)) !== stableJson(navigation.graphInputs)) {
      throw new NavigationRefError("stale");
    }
    const hashes = new Map(navigation.sources);
    const files = await collectSourceFiles(root, config, [], options);
    if (files.length !== hashes.size) throw new NavigationRefError("stale");
    const check = (file, source) => {
      if (hashes.get(relativePosix(root, file)) !== sha256(source)) throw new NavigationRefError("stale");
    };
    if (readWindows) return await readWindows(files, check);
    await mapWithConcurrency(files, options.ioConcurrency ?? DEFAULT_IO_CONCURRENCY, async file => {
      await assertNoSymlinkTraversal(root, file);
      check(file, await readSourceText(file, options));
    }, { signal: options.signal });
    return inputs.indexes;
  } catch (error) {
    throwIfAborted(options.signal);
    if (error instanceof NavigationRefError) throw error;
    throw new NavigationRefError("unknown");
  }
}
