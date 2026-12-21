// 값 시험 (브라우저 없이): 테이프·상자 규칙(js/tapes.js)과 화면 상태 합치기(js/prefs.js)가 맞는 값을 내는지 본다.
//
//     node --test tests/model_test.js
//
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const DAY = 86400000;
// vm 안에서 만든 배열·객체는 프로토타입이 달라 그대로 비교하면 어긋난다 → 평범한 값으로 바꿔 비교
const eq = (a, b, msg) => assert.deepEqual(a === undefined ? a : JSON.parse(JSON.stringify(a)), b, msg);

// 화면 파일을 브라우저 대신 vm에서 읽는다. API는 시험마다 가짜로
function load(api) {
  const store = {};
  const ctx = {
    console, Date, Math, JSON, Promise, setTimeout,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
      key: (i) => Object.keys(store)[i],
      get length() { return Object.keys(store).length; },
    },
    API: api || {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // Object.keys(localStorage)가 저장된 열쇠를 돌려주도록 (브라우저와 같게)
  ctx.localStorage = new Proxy(ctx.localStorage, { ownKeys: () => Object.keys(store), getOwnPropertyDescriptor: (t, k) => (k in store ? { enumerable: true, configurable: true, value: store[k] } : undefined) });
  for (const f of ["js/util.js", "js/lang.js", "js/ost.js", "js/daypart.js", "js/prefs.js", "js/tapes.js", "js/radio.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  ctx.store = store;
  return ctx;
}

function lib(over) {
  const now = Date.now();
  const tracks = [
    { id: "a", n: 1, plays: 10, lastPlayed: now - DAY, addedAt: now - 400 * DAY, fav: true, favAt: now - 5 },
    { id: "b", n: 2, plays: 30, lastPlayed: now - 2 * DAY, addedAt: now - 300 * DAY, fav: true, favAt: now - 1 },
    { id: "c", n: 3, plays: 5, lastPlayed: now - 200 * DAY, addedAt: now - 200 * DAY },
    { id: "d", n: 4, plays: 0, addedAt: now - 3 * DAY },
    { id: "e", n: 5, plays: 0, addedAt: now - 1 * DAY },
  ];
  return Object.assign({
    tracks,
    playlists: [{ id: "p1", name: "하나", items: ["a"] }, { id: "p2", name: "둘", items: ["b"] }, { id: "p3", name: "셋", items: [] }],
    boxes: [{ id: "b1", name: "상자", items: ["p1", "liked", "top"] }],
    history: [{ month: "2026-10", items: ["a", "b"] }, { month: "2026-09", items: [] }],
  }, over || {});
}

test("F-03.3 규칙: 상자에 넣을 수 있는 테이프와 상자", () => {
  const w = load();
  const M = w.TapeModel(lib(), w.U);
  assert.equal(M.canBox("p1"), true);
  for (const id of ["liked", "top", "dailymix", "hist-2026-10", "tmp-3"]) assert.equal(M.canBox(id), false, id);
  assert.equal(M.canBoxInto("b1"), true);
  assert.equal(M.canBoxInto("sys"), false);
  assert.equal(M.canBoxInto("hist"), false);
  assert.equal(M.tapeHref({ id: "liked" }), "#/liked");
  assert.equal(M.tapeHref({ id: "a b" }), "#/playlist/a%20b");
});

test("시스템 테이프의 곡", () => {
  const w = load();
  const M = w.TapeModel(lib(), w.U);
  eq(M.likedPl().items, ["b", "a"], "아끼는 곡: 최근에 누른 순");
  eq(M.systemTape("top").items, ["b", "a", "c"], "단골 곡: 많이 들은 순, 안 들은 곡 제외");
  eq(M.systemTape("unheard").items, ["e", "d"], "아직 못 들은 곡: 최근에 들인 순");
  eq(M.systemTape("fresh").items, ["e", "d"], "새로 들인 곡: 30일 안");
  eq(M.systemTape("longago").items, ["c"], "오랜만이에요: 3번 넘게 듣고 90일 넘게 못 들은 곡");
  const mix = M.systemTape("dailymix").items;
  assert.equal(new Set(mix).size, mix.length, "오늘의 믹스: 겹치는 곡 없음");
  eq(M.systemTape("dailymix").items, [...mix], "오늘의 믹스: 같은 날에는 같은 곡");
});

test("F-06.1 오늘의 믹스: 묶음별 10곡, 최근 7일 곡 제외, 하루 동안 고정", () => {
  const now = Date.now(), tracks = [];
  let n = 0;
  const add = (pre, k, o) => { for (let i = 0; i < k; i++) tracks.push(Object.assign({ id: pre + i, n: ++n, plays: 0, addedAt: now - 500 * DAY }, o)); };
  add("fav", 20, { fav: true, plays: 2, lastPlayed: now - 20 * DAY });
  add("old", 20, { plays: 5, lastPlayed: now - 200 * DAY });
  add("new", 20, {});
  add("recent", 40, { fav: true, plays: 50, lastPlayed: now - 2 * DAY });
  const w = load({ setPrefs: () => Promise.resolve({}) });
  const M = w.TapeModel(lib({ tracks }), w.U);
  const mix = [...M.systemTape("dailymix").items];
  assert.equal(mix.length, 30);
  assert.equal(new Set(mix).size, 30, "겹치는 곡 없음");
  assert.equal(mix.filter((x) => x.startsWith("recent")).length, 0, "최근 7일 안에 들은 곡은 빼고");
  assert.equal(mix.filter((x) => x.startsWith("new")).length, 10, "못 들은 곡 10곡");
  assert.equal(mix.filter((x) => x.startsWith("old")).length >= 10, true, "오랜만인 곡 10곡 이상 (단골 곡 묶음에도 들 수 있다)");
  const saved = w.Prefs.get("dailyMix");
  assert.equal(saved.day, w.U.dayKey(now), "오늘 날짜로 저장");
  eq(saved.items, mix);
  tracks.forEach((t) => { if (mix.includes(t.id)) { t.plays += 1; t.lastPlayed = now; } }); // 믹스를 다 들어도
  eq([...M.systemTape("dailymix").items], mix, "그날은 그대로");
});

test("F-06.2 오늘의 믹스: 못 들은 곡이 없으면 가장 적게 들은 곡에서, 곡이 모자라면 채운다", () => {
  const now = Date.now(), tracks = [];
  for (let i = 0; i < 12; i++) tracks.push({ id: "t" + i, n: i + 1, plays: i + 1, lastPlayed: now - (i < 6 ? 1 : 30) * DAY, addedAt: now - 400 * DAY });
  const w = load({ setPrefs: () => Promise.resolve({}) });
  const M = w.TapeModel(lib({ tracks }), w.U);
  const mix = [...M.systemTape("dailymix").items];
  assert.equal(mix.length, 6, "최근 7일 곡을 뺀 나머지 전부, 모자라도 최근 곡은 넣지 않는다");
  assert.equal(mix.every((x) => +x.slice(1) >= 6), true);
});

test("F-06.3 오늘의 믹스: 설정에서 뺀 장르·조건의 곡은 넣지 않고, 바꾸면 오늘 목록을 새로 뽑는다", () => {
  const now = Date.now(), tracks = [];
  for (let i = 0; i < 40; i++) tracks.push({ id: "t" + i, n: i + 1, plays: i % 4, lastPlayed: i % 4 ? now - 30 * DAY : 0, addedAt: now - 400 * DAY, genre: i % 2 ? "Classical" : "K-Pop", lg: i < 20 ? "ko" : "ja", fav: i % 5 === 0 });
  const w = load({ setPrefs: () => Promise.resolve({}) });
  const M = w.TapeModel(lib({ tracks }), w.U);
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const before = [...M.systemTape("dailymix").items];
  assert.equal(before.some((x) => byId.get(x).genre === "Classical"), true, "처음에는 섞여 있다");

  M.setMixExclude([{ genre: "classic" }, { lang: "ja", fav: true }, {}]); // 빈 조건은 버린다
  eq(w.Prefs.get("mixExclude"), [{ genre: "classic" }, { lang: "ja", fav: true }]);
  assert.equal(w.Prefs.get("dailyMix", null), null, "저장해 둔 오늘 목록을 지운다");
  const mix = [...M.systemTape("dailymix").items];
  assert.equal(mix.length > 0, true);
  assert.equal(mix.some((x) => byId.get(x).genre === "Classical"), false, "장르에 글자가 든 곡은 빠진다");
  assert.equal(mix.some((x) => byId.get(x).lg === "ja" && byId.get(x).fav), false, "조건 칸을 모두 만족하는 곡은 빠진다");
  assert.equal(mix.some((x) => byId.get(x).lg === "ja" && !byId.get(x).fav), true, "한 칸만 맞는 곡은 남는다");

  w.Prefs.set({ dailyMix: { day: w.U.dayKey(now), items: before } }); // 다른 기기가 조건을 걸기 전 목록을 남겨 두었어도
  M.reshuffleTape("random"); M.setMixExclude(M.mixExclude()); w.Prefs.set({ dailyMix: { day: w.U.dayKey(now), items: before } });
  const kept = [...M.systemTape("dailymix").items];
  assert.equal(kept.some((x) => byId.get(x).genre === "Classical"), false, "저장된 목록에서도 뺀 곡은 걸러 낸다");
});

test("F-04.2 히스토리 상자", () => {
  const w = load();
  const M = w.TapeModel(lib(), w.U);
  const box = M.histBox();
  eq([...box.items], ["hist-2026-10"], "곡이 없는 달은 빼고");
  const t = M.histTape("hist-2026-10");
  assert.equal(t.name, "2026.10.");
  eq([...t.items], ["a", "b"]);
  assert.equal(M.histTape("hist-2020-01"), null);
});

test("F-07.1 히스토리 상자: 연말 결산이 달별 테이프보다 앞, 결산 카드 값", () => {
  const w = load();
  const years = [{ year: "2024", items: ["b", "a"], plays: [["b", 30], ["a", 10], ["gone", 4]], months: { "03": 25, "10": 19 } }, { year: "2023", items: [], plays: [], months: {} }];
  const M = w.TapeModel(lib({ years }), w.U);
  eq([...M.histBox().items], ["hist-y2024", "hist-2026-10"], "곡이 없는 해는 빼고, 연말 결산 먼저");
  assert.equal(M.isYearTape("hist-y2024"), true);
  assert.equal(M.isYearTape("hist-2026-10"), false);
  const t = M.histTape("hist-y2024");
  assert.equal(t.name, "2024년 연말결산");
  assert.equal(t.year, "2024");
  assert.equal(M.boxOf("hist-y2024").id, "hist");
  assert.equal(M.canBox("hist-y2024"), false);
  const R = M.yearRecap("2024");
  assert.equal(R.plays, 44, "컬렉션에서 빠진 곡도 횟수는 센다");
  assert.equal(R.songCount, 3);
  eq(R.songs.map((x) => x.t.id), ["b", "a"]);
  assert.equal(R.topMonth, 3);
  assert.equal(R.months.length, 12);
  assert.equal(M.yearRecap("1999"), null);
});
test("F-07.2 히스토리 상자: 올해 연말 결산은 12월부터 보인다", () => {
  const w = load();
  const d = new Date(), cur = String(d.getFullYear()), dec = d.getMonth() === 11;
  const years = [{ year: cur, items: ["a"], plays: [["a", 3]], months: {} }, { year: String(+cur - 1), items: ["b"], plays: [["b", 2]], months: {} }];
  const M = w.TapeModel(lib({ years }), w.U);
  assert.equal(!!M.histTape("hist-y" + cur), dec, "올해 것은 12월에만");
  assert.equal(M.histBox().items.includes("hist-y" + cur), dec);
  assert.ok(M.histTape("hist-y" + (+cur - 1)), "지난해 것은 늘 보인다");
});

test("F-05.3 장르 여러 개: 하나라도 맞으면 걸리고, 화면에 보이는 장르로 따진다", () => {
  const w = load();
  const L = lib();
  L.tracks.forEach((t, i) => { t.genre = ["Rock", "Ballad", "Jazz", "Rock", "Ballad"][i]; });
  // 화면 쪽 장르: e는 연주 아티스트 곡이라 「연주곡」으로 보인다 (태그는 Ballad 그대로)
  const shown = (t) => (t.id === "e" ? "연주곡" : t.genre);
  const M = w.TapeModel(L, w.U, { genre: () => ({ of: shown, has: (t, g) => shown(t) === g }) });
  eq(M.ruleItems({ genres: ["Rock", "Jazz"], sort: "no" }), ["a", "c", "d"], "고른 장르 중 하나라도");
  eq(M.ruleItems({ genres: ["Ballad"], sort: "no" }), ["b"], "연주곡으로 보이는 곡은 원래 태그로 걸리지 않음");
  eq(M.ruleItems({ genres: ["연주곡"], sort: "no" }), ["e"]);
  eq(M.ruleItems({ genre: "연주", sort: "no" }), ["e"], "예전 글자 조건도 보이는 장르로");
  eq(L.tracks.find((t) => t.id === "e").genre, "Ballad", "태그 자체는 그대로");
  assert.equal(M.ruleHasCond({ genres: [] }), false, "빈 장르 목록은 조건이 아니다");
  eq(M.ruleSummary({ genres: ["Rock", "Jazz"] }, true), ["장르 「Rock·Jazz」"]);
});

test("F-05.1 조건 테이프: 조건을 모두 만족하는 곡, 순서와 곡 수", () => {
  const w = load();
  const L = lib();
  L.tracks.forEach((t, i) => { t.title = "곡" + (5 - i); t.artist = i < 2 ? "가수A" : "가수B"; t.genre = i % 2 ? "Rock" : "Ballad"; t.year = 2000 + i; t.lg = i < 3 ? "ko" : "ja"; });
  L.playlists.push({ id: "r1", name: "조건", items: [], rule: { playsMin: 1 } });
  const M = w.TapeModel(L, w.U);
  eq(M.ruleItems({ playsMin: 1 }), ["b", "a", "c"], "기본 순서: 많이 들은 순");
  eq(M.ruleItems({ playsMin: 1, limit: 2 }), ["b", "a"]);
  eq(M.ruleItems({ lang: "ja", sort: "no" }), ["d", "e"]);
  eq(M.ruleItems({ artist: "가수a", genre: "rock" }), ["b"], "글자는 대소문자 없이 포함");
  eq(M.ruleItems({ yearFrom: 2001, yearTo: 2002, sort: "no" }), ["b", "c"]);
  eq(M.ruleItems({ fav: true, sort: "title" }), ["b", "a"], "제목순 (곡3 < 곡4… 숫자는 수로)");
  eq(M.ruleItems({ addedDays: 7, sort: "added" }), ["e", "d"]);
  eq(M.ruleItems({ idleDays: 90, sort: "no" }), ["c", "d", "e"], "90일 넘게 안 들은 곡 + 한 번도 안 들은 곡");
  eq(M.ruleItems({ ost: true }, (t) => t.id === "c"), ["c"]);
  eq(M.ruleItems({ playsMax: 0, sort: "no" }), ["d", "e"]);
  assert.equal(M.isRuleTape("r1"), true);
  assert.equal(M.canEditTape("r1"), false, "조건 테이프는 곡을 직접 고치지 않는다");
  assert.equal(M.canEditTape("p1"), true);
  eq([...M.ruleSummary({ lang: "ja", playsMin: 5, limit: 30 })], ["일본어", "5번 이상 들은 곡", "많이 들은 순 30곡까지"]);
  eq([...M.ruleSummary({})], ["모든 곡", "많이 들은 순"]);
});

test("F-03.1 상자 안의 테이프와 어느 상자에 들었는지", () => {
  const w = load();
  const M = w.TapeModel(lib(), w.U);
  const b1 = M.allBoxes().find((b) => b.id === "b1");
  eq(M.boxTapes(b1).map((t) => t.id), ["p1"], "내 상자에 예전에 넣어 둔 시스템 테이프는 무시");
  assert.equal(M.boxOf("p1").id, "b1");
  assert.equal(M.boxOf("p2"), undefined);
  assert.equal(M.boxOf("top").id, "sys");
  assert.equal(M.boxOf("hist-2026-10").id, "hist");
  eq(M.pinSystemBoxes([{ id: "b9" }, { id: "hist", system: true }, { id: "sys", system: true }]).map((b) => b.id), ["sys", "hist", "b9"]);
});

test("상자 숨기기는 화면 상태(Prefs)에 저장되고 목록에서 빠진다", () => {
  const sent = [];
  const w = load({ setPrefs: (p) => { sent.push(JSON.parse(JSON.stringify(p))); return Promise.resolve({}); } });
  const M = w.TapeModel(lib(), w.U);
  eq(M.allBoxes().map((b) => b.id), ["sys", "hist", "b1"]);
  M.setBoxHidden("sys", true);
  eq(M.allBoxes().map((b) => b.id), ["hist", "b1"]);
  assert.equal(M.boxOf("top"), null);
  M.setBoxHidden("sys", false);
  eq(M.allBoxes().map((b) => b.id), ["sys", "hist", "b1"]);
  eq(sent, [{ boxHidden: { sys: true } }, { boxHidden: { sys: null } }], "바뀐 부분만 보낸다");
});

test("F-17.1 화면 상태 합치기: null은 지우고, 객체는 한 단계 아래까지 합친다", () => {
  const w = load();
  const d = { tapePlayed: { p1: 1 }, libSort: { albums: "recent" } };
  w.Prefs._mergeInto(d, { tapePlayed: { p2: 2 }, libSort: { artists: "plays" }, col: { sort: "title" } });
  eq(d, { tapePlayed: { p1: 1, p2: 2 }, libSort: { albums: "recent", artists: "plays" }, col: { sort: "title" } });
  w.Prefs._mergeInto(d, { tapePlayed: { p1: null }, col: null });
  eq(d, { tapePlayed: { p2: 2 }, libSort: { albums: "recent", artists: "plays" } });
});

test("F-17.2 예전에 이 기기에 저장한 값은 처음 한 번 폰으로 올리고 지운다", async () => {
  let server = { tapePlayed: { p1: 500, p2: 100 }, libSort: { albums: "name" } };
  const ups = [];
  const w = load({
    prefs: () => Promise.resolve(JSON.parse(JSON.stringify(server))),
    setPrefs: (p) => { ups.push(JSON.parse(JSON.stringify(p))); w.Prefs._mergeInto(server, JSON.parse(JSON.stringify(p))); return Promise.resolve(JSON.parse(JSON.stringify(server))); },
  });
  w.localStorage.setItem("mc.tapePlayed", JSON.stringify({ p1: 300, p2: 200, p3: 50 }));
  w.localStorage.setItem("mc.libsort", JSON.stringify({ albums: "recent" }));
  w.localStorage.setItem("mc.box.hidden.hist", "1");
  w.localStorage.setItem("mc.vol", "0.5");
  await w.Prefs.load();
  eq(ups, [{ tapePlayed: { p2: 200, p3: 50 }, boxHidden: { hist: true } }], "더 늦은 기록만, 폰에 이미 있는 정렬은 폰 것");
  eq(w.Prefs.get("tapePlayed"), { p1: 500, p2: 200, p3: 50 });
  assert.equal(w.Prefs.get("libSort").albums, "name");
  eq(Object.keys(w.store).sort(), ["mc.vol"], "옮긴 것만 지우고 이 기기 전용 값(음량)은 남긴다");
});

test("예전 폰 앱(화면 상태 API 없음)이면 이 기기에 있던 값을 쓴다", async () => {
  const w = load({ prefs: () => Promise.reject(new Error("404")), setPrefs: () => Promise.reject(new Error("404")) });
  w.localStorage.setItem("mc.box.hidden.sys", "1");
  await w.Prefs.load();
  eq(w.Prefs.get("boxHidden"), { sys: true });
});

test("F-04.1 랜덤 테이프: 꽂기 전까지는 같은 곡, 꽂으면 새로 고른다", () => {
  const w = load();
  const tracks = Array.from({ length: 100 }, (_, i) => ({ id: "t" + i, n: i + 1, plays: 0, addedAt: 0 }));
  const M = w.TapeModel(lib({ tracks }), w.U);
  assert.ok(M.SYS_IDS.includes("random"), "시스템 상자에 들어 있음");
  assert.equal(M.canBox("random"), false, "내 상자로는 못 옮김");
  const a = JSON.parse(JSON.stringify(M.systemTape("random").items));
  assert.equal(a.length, 30);
  assert.equal(new Set(a).size, 30, "겹치는 곡 없음");
  eq(M.systemTape("random").items, a, "다시 봐도 같은 30곡");
  M.reshuffleTape("top");
  eq(M.systemTape("random").items, a, "다른 테이프를 꽂으면 그대로");
  M.reshuffleTape("random");
  assert.notDeepEqual(JSON.parse(JSON.stringify(M.systemTape("random").items)), a, "꽂으면 새 30곡");
});

// ── 곡 언어 (js/lang.js) ──
function langLib(tracks) {
  const albums = new Map(), artists = new Map();
  for (const t of tracks) {
    t._artists = [t.artist];
    const ak = t.albumKey;
    if (!albums.has(ak)) albums.set(ak, { key: ak, tracks: [] });
    albums.get(ak).tracks.push(t);
    if (!artists.has(t.artist)) artists.set(t.artist, { name: t.artist, tracks: [] });
    artists.get(t.artist).tracks.push(t);
  }
  return { albums, artists };
}

test("F-09.1 언어: 제목 글자로 짐작한다 (한자만 있으면 일본어)", () => {
  const { Lang } = load();
  assert.equal(Lang.ofText("밤편지 아이유"), "ko");
  assert.equal(Lang.ofText("マリーゴールド あいみょん"), "ja");
  assert.equal(Lang.ofText("米津玄師"), "ja");
  assert.equal(Lang.ofText("Shape of You Ed Sheeran"), "en?");
  assert.equal(Lang.ofText("1234"), null);
});

test("언어: 가사는 비율로 본다 (영어 섞인 케이팝은 한국어, 영어 섞인 일본 노래는 일본어)", () => {
  const { Lang } = load();
  assert.equal(Lang.ofLyrics("Oh baby baby I love you so much tonight 너를 사랑해 정말로 오늘 밤에"), "ko");
  assert.equal(Lang.ofLyrics("Hello my friend so long time no see 君のことをずっと待っていたんだよ"), "ja");
  assert.equal(Lang.ofLyrics("I want to hold your hand, and when I touch you I feel happy inside"), "en");
  assert.equal(Lang.ofLyrics("짧은 글"), null);
});

test("언어: 영어 제목 곡은 같은 앨범·가수의 다른 곡을 따르고, 직접 고른 값·가사가 먼저다", () => {
  const { Lang } = load();
  const T = [
    { id: "1", title: "Next Level", artist: "aespa", album: "Savage", albumKey: "A" },
    { id: "2", title: "자각몽", artist: "aespa", album: "Savage", albumKey: "A" },
    { id: "3", title: "Dreams Come True", artist: "aespa", album: "Single", albumKey: "B" },
    { id: "4", title: "Lemon", artist: "Kenshi", album: "Lemon", albumKey: "C", lyrLang: "ja" },
    { id: "5", title: "Yesterday", artist: "Beatles", album: "Help", albumKey: "D" },
    { id: "6", title: "사랑", artist: "Other", album: "X", albumKey: "E", lang: "en" },
  ];
  const { albums, artists } = langLib(T);
  Lang.assign(T, albums, artists);
  eq(T.map((t) => t.lg), ["ko", "ko", "ko", "ja", "en", "en"]); // 1: 같은 앨범 · 3: 같은 가수 · 4: 가사 · 6: 직접 고름(한글 제목보다 먼저)
});

test("언어: 검색어 「jpop」·「일본」·「영어 곡」", () => {
  const { Lang } = load();
  assert.equal(Lang.fromQuery("JPOP"), "ja");
  assert.equal(Lang.fromQuery("j-pop"), "ja");
  assert.equal(Lang.fromQuery("일본"), "ja");
  assert.equal(Lang.fromQuery("영어 곡"), "en");
  assert.equal(Lang.fromQuery("케이팝"), "ko");
  assert.equal(Lang.fromQuery("아이유"), null);
});

test("F-23.6 시간대 컬렉션: 6개 시간대(새벽 0–5·아침 6–8·오전 9–11·오후 12–16·저녁 17–20·밤 21–23)로 묶어 많이 들은 순", () => {
  const w = load();
  const D = w.Daypart;
  eq(Array.from({ length: 24 }, (_, h) => D.of(h)).join(), ["dawn", "dawn", "dawn", "dawn", "dawn", "dawn", "morning", "morning", "morning", "forenoon", "forenoon", "forenoon", "day", "day", "day", "day", "day", "evening", "evening", "evening", "evening", "night", "night", "night"].join());
  eq(D.CODES.map((k) => D.INFO[k].label).join(), "새벽,아침,오전,오후,저녁,밤");
  const h = (m) => Array.from({ length: 24 }, (_, i) => m[i] || 0);
  const tracks = [{ id: "a", lastPlayed: 1 }, { id: "b", lastPlayed: 2 }, { id: "c", lastPlayed: 3 }, { id: "d" }];
  const hours = {
    a: h({ 22: 3 }),             // 밤에만 3번
    b: h({ 21: 2, 23: 1, 9: 9 }), // 밤 3번이지만 오전에 더 많이 → 같은 3번이면 밤 비율이 높은 a가 앞
    c: h({ 23: 5 }),
    zz: h({ 22: 9 }),            // 컬렉션에 없는 곡은 빠진다
  };
  eq(D.tracks(tracks, hours, "night").map((t) => t.id), ["c", "a", "b"]);
  eq(D.tracks(tracks, hours, "forenoon").map((t) => t.id), ["b"]);
  eq(D.tracks(tracks, hours, "morning").map((t) => t.id), []);
  eq(D.tracks(tracks, hours, "dawn").map((t) => t.id), []);
  eq(D.tracks(tracks, undefined, "night"), [], "기록을 못 받았으면 빈 목록");
  eq(D.tracks(tracks, hours, "없음"), []);
});

// ── OST (js/ost.js) ──
test("F-08.1 OST: 제목으로 가려내기", () => {
  const { Ost } = load();
  for (const t of ["100일의 거짓말 OST Part.1", "도깨비OST Pt.3", "Frozen (Original Motion Picture Soundtrack)", "La La Land Original Sound Track", "[OST] 그 해 우리는", "O.S.T"]) assert.equal(Ost.isOst(t), true, t);
  for (const t of ["Ghost Stories", "Sound of Silence", "Lost Stars", "Postcard", "Original", "도깨비 OST 커버", "드라마 OST 피아노커버 모음", "Frozen OST (Cover)", "OST Covers Vol.1"]) assert.equal(Ost.isOst(t), false, t);
  assert.equal(Ost.isOst("Discover OST Part.1"), true, "다른 낱말 속 cover는 커버가 아님");
  // 드라마·영화에 딸린 앨범: 커버여도 작품 표시가 있으면 OST
  for (const t of ["Bridgerton (Covers from the Netflix Original Series)", "Bridgerton (Music from the Netflix Original Series)", "Bridgerton Season 3 (Soundtrack from the Netflix Series)",
    "Dune (Original Motion Picture Score)", "Interstellar (Original Motion Picture Soundtrack)"]) assert.equal(Ost.isOst(t), true, t);
  for (const t of ["Music from the Heart", "Soundtrack", "Piano Covers Vol.1"]) assert.equal(Ost.isOst(t), false, t);
});
test("OST: 직접 넣은 앨범은 숫자 한 군데만 다르면 Part로 묶는다", () => {
  const { Ost } = load();
  const A = [["a", "사랑의 노래 1"], ["b", "사랑의 노래 2"], ["c", "사랑의 노래 (3)"], ["d", "Frozen 2"], ["e", "Live 2020 Part 2"], ["f", "Live 2020 Part 1"],
    ["g", "Tour 2019 No.1"], ["h", "Tour 2020 No.2"], ["i", "그냥 앨범 1"], ["j", "그냥 앨범 2"]].map(([key, title]) => ({ key, title }));
  const F = {}; for (const a of A) if (!["i", "j"].includes(a.key)) F[a.key] = true;
  const W = Ost.group(A, F), of = (k) => W.find((w) => w.albums.some((a) => a.key === k));
  assert.equal(of("a").name, "『사랑의 노래』"); assert.deepEqual([...of("a").albums.map((a) => a.key)], ["a", "b", "c"]);
  assert.equal(of("d").name, "『Frozen 2』", "하나뿐이면 속편 번호일 수 있어 그대로");
  assert.equal(of("e").name, "『Live 2020』"); assert.deepEqual([...of("e").albums.map((a) => a.key)], ["f", "e"], "숫자가 두 군데여도 바뀌는 곳이 하나면 묶음 · Part 순");
  assert.notEqual(of("g"), of("h"), "바뀌는 숫자가 두 군데면 묶지 않음");
  assert.equal(of("i"), undefined, "직접 넣지 않은 앨범은 그대로 OST가 아님");
});
test("OST: 작품에 직접 붙인 앨범은 원래 앨범 뒤, 붙인 것끼리는 같은 규칙으로", () => {
  const { Ost } = load();
  const A = [["x2", "내 노래 Vol.2"], ["p2", "100일의 거짓말 OST Part.2"], ["x1", "내 노래 Vol.1"], ["p1", "100일의 거짓말 OST Part.1"], ["o", "다른 드라마 OST"]].map(([key, title]) => ({ key, title }));
  const J = { x2: { w: "w:100일의거짓말" }, x1: { w: "w:100일의거짓말" }, o: { w: "w:100일의거짓말" } };
  const W = Ost.group(A, { x1: false }, J), w = W.find((x) => x.key === "w:100일의거짓말");
  assert.deepEqual([...w.albums.map((a) => a.key)], ["p1", "p2", "o", "x1", "x2"]);
  assert.equal(w.rep.key, "p1"); assert.equal(w.name, "『100일의 거짓말』");
  assert.equal(W.length, 1, "붙인 앨범은 원래 작품에서 빠짐 · 직접 뺀 지정보다 붙인 것이 먼저");
});
test("OST: 괄호 속에 작품 이름이 든 싱글은 괄호 속 작품으로 묶는다", () => {
  const { Ost } = load();
  const A = [["a", "오늘도 매진했습니다 OST Part.1"], ["b", "그리운 날 (오늘도 매진했습니다 OST Part 3)"], ["c", "너와는 [오늘도 매진했습니다 OST Part.2]"], ["d", 'I see you (From "오늘도 매진했습니다" OST)']].map(([key, title]) => ({ key, title }));
  const W = Ost.group(A);
  assert.equal(W.length, 1); assert.equal(W[0].name, "『오늘도 매진했습니다』");
  assert.deepEqual([...W[0].albums.map((a) => a.key)], ["d", "a", "c", "b"], "번호 없는 앨범 → Part 순");
  // 괄호 밖에 OST 표시가 있거나 괄호 속이 OST 표시뿐이면 예전처럼 괄호 밖이 작품
  assert.equal(Ost.workName("오늘도 매진했습니다 OST Part.4 (Sold Out on You OST Part.4)"), "오늘도 매진했습니다");
  assert.equal(Ost.workName("Frozen (Original Motion Picture Soundtrack)"), "Frozen");
  assert.equal(Ost.workName("Bridgerton Season 3 (Soundtrack from the Netflix Series)"), "Bridgerton Season 3");
});
test("F-08.2 OST: 직접 등록·이름을 바꾼 작품은 그 이름으로", () => {
  const { Ost } = load();
  const A = [["a", "도깨비 OST Part 1"], ["x", "그냥 앨범"]].map(([key, title]) => ({ key, title }));
  const W = Ost.group(A, {}, { x: { w: "m:1" } }, { "w:도깨비": { name: "쓸쓸하고 찬란하神" }, "m:1": { name: "내 작품", made: true } });
  const of = (k) => W.find((w) => w.key === k);
  assert.equal(of("w:도깨비").name, "『쓸쓸하고 찬란하神』"); assert.equal(!!of("w:도깨비").made, false);
  assert.equal(of("m:1").name, "『내 작품』"); assert.equal(of("m:1").made, true);
  // 등록한 제목이 열쇠이므로, 그 제목으로 잡히는 OST 앨범은 저절로 들어온다
  const B = [["j", "그냥 싱글"], ["n", "새 노래 (내 작품 OST Part 2)"]].map(([key, title]) => ({ key, title }));
  const W2 = Ost.group(B, {}, { j: { w: "w:" + Ost.keyOf("내 작품") } }, { ["w:" + Ost.keyOf("내 작품")]: { name: "내 작품", made: true } });
  assert.equal(W2.length, 1); assert.deepEqual([...W2[0].albums.map((a) => a.key)], ["n", "j"]); assert.equal(W2[0].name, "『내 작품』");
});
test("OST: 작품 이름과 Part 번호", () => {
  const { Ost } = load();
  assert.equal(Ost.workName("100일의 거짓말 OST Part.1"), "100일의 거짓말");
  assert.equal(Ost.workName("나의 아저씨 OST - Part.2"), "나의 아저씨");
  assert.equal(Ost.workName("Frozen (Original Motion Picture Soundtrack)"), "Frozen");
  assert.equal(Ost.workName("[OST] 그 해 우리는"), "그 해 우리는");
  assert.equal(Ost.workName("Original Sound Track 1"), "", "숫자만 남으면 작품 이름 없음");
  assert.equal(Ost.partOf("도깨비 OST Part 10"), 10);
  assert.equal(Ost.partOf("도깨비OST Pt.3"), 3);
  assert.equal(Ost.partOf("눈물의 여왕 OST"), null);
});
test("OST: 시즌이 달라도 한 작품, 대표는 첫 시즌", () => {
  const { Ost } = load();
  const A = ["Bridgerton Season Three (Covers from the Netflix Original Series)", "Bridgerton (Covers from the Netflix Original Series)", "Bridgerton Season 3 (Soundtrack from the Netflix Series)",
    "Bridgerton Season Two (Covers from the Netflix Original Series)", "Bridgerton (Music from the Netflix Original Series)", "슬기로운 의사생활 시즌2 OST Part 3", "슬기로운 의사생활 OST Part 1"].map((title, i) => ({ key: "k" + i, title }));
  const W = Ost.group(A);
  assert.equal(W.length, 2);
  const b = W.find((w) => w.name === "『Bridgerton』");
  assert.equal(b.albums.length, 5);
  assert.equal(b.albums[b.albums.length - 1].title.includes("Season"), true, "시즌 순서");
  assert.equal(Ost.seasonOf(b.rep.title), null, "대표는 시즌 표시 없는 첫 시즌 앨범");
  const s = W.find((w) => w.name === "『슬기로운 의사생활』");
  eq(s.albums.map((a) => a.key), ["k6", "k5"]);
  assert.equal(Ost.seasonOf("Bridgerton Season Two"), 2);
  assert.equal(Ost.seasonOf("슬기로운 의사생활 시즌2"), 2);
});
test("F-08.3 OST: 속편 번호는 다른 작품, 표시 없는 앨범도 같은 작품이면 함께, 직접 지정이 먼저", () => {
  const { Ost } = load();
  const A = ["Guardians of the Galaxy: Awesome Mix Vol. 1 (Original Motion Picture Soundtrack)", "Guardians of the Galaxy (Original Score)",
    "Guardians of the Galaxy Vol. 2 (Original Score)", "Guardians Of The Galaxy Awesome Mix Vol. 2", "Guardians of the Galaxy: Awesome Mix, Vol. 1",
    "Guardians of the Galaxy Vol. 3: Awesome Mix Vol. 3", "Dance Mix", "Frozen (Original Motion Picture Soundtrack) Vol.2", "Frozen (Original Motion Picture Soundtrack)"].map((title, i) => ({ key: "k" + i, title }));
  const W = Ost.group(A), of = (name) => W.find((w) => w.name === name);
  eq(of("『Guardians of the Galaxy』").albums.map((a) => a.key).sort(), ["k0", "k1", "k4"], "1편: 표시 없는 Awesome Mix Vol. 1도 함께");
  eq(of("『Guardians of the Galaxy Vol. 2』").albums.map((a) => a.key).sort(), ["k2", "k3"], "2편: Awesome Mix Vol. 2는 2편 것");
  assert.equal(W.some((w) => w.albums.some((a) => a.key === "k5")), false, "3편은 표시 있는 앨범이 없어 잡히지 않음");
  assert.equal(W.some((w) => w.albums.some((a) => a.key === "k6")), false);
  eq(of("『Frozen』").albums.map((a) => a.key).sort(), ["k7", "k8"], "OST 표시 뒤의 Vol은 같은 작품의 몇 번째 앨범");
  // 직접 지정: 뺀 앨범은 빠지고, 넣은 앨범은 표시가 없어도 들어간다
  const W2 = Ost.group(A, { k1: false, k6: true, k5: true });
  assert.equal(W2.some((w) => w.albums.some((a) => a.key === "k1")), false);
  assert.equal(W2.some((w) => w.albums.some((a) => a.key === "k6")), true);
  assert.equal(W2.some((w) => w.name === "『Guardians of the Galaxy Vol. 3』"), true);
});
test("OST: 같은 작품의 Part를 하나로, 대표는 Part 1", () => {
  const { Ost } = load();
  const A = ["호텔 델루나 (Hotel Del Luna) OST Part 2", "호텔 델루나 OST Part 1", "호텔 델루나 OST Part 3", "100일의 거짓말 OST Part.2", "100일의 거짓말 OST Part.3", "보통 앨범", "OST", "O.S.T"]
    .map((title, i) => ({ key: "k" + i, title }));
  const W = Ost.group(A);
  const hotel = W.find((w) => w.name === "『호텔 델루나』");
  eq(hotel.albums.map((a) => a.key), ["k1", "k0", "k2"]);
  assert.equal(hotel.rep.key, "k1");
  const lie = W.find((w) => w.name === "『100일의 거짓말』");
  assert.equal(lie.rep.key, "k3", "Part 1이 없으면 가장 작은 번호");
  assert.equal(W.length, 4, "작품 이름이 없는 앨범은 따로따로");
  assert.equal(W.some((w) => w.albums.some((a) => a.title === "보통 앨범")), false);
});

// ───── 라디오 편성 (F-23, js/radio.js) ─────
const radioOf = () => vm.runInContext("Radio", load());
const seeded = (n) => () => { n = (Math.imul(n ^ (n >>> 15), 2246822507) + 0x6d2b79f5) >>> 0; n ^= n >>> 13; return (n >>> 0) / 4294967296; };
// 곡 n개 (길이 3분), 아티스트는 k명이 돌아가며. 앨범 아티스트는 대표 아티스트와 같게
const radioCands = (n, k) => Array.from({ length: n }, (_, i) => ({ id: "s" + i, d: 180000, a: ["A" + (i % k), "A" + (i % k)] }));
const planOf = (R, C, past, from, until, seed) => {
  const by = new Map(C.map((c) => [c.id, c.a]));
  return JSON.parse(JSON.stringify(R.plan(() => C, past, from, until, seeded(seed), (id) => by.get(id))));
};

test("F-23.1 지금 방송 중인 곡과 지점: 2:00~2:03 곡을 2:01에 틀면 1분 지점", () => {
  const R = radioOf(), t0 = Date.UTC(2026, 11, 31, 5, 0, 0); // 오후 2시 (한국)
  const items = [[t0 - 240000, "x", 240000], [t0, "a", 180000], [t0 + 180000, "b", 200000]];
  const i = R.at(items, t0 + 60000);
  assert.equal(items[i][1], "a");
  assert.equal(t0 + 60000 - items[i][0], 60000);
  assert.equal(items[R.at(items, t0 + 180000)][1], "b"); // 끝나는 순간 다음 곡
  assert.equal(R.at(items, t0 + 999999), -1); // 편성이 없는 때
});

test("F-23 편성: 곡과 곡 사이 2초 쉼으로 이어지고, 같은 곡은 1시간 안에 다시 나오지 않는다", () => {
  const R = radioOf(), C = radioCands(600, 40), t0 = 1e12; // 600곡 × 3분 = 30시간
  const out = planOf(R, C, [], t0, t0 + 2 * DAY, 7);
  for (let k = 1; k < out.length; k++) assert.equal(out[k][0], out[k - 1][0] + out[k - 1][2] + R.GAP, "곡 사이가 2초 쉼이 아님");
  assert.equal(R.GAP, 2000);
  const last = new Map();
  for (const [s, id] of out) { if (last.has(id)) assert.ok(s - last.get(id) >= R.REPEAT, `${id}가 1시간 안에 또 나옴`); last.set(id, s); }
  assert.equal(R.REPEAT, 3600e3);
  assert.ok(out[out.length - 1][0] + out[out.length - 1][2] >= t0 + 2 * DAY);
});

test("F-23 편성: 이미 짜인 편성(past)도 1시간 규칙에 넣는다", () => {
  const R = radioOf(), C = radioCands(60, 20), t0 = 1e12; // 60곡 = 3시간
  const past = planOf(R, C, [], t0, t0 + 3600e3, 1);
  const end = past[past.length - 1][0] + past[past.length - 1][2];
  const more = planOf(R, C, past, end, end + 3 * 3600e3, 2);
  const last = new Map(past.map((x) => [x[1], x[0]]));
  for (const [s, id] of more) { if (last.has(id)) assert.ok(s - last.get(id) >= R.REPEAT, `앞 편성의 ${id}가 1시간 안에 또 나옴`); last.set(id, s); }
  assert.ok(more.some((x) => past.some((y) => y[1] === x[1])), "1시간이 지나면 다시 나올 수 있다");
});

test("F-23 편성: 맞는 곡이 모두 1시간 안에 나왔을 때만, 가장 오래전 곡부터 다시", () => {
  const R = radioOf(), C = radioCands(10, 5), t0 = 1e12; // 10곡 = 30분
  const out = planOf(R, C, [], t0, t0 + 2 * 3600e3, 3);
  const first = out.slice(0, 10).map((x) => x[1]);
  assert.equal(new Set(first).size, 10, "모든 곡이 한 번씩 나오기 전에 되풀이");
  // 그다음부터는 늘 가장 오래전에 나온 곡 (앞 곡과 아티스트가 겹치면 그다음으로 오래된 곡)
  const last = new Map(out.slice(0, 10).map((x) => [x[1], x[0]]));
  for (const [s, id] of out.slice(10, 20)) {
    const oldest = Math.min(...last.values());
    assert.ok(last.get(id) - oldest <= 180000 + R.GAP, `${id}는 가장 오래된 곡이 아님`); // 앞 곡과 아티스트가 겹치면 한 칸 뒤 곡
    last.set(id, s);
  }
});

test("F-23 편성: 바로 앞 곡과 대표·앨범 아티스트가 겹치지 않는다 (한 곡 건너서는 된다)", () => {
  const R = radioOf(), t0 = 1e12;
  // 대표 아티스트는 다르지만 앨범 아티스트가 같은 곡도 겹치는 것으로 본다
  const C = Array.from({ length: 400 }, (_, i) => ({ id: "s" + i, d: 180000, a: ["P" + (i % 20), "AL" + (i % 6)] }));
  const by = new Map(C.map((c) => [c.id, c.a]));
  const out = planOf(R, C, [], t0, t0 + 18 * 3600e3, 11);
  for (let k = 1; k < out.length; k++) {
    const a = by.get(out[k - 1][1]), b = by.get(out[k][1]);
    assert.ok(!a.some((x) => b.includes(x)), `${out[k - 1][1]} 다음 ${out[k][1]}: 아티스트가 겹침`);
  }
  const skip = out.some((_, k) => k >= 2 && by.get(out[k][1])[1] === by.get(out[k - 2][1])[1]);
  assert.ok(skip, "한 곡 건너 같은 아티스트가 한 번도 없음 (너무 막음)");
});

test("F-23 편성: 순서에 규칙이 없다 (짤 때마다 다른 순서, 목록 순서를 따르지 않음)", () => {
  const R = radioOf(), C = radioCands(300, 30), t0 = 1e12;
  const a = planOf(R, C, [], t0, t0 + 6 * 3600e3, 5).map((x) => x[1]), b = planOf(R, C, [], t0, t0 + 6 * 3600e3, 6).map((x) => x[1]);
  assert.notDeepEqual(a, b);
  const inOrder = a.filter((id, k) => k && +id.slice(1) === +a[k - 1].slice(1) + 1).length;
  assert.ok(inOrder < a.length / 10, "목록 순서대로 나옴");
});

test("F-23.12 방송 시간: 끝 시각 전에 시작한 곡은 끝까지, 다음 곡은 다음 날 시작 시각에", () => {
  const R = radioOf();
  const at = (d, h, m) => new Date(2026, 11, d, h, m, 0, 0).getTime(); // 이 기기 시각 (CI의 시간대와 상관없게)
  const on = R.onAirFrom({ from: 18, to: 22 });
  assert.equal(on(at(31, 19, 0)), at(31, 19, 0)); // 방송 중
  assert.equal(on(at(31, 22, 2)), at(32, 18, 0)); // 끝난 뒤 → 다음 날 18시 (32일 = 다음 해 1월 1일)
  assert.equal(on(at(31, 9, 0)), at(31, 18, 0)); // 시작 전 → 그날 18시
  const night = R.onAirFrom({ from: 22, to: 2 }); // 자정을 넘는 방송
  assert.equal(night(at(31, 1, 0)), at(31, 1, 0));
  assert.equal(night(at(31, 3, 0)), at(31, 22, 0));
  assert.equal(R.onAirFrom(null)(at(31, 3, 0)), at(31, 3, 0)); // 정하지 않으면 24시간
  // 21:58에 4분짜리 곡이 시작되면 22:02까지 나오고, 그다음 곡은 다음 날 18:00
  const C = [{ id: "x", d: 240000, a: ["A", "A"] }, ...Array.from({ length: 50 }, (_, i) => ({ id: "s" + i, d: 240000, a: ["B" + i, "B" + i] }))];
  const by = new Map(C.map((c) => [c.id, c.a]));
  const out = JSON.parse(JSON.stringify(R.plan(() => C, [], at(31, 21, 58), at(32, 19, 0), seeded(9), (id) => by.get(id), on)));
  assert.equal(out[0][0], at(31, 21, 58));
  assert.equal(out[1][0], at(32, 18, 0), "방송 시간이 끝났는데 곡을 또 넣음");
  assert.ok(out.every(([s]) => on(s) === s), "방송 시간 밖에 시작하는 곡이 있음");
});

test("F-23.6 시간대별 조건: 밤에만 따로 정한 조건, 다른 시간대는 기본 조건, 시간대가 바뀔 때 나오던 곡은 끝까지", () => {
  const R = radioOf();
  const at = (h, m) => new Date(2026, 11, 31, h, m, 0, 0).getTime(); // 이 기기 시각
  const mk = (p) => Array.from({ length: 40 }, (_, i) => ({ id: p + i, d: 240000, a: [p + "A" + i, p + "A" + i] }));
  const base = mk("b"), night = mk("n"), all = new Map(base.concat(night).map((c) => [c.id, c.a]));
  const c = { rule: { k: "base" }, slots: { night: { k: "night" } } };
  const run = (listOf) => JSON.parse(JSON.stringify(R.plan(R.slotCands(c, listOf, R.partAt), [], at(20, 50), at(23, 0), seeded(4), (id) => all.get(id))));
  const out = run((r) => (r.k === "night" ? night : base));
  assert.equal(R.partAt(at(21, 0)), "night"); assert.equal(R.partAt(at(20, 59)), "evening");
  assert.ok(out.every(([s, id]) => (s < at(21, 0) ? id[0] === "b" : id[0] === "n")), "시간대에 맞지 않는 조건의 곡");
  const lastBase = out.filter(([, id]) => id[0] === "b").pop();
  assert.ok(lastBase[0] + lastBase[2] > at(21, 0), "21시를 넘는 곡이 없음 (시험이 경계를 지나지 않음)");
  const firstNight = out.find(([, id]) => id[0] === "n");
  assert.equal(firstNight[0], lastBase[0] + lastBase[2] + R.GAP, "나오던 곡이 끝나기 전에 밤 곡으로 바뀜");
  // F-23.11 밤 조건에 맞는 곡이 없으면 밤에도 기본 조건으로
  const fb = run((r) => (r.k === "night" ? [] : base));
  assert.ok(fb.length > 20 && fb.every(([, id]) => id[0] === "b"));
});

test("F-05.4 시대·키워드 조건: 고른 시대 중 하나, 제목·아티스트·앨범에 든 글자(초성도)", () => {
  const w = load();
  const tracks = [
    { id: "a", n: 1, year: 1994, title: "여름밤", artist: "윤슬", album: "기억" },
    { id: "b", n: 2, year: 2003, title: "Blue", artist: "LUMEN", album: "Night" },
    { id: "c", n: 3, year: 2019, title: "편지", artist: "새벽세시", album: "여름의 끝" },
    { id: "d", n: 4, title: "연도 없음", artist: "누구", album: "" },
  ];
  const M = w.TapeModel(lib({ tracks }), w.U);
  const hit = (r) => tracks.filter(M.ruleMatch(r)).map((t) => t.id);
  eq(hit({ decades: [1990, 2010] }), ["a", "c"]);
  eq(hit({ decades: [2000] }), ["b"]);
  eq(hit({ keyword: "여름" }), ["a", "c"]); // 제목·앨범
  eq(hit({ keyword: "lumen" }), ["b"]); // 아티스트, 대소문자 상관없이
  eq(hit({ keyword: "ㅍㅈ" }), ["c"]); // 초성
  eq(hit({ decades: [1990], keyword: "여름" }), ["a"]); // 둘 다 만족
  assert.equal(M.ruleHasCond({ decades: [1990] }), true);
  assert.equal(M.ruleHasCond({ keyword: "x" }), true);
  eq(M.ruleSummary({ decades: [2010, 1990], keyword: "밤" }, true), ["1990년대·2010년대", "키워드 「밤」"]);
});

test("F-23.5 채널 번호: 적은 번호는 그대로, 번호 없는 채널은 만든 순서로 가장 큰 번호 다음부터, 번호 순으로", () => {
  const R = radioOf();
  const L = JSON.parse(JSON.stringify(R.numbered({
    a: { name: "가", at: 30 }, b: { name: "나", no: 5, at: 10 }, c: { name: "다", at: 20 }, d: { name: "라", no: 2, at: 40 }, e: null, f: { at: 1 },
  })));
  eq(L.map((c) => [c.id, c.no]), [["d", 2], ["b", 5], ["c", 6], ["a", 7]]);
});

test("F-23.15 채널 넘기기 순서: 번호 순으로 앞·뒤, 끝에서는 처음으로 돈다", () => {
  const R = radioOf();
  const L = R.numbered({ x: { name: "1", no: 1 }, y: { name: "2", no: 2 }, z: { name: "3", no: 3 } });
  const ids = (cur, dir) => R.around(L, cur, dir).map((c) => c.id);
  eq(ids("x", 1), ["y", "z"]); // 다음 채널을 못 틀면 그다음 채널
  eq(ids("z", 1), ["x", "y"]); // 마지막에서 다음 → 처음
  eq(ids("x", -1), ["z", "y"]); // 처음에서 이전 → 마지막
  eq(ids("gone", 1), ["x", "y", "z"]); // 듣던 채널이 지워졌으면 처음부터
  eq(ids("x", 1).length, 2);
  eq(R.around(R.numbered({ x: { name: "1", no: 1 } }), "x", 1).map((c) => c.id), []); // 채널이 하나뿐이면 넘길 곳이 없다
});

test("F-23 쉼: 곡 뒤 2초 쉬는 동안도 그 곡 자리, 방송 시간이 끝나 길게 빈 곳은 아님", () => {
  const R = radioOf(), G = 2000;
  const items = [[0, "a", 1000], [1000 + G, "b", 1000], [100000, "c", 1000]]; // b 뒤는 방송이 끝나 길게 빔
  assert.equal(R.at(items, 500), 0);
  assert.equal(R.at(items, 1500), 0, "a 뒤 쉬는 중은 a 자리");
  assert.equal(R.at(items, 1000 + G), 1);
  assert.equal(R.at(items, 1000 + G + 1500), -1, "방송이 끝난 뒤는 쉼이 아님");
  assert.equal(R.gapAfter(items, 0), G);
  assert.equal(R.gapAfter(items, 1), 0);
  assert.equal(R.gapAfter([[0, "a", 1000], [1000, "b", 1000]], 0), 0, "쉼 없이 짠 예전 편성");
});

test("F-23.13 정시 알림: 정각을 넘긴 첫 곡 뒤 2초에 그때 시각(분까지)을 알리고 2초 뒤 곡, 59분이면 다음 차례에", () => {
  const R = radioOf(), s = +new Date(2026, 11, 1, 14, 59, 0), d = 240000;
  const C = [{ id: "a", d, a: ["A", "A"] }, { id: "b", d: 180000, a: ["B", "B"] }];
  const items = JSON.parse(JSON.stringify(R.plan((t) => C, [], s, s + 9 * 60000, () => 0, () => [], null, { chime: true })));
  const gap = (I, k) => I[k + 1][0] - (I[k][0] + I[k][2]);
  assert.equal(gap(items, 0), R.CHIME_REST); // 2시 59분~3시 3분 곡 뒤: 곡 -2초- 시각 -2초- 곡 (끝자리 4 = 시각)
  assert.equal(R.CHIME_REST - 4, R.PAD + R.CHIME + R.PAD);
  assert.ok(R.speakMs("지금 시각 오전 7시 30분 지나고 있습니다") <= R.CHIME, "가장 긴 시각 문장도 시각 자리 안에");
  assert.equal(gap(items, 1), R.GAP); // 이미 알렸다
  const q = R.cues(items, 0, () => null);
  assert.deepEqual([...q.now], [R.hourText(15, 3, items[0][0] + d)]); assert.match(q.now[0], /^지금 시각 오후 3시 3분(입니다| 지나고 있습니다)$/); // 알리는 때가 3시 3분
  assert.equal(q.nowAt, items[0][0] + d + R.PAD);
  assert.equal(R.cues(items, 1, () => null).now.length, 0);
  // 끈 채널은 쉼만, 읽을 것 없음
  const off = JSON.parse(JSON.stringify(R.plan((t) => C, [], s, s + 9 * 60000, () => 0, () => [], null, {})));
  assert.equal(gap(off, 0), R.GAP);
  assert.equal(R.cues(off, 0, () => null).now.length, 0);
  // 2시 59분 50초에 끝난 곡: 알림 자리가 59분 → 이번엔 없고, 다음 곡 뒤(3시 2분 55초)에 「3시 2분」
  const e = +new Date(2026, 11, 1, 14, 56, 50), C2 = [{ id: "a", d: 180000, a: ["A", "A"] }, { id: "b", d: 180000, a: ["B", "B"] }];
  const late = JSON.parse(JSON.stringify(R.plan((t) => C2, [], e, e + 7 * 60000, () => 0, () => [], null, { chime: true })));
  assert.equal(gap(late, 0), R.GAP);
  assert.equal(R.cues(late, 0, () => null).now.length, 0);
  assert.equal(gap(late, 1), R.CHIME_REST);
  assert.match(R.cues(late, 1, () => null).now[0], /^지금 시각 오후 3시 2분/);
  // 알리는 때가 00분이면 분 없이, 자정·정오
  const z = +new Date(2026, 11, 1, 23, 56, 58), g = [[z, "a", 180000], [z + 180000 + R.CHIME_REST, "b", 180000]];
  assert.deepEqual([...R.cues(g, 0, () => null).now], ["지금 시각 밤 12시입니다"]); // 23시 59분 58초 끝 → 0시 0분 0초에 알림
  // 두 문장을 앞 곡이 끝난 시각으로 번갈아, 때를 부르는 말은 새벽·오전·오후·저녁·밤 (0시는 밤 12시, 12시는 낮 12시)
  assert.equal(R.hourText(7, 30, 4000), "지금 시각 오전 7시 30분 지나고 있습니다");
  assert.equal(R.hourText(18, 10, 0), "지금 시각 저녁 6시 10분입니다");
  assert.equal(R.hourText(3, 5, 0), "지금 시각 새벽 3시 5분입니다");
  assert.equal(R.hourText(15, 0, 4000), "지금 시각 오후 3시입니다"); // 정각은 늘 「…입니다」
  assert.equal(R.hourText(22, 1, 0), "지금 시각 밤 10시 1분입니다");
  assert.equal(R.hourText(0, 4, 0), "지금 시각 밤 12시 4분입니다");
  assert.equal(R.hourText(12, 0, 0), "지금 시각 낮 12시입니다");
  // 예전 규칙으로 짠 쉼(끝자리 표시 없음)은 지금 규칙의 쉼이 아니다 → 다시 짠다
  assert.equal(R.partsOf(7500), null); assert.equal(R.partsOf(12000), null);
  assert.equal(R.partsOf(7502), null, "시각 자리를 늘리기 전의 시각 쉼"); assert.equal(R.partsOf(2000 + 3500 + 1000 + 5000 + 2000 + 3), null, "늘리기 전의 둘 다 쉼");
});

test("F-23.12 끝 시각까지 15초가 안 남으면 다음 곡을 시작하지 않는다 (끝 시각 전에 시작한 곡은 끝까지)", () => {
  const R = radioOf(), hrs = { from: 18, to: 22 }, on = R.onAirFrom(hrs), show = (t) => new Date(t).toTimeString().slice(0, 8);
  const run = (endAt) => { // 첫 곡이 endAt에 끝나게
    const s = +new Date(2026, 11, 2, 21, 50, 0), C = [{ id: "a", d: endAt - s, a: ["A", "A"] }, { id: "b", d: 240000, a: ["B", "B"] }];
    return R.plan((t) => C, [], s, s + 3600e3, () => 0, () => [], on, {}).map(([t, id, d]) => id + " " + show(t) + "~" + show(t + d));
  };
  // 21:59:40에 끝남 → 2초 쉬고 21:59:42 시작 (18초 남음) → 끝까지 22:03:42
  assert.deepEqual([...run(+new Date(2026, 11, 2, 21, 59, 40)).slice(0, 2)], ["a 21:50:00~21:59:40", "b 21:59:42~22:03:42"]);
  // 21:59:44에 끝남 → 21:59:46 시작이면 14초 남음 → 넣지 않는다 (다음 곡은 다음 날 18시, 짜는 범위 밖)
  const late = run(+new Date(2026, 11, 2, 21, 59, 44));
  assert.deepEqual([...late], ["a 21:50:00~21:59:44"]);
  assert.equal(R.TAIL, 15000);
});

test("F-23.14 가수 이름·제목의 괄호와 그 안은 읽지 않는다", () => {
  const R = radioOf();
  const s = R.introText(2000, { title: "스물셋 (Live) [Remastered]", artist: "아이유 (IU)" });
  assert.equal(s.includes("(") || s.includes("[") || s.includes("IU") || s.includes("Live"), false, s);
  assert.equal(s, "아이유의|스물셋 띄워드립니다");
  assert.equal(R.introText(1000, { title: "널 〈Acoustic〉", artist: "이소라《Sora》" }), "지금 바로 만나보실 노래,|이소라가 부릅니다.|널");
  assert.equal(R.speakTitle("(괄호만)"), "(괄호만)"); // 다 빼면 비는 이름은 그대로
});

test("F-23.14 곡 소개: 곡 -2초- 소개(읽는 시간만큼) -2초- 곡, 둘 다 켜면 곡 -2초- 시각 -1초- 소개 -2초- 곡", () => {
  const R = radioOf(), s = +new Date(2026, 11, 1, 14, 0, 0);
  const C = [{ id: "a", d: 180000, a: ["A", "A"] }, { id: "b", d: 200000, a: ["B", "B"] }];
  const info = (id) => (id === "b" ? { title: "숙녀에게", artist: "변진섭" } : { title: "곡", artist: "" });
  const sayOf = (id, at) => R.introText(at, info(id));
  const items = JSON.parse(JSON.stringify(R.plan((t) => C, [], s, s + 5 * 60000, () => 0, () => [], null, { intro: true }, sayOf)));
  const end = items[0][0] + items[0][2], text = R.introText(end, info("b"));
  // 소개 자리는 그 문장을 읽는 시간만큼: 고정 8초가 아니다
  const ms = R.speakMs(text);
  assert.ok(ms < 8000 && ms >= R.INTRO_MIN, String(ms));
  assert.equal(items[1][0] - end, Math.ceil((R.PAD + ms + R.PAD) / 10) * 10 + 1); // 끝자리 1 = 소개
  const q = R.cues(items, 0, info);
  assert.deepEqual([...q.intro], [text]); assert.match(q.intro[0], /변진섭/); assert.match(q.intro[0], /숙녀에게/);
  assert.equal(q.introAt, end + R.PAD);
  assert.equal(q.now.length, 0); // 정각이 없다
  // 긴 문장은 자리도 길다, 아주 길면 INTRO_MAX까지
  assert.ok(R.speakMs("이번에 들으실 곡은|아주 긴 이름의 아티스트의|아주아주 긴 제목의 노래입니다") > ms);
  assert.equal(R.speakMs("가".repeat(200)), R.INTRO_MAX);
  assert.equal(R.introText(0, { title: "곡", artist: "" }), "이어서 들으실 곡은|곡입니다"); // 아티스트를 모르면 제목만
  // 네 문장을 앞 곡 끝 시각(초)으로 돌아가며, 「|」 자리에서 잠깐 쉼
  assert.deepEqual([0, 1000, 2000, 3000].map((t) => R.introText(t, { title: "널", artist: "이소라" })),
    ["이어서 들으실 곡은|이소라의|널입니다", "지금 바로 만나보실 노래,|이소라가 부릅니다.|널", "이소라의|널 띄워드립니다", "이소라의|널"]);
  assert.equal(R.introText(1000, { title: "거리에서", artist: "성시경" }), "지금 바로 만나보실 노래,|성시경이 부릅니다.|거리에서");
  // 이·가: 한글 받침, 숫자·영문은 읽는 소리 어림
  assert.deepEqual(["아이유", "성시경", "Queen", "Coldplay", "BTS", "AKMU", "2NE1", "Eminem", "Ed Sheeran"].map((n) => R.josaIga(n)), ["가", "이", "이", "가", "가", "가", "이", "이", "이"]);
  // 제목의 괄호 안은 읽지 않는다
  assert.equal(R.speakTitle("봄날 (Spring Day) [Live]"), "봄날");
  assert.equal(R.speakTitle("사랑（Remix）다시"), "사랑 다시");
  assert.equal(R.speakTitle("(Intro)"), "(Intro)"); // 다 빼면 비는 제목은 그대로
  // 둘 다 켬 + 정각: 곡 -2초- 시각 -1초- 소개 -2초- 곡 (끝자리 5)
  const s2 = +new Date(2026, 11, 1, 14, 58, 0);
  const both = JSON.parse(JSON.stringify(R.plan((t) => C, [], s2, s2 + 5 * 60000, () => 0, () => [], null, { chime: true, intro: true }, sayOf)));
  const e2 = both[0][0] + both[0][2], qb = R.cues(both, 0, info), ms2 = R.speakMs(R.introText(e2, info("b")));
  assert.equal(both[1][0] - e2, Math.ceil((R.PAD + R.CHIME + R.MID + ms2 + R.PAD) / 10) * 10 + 5);
  assert.equal(qb.nowAt, e2 + R.PAD); assert.equal(qb.introAt, e2 + R.PAD + R.CHIME + R.MID);
  assert.equal(qb.now.length, 1); assert.equal(qb.intro.length, 1);
  assert.equal(R.at(both, both[1][0] - 1), 0); // 늘어난 쉼 동안도 앞 곡 자리
  // 이미 짠 편성 뒤에 이어 짤 때도 마지막 곡 뒤에 소개 자리를 둔다
  const more = JSON.parse(JSON.stringify(R.plan((t) => C, items.slice(0, 1), end, end + 5 * 60000, () => 0.99, () => [], null, { intro: true }, sayOf)));
  assert.equal(more[0][0], items[1][0]);
});

test("F-23.20 라디오 곡 앞뒤 페이드 없음: 곡 안은 원래 음량, 곡 뒤 쉼은 0", () => {
  const R = radioOf(), d = 200000;
  assert.equal(R.fadeGain(0, d), 1);
  assert.equal(R.fadeGain(5000, d), 1);
  assert.equal(R.fadeGain(100000, d), 1);
  assert.equal(R.fadeGain(d - 1000, d), 1);
  assert.equal(R.fadeGain(d, d), 0);
  assert.equal(R.fadeGain(d + 1000, d), 0); // 곡 뒤 쉼
  assert.equal(R.fadeGain(1000, 0), 1); // 길이를 모르면 그대로
});

test("F-23.6 시간대 탭은 방송 시간에 걸치는 시간대만 (18시~2시면 저녁·밤·새벽, 24시간이면 모두)", () => {
  const R = radioOf();
  assert.deepEqual([...R.partsOnAir({ from: 18, to: 2 })], ["dawn", "evening", "night"]);
  assert.deepEqual([...R.partsOnAir({ from: 9, to: 12 })], ["forenoon"]);
  assert.deepEqual([...R.partsOnAir({ from: 8, to: 10 })], ["morning", "forenoon"]);
  assert.equal(R.partsOnAir(null).length, 6);
  assert.equal(R.partsOnAir({ from: 5, to: 5 }).length, 6);
});

test("F-23.21 시간대로 방송 시간: 고른 시간대(떨어져도)에만 방송, 다음 시작 시각, 탭·목록 글자", () => {
  const R = radioOf();
  const at = (d, h, m) => new Date(2026, 11, d, h, m, 0, 0).getTime();
  const H = { parts: ["morning", "night"] }; // 아침 6–9시, 밤 21–24시
  const on = R.onAirFrom(H);
  assert.equal(on(at(31, 7, 30)), at(31, 7, 30)); // 아침 방송 중
  assert.equal(on(at(31, 10, 0)), at(31, 21, 0)); // 오전 → 그날 21시
  assert.equal(on(at(31, 23, 59)), at(31, 23, 59)); // 밤 끝자락
  assert.equal(on(at(31, 2, 0)), at(31, 6, 0)); // 새벽 → 6시
  assert.deepEqual([...R.partsOnAir(H)], ["morning", "night"]);
  assert.equal(R.hoursText(H), "06:00 ~ 09:00 · 21:00 ~ 24:00"); // 시간대로 정해도 시각으로
  assert.equal(R.hoursText({ parts: ["night", "dawn"] }), "21:00 ~ 06:00"); // 자정을 넘어 붙은 시간대는 한 덩어리
  assert.equal(R.hoursText({ parts: ["dawn", "forenoon", "day"] }), "00:00 ~ 06:00 · 09:00 ~ 17:00");
  assert.equal(R.hoursText({ parts: ["dawn", "morning", "forenoon", "day", "evening", "night"] }), "00:00 ~ 24:00"); // 모두 고르면 24시간
  assert.equal(R.hoursText({ from: 18, to: 2 }), "18:00 ~ 02:00");
  assert.equal(R.airHours({ parts: [] }), null);
});

test("F-23.5 소수 채널 번호: 소수 첫째 자리까지, 비우면 가장 큰 번호의 정수 부분 다음", () => {
  const R = radioOf();
  eq(R.parseNo("89.1"), 89.1); eq(R.parseNo("7"), 7); eq(R.parseNo("0.1"), 0.1); eq(R.parseNo("999.9"), 999.9);
  assert.ok([R.parseNo("1.25"), R.parseNo("0"), R.parseNo("1000"), R.parseNo("-1"), R.parseNo("a"), R.parseNo(".5")].every(Number.isNaN));
  const L = JSON.parse(JSON.stringify(R.numbered({ a: { name: "가", no: 7.5, at: 1 }, b: { name: "나", no: 7, at: 2 }, c: { name: "다", at: 3 }, d: { name: "라", no: 10.1, at: 4 } })));
  eq(L.map((c) => [c.id, c.no]), [["b", 7], ["a", 7.5], ["d", 10.1], ["c", 11]]);
});

test("F-05.5 아티스트·키워드 여러 개: 그중 하나라도 맞는 곡, 예전 하나짜리 조건도 그대로", () => {
  const w = load();
  const tracks = [
    { id: "a", n: 1, title: "여름밤", artist: "윤슬", album: "기억" },
    { id: "b", n: 2, title: "Blue", artist: "LUMEN", album: "Night" },
    { id: "c", n: 3, title: "편지", artist: "새벽세시, 윤슬", album: "여름의 끝" },
    { id: "d", n: 4, title: "바다", artist: "누구", album: "" },
  ];
  const M = w.TapeModel(lib({ tracks }), w.U);
  const hit = (r) => tracks.filter(M.ruleMatch(r)).map((t) => t.id);
  eq(hit({ artists: ["lumen", "누구"] }), ["b", "d"]);
  eq(hit({ artists: ["윤슬"] }), ["a", "c"]);
  eq(hit({ artist: "누구" }), ["d"]); // 예전 글자 조건
  eq(hit({ keywords: ["blue", "ㅂㄷ"] }), ["b", "d"]); // 글자와 초성 섞어서
  eq(hit({ keywords: ["여름"], artists: ["새벽"] }), ["c"]); // 칸끼리는 모두 만족
  assert.equal(M.ruleHasCond({ artists: ["x"] }), true);
  assert.equal(M.ruleHasCond({ keywords: [] }), false);
  eq(M.ruleSummary({ keywords: ["밤", "비"], artists: ["윤슬", "LUMEN"] }, true), ["키워드 「밤·비」", "아티스트 「윤슬·LUMEN」"]);
});

test("F-23.22 방송 없을 때 잡음: 기본은 지지직 끊김, 끔과 세 가지만, 모르는 값은 기본으로", () => {
  const R = radioOf();
  assert.equal(R.noiseOf(null), "c");
  assert.equal(R.noiseOf(undefined), "c");
  assert.equal(R.noiseOf("off"), "off");
  assert.equal(R.noiseOf("a"), "a");
  assert.equal(R.noiseOf("b"), "b");
  assert.equal(R.noiseOf("zz"), "c");
  assert.equal(R.NOISE_VOL, 0.4);
  assert.equal(R.noiseUrl("c"), "sfx/radio-noise-c.wav");
  assert.equal(R.NOISES.map((n) => n[0]).join(","), "c,a,b");
});

test("F-23.4 방송 시간 순 정렬의 열쇠: 하루 종일이 먼저, 그다음 방송이 시작하는 시", () => {
  const R = radioOf();
  assert.equal(R.startHour(null), -1);
  assert.equal(R.startHour({ from: 18, to: 22 }), 18);
  assert.equal(R.startHour({ from: 21, to: 2 }), 21); // 자정을 넘는 방송
  assert.equal(R.startHour({ parts: ["dawn", "night"] }), 21); // 밤(21~23)과 새벽(0~5)이 이어져 21시에 시작
  assert.equal(R.startHour({ from: 9, to: 9 }), -1); // 잘못 적힌 것은 하루 종일로
});

// ───── 라디오 신청곡 (F-25) ─────
test("F-25.5 F-25.7 신청한 때로 방송 날을 정한다: 23시 전이면 다음 날, 23시부터는 모레. 발표는 방송 전날 23시", () => {
  const R = radioOf();
  assert.equal(R.reqDay(+new Date(2026, 11, 4, 15, 0)), "2026-12-05");
  assert.equal(R.reqDay(+new Date(2026, 11, 4, 22, 59)), "2026-12-05");
  assert.equal(R.reqDay(+new Date(2026, 11, 4, 23, 30)), "2026-12-06");
  assert.equal(R.reqDay(+new Date(2026, 11, 31, 10, 0)), "2027-01-01"); // 해 넘김
  assert.equal(R.announceAt("2026-12-05"), +new Date(2026, 11, 4, 23, 0));
  assert.equal(R.dayStart("2026-12-05"), +new Date(2026, 11, 5));
  assert.equal(R.dayStart("2026-12-05", 1), +new Date(2026, 11, 6));
});

// 하루치 편성 흉내: 3분 곡을 2초 쉼으로 잇는다 (첫 곡은 방송 시작이라 앞 쉼이 없다)
const reqDayItems = (from, n, ids) => { const out = []; let t = from; for (let k = 0; k < n; k++) { out.push([t, ids ? ids[k % ids.length] : "s" + k, 180000]); t += 180000 + 2000; } return out; };

test("F-25.8 신청곡이 이미 그날 편성에 있으면 새로 넣지 않고 그 자리를 쓴다", () => {
  const R = radioOf(), d0 = +new Date(2026, 11, 5), I = reqDayItems(d0, 30);
  const C = () => I.map((x) => ({ id: x[1], d: x[2], a: [] }));
  eq(R.placeReq(I, "s12", C, d0, d0 + DAY, () => 0.1), { k: 12, keep: true });
  // 그날 밖(전날)에 있는 것은 셈하지 않는다
  const J = [[d0 - 600000, "x", 180000]].concat(I);
  const p = JSON.parse(JSON.stringify(R.placeReq(J, "x", () => [{ id: "x", d: 1, a: [] }], d0, d0 + DAY, () => 0)));
  assert.ok(!p.keep && p.k > 1);
});

test("F-25.9 채널 조건에 맞지 않는 곡은 편성하지 않고 사유를 남긴다", () => {
  const R = radioOf(), d0 = +new Date(2026, 11, 5), I = reqDayItems(d0, 30);
  eq(R.placeReq(I, "new", () => [{ id: "s1", d: 1, a: [] }], d0, d0 + DAY, () => 0.5), { reason: "cond" });
  assert.equal(R.REQ_REASON.cond, "채널 성격과 맞지 않는 곡이에요");
  eq(R.placeReq([], "new", () => [{ id: "new", d: 1, a: [] }], d0, d0 + DAY, () => 0.5), { reason: "late" }); // 그날 편성할 자리가 없다
});

test("F-25.5 신청곡 자리는 그날 방송 안, 조건에 맞는 시각의 곡 중 무작위 (방송 첫 곡 자리는 안내 자리가 없어 빼고)", () => {
  const R = radioOf(), d0 = +new Date(2026, 11, 5), I = reqDayItems(d0, 30);
  const C = () => [{ id: "new", d: 1, a: [] }];
  const seen = new Set();
  for (let i = 0; i < 30; i++) { const p = R.placeReq(I, "new", C, d0, d0 + DAY, () => i / 30); assert.ok(p.k >= 1 && p.k < 30 && !p.keep); seen.add(p.k); }
  assert.ok(!seen.has(0));
  assert.ok(seen.size > 20);
  // 조건이 시각마다 다르면(시간대별 조건) 맞는 시각만
  const half = I[15][0], Ch = (t) => (t >= half ? [{ id: "new", d: 1, a: [] }] : []);
  for (let i = 0; i < 10; i++) assert.ok(R.placeReq(I, "new", Ch, d0, d0 + DAY, () => i / 10).k >= 15);
});

test("F-25.10 신청곡 안내: 「청취자 분께서 신청하신 곡입니다.」 → 사연 → 「가수의 ‧ 곡」 또는 「가수가 부릅니다. ‧ 곡」", () => {
  const R = radioOf(), x = { title: "스물셋 (Live)", artist: "아이유 (IU)" };
  assert.equal(R.reqText(2000, x, "오늘 생일이에요"), "청취자 분께서 신청하신 곡입니다.|오늘 생일이에요|아이유의|스물셋");
  assert.equal(R.reqText(1000, x, "오늘 생일이에요"), "청취자 분께서 신청하신 곡입니다.|오늘 생일이에요|아이유가 부릅니다.|스물셋");
  assert.equal(R.reqText(2000, x, ""), "청취자 분께서 신청하신 곡입니다.|아이유의|스물셋"); // 사연 없음
  assert.equal(R.reqText(2000, { title: "널", artist: "" }, "a|b"), "청취자 분께서 신청하신 곡입니다.|a b|널"); // 사연의 「|」는 쉼 표시와 겹치지 않게
});

test("F-25.10 신청곡 안내 쉼: 곡 소개를 꺼 둔 채널이어도 안내 자리가 있고, 사연이 길어도 쉼으로 읽힌다", () => {
  const R = radioOf(), t0 = +new Date(2026, 11, 5, 10, 10), d = 180000;
  const say = R.reqText(t0 + d, { title: "스물셋", artist: "아이유" }, "가".repeat(100));
  const rp = R.restParts(t0, d, { intro: false, chime: false }, t0, say, true);
  assert.equal(rp.rest % 10, 7);
  assert.ok(rp.rest > R.REST_MAX); // 곡 소개 쉼보다 길다
  const P = R.partsOf(rp.rest);
  assert.ok(P && P.req && P.introAt === R.PAD && !P.chimeAt);
  const items = [[t0, "a", d], [t0 + d + rp.rest, "b", d, "가".repeat(100)]];
  assert.equal(R.gapAfter(items, 0), rp.rest);
  const q = R.cues(items, 0, () => ({ title: "스물셋", artist: "아이유" }));
  assert.equal(q.intro.length, 1);
  assert.ok(q.intro[0].startsWith("청취자 분께서 신청하신 곡입니다.|" + "가".repeat(100)));
  assert.equal(R.at(items, t0 + d + rp.rest - 1), 0); // 긴 쉼 동안도 앞 곡 자리
  // 시각 알림과 함께면 끝자리 9. 예전 규칙의 표시(2·3)는 신청곡으로 읽지 않는다
  assert.equal(R.partsOf(2000 + 20000 + 2000 + 3), null);
  const rc = R.restParts(+new Date(2026, 11, 5, 10, 57), d, { chime: true }, +new Date(2026, 11, 5, 10, 57), say, true);
  assert.equal(rc.rest % 10, 9);
  assert.ok(R.partsOf(rc.rest).chimeAt === R.PAD);
});

// 조건 줄 쌓기 (F-23.23): 곡마다 장르·테이프·시대를 가짜 판단으로 두고, 줄 계산 순서만 본다
const rowsLib = () => {
  const T = [
    { id: "j90", g: "재즈", tape: false, dec: 1990 }, { id: "j00", g: "재즈", tape: false, dec: 2000 },
    { id: "t90", g: "팝", tape: true, dec: 1990 }, { id: "t00", g: "팝", tape: true, dec: 2000 },
    { id: "i90", g: "연주곡", tape: true, dec: 1990 }, { id: "x90", g: "팝", tape: false, dec: 1990 },
  ];
  const pred = (row) => row.type === "genres" ? (t) => row.v.includes(t.g) : row.type === "tapes" ? (t) => t.tape : row.type === "decades" ? (t) => row.v.includes(t.dec) : null;
  const name = (row) => row.type === "genres" ? row.v.join("·") : row.type === "tapes" ? "출근길" : row.type === "decades" ? row.v.map((d) => d + "년대").join("·") : null;
  return { T, pred, name };
};
const JAZZ = { type: "genres", v: ["재즈"] }, TAPE = { type: "tapes", v: ["p1"] }, D90 = { type: "decades", v: [1990] }, NOINST = { type: "genres", v: ["연주곡"], not: true };

test("F-23.23 조건 줄은 위에서부터 차례로: 재즈 / 또는 출근길 / 그리고 1990년대 = (재즈+출근길) 중 1990년대", () => {
  const R = radioOf(), { T, pred, name } = rowsLib();
  const hit = (rows) => T.filter(R.combine(rows, pred)).map((t) => t.id);
  eq(hit([JAZZ, { ...TAPE, join: "or" }, { ...D90, join: "and" }]), ["j90", "t90", "i90"]);
  assert.equal(R.rowsText([JAZZ, { ...TAPE, join: "or" }, { ...D90, join: "and" }], name), "재즈 또는 출근길 중 1990년대 곡");
  // 순서를 바꾸면 뜻도: 재즈 / 그리고 1990년대 / 또는 출근길 = 1990년대 재즈 + 출근길 전부
  eq(hit([JAZZ, { ...D90, join: "and" }, { ...TAPE, join: "or" }]), ["j90", "t90", "t00", "i90"]);
  assert.equal(R.rowsText([JAZZ, { ...D90, join: "and" }, { ...TAPE, join: "or" }], name), "재즈 중 1990년대 곡, 또는 출근길 곡");
});

test("F-23.23 「아니다」 줄은 어디에 있든 마지막에 뺀다 (또는 뒤에 있어도 아닌 곡 전부를 끌어들이지 않음), 값 없는 줄은 없는 셈", () => {
  const R = radioOf(), { T, pred, name } = rowsLib();
  const hit = (rows) => T.filter(R.combine(rows, pred)).map((t) => t.id);
  const want = ["j90", "j00", "t90", "t00"]; // 재즈 곡과 출근길 곡 중 연주곡이 아닌 곡
  eq(hit([JAZZ, { ...TAPE, join: "or" }, { ...NOINST, join: "and" }]), want);
  eq(hit([{ ...NOINST, join: "or" }, JAZZ, { ...TAPE, join: "or" }]), want); // 맨 위에 있어도, 잇는 말이 또는이어도
  assert.equal(R.rowsText([JAZZ, { ...TAPE, join: "or" }, NOINST], name), "재즈 또는 출근길 곡, 연주곡은 빼고");
  eq(hit([{ type: "genres", v: [] }, { type: "decades", v: [1990], join: "and" }]), ["j90", "t90", "i90", "x90"]); // 값을 안 고른 줄은 따지지 않음
  eq(hit([]), T.map((t) => t.id)); // 줄이 없으면 모든 곡
  assert.equal(R.rowsText([], name), "모든 곡");
});

test("F-23.23 예전 꼴 조건은 같은 곡이 나오는 줄로 읽는다 (종류마다 또는, 제외 장르·연주곡 제외는 아니다), 저장된 값은 그대로", () => {
  const R = radioOf();
  const old = { tapes: ["p1"], genres: ["재즈"], decades: [1990], keyword: "밤", lang: "ko", fav: true, yearFrom: 1990, addedDays: 30, exGenres: ["록"], noInst: true };
  const before = JSON.stringify(old);
  const rows = JSON.parse(JSON.stringify(R.rowsOf(old)));
  eq(rows.map((r) => [r.type, r.join, !!r.not]), [["tapes", "or", false], ["genres", "or", false], ["decades", "or", false], ["keywords", "or", false], ["lang", "or", false], ["fav", "or", false], ["years", "or", false], ["added", "or", false], ["genres", "and", true]]);
  eq(rows[8].v, ["록", "연주곡"]);
  eq(rows[6].v, { from: 1990, to: null });
  assert.equal(JSON.stringify(old), before); // 읽기만 하고 고치지 않는다 (planKey가 그대로라 편성이 다시 짜이지 않음)
  const nw = { rows: [{ type: "fav" }] };
  assert.equal(R.rowsOf(nw), nw.rows); // 새 꼴은 그대로
  // 예전 꼴의 계산이 예전 규칙(종류끼리 하나라도, 제외는 마지막)과 같다
  const { T, pred } = rowsLib();
  const oldRule = { tapes: ["p1"], genres: ["재즈"], noInst: true };
  eq(T.filter(R.combine(R.rowsOf(oldRule), pred)).map((t) => t.id), ["j90", "j00", "t90", "t00"]);
});
