import { throwIfAborted } from "./abort.js";

const BUCKETS = 65536;
const COMMON = 0xffffffff;
const MAX_BYTES = 16 * 1024 * 1024;

// Hash UTF-16 windows just like includes. Collisions only widen the candidate set.
function bucket(text, i) {
  let hash = text.charCodeAt(i);
  for (let j = 1; j < 4; j++) hash = Math.imul(hash, 257) + text.charCodeAt(i + j);
  return (Math.imul(hash, 0x9e3779b1) >>> 16);
}

function visitBuckets(documents, seen, signal, visit) {
  seen.fill(0);
  for (let position = 0; position < documents.length; position++) {
    throwIfAborted(signal);
    const document = documents[position];
    if (!Array.isArray(document) || !Array.isArray(document[1])) continue;
    for (const field of document[1]) {
      for (let i = 0; i <= field.length - 4; i++) {
        const key = bucket(field, i);
        if (seen[key] === position + 1) continue;
        seen[key] = position + 1;
        visit(key, position);
      }
    }
  }
}

function build(documents, signal, maxBytes) {
  const overhead = 3 * BUCKETS * Uint32Array.BYTES_PER_ELEMENT;
  if (overhead > maxBytes) return null;
  const seen = new Uint32Array(BUCKETS);
  const counts = new Uint32Array(BUCKETS);
  visitBuckets(documents, seen, signal, key => counts[key]++);
  const offsets = new Uint32Array(BUCKETS);
  let size = 0;
  for (let key = 0; key < BUCKETS; key++) {
    if (counts[key] > documents.length / 4) {
      counts[key] = COMMON;
      continue;
    }
    offsets[key] = size;
    size += counts[key];
  }
  if (overhead + size * Uint32Array.BYTES_PER_ELEMENT > maxBytes) return null;
  const positions = new Uint32Array(size);
  // Reuse offsets as write cursors. Each finished range ends at offsets[key].
  visitBuckets(documents, seen, signal, (key, position) => {
    if (counts[key] !== COMMON) positions[offsets[key]++] = position;
  });
  return { counts, offsets, positions };
}

export function createPhraseCandidates(maxBytes = MAX_BYTES) {
  let queries = 0;
  let table;
  return (documents, query, signal) => {
    if (query.length < 4 || ++queries < 8) return null;
    if (table === undefined) table = build(documents, signal, maxBytes);
    if (!table) return null;
    let best = COMMON;
    let end = 0;
    for (let i = 0; i <= query.length - 4; i++) {
      const key = bucket(query, i);
      const count = table.counts[key];
      if (count === 0) return [];
      if (count < best) {
        best = count;
        end = table.offsets[key];
      }
    }
    return best === COMMON ? null : table.positions.subarray(end - best, end);
  };
}
