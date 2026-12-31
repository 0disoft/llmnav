import assert from "node:assert/strict";
import test from "node:test";
import { queryIndex, queryIndexLegacy, queryPreparedIndex, tokenize } from "../src/search.js";
import { buildInvertedIndex } from "../src/inverted-index.js";
import { SEARCH_RANK } from "../src/policy.js";

const index = {
  cards: [
    {
      id: "auth.session.rotate",
      role: "Rotate one refresh-token family atomically and reject replayed tokens.",
      search: ["refresh token", "token rotation", "replay detection"],
      invariant: ["Replay revokes the entire token family."],
      rel: ["workflow>auth.session.revoke-family"],
      location: { path: "src/auth/rotate.ts", symbol: "rotateSession", startLine: 1, declarationLine: 10 },
    },
    {
      id: "auth.session.revoke-family",
      role: "Revoke every token in one session family.",
      search: ["session revocation", "token family"],
      invariant: [],
      rel: [],
      location: { path: "src/auth/revoke.ts", symbol: "revokeFamily", startLine: 1, declarationLine: 8 },
    },
    {
      id: "billing.credit.reserve",
      role: "Reserve credits before an external generation job starts.",
      search: ["credit hold", "reserve credits"],
      invariant: [],
      rel: [],
      location: { path: "src/billing/reserve.ts", symbol: "reserveCredits", startLine: 1, declarationLine: 5 },
    },
  ],
};

test("unmatched queries skip graph expansion while later matches still receive bonuses", context => {
  const count = 4096;
  const name = index => `fixture.n${String(index).padStart(4, "0")}`;
  const input = { repositoryId: "fixture", cards: [
    { id: name(0), role: "cobalt policy", rel: [] },
    { id: name(1), role: "quartz boundary", rel: [] },
  ] };
  let fromReads = 0;
  const graph = { schemaVersion: 1, repositoryId: "fixture", sourceHash: "fixture",
    nodes: Array.from({ length: count + 1 }, (_, index) => ({
      key: `fixture/${name(index)}`, repositoryId: "fixture", semanticId: name(index), definitions: [],
    })),
    edges: Array.from({ length: count }, (_, index) => ({
      id: `e${index}`,
      get from() { fromReads++; return `fixture/${name(index)}`; },
      to: `fixture/${name(index + 1)}`, kind: "workflow", confidence: 1, provenance: { type: "source-card" },
    })),
  };
  const { searchIndex } = buildInvertedIndex(input);
  const unmatched = () => {
    fromReads = 0;
    const metrics = {};
    assert.deepEqual(queryPreparedIndex(input, searchIndex, "missingqzxterm", { graph, metrics }), []);
    assert.equal(metrics.graphEdgesVisited, 0);
    context.diagnostic(JSON.stringify({ edges: count, fromReads }));
    // Public graphs still receive compatibility validation; expansion adds no work.
    assert.ok(fromReads <= count, `Unexpected graph expansion: ${fromReads} endpoint reads`);
  };
  unmatched();
  const metrics = {};
  const matched = queryPreparedIndex(input, searchIndex, "cobalt", { graph, metrics });
  assert.deepEqual(matched.map(result => result.id), [name(0), name(1)]);
  assert.ok(matched[1].score > 0);
  assert.deepEqual(matched[1].reasons, ["graph-out:workflow@1.00"]);
  assert.equal(metrics.graphEdgesVisited, 1);
  unmatched();
});

test("query reason accumulation stays bounded without changing scores, seeds or reason order", context => {
  const input = { cards: [
    { id: "fixture.boundary", role: "cobalt delta epsilon zeta eta theta iota", rel: ["workflow>fixture.other"] },
    { id: "fixture.other", role: "cobalt cobalt", rel: [] },
  ] };
  const { searchIndex } = buildInvertedIndex(input);
  const word = "abcdefghijkl";
  for (const aliasCount of [0, 5, 6, 7, 4096]) {
    const aliases = Object.fromEntries(Array.from({ length: aliasCount }, (_, mask) => [
      [...word].map((letter, bit) => mask & (1 << bit) ? letter.toUpperCase() : letter).join(""),
      ["fixture.boundary", "fixture.boundary"],
    ]));
    const lexicon = { aliases };
    const query = `${word} ${"cobalt ".repeat(aliasCount ? 2 : 4096)}delta epsilon zeta eta theta iota`;
    const expected = queryIndexLegacy(input, query, { lexicon });
    const originalSet = Map.prototype.set;
    let scoreReasons = 0, aliasReasons = 0, actual;
    try {
      Map.prototype.set = function (key, value) {
        if (value?.card && Array.isArray(value.reasons)) scoreReasons = Math.max(scoreReasons, value.reasons.length);
        if (Array.isArray(value) && typeof value[0] === "string" && value[0].startsWith("alias=")) aliasReasons = Math.max(aliasReasons, value.length);
        return Reflect.apply(originalSet, this, [key, value]);
      };
      actual = queryPreparedIndex(input, searchIndex, query, { lexicon });
    } finally { Map.prototype.set = originalSet; }
    assert.deepEqual(actual, expected);
    context.diagnostic(JSON.stringify({ aliasCount, scoreReasons, aliasReasons }));
    assert.ok(scoreReasons <= SEARCH_RANK.reasonLimit, `Retained score reasons: ${scoreReasons}`);
    assert.ok(aliasReasons <= SEARCH_RANK.reasonLimit, `Retained alias reasons: ${aliasReasons}`);
  }
});

test("ranks matching semantic cards", () => {
  const [result] = queryIndex(index, "replayed refresh token", { top: 3, lexicon: { aliases: {} } });
  assert.equal(result.id, "auth.session.rotate");
});

test("routes multilingual aliases to stable IDs", () => {
  const [result] = queryIndex(index, "리프레시 토큰 재사용 공격 수정", {
    top: 3,
    lexicon: { aliases: { "토큰 재사용 공격": "auth.session.rotate" } },
  });
  assert.equal(result.id, "auth.session.rotate");
  assert.ok(result.reasons.some((reason) => reason.startsWith("alias=")));
});

test("tokenizer emits CJK n-grams", () => {
  const tokens = tokenize("세션갱신");
  assert.ok(tokens.includes("세션"));
  assert.ok(tokens.includes("세션갱"));
});


test("detaches public results from the index snapshot", () => {
  const [result] = queryIndex(index, "replayed refresh token", { top: 3, lexicon: { aliases: {} } });
  assert.notEqual(result.card, index.cards[0]);
  result.card.role = "mutated by the caller";
  result.location.path = "mutated.ts";
  assert.equal(index.cards[0].role, "Rotate one refresh-token family atomically and reject replayed tokens.");
  assert.equal(index.cards[0].location.path, "src/auth/rotate.ts");
  const [again] = queryIndex(index, "replayed refresh token", { top: 3, lexicon: { aliases: {} } });
  assert.equal(again.role, index.cards[0].role);
});

test("clamps invalid result limits", () => {
  const results = queryIndex(index, "refresh token", { top: 0, lexicon: { aliases: {} } });
  assert.equal(results.length, 1);
});

test("caller-owned indexes reflect card edits, additions, and removals", () => {
  const mutable = structuredClone(index);
  assert.equal(queryIndex(mutable, "qzxalpha").length, 0);
  mutable.cards[0].role = "Reserve qzxalpha credits before dispatch.";
  assert.equal(queryIndex(mutable, "qzxalpha")[0].id, mutable.cards[0].id);
  mutable.cards[0].role = "Reserve qzxbeta credits before dispatch.";
  assert.equal(queryIndex(mutable, "qzxalpha").length, 0);
  assert.equal(queryIndex(mutable, "qzxbeta")[0].id, mutable.cards[0].id);
  mutable.cards.push({ ...structuredClone(mutable.cards[0]), id: "demo.added", role: "Reserve qzxgamma credits." });
  assert.equal(queryIndex(mutable, "qzxgamma")[0].id, "demo.added");
  mutable.cards.pop();
  assert.equal(queryIndex(mutable, "qzxgamma").length, 0);
});

test("legacy relation expansion follows removal and replacement in a caller-owned index", () => {
  const input = { cards: [
    { id: "shop.order", role: "Checkout", rel: ["workflow>shop.tax"] },
    { id: "shop.tax", role: "Old tax rule" },
  ] };
  const roles = () => queryIndexLegacy(input, "checkout").map(hit => hit.role);
  assert.deepEqual(roles(), ["Checkout", "Old tax rule"]);
  input.cards.pop();
  assert.deepEqual(roles(), ["Checkout"]);
  input.cards.push({ id: "shop.tax", role: "New tax rule" });
  assert.deepEqual(roles(), ["Checkout", "New tax rule"]);
});

test("prepared queries do not retain stale token offsets for caller-owned search indexes", () => {
  const mutable = structuredClone(index);
  const { searchIndex } = buildInvertedIndex(mutable);
  queryPreparedIndex(mutable, searchIndex, "refresh");
  mutable.cards[0].role = "Reserve qx credits before dispatch.";
  Object.assign(searchIndex, buildInvertedIndex(mutable).searchIndex);
  assert.equal(queryPreparedIndex(mutable, searchIndex, "qx")[0].id, mutable.cards[0].id);
});

test("alias ties choose seeds in card order and display results in ID order", () => {
  const ids = ["z.seed", "y.seed", "x.seed", "a.seed"];
  const cards = ids.map((id) => ({ id, role: "Unrelated", rel: [`workflow>${id.replace("seed", "target")}`] }));
  const targets = ids.map((id) => ({ id: id.replace("seed", "target"), role: "Neighbor" }));
  const input = { cards: [...cards, ...targets] };
  const before = structuredClone(input);
  const { searchIndex } = buildInvertedIndex(input);
  const metrics = {};
  const results = queryPreparedIndex(input, searchIndex, "quuxzz", {
    top: 100,
    lexicon: { aliases: { quuxzz: [...ids, ids[0]], quux: ids[0] } },
    metrics,
  });
  assert.deepEqual(results.map(({ id, score }) => [id, score]), [
    ["a.seed", 500], ["x.seed", 500], ["y.seed", 500], ["z.seed", 500],
    ["x.target", 40], ["y.target", 40], ["z.target", 40],
  ]);
  assert.deepEqual(results.find(({ id }) => id === "z.seed").reasons, ['alias="quuxzz"']);
  assert.equal(results.find(({ id }) => id === "z.seed").card, cards[0]);
  assert.deepEqual(input, before);
  assert.equal(metrics.idDocumentsScanned, 8);
  assert.equal(metrics.phraseDocumentsScanned, 8);
  assert.equal(metrics.postingVisits, 0);
});

test("bounded ranking matches full sorting and preserves relation seeds across result limits", () => {
  const cards = Array.from({ length: 300 }, (_, position) => {
    const number = (position * 137) % 300;
    return {
      id: `feature.n${String(number).padStart(3, "0")}`,
      role: "cobalt ".repeat(1 + number % 7),
      excludes: number % 2 ? ["external billing"] : [],
      rel: [`workflow>feature.n${String((number + 1) % 300).padStart(3, "0")}`],
    };
  });
  const input = { cards }, before = structuredClone(input);
  const { searchIndex } = buildInvertedIndex(input);
  const lexicon = { aliases: { aliaszz: cards.map(card => card.id).reverse() } };
  for (const query of ["cobalt", "aliaszz", "excludes: billing", "unmatchedzz"]) {
    for (const top of [1, 3, 7, 100]) {
      const expected = queryIndexLegacy(input, query, { top, lexicon });
      const sort = Array.prototype.sort;
      let sortedResults = 0, actual;
      try {
        Array.prototype.sort = function (...args) {
          if (this[0]?.card || this[0]?.value?.card) sortedResults += this.length;
          return Reflect.apply(sort, this, args);
        };
        actual = queryPreparedIndex(input, searchIndex, query, { top, lexicon });
      } finally { Array.prototype.sort = sort; }
      assert.deepEqual(actual, expected, `${query}, top=${top}`);
      assert.ok(sortedResults <= top + 3, `${query}, top=${top}: sorted ${sortedResults} results`);
    }
  }
  assert.deepEqual(input, before);
});

test("phrase thresholds and cancellation preserve query metrics", () => {
  const input = { cards: [{ id: "core.abc", role: "abc abcd" }] };
  const { searchIndex } = buildInvertedIndex(input);
  for (const [query, scans, idPhrase, exactPhrase] of [
    ["ab", 0, false, false], ["abc", 0, true, false],
    ["abcd", 1, false, true], ["abcde", 1, false, false],
  ]) {
    const metrics = {};
    const [result] = queryPreparedIndex(input, searchIndex, query, { metrics });
    assert.equal(result?.reasons.includes("semantic ID phrase") ?? false, idPhrase);
    assert.equal(result?.reasons.includes("exact phrase") ?? false, exactPhrase);
    assert.equal(metrics.phraseDocumentsScanned, scans);
  }
  const controller = new AbortController();
  const reason = new Error("cancel query");
  controller.abort(reason);
  const metrics = { untouched: true };
  assert.throws(() => queryPreparedIndex(input, searchIndex, "abc", { metrics, signal: controller.signal }), (error) => error === reason);
  assert.deepEqual(metrics, { untouched: true });
});

test("Latin alias boundaries and CJK substrings agree across search implementations", () => {
  const input = { cards: [{ id: "security.login", role: "Verify credentials." }] };
  const lexicon = { aliases: { auth: "security.login", "권한": "security.login", "sign-in": "security.login", "node.js": "security.login" } };
  for (const search of [queryIndex, queryIndexLegacy]) {
    for (const query of ["author biographies", "authentication", "oauth", "auths", "auth_thing"]) {
      assert.equal(search(input, query, { lexicon }).length, 0, query);
    }
    for (const query of ["AUTH!", "fix auth-token", "author auth", "권한문제", "use sign-in", "node.js!"]) {
      assert.ok(search(input, query, { lexicon })[0].reasons.some(reason => reason.startsWith("alias=")), query);
    }
  }
});

test("excluded scope requires an explicit excludes query and never seeds relations", () => {
  const input = { cards: [
    { id: "security.login", role: "Verify credentials.", excludes: ["billing"], rel: ["workflow>security.other"] },
    { id: "security.other", role: "Another component." },
  ] };
  for (const search of [queryIndex, queryIndexLegacy]) {
    assert.deepEqual(search(input, "billing"), []);
    assert.deepEqual(search(input, "excludes:"), []);
    assert.deepEqual(search(input, "excludes: bill"), []);
    const results = search(input, "excludes: billing");
    assert.deepEqual(results.map(result => result.id), ["security.login"]);
    assert.deepEqual(results[0].reasons, ['excludes="billing"']);
    assert.equal(search(input, "Verify billing")[0].id, "security.login");
  }
});

test("excluded scope clears prior scoring counters even when the term is empty", () => {
  const input = { cards: [{ id: "shop.order", role: "Checkout", excludes: ["billing"] }] };
  const { searchIndex } = buildInvertedIndex(input);
  const metrics = {};
  for (const term of ["billing", ""]) {
    queryIndex(input, "checkout", { metrics });
    assert.ok(metrics.postingVisits > 0);
    const hits = queryPreparedIndex(input, searchIndex, "excludes: " + term, { metrics });
    assert.equal(hits.length, term ? 1 : 0);
    assert.deepEqual(metrics, {
      queryTokens: 0, documentTokenizations: 0, postingVisits: 0, phraseDocumentsScanned: 0,
      idDocumentsScanned: 0, graphEdgesVisited: 0, idNormalizations: 0, lookupBuilds: 0, graphValidations: 0,
    });
  }
});

test("session phrase candidates preserve ties, field boundaries and Unicode across refresh", async t => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createProjectSession } = await import("../src/search.js");
  const root = await mkdtemp(join(tmpdir(), "llmnav-phrases-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = join(root, ".llmnav", "cache");
  await mkdir(cache, { recursive: true });
  await writeFile(join(root, ".llmnav", "config.json"), '{"repositoryId":"synthetic"}');
  const cards = Array.from({ length: 1000 }, (_, i) => ({
    id: "test.item" + (1000 - i), role: "common phrase", search: ["split", "bound"], rel: [],
  }));
  cards[2].search.push("ＡＢ🙂한글검색ababa", "ababa");
  cards[8].search.push("ＡＢ🙂한글검색ababa");
  const save = () => writeFile(join(cache, "index.json"), JSON.stringify({ schemaVersion: 1, repositoryId: "synthetic", cards }));
  await save();
  const full = await createProjectSession(root, { phraseCandidates: false });
  const session = await createProjectSession(root, { phraseCandidates: true });
  const metrics = {};
  const check = query => assert.deepEqual(session.query(query, { metrics }), full.query(query));
  for (let i = 0; i < 8; i++) check("abc");
  assert.equal(metrics.phraseDocumentsScanned, 0);
  for (let i = 0; i < 7; i++) {
    check("ababa");
    assert.equal(metrics.phraseDocumentsScanned, cards.length);
  }
  assert.equal(metrics.phraseDocumentsScanned, cards.length);
  for (const query of ["ababa", "ＡＢ🙂한글", "글검색a", "한글검색", "🙂한글"]) {
    check(query);
    assert.equal(metrics.phraseDocumentsScanned, 2);
  }
  for (const query of ["splitbound", "lit bou", "missing", "ababaXababa"]) check(query);
  check("common");
  assert.equal(metrics.phraseDocumentsScanned, cards.length);
  check("abc");
  assert.equal(metrics.phraseDocumentsScanned, 0);
  cards[42].search.push("ababa");
  await save();
  await session.refresh();
  await full.refresh();
  check("ababa");
  assert.equal(metrics.phraseDocumentsScanned, cards.length);
  for (let i = 0; i < 7; i++) check("ababa");
  assert.equal(metrics.phraseDocumentsScanned, 3);
  cards.length = 100;
  await save();
  await session.refresh();
  await full.refresh();
  for (let i = 0; i < 10; i++) check("ababa");
  assert.equal(metrics.phraseDocumentsScanned, cards.length);
});

test("phrase index discards interrupted builds and falls back at the allocation limit", async () => {
  const { createPhraseCandidates } = await import("../src/phrase-candidates.js");
  const documents = Array.from({ length: 10 }, (_, i) => ["", ["word" + i]]);
  const limited = createPhraseCandidates(3 * 65536 * 4);
  const lookup = createPhraseCandidates();
  for (let i = 0; i < 7; i++) {
    assert.equal(limited(documents, "word1"), null);
    assert.equal(lookup(documents, "word1"), null);
  }
  assert.equal(limited(documents, "word1"), null);
  assert.equal(limited(documents, "word2"), null);
  let checks = 0;
  assert.throws(() => lookup(documents, "word1", { get aborted() { return ++checks > 12; } }), { name: "AbortError" });
  assert.deepEqual([...lookup(documents, "word1")], [1]);
});

test("large phrase filters stay unpublished through both passes and finish between requests", async () => {
  const { createPhraseCandidates } = await import("../src/phrase-candidates.js");
  const { setImmediate: nextTurn } = await import("node:timers/promises");
  const documents = Array.from({ length: 5000 }, () => ["", ["common"]]);
  for (const i of [0, 2047, 2048, 4999]) documents[i][1].push("abababab", "abab");
  const lookup = createPhraseCandidates();
  for (let i = 0; i < 7; i++) assert.equal(lookup(documents, "abab"), null);
  for (let i = 0; i < 4; i++) assert.equal(lookup(documents, "abab"), null);
  assert.deepEqual([...lookup(documents, "abab")], [0, 2047, 2048, 4999]);
  assert.equal(lookup(documents, "common"), null);
  const idle = createPhraseCandidates();
  const controller = new AbortController();
  for (let i = 0; i < 8; i++) assert.equal(idle(documents, "abab", controller.signal), null);
  controller.abort();
  for (let i = 0; i < 6; i++) await nextTurn();
  assert.deepEqual([...idle(documents, "abab")], [0, 2047, 2048, 4999]);
});

test("long fields yield within a document and cancelling a later slice restarts the filter", async () => {
  const { createPhraseCandidates } = await import("../src/phrase-candidates.js");
  const documents = Array.from({ length: 20 }, () => ["", ["base"]]);
  documents[10][1].push("x".repeat(300000) + "한글🙂");
  const lookup = createPhraseCandidates();
  for (let i = 0; i < 8; i++) assert.equal(lookup(documents, "한글🙂"), null);
  assert.throws(() => lookup(documents, "한글🙂", AbortSignal.abort()), { name: "AbortError" });
  assert.equal(lookup(documents, "한글🙂"), null);
  assert.equal(lookup(documents, "한글🙂"), null);
  assert.deepEqual([...lookup(documents, "한글🙂")], [10]);
});

test("refresh replaces an unfinished phrase filter without losing newly matching cards", async t => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createProjectSession } = await import("../src/search.js");
  const root = await mkdtemp(join(tmpdir(), "llmnav-refresh-phrases-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = join(root, ".llmnav", "cache");
  await mkdir(cache, { recursive: true });
  await writeFile(join(root, ".llmnav/config.json"), '{"repositoryId":"synthetic"}');
  const cards = Array.from({ length: 5000 }, (_, i) => ({
    id: "scope.item" + i, role: "common phrase", search: [], rel: [],
  }));
  cards[1].search.push("uniquephrase");
  const save = () => writeFile(join(cache, "index.json"), JSON.stringify({ schemaVersion: 1, repositoryId: "synthetic", cards }));
  await save();
  const session = await createProjectSession(root, { phraseCandidates: true });
  const metrics = {};
  const ids = () => session.query("uniquephrase", { metrics }).map(row => row.id);
  for (let i = 0; i < 8; i++) assert.deepEqual(ids(), ["scope.item1"]);
  assert.equal(metrics.phraseDocumentsScanned, cards.length);
  cards[4999].search.push("uniquephrase");
  await save();
  await session.refresh();
  for (let i = 0; i < 12; i++) {
    assert.deepEqual(ids(), ["scope.item1", "scope.item4999"]);
    if (i < 11) assert.equal(metrics.phraseDocumentsScanned, cards.length);
  }
  assert.equal(metrics.phraseDocumentsScanned, 2);
});

test("interleaved phrase builders isolate their snapshots and stop queued work on discard", async () => {
  const { createPhraseCandidates } = await import("../src/phrase-candidates.js");
  const { setImmediate: nextTurn } = await import("node:timers/promises");
  const left = createPhraseCandidates(), right = createPhraseCandidates();
  const a = Array.from({ length: 4096 }, () => ["", ["common"]]);
  const b = a.slice();
  a[4095] = ["", ["unique"]];
  b[2049] = ["", ["unique"]];
  let reads = 0;
  Object.defineProperty(a, 2048, { get() { reads++; return ["", ["common"]]; } });
  for (let i = 0; i < 8; i++) {
    assert.equal(left(a, "unique"), null);
    assert.equal(right(b, "unique"), null);
  }
  left.stop();
  for (let i = 0; i < 4; i++) await nextTurn();
  assert.equal(reads, 0);
  assert.deepEqual([...right(b, "unique")], [2049]);
  assert.equal(left(a, "unique"), null);
  for (let i = 0; i < 4; i++) await nextTurn();
  assert.deepEqual([...left(a, "unique")], [4095]);
  assert.equal(reads, 2);
});
