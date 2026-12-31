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

function visitRange(field, start, end, seen, position, visit) {
  for (let i = start; i < end; i++) {
    const key = bucket(field, i);
    if (seen[key] === position + 1) continue;
    seen[key] = position + 1;
    visit(key, position);
  }
}

function* visitBuckets(documents, seen, job, visit) {
  seen.fill(0);
  for (let position = 0; position < documents.length; position++) {
    if (!job.documents) yield;
    job.documents--;
    throwIfAborted(job.signal);
    const document = documents[position];
    if (!Array.isArray(document) || !Array.isArray(document[1])) continue;
    for (const field of document[1]) {
      const windows = field.length - 3;
      for (let start = 0; start < windows;) {
        if (!job.windows) {
          yield;
          throwIfAborted(job.signal);
        }
        const end = Math.min(start + job.windows, windows);
        visitRange(field, start, end, seen, position, visit);
        job.windows -= end - start;
        start = end;
      }
    }
  }
}

function* build(documents, job, maxBytes) {
  const overhead = 3 * BUCKETS * Uint32Array.BYTES_PER_ELEMENT;
  if (overhead > maxBytes) return null;
  const seen = new Uint32Array(BUCKETS);
  const counts = new Uint32Array(BUCKETS);
  yield* visitBuckets(documents, seen, job, key => counts[key]++);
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
  yield* visitBuckets(documents, seen, job, (key, position) => {
    if (counts[key] !== COMMON) positions[offsets[key]++] = position;
  });
  return { counts, offsets, positions };
}

// Queued work must not keep an abandoned session or the process alive.
function resume(weak) {
  weak.deref()?.();
}

export function createPhraseCandidates(maxBytes = MAX_BYTES) {
  let queries = 0;
  let table, builder, pending;
  const job = {};

  function stop() {
    if (pending) clearImmediate(pending);
    pending = builder = undefined;
  }

  function advance(signal) {
    // Bound both sparse documents and a single long field. Never retain a request signal.
    job.documents = 2048;
    job.windows = 256 * 1024;
    job.signal = signal;
    try {
      throwIfAborted(signal);
      const step = builder.next();
      if (step.done) {
        table = step.value;
        stop();
      } else if (!pending) {
        pending = setImmediate(resume, new WeakRef(idle)).unref();
      }
    } catch (error) {
      stop();
      throw error;
    } finally {
      job.signal = undefined;
    }
  }

  function idle() {
    pending = undefined;
    try { advance(); }
    catch { table = null; } // An optional filter must never fail the server between requests.
  }

  function lookup(documents, query, signal) {
    if (query.length < 4 || ++queries < 8) return null;
    if (table === undefined) {
      builder ??= build(documents, job, maxBytes);
      advance(signal);
    }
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
  }
  lookup.stop = stop;
  return lookup;
}
