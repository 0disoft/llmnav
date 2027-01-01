/* llmnav/1 module
id=llmnav.exception.review
role=Bind reviewed design exceptions to both implementations and recheck their directed relation before reuse.
owns=exception approvals|scoped evidence|expiration and revocation
excludes=reviewer authentication|access control|automatic successor approval
search=design exception review|expired approval|adapter internal API waiver
invariant=Both endpoints and the directed relation must remain supported and expired or revoked exceptions never apply.
rel=workflow>llmnav.selection.review
rel=workflow>llmnav.reuse.review
rel=workflow>llmnav.evidence.files
stability=contract
*/

import { receiptDirectories, revocationPath, evidencePath, fingerprintFile, readLocalRecordText, readReceiptText, saveLocalRecord } from "./evidence-files.js";
import { checkLiveSources, NavigationRefError, selectedId, validateRef } from "./navigation-ref.js";
import { graphFacts } from "./reuse.js";
import { withProjectSnapshot } from "./search.js";
import { describe } from "./selection.js";
import { RELATION_KINDS } from "./spec.js";
import { atomicWrite, sha256, stableJson } from "./util.js";

const directory = receiptDirectories.exception;
const digest = value => sha256(stableJson(value));
const time = options => new Date((options.now ?? Date.now)()).toISOString();

function receiptId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new TypeError("Expected an exception receipt ID.");
  return value;
}

function textField(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f]/u.test(value)) {
    throw new TypeError("Supply a single-line reviewer and reason.");
  }
  return value.trim();
}

function fields(input, allowed) {
  if (!input || typeof input !== "object" || Object.keys(input).some(key =>
    !["consumer", "provider", "relation", ...allowed].includes(key))) throw new TypeError("Unexpected exception fields.");
}

function scope(input) {
  const consumer = validateRef(input.consumer);
  const provider = validateRef(input.provider);
  const { relation } = input;
  if (consumer.repo !== provider.repo || consumer.id === provider.id ||
    !(relation === "calls" || (RELATION_KINDS.includes(relation) && relation !== "cross-repo"))) {
    throw new TypeError("Supply distinct local endpoints and calls or a local semantic relation.");
  }
  return { consumer, provider, relation };
}

export function validateException(input) {
  fields(input, ["receipt"]);
  return { receipt: receiptId(input.receipt), ...scope(input) };
}

function endpoint(snapshot, ref) {
  const id = selectedId(snapshot, ref);
  const { path, contract } = describe(snapshot, id);
  const card = snapshot.cardsById.get(id);
  const source = snapshot.navigation.sources.find(([file]) => file === path)?.[1];
  if (!source || !card.hashes?.body) throw new NavigationRefError("unknown");
  return { card, hash: digest({ id, path, source, contract, body: card.hashes.body,
    signature: card.location.signature, registry: snapshot.registry.byId.get(id) }) };
}

async function observe(root, snapshot, pair, files, options) {
  const inputs = await checkLiveSources(root, snapshot, { ...options, includeEvidencePaths: true });
  const consumer = endpoint(snapshot, pair.consumer);
  const provider = endpoint(snapshot, pair.provider);
  const from = pair.consumer.repo + "/" + pair.consumer.id;
  const to = pair.provider.repo + "/" + pair.provider.id;
  const edges = snapshot.graph?.edges.filter(edge =>
    edge.from === from && edge.to === to && edge.kind === pair.relation && edge.confidence === 1) ?? [];
  if (pair.relation === "calls") {
    const facts = graphFacts(snapshot, inputs, provider.card, consumer.card);
    if (!facts.calls || facts.uncertainCalls) return null;
  } else if (!edges.some(edge => edge.provenance.type === "source-card")) return null;
  const dependencies = [];
  for (const file of files) {
    const { relative } = await evidencePath(root, file);
    const hash = await fingerprintFile(root, relative, options);
    if (!hash) return null;
    dependencies.push({ path: relative, hash });
  }
  return { consumer: consumer.hash, provider: provider.hash, relation: digest(edges), dependencies };
}

function expiry(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value.replace(/(\d\d:\d\d:\d\d)Z$/u, "$1.000Z")) {
    throw new TypeError("Supply a valid UTC expiry such as 2030-01-01T00:00:00Z.");
  }
  return new Date(value).toISOString();
}

export async function approveException(root, input, options = {}) {
  fields(input, ["reviewer", "reason", "expiresAt", "files"]);
  const pair = scope(input);
  const reviewer = textField(input.reviewer, 128);
  const reason = textField(input.reason, 1000);
  const expiresAt = expiry(input.expiresAt);
  const files = input.files === undefined ? [] : input.files;
  if (!Array.isArray(files) || files.length > 32 || files.some(file => typeof file !== "string")) throw new TypeError("Supply at most 32 premise files.");
  const paths = [...new Set(files)].sort();
  return withProjectSnapshot(root, options, async snapshot => {
    const evidence = await observe(root, snapshot, pair, paths, options);
    if (!evidence) throw new TypeError("The directed relation or a premise file is unverified.");
    const approvedAt = time(options);
    if (expiresAt <= approvedAt) throw new TypeError("Exception expiry must be in the future.");
    return saveLocalRecord(root, directory, { schemaVersion: 1, ...pair, reviewer, reason,
      approvedAt, expiresAt, evidence }, options, "Exception");
  });
}

async function readApproval(root, receipt, options) {
  const text = await readLocalRecordText(root, directory, receiptId(receipt), options, "Exception");
  if (text === null) throw new NavigationRefError("unknown");
  const record = JSON.parse(text);
  if (record?.schemaVersion !== 1 || !Array.isArray(record.evidence?.dependencies) ||
    record.evidence.dependencies.length > 32 || expiry(record.expiresAt) <= expiry(record.approvedAt)) throw new NavigationRefError("unknown");
  scope(record);
  textField(record.reviewer, 128);
  textField(record.reason, 1000);
  return record;
}


export async function revokeException(root, receipt, options = {}) {
  await readApproval(root, receipt, options);
  const file = revocationPath(receipt);
  const { absolute } = await evidencePath(root, file);
  if (await readReceiptText(root, file, options) === null) {
    await atomicWrite(root, absolute, JSON.stringify({ receipt, revokedAt: time(options) }) + "\n", { ...options, expectedContent: null });
  }
  return { receipt, status: "revoked" };
}

export async function reviewException(root, input, options = {}) {
  const { receipt, ...pair } = validateException(input);
  const record = await readApproval(root, receipt, options);
  const result = status => ({ schemaVersion: 1, receipt, advisory: true, applicable: status === "applicable",
    status, approved: scope(record), current: pair, expiresAt: record.expiresAt, reviewer: record.reviewer, reason: record.reason });
  if (pair.consumer.repo !== record.consumer.repo || pair.consumer.id !== record.consumer.id ||
    pair.provider.id !== record.provider.id || pair.relation !== record.relation) return result("scope-mismatch");
  return withProjectSnapshot(root, options, async snapshot => {
    const current = await observe(root, snapshot, pair, record.evidence.dependencies.map(item => item.path), options);
    if (await readReceiptText(root, revocationPath(receipt), options) !== null) return result("revoked");
    const now = Date.parse(time(options));
    if (now >= Date.parse(record.expiresAt)) return result("expired");
    if (now < Date.parse(record.approvedAt) || !current) return result("unverified");
    for (const key of ["consumer", "provider", "relation", "dependencies"]) {
      if (stableJson(current[key]) !== stableJson(record.evidence[key])) return result(key + "-changed");
    }
    return result("applicable");
  });
}
