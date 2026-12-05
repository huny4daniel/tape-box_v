// 페이지: 홈, 곡 목록, 테이프·상자·앨범 그림, 아끼는 곡·연대, 앨범·아티스트, 곡 상세, 재생목록, 검색, 라이브러리(폰)
"use strict";

// ───────── 페이지: 홈 ─────────
// 홈의 '아직 만나지 못한 곡' 섹션: 지금은 숨김. 다시 보이려면 true로
const SHOW_UNHEARD = false;
pages.home = () => {
  const T = L.tracks;
  if (!T.length) return `<div class="page"><div class="empty"><b>아직 소장한 곡이 없어요</b>폰에 mp3를 넣고 설정에서 라이브러리를 다시 읽어 주세요.</div></div>`;

  // 최근 들은 테이프: 이 기기에서 들은 내 테이프와 시스템 테이프(앨범·가수·시대·장르·곡 목록·상자), 최근에 들은 순
  const tapes = recentTapes(ROW_MAX);

  const recent = T.filter((t) => t.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed || b.n - a.n).slice(0, 14); // 곡 목록 「최근 들은 순」과 같은 순서
  const fresh = T.slice().sort((a, b) => b.n - a.n).slice(0, 14);
  const rnd = U.seeded(U.dayKey());
  const longAgo = U.pick(T.filter((t) => t.plays >= 3 && t.lastPlayed && U.daysAgo(t.lastPlayed) > 90), 14, rnd);
  const unheard = T.filter((t) => !t.plays);
  // 가장 많이 들은 곡: 최근 90일 (F-02.5). 재생 칸에 그 90일 횟수가 보이게 곡을 감싸 plays만 바꾼다
  // 폰 앱이 아직 90일 기록을 주지 않으면(예전 버전) 누적으로
  const rp = L.recentPlays || Object.fromEntries(T.filter((t) => t.plays).map((t) => [t.id, t.plays]));
  const top = T.filter((t) => rp[t.id] > 0).sort((a, b) => rp[b.id] - rp[a.id] || (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 10).map((t) => Object.assign(Object.create(t), { plays: rp[t.id] }));
  const topArtists = listedArtists().map((r) => [r, artistRecent(r)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || b[0].tracks.length - a[0].tracks.length).slice(0, 14);

  // 발매 연대
  const dec = {}; T.forEach((t) => { if (t.year > 1900) { const d = Math.floor(t.year / 10) * 10; (dec[d] = dec[d] || []).push(t); } });
  const decades = Object.keys(dec).map(Number).sort((a, b) => b - a);
  const langs = langCollections().filter((x) => x.tracks.length >= LANG_MIN);
  const part = Daypart.now(), partT = partTracks(part); // 지금 시간대에 자주 듣는 곡 (추천 컬렉션 맨 앞)
  const picks = (partT.length >= LANG_MIN ? [{ href: "#/time/" + part, tracks: partT, name: Daypart.INFO[part].name, seed: "time-" + part }] : [])
    .concat(langs.map((x) => ({ href: "#/lang/" + x.key, tracks: x.tracks, name: x.name, seed: x.key })));

  return `<div class="page">
    ${homeNowHtml()}
    ${tapes.length ? section("최근 들은 테이프", null, `<div class="tape-row" data-hscroll>${tapes.map(recentTapeItem).join("")}</div>`, "#/recent-tapes") : ""}

    ${recent.length ? section("최근 들은 곡", null, `<div class="shelf scroll" data-hscroll>${recent.map((t) => trackCard(t, U.ago(t.lastPlayed) + " · " + t.artist)).join("")}</div>`, "#/collection/sort-recent") : ""}
    ${section("새로 들인 곡", "가장 최근에 컬렉션에 들어온 노래들", `<div class="shelf scroll" data-hscroll>${fresh.map((t) => trackCard(t)).join("")}</div>`, "#/fresh")}
    ${longAgo.length ? section("오랜만이에요", "한때 자주 들었지만 한동안 못 만난 곡", `<div class="shelf scroll" data-hscroll>${longAgo.map((t) => trackCard(t, "마지막 " + U.ago(t.lastPlayed))).join("")}</div>`) : ""}
    ${SHOW_UNHEARD && unheard.length ? section("아직 만나지 못한 곡", `소장했지만 한 번도 듣지 않은 곡이 ${U.num(unheard.length)}곡 있어요`, `<div class="shelf scroll" data-hscroll>${U.pick(unheard, 14, rnd).map((t) => trackCard(t, t.artist)).join("")}</div>`, "#/collection/unheard") : ""}
    ${top.length ? section("최근 많이 들은 곡", null, trackList("home-top", top, "plays"), "#/collection/sort-hot") : ""}
    ${topArtists.length ? section("최근 많이 들은 아티스트", null, `<div class="shelf scroll artist-row" data-hscroll>${topArtists.map(([r, n]) => artistCard(r, U.num(n) + "번 재생")).join("")}</div>`, "#/artists/sort-recent") : ""}
    ${picks.length ? section("추천 컬렉션", null, `<div class="shelf scroll" data-hscroll>${picks.map((x) => `<a class="card" href="${x.href}">${mosaic(U.pick(x.tracks, 40, U.seeded(U.hash(x.seed))), 300)}<b>${esc(x.name)}</b><span>${U.num(x.tracks.length)}곡</span></a>`).join("")}</div>`) : ""}
    ${decades.length ? section("시대별 컬렉션", null, `<div class="shelf scroll" data-hscroll>${decades.map((d) => `<a class="card" href="#/year/${d}">${mosaic(U.pick(dec[d], 40, U.seeded(d)), 300)}<b>${d}년대</b><span>${U.num(dec[d].length)}곡</span></a>`).join("")}</div>`) : ""}
  </div>`;
};
pages.home.after = () => {};
// 언어별 추천 컬렉션 (한국어 곡·일본어 곡·영어 곡), 곡이 많은 순. LANG_MIN곡보다 적으면 홈에는 안 보인다
const LANG_MIN = 5;
const langTracks = (k) => L.tracks.filter((t) => t.lg === k).sort((a, b) => b.n - a.n);
// 시간대 컬렉션: 그 시간대에 많이 들은 곡 30곡 (js/daypart.js)
const PART_MAX = 30;
const partTracks = (k) => Daypart.tracks(L.tracks, L.hours, k).slice(0, PART_MAX);
const langCollections = () => Lang.CODES.map((k) => Object.assign({ tracks: langTracks(k) }, Lang.INFO[k])).sort((a, b) => b.tracks.length - a.tracks.length);

// ───────── 페이지: 곡 목록 ─────────
const colState = { sort: "new", filter: "all" }; // 폰 DB(Prefs)의 값은 시작할 때 덮어쓴다
// ── 카세트 = 재생목록(믹스테이프). 마스킹 테이프에 재생목록 이름, 아래 띠에 지금(마지막) 곡 ──
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19.5s-7-4.3-8.5-8.8C2.6 7.4 4.6 4.8 7.5 4.8c1.9 0 3.4 1 4.5 2.7 1.1-1.7 2.6-2.7 4.5-2.7 2.9 0 4.9 2.6 4 5.9-1.5 4.5-8.5 8.8-8.5 8.8z"/></svg>';
// 상자 통째 재생: 곡마다 그 곡이 든 테이프를 기억해 두고(tapeOf), 재생 중인 테이프는 지금 곡이 든 테이프로 친다.
// 곡이 다음 테이프로 넘어가면 재생 화면·홈·위젯의 테이프도, '들은 테이프' 기록도 그 테이프로 바뀐다
function boxCtx(b) {
  const tapeOf = {};
  for (const pl of boxTapes(b)) for (const id of pl.items) if (!(id in tapeOf)) tapeOf[id] = pl.id;
  return { type: "box", id: b.id, name: b.name, tapeOf };
}
// 카세트 띠의 곡 번호: 상자 통째 재생이면 그 테이프 안에서 몇 번째인지, 아니면 대기열 순서
const tapeOrder = (t) => { const c = nowCtx(); if (c && c.box) { const i = contextTape().items.indexOf(t.id); if (i >= 0) return i + 1; } return P.index + 1; };
function nowCtx() {
  const c = P && P.context;
  if (c && c.type === "box" && c.tapeOf && P.currentId) {
    const pl = tapeById(c.tapeOf[P.currentId]);
    if (pl) return { type: "playlist", id: pl.id, name: pl.name, box: c.id };
  }
  return c;
}
const isPlayingPl = (pl) => { const c = P && P.current && nowCtx(); return !!(c && c.type === "playlist" && c.id === pl.id); };
// 띠에 적을 곡: 지금 이 테이프를 듣고 있으면 그 곡, 아니면 마지막으로 들은 곡, 그것도 없으면 첫 곡
function bandTrack(pl) {
  if (isPlayingPl(pl) && pl.items.includes(P.currentId)) return P.current;
  let best = null;
  for (const id of pl.items) { const t = L.byId.get(id); if (t && t.lastPlayed && (!best || t.lastPlayed > best.lastPlayed)) best = t; }
  return best || L.byId.get(pl.items.find((id) => L.byId.has(id)));
}
// 재생 화면의 테이프: 지금 듣는 재생목록 (앨범·컬렉션에서 틀었으면 그 이름으로)
// 홈 맨 위: 왼쪽엔 지금 듣는 테이프 이름, 오른쪽엔 그 테이프. 누르면 재생 화면 (아무것도 안 꽂혀 있으면 빈 테이프 → 꽂을 테이프 고르기)
function homeNowHtml() {
  const t = P && P.current;
  if (!t) return `<section class="home-now" id="home-now">
      <div class="home-now-text"><div class="hero-kicker">데크가 비어 있어요</div><h1>테이프를 꽂아 주세요</h1><p>빈 데크를 누르면 꽂을 테이프를 고를 수 있어요</p></div>
      <div class="home-now-tape empty" data-act="home-now" role="button" tabindex="0" title="꽂을 테이프 고르기">${wellHtml()}</div>
    </section>`;
  const rc = P.radio && Radio.channel(P.radio);
  if (rc) return `<section class="home-now" id="home-now">
      <div class="home-now-text"><div class="hero-kicker">지금 듣고 있는 라디오</div><h1 class="${rc.name.length > 18 ? "long" : ""}">${esc(rc.name)}</h1><p class="home-now-genre">${esc(Radio.genreText(rc))}</p></div>
      <div class="home-now-radio" data-act="home-now" role="button" tabindex="0" title="재생 화면 열기">${Radio.plate(rc)}</div>
    </section>`; // 라디오는 테이프가 아니다 (F-23.17)
  const pl = contextTape();
  return `<section class="home-now" id="home-now">
      <div class="home-now-text"><div class="hero-kicker">지금 듣고 있는 테이프</div><h1 class="${pl.name.length > 18 ? "long" : ""}">${esc(pl.name)}</h1><p><b>${esc(t.title)}</b> · ${esc(t.artist)}</p></div>
      <div class="home-now-tape" data-act="home-now" role="button" tabindex="0" title="재생 화면 열기">${cassette(pl, t, { now: true, noHeart: true })}</div>
    </section>`;
}
const refreshHomeNow = () => { const el = $("#home-now"); if (el) el.outerHTML = homeNowHtml(); };
function contextTape() {
  const c = nowCtx() || {};
  if (c.type === "playlist") { const p = tapeById(c.id); if (p) return p; }
  return { id: "ctx", name: c.name || "나의 믹스테이프", items: P.queue };
}
// 테이프 길이: 1:31:20 / 42:05
function fmtTotal(ms) {
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
// 마스킹 테이프 제목 글자 크기: 보통 8cqw에 6.6글자폭(한글 약 9자)까지 들어간다(라벨 안쪽 폭을 재서 정한 값).
// 넘치면 65%까지 줄이고, 그래도 넘치면 줄임표
const MT_FIT = 6.6, MT_MIN = 0.65, MT_MAX_EM = MT_FIT / MT_MIN; // 테이프 제목은 MT_MAX_EM 글자폭(한글 약 14자)까지 적을 수 있다
const mtapeScale = (name) => Math.max(MT_MIN, Math.min(1, MT_FIT / (U.labelEm(name) || 1)));
const mtapeStyle = (name) => { const k = mtapeScale(name); return k < 1 ? ` style="font-size:${(8 * k).toFixed(2)}cqw"` : ""; };
function cassette(pl, t, o) {
  o = o || {};
  const hsh = U.hash(String(pl.id) + pl.name);
  const tilt = ((hsh >> 4) % 7 - 3) * 0.5; // 마스킹 테이프를 손으로 붙인 듯 살짝 비뚤게
  // 대표 배경(테이프 꾸미기): 듣고 있는 중이 아닐 때만. 듣는 중이면 지금 곡의 앨범아트
  const live = !o.decor && (o.now || (t && t.id === P.currentId && isPlayingPl(pl)));
  const cv = live ? null : coverOf(pl);
  const skinT = cv && cv.track ? cv.track : t;
  const url = !(cv && cv.color) && skinT && skinT.albumKey ? API.artUrl(skinT.albumKey, o.big ? 640 : 300) : "";
  const skinStyle = cv && cv.color ? `--ph:${cv.color}` : U.phStyle(skinT ? skinT.albumKey + skinT.album : pl.name);
  const cls = `tape${o.big ? " big" : ""}${o.now ? " now" + (P.playing ? "" : " paused") : ""}${t ? "" : " blank"}`;
  // 띠 앞: 그 곡의 순서(#3). 띠 끝: 재생 화면이면 진행 시간, 진열된 테이프면 재생목록 전체 길이
  const order = o.order || (t ? pl.items.indexOf(t.id) + 1 : 0);
  const total = pl.items.reduce((s, id) => s + ((L.byId.get(id) || {}).duration || 0), 0);
  const time = o.big ? `<span data-time="pos">${U.fmtDur(P.pos)}</span> / <span data-time="dur">${U.fmtDur(P.dur)}</span>` : esc(fmtTotal(total));
  return `<div class="${cls}" ${o.attrs || ""} style="--tilt:${tilt}deg;--h:${hsh % 360}">
    <div class="tape-shell"></div>
    <div class="tape-label">
      <div class="tape-skin" style="${skinStyle}">${url ? `<img loading="lazy" decoding="async" alt="" src="${esc(url)}" onerror="this.remove()">` : ""}</div>
      <div class="mtape${o.editName ? " editing" : ""}">${o.editName
        ? `<input class="mtape-input" name="name" form="pl-form" maxlength="60" value="${esc(pl.name)}" placeholder="테이프 제목" autocomplete="off" spellcheck="false" required>`
        : `<span${mtapeStyle(pl.name)}>${esc(pl.name)}</span>`}</div>
      ${t && !o.noHeart ? `<button class="tape-heart${t.fav ? " on" : ""}" data-act="fav" data-id="${esc(t.id)}" title="${t.fav ? "아끼는 곡에서 빼기" : "이 곡을 아끼는 곡으로"}">${HEART}</button>` : ""}
      <div class="tape-window"><i class="reel l"></i><i class="tape-mag"></i><i class="reel r"></i></div>
      <div class="tape-band">${t ? `<span class="tb-song">${order > 0 ? `<em class="tb-no">#${order}</em>` : ""}<b>${esc(t.title)}</b><small>${esc(t.artist)}</small></span>` : `<span class="tb-song"><b>빈 테이프</b><small>곡을 담아 주세요</small></span>`}<span class="tb-pos">${time}</span></div>
    </div>
    <div class="tape-foot"><i></i><i></i><i></i><i></i></div>
  </div>`;
}
// 테이프 꾸미기로 고른 대표 배경: pl.cover = "t:<곡 id>" (그 곡의 앨범아트) | "c:#rrggbb" (색) | "" (최근 들은 곡 따라)
function coverOf(pl) {
  const v = pl && typeof pl.cover === "string" ? pl.cover : "";
  if (v.startsWith("t:")) { const t = L.byId.get(v.slice(2)); return t && pl.items.includes(t.id) ? { track: t } : null; } // 테이프에서 뺀 곡이면 원래대로
  if (/^c:#[0-9a-f]{6}$/i.test(v)) return { color: v.slice(2) };
  return null;
}
// 테이프를 마지막으로 튼 때 (폰 DB에 두어 폰·PC가 같이 본다)
const tapePlayedMap = () => Prefs.get("tapePlayed", {});
// 기록 열쇠: 내 테이프는 재생목록 id 그대로(예전 기록과 이어진다), 시스템이 묶어 주는 목록은 종류:id
// (선택한 곡·검색 결과·홈의 곡 줄처럼 그때그때 달라지는 목록은 남기지 않는다)
function tapeKey(c) {
  if (!c || !c.id) return null;
  if (c.type === "playlist") return c.id;
  if (c.type === "album" || c.type === "artist" || c.type === "box") return c.type + ":" + c.id;
  if (c.type === "collection" && /^(year-|genre-|lang-|time-|collection$)/.test(c.id)) return c.id;
  return null;
}
// ── 테이프마다 이어 듣기: 멈춘 자리(곡·위치, 섞었으면 섞인 순서)를 폰 DB에 둔다 (폰·PC 공용) ──
// 기록은 멈춘 그날 하루만 쓴다. 자정을 넘겨 듣는 중이면 그대로 이어지고, 멈춘 때의 날짜가 기록의 날짜가 된다.
// 첫 곡 처음에 있으면(끝까지 들어 첫 곡으로 감긴 경우 포함) 기록을 지운다
const RESUME_MIN = 3000;
const resumeMap = () => Prefs.get("tapeResume", {}) || {};
const resumeKey = (c) => { const k = tapeKey(c); return k && k !== "random" ? k : null; }; // 랜덤 테이프는 틀 때마다 곡이 바뀐다
// playList(…, { resume: true })가 부른다: 오늘 멈춘 자리 { q, i, pos, shuffle } 또는 null
function resumeOf(ctx, ids) {
  const k = resumeKey(ctx), r = k && resumeMap()[k];
  if (!r || r.day !== U.dayKey() || !r.id) return null;
  let q = ids, shuffle = false;
  if (Array.isArray(r.q)) { // 섞은 순서 그대로. 그사이 테이프에서 빠진 곡은 빼고 새로 든 곡은 뒤에
    const has = new Set(ids); q = r.q.filter((id) => has.has(id));
    const inQ = new Set(q); q = q.concat(ids.filter((id) => !inQ.has(id)));
    shuffle = true;
  }
  const i = q[r.i] === r.id ? r.i : q.indexOf(r.id); if (i < 0) return null;
  const t = L.byId.get(r.id), pos = Math.max(0, r.pos || 0);
  return { q, i, pos: t && t.duration && pos > t.duration - 2000 ? 0 : pos, shuffle };
}
// 지금 테이프의 자리를 남기고 지난날 기록은 지운다
function saveResume() {
  if (!P) return;
  const today = U.dayKey(), m = resumeMap(), patch = {}, k = resumeKey(P.context);
  for (const kk in m) if (!m[kk] || m[kk].day !== today) patch[kk] = null;
  if (k) {
    const id = P.currentId, pos = Math.round(P.pos || 0);
    // 멈춘 채 날이 바뀐 자리는 오늘 기록으로 옮기지 않는다 (그날 들은 것)
    const stale = !P.playing && m[k] && m[k].day !== today;
    if (!id || stale || (P.index <= 0 && pos < RESUME_MIN)) { if (m[k]) patch[k] = null; }
    else patch[k] = Object.assign({ day: today, id, i: P.index, pos }, P.shuffle ? { q: P.queue.slice() } : {});
  }
  if (Object.keys(patch).length) Prefs.set({ tapeResume: patch });
}
// 멈춰 둔 테이프의 기록이 지난날 것이면 첫 곡 처음으로 감는다 (재생을 누르기 전·가끔)
function rewindIfStale() {
  if (!P || P.playing || P.index < 0) return false;
  const k = resumeKey(P.context), r = k && resumeMap()[k];
  if (!r || r.day === U.dayKey()) return false;
  Prefs.set({ tapeResume: { [k]: null } });
  if (P.index <= 0 && P.pos < RESUME_MIN) return false;
  P.eng.load(P.queue.slice(), 0, 0, false);
  P.emit("queue"); P.emit("state", {});
  return true;
}
const tempPlayed = {}; // 임의 테이프를 들은 때 (메모리에만 — 임의 테이프와 함께 프로그램을 닫으면 사라진다)
function markTapePlayed() {
  if (P.radio) return; // 라디오는 테이프가 아니다 → 최근 들은 테이프에 넣지 않는다 (F-23.7)
  const k = tapeKey(nowCtx()); // 상자 통째 재생이면 상자가 아니라 지금 곡이 든 테이프를 기록
  if (!k) { const id = keepTempTape(); if (id) tempPlayed[id] = Date.now(); } // 선택한 곡·홈 곡 줄·검색 결과 등 → 임의 테이프로
  else {
    Prefs.set({ tapePlayed: { [k]: Date.now() } });
    renderSidebar(); // 사이드바 테이프는 최근에 들은 순
  }
  if (route().name === "home") rerender(); // 홈의 「최근 들은 테이프」도 바로
}
// 기록 열쇠 → 다시 틀 수 있는 테이프 { key, pl(이름·곡), ctx, box? }. 지금 없는 것(지운 재생목록 등)은 null
function sysTape(k) {
  const T = (arr) => arr.map((t) => t.id);
  if (isTempTape(k)) { const x = tempTape(k); return x && { key: k, pl: x, ctx: x.ctx, temp: true }; }
  if (k.startsWith("album:")) { const a = L.albums.get(k.slice(6)); return a && { key: k, pl: { id: a.key, name: a.title, items: T(a.tracks) }, ctx: { type: "album", id: a.key, name: a.title } }; }
  if (k.startsWith("artist:")) { const r = L.artists.get(k.slice(7)); return r && { key: k, pl: { id: r.name, name: r.name, items: T(r.tracks.slice().sort((a, b) => a.n - b.n)) }, ctx: { type: "artist", id: r.name, name: r.name } }; }
  if (k.startsWith("box:")) { const b = allBoxes().find((x) => x.id === k.slice(4)); return b && { key: k, box: b, pl: { id: b.id, name: b.name, items: boxTrackIds(b) }, ctx: boxCtx(b) }; }
  if (k.startsWith("year-")) { const d = parseInt(k.slice(5), 10); const ts = L.tracks.filter((t) => t.year >= d && t.year < d + 10).sort((a, b) => (a.year - b.year) || ko.compare(a.artist, b.artist)); return ts.length && { key: k, pl: { id: k, name: d + "년대", items: T(ts) }, ctx: { type: "collection", id: k, name: d + "년대" } }; }
  if (k.startsWith("genre-")) { const g = k.slice(6); const ts = genreTracks(g); return ts.length && { key: k, pl: { id: k, name: g, items: T(ts) }, ctx: { type: "collection", id: k, name: g } }; }
  if (k.startsWith("lang-")) { const x = Lang.INFO[k.slice(5)]; const ts = x ? langTracks(x.key) : []; return ts.length && { key: k, pl: { id: k, name: x.name, items: T(ts) }, ctx: { type: "collection", id: k, name: x.name } }; }
  if (k.startsWith("time-")) { const x = Daypart.INFO[k.slice(5)]; const ts = x ? partTracks(x.key) : []; return ts.length && { key: k, pl: { id: k, name: x.name, items: T(ts) }, ctx: { type: "collection", id: k, name: x.name } }; }
  if (k === "collection") return { key: k, pl: { id: k, name: "곡 목록", items: T(L.tracks.slice().sort((a, b) => b.n - a.n)) }, ctx: { type: "collection", id: k, name: "곡 목록" } };
  const pl = tapeById(k); return pl && { key: k, pl, ctx: { type: "playlist", id: pl.id, name: pl.name }, mine: true };
}
// 최근 들은 테이프 (내 테이프 + 시스템 테이프), 최근에 들은 순
function recentTapes(max) {
  const m = Object.assign(tapePlayedMap(), tempPlayed), seen = new Set(), out = []; // 왼쪽부터 가장 최근에 들은 순
  for (const k of Object.keys(m).sort((a, b) => m[b] - m[a])) {
    // 상자 기록(예전 방식)은 상자 그림 대신 그 안의 테이프들로
    const keys = k.startsWith("box:") ? (() => { const b = allBoxes().find((x) => x.id === k.slice(4)); return b ? b.items : []; })() : [k];
    for (const kk of keys) {
      if (seen.has(kk)) continue; seen.add(kk);
      const x = sysTape(kk); if (x && x.pl.items.length) out.push(x);
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}
const playingKey = () => { if (!P || !P.current) return null; const k = tapeKey(nowCtx()); if (k) return k; const c = P.context; const x = c && tempTapes.find((t) => t.ctxKey === JSON.stringify([c.type, c.id || "", c.name || ""])); return x ? x.id : null; };
function recentTapeItem(x) {
  if (x.mine) return tapeItem(x.pl);
  const now = playingKey() === x.key;
  if (x.box) return tbox(x.box, { attrs: `data-sys="${esc(x.key)}" role="button" tabindex="0" title="「${esc(x.box.name)}」 상자 재생"` });
  return cassette(x.pl, bandTrack(x.pl), { now, noHeart: true, attrs: `data-sys="${esc(x.key)}" title="「${esc(x.pl.name)}」 재생"` });
}
function playSysTape(k) {
  if (playingKey() === k) { if (!P.playing) P.play(); openFull(); return; }
  reshuffleTape(k); // 랜덤 테이프는 새로 틀 때마다 새 30곡
  const x = sysTape(k); if (!x) return;
  P.playList(x.pl.items.filter((id) => L.byId.has(id)), 0, x.ctx, { resume: true });
}
const tapeItem = (pl) => cassette(pl, bandTrack(pl), { now: isPlayingPl(pl), attrs: `data-pl="${esc(pl.id)}" data-plid="${esc(pl.id)}"` });

// ── 상자 = 테이프를 담아 두는 종이 상자. 테이프 하나는 상자 하나에만 들어간다 ──
const boxHref = (b) => "#/box/" + encodeURIComponent(b.id);
// 상자 안 테이프를 차례로 이어 붙인 곡 목록
const boxTrackIds = (b) => { const out = []; for (const pl of boxTapes(b)) for (const id of pl.items) if (L.byId.has(id)) out.push(id); return out; };
function tbox(b, o) {
  o = o || {};
  const T = boxTapes(b);
  const hsh = U.hash(String(b.id) + b.name);
  const tilt = ((hsh >> 4) % 7 - 3) * 0.6;
  // 세로로 세워 꽂은 테이프들: 위로 삐져나온 부분에 제목 앞부분이 보인다. 앞쪽 다섯 개만, 테이프마다 색·높이가 조금씩 다르다
  const spines = T.slice(0, 5).map((pl) => {
    const h = U.hash(String(pl.id) + pl.name);
    return `<i class="tbox-tape${isPlayingPl(pl) ? " up" : ""}" style="--h:${h % 360};--lift:${(h >> 3) % 5}"><span>${esc(pl.name)}</span></i>`;
  }).join("");
  const now = T.some(isPlayingPl);
  return `<div class="tbox${o.big ? " big" : ""}${b.system ? " is-sysbox" : ""}${T.length ? "" : " is-empty"}${now ? " now" : ""}" ${o.attrs || ""} style="--tilt:${tilt}deg;--h:${hsh % 360}">
    <div class="tbox-back"></div>
    <div class="tbox-tapes">${spines}</div>
    <i class="tbox-flap l"></i><i class="tbox-flap r"></i>
    <div class="tbox-front">
      <i class="tbox-hold"></i>
      <div class="tbox-label"><span>${esc(b.name)}</span></div>
      <div class="tbox-stamp">${T.length ? `TAPE × ${T.length}` : "EMPTY"}</div>
    </div>
  </div>`;
}
const boxItem = (b) => tbox(b, { attrs: `data-box="${esc(b.id)}" role="link" tabindex="0" title="「${esc(b.name)}」 상자 열기"` });

// ── LP 진열대: 앨범 하나 = 재킷 한 장. 그 앨범의 곡을 듣는 중이면 레코드가 빠져나와 돈다 ──
const albumKeyOf = (t) => t.albumKey || "none:" + t.album;
// href를 주면(OST 작품 카드) 그 주소로 가고, 앨범 메뉴·재생 중 표시는 붙지 않는다
function lpAlbum(a, sub, href) {
  const now = !href && P && P.current && albumKeyOf(P.current) === a.key;
  const lv = wearOf(Math.round(a.plays / Math.max(1, a.tracks.length))); // 곡당 평균 재생으로 손때
  const url = a.key && !a.key.startsWith("none:") ? API.artUrl(a.key, 300) : "";
  const img = url ? `<img loading="lazy" decoding="async" alt="" src="${esc(url)}" onerror="this.remove()">` : "";
  const ph = U.phStyle(a.key + a.title);
  return `<a class="lp wear-${lv}${now ? " now" + (P.playing ? "" : " paused") : ""}" ${href ? `href="${esc(href)}" data-ost="${esc(a.okey || "")}"` : `href="#/album/${encodeURIComponent(a.key)}" data-album="${esc(a.key)}"`}>
    <div class="lp-stage">
      <div class="lp-disc"><div class="lp-center" style="${ph}">${img}</div></div>
      <div class="lp-sleeve" style="${ph}" data-ini="${esc(U.initial(a.ini || a.title))}">${img}${!href && isInstAlbum(a) ? instBadge : ""}</div>
    </div>
    <div class="lp-meta"><b>${esc(a.title)}</b><span>${esc(sub != null ? sub : (a.year ? a.year + " · " : "") + a.artist)}</span></div>
  </a>`;
}
// ── 목록 화면(곡·테이프·앨범·아티스트) 위의 검색창: 제목·이름, 초성으로 걸러 낸다 ──
const listQ = { collection: "", playlists: "", boxes: "", albums: "", artists: "", osts: "" };
const LIST_PH = { collection: "곡 목록에서 찾기", playlists: "테이프·곡 찾기", boxes: "상자 찾기", albums: "앨범 찾기", artists: "아티스트 찾기", osts: "OST 찾기" };
// 머리줄 안에 들어가는 작은 검색창 (나의 테이프의 상자·테이프 갈래마다)
const headSearch = (k) => `<label class="search-box head-search"><i class="ic ic-search"></i><input type="search" data-act="list-q" data-k="${k}" placeholder="${LIST_PH[k]}" value="${esc(listQ[k])}" autocomplete="off" spellcheck="false"></label>`;
// lead: 검색창 왼쪽에 붙일 버튼 (곡 목록의 여러 곡 선택 체크상자), tail: 같은 줄 오른쪽 끝 (곡 목록의 정렬)
const listSearch = (k, lead, tail) => `<div class="list-search${lead || tail ? " with-lead" : ""}">${lead || ""}<label class="search-box"><i class="ic ic-search"></i><input type="search" data-act="list-q" data-k="${k}" placeholder="${LIST_PH[k]}" value="${esc(listQ[k])}" autocomplete="off" spellcheck="false"></label>${tail || ""}</div>`;
function qTest(raw) {
  const q = U.norm(raw); if (!q) return null;
  const cho = U.isChoQuery(raw.trim());
  return (o) => (cho ? o._cho : o._q).includes(q);
}
const noHit = (k) => `<div class="empty"><b>「${esc(listQ[k].trim())}」에 맞는 ${{ collection: "곡이", playlists: "테이프가", albums: "앨범이", artists: "아티스트가", osts: "OST가" }[k]} 없어요</b></div>`;
function tapeTest(raw) {
  const q = U.norm(raw); if (!q) return null;
  const cho = U.isChoQuery(raw.trim());
  return (pl) => { const n = U.norm(pl.name); if ((cho ? U.chosung(n) : n).includes(q)) return true; return pl.items.some((id) => { const t = L.byId.get(id); return t && (cho ? t._cho : t._q).includes(q); }); };
}
const LIST_FILL = {
  collection() {
    const hit = qTest(listQ.collection);
    let T = collectionTracks(colState.filter, colState.sort);
    if (hit) T = T.filter(hit);
    lists.collection = T.map((t) => t.id);
    const box = $("#col-list"); if (!box) return;
    // 3천 곡을 한 번에 그리면 폰에서 버벅이므로 스크롤해서 끝에 가까워질 때만 이어서 그린다
    // PC는 갤러리 카드, 폰은 한 줄짜리 곡 목록 (순번은 전체 목록에서의 자리)
    const phone = isMobile(), at = new Map(T.map((t, i) => [t.id, i]));
    const item = phone ? (t) => row(t, at.get(t.id), "collection") : (t) => trackCard(t);
    const wrap = phone ? "tracklist" : "shelf";
    box.innerHTML = !T.length ? (hit ? noHit("collection") : `<div class="empty"><b>해당하는 곡이 없어요</b></div>`)
      : colState.sort === "year" ? yearGroups(T, (t) => t.year, item, wrap, "곡")
      : `<div class="${wrap}">${lazyItems(T, item, 48, 48)}</div>`;
  },
  albums() {
    const hit = qTest(listQ.albums); let A = sortedAlbums(); if (hit) A = A.filter(hit);
    const box = $("#lib-grid"); if (!box) return;
    const plain = (list) => libSort.albums === "year" ? yearGroups(list, (a) => a.year, (a) => lpAlbum(a), "lp-grid", "장") : `<div class="lp-grid">${lazyItems(list, (a) => lpAlbum(a))}</div>`;
    if (!A.length) { box.innerHTML = noHit("albums"); return; }
    // OST 모드: 팔로우 아티스트처럼 OST 작품을 따로 묶어 맨 위에 한 줄로 (양옆 화살표로 넘긴다). 늘 최근 발매순
    const W = ostMode() ? sortWorks(Ost.group(A, ostForce(), ostJoin(), ostNames()), "release") : [];
    if (!W.length) { box.innerHTML = plain(A); return; }
    const inOst = new Set(); W.forEach((w) => w.albums.forEach((a) => inOst.add(a.key)));
    const N = A.filter((a) => !inOst.has(a.key));
    const head = (title, n, more) => `<div class="era-head"><h3>${title}<small>${n}</small></h3>${more || ""}</div>`;
    box.innerHTML = `<div class="artist-groups">${head("OST 앨범", `작품 ${U.num(W.length)}개`, '<a class="era-more" href="#/osts">전체 보기</a>')}<div class="lp-row ost-row" data-hscroll>${W.map((w) => ostCard(w, true)).join("")}</div>${N.length ? head("일반 앨범", `${U.num(N.length)}장`) + plain(N) : ""}</div>`;
  },
  osts() {
    const box = $("#lib-grid"); if (!box) return;
    const how = ostHow(), raw = listQ.osts, q = U.norm(raw), cho = q && U.isChoQuery(raw.trim());
    let W = sortWorks(ostWorks(), how);
    if (ostLikeOnly) { const LK = ostLike(); W = W.filter((w) => LK[w.key]); }
    if (q) W = W.filter((w) => { const n = U.norm(w.name + " " + w.albums.map((a) => a.title + " " + a.artist).join(" ")); return (cho ? U.chosung(n) : n).includes(q); });
    // 최근 발매순이면 연도별로 묶는다 (연도 머리줄이 있으니 카드에는 제목만)
    box.innerHTML = W.length ? (how === "release" ? yearGroups(W, workYear, (w) => ostCard(w), "lp-grid", "개") : `<div class="lp-grid">${W.map((w) => ostCard(w)).join("")}</div>`)
      : q ? noHit("osts") : ostLikeOnly ? `<div class="empty"><b>좋아하는 작품이 없어요</b>작품을 오른쪽 클릭(꾹 누르기)해서 「좋아요」를 눌러 보세요.</div>` : `<div class="empty"><b>OST 앨범이 없어요</b>앨범 제목에 OST가 들어 있으면 여기에 모여요.</div>`;
  },
  artists() {
    const hit = qTest(listQ.artists); let R = sortedArtists(); if (hit) R = R.filter(hit);
    const box = $("#lib-grid"); if (!box) return;
    if (!R.length) { box.innerHTML = noHit("artists"); return; }
    // 최근 많이 들은 순이면 카드에 최근 90일 횟수, 누적 순이면 누적 횟수 (F-02.5)
    const sub = libSort.artists === "recent" ? (r) => `최근 ${U.num(artistRecent(r))}번 재생` : libSort.artists === "plays" ? (r) => `${U.num(r.plays)}번 재생` : null;
    const grid = (list) => `<div class="shelf artist-grid">${lazyItems(list, sub ? (r) => artistCard(r, sub(r)) : artistCard, 45, 45)}</div>`;
    const F = R.filter((r) => isFollowed(r.name));
    if (!F.length) { box.innerHTML = grid(R); return; } // 팔로우한 아티스트가 없으면 묶지 않는다
    const N = R.filter((r) => !isFollowed(r.name));
    const head = (title, n) => `<div class="era-head"><h3>${title}<small>${U.num(n)}명</small></h3></div>`;
    box.innerHTML = `<div class="artist-groups">${head("팔로우 아티스트", F.length)}${grid(F)}${N.length ? head("일반 아티스트", N.length) + grid(N) : ""}</div>`;
  },
  // 나의 테이프 → 테이프: 평소엔 상자 밖 테이프만, 찾을 때는 상자 안 테이프까지
  playlists() {
    const grid = $("#tape-grid"), sub = $("#tape-sub"); if (!grid) return;
    const hit = tapeTest(listQ.playlists);
    const boxed = new Set(); allBoxes().forEach((b) => b.items.forEach((id) => boxed.add(id)));
    const T = tapeSorted(sortedTapes().filter(hit || ((pl) => !boxed.has(pl.id)))); // 찾을 때는 상자 안 테이프까지 (임의 테이프는 넣지 않는다)
    sub.textContent = hit ? `찾은 테이프 ${U.num(T.length)}개 (상자 안 포함)` : boxed.size ? `상자 밖 ${U.num(T.length)}개` : `${U.num(T.length)}개`;
    grid.innerHTML = T.length ? `<div class="tape-grid">${lazyItems(T, tapeItem, 16, 10)}</div>` : hit ? noHit("playlists") : "";
  },
  // 나의 테이프 → 상자: 상자 이름, 또는 안에 든 테이프 이름으로 찾는다 (곡으로 찾기는 테이프 검색에서)
  boxes() {
    const grid = $("#box-grid"), sub = $("#box-sub"); if (!grid) return;
    const raw = listQ.boxes, q = U.norm(raw), cho = U.isChoQuery(raw.trim()), hit = !!q;
    const nameHit = (name) => { const n = U.norm(name); return (cho ? U.chosung(n) : n).includes(q); };
    const AB = allBoxes();
    const B = tapeSorted(hit ? AB.filter((b) => nameHit(b.name) || boxTapes(b).some((pl) => nameHit(pl.name))) : AB, true);
    sub.textContent = hit ? `찾은 상자 ${B.length}개` : AB.length ? `${AB.length}개 · 아래 테이프를 끌어다 상자에 넣을 수 있어요` : "「새 상자」로 만들어 테이프를 나눠 담아 두세요";
    // 상자는 옆으로 넘기는 판: PC는 두 줄, 폰은 세 줄 두 칸씩 보이고 양옆 화살표로 넘긴다
    grid.innerHTML = B.length ? `<div class="tape-grid box-grid box-rows" data-hscroll>${B.map(boxItem).join("")}</div>` : hit ? `<div class="empty" style="padding:24px"><b>찾는 상자가 없어요</b></div>` : "";
  },
};
// 검색어를 바꿀 때는 목록 부분만 다시 그린다 (입력칸 포커스가 그대로 남게)
const refillList = U.debounce((k) => {
  if (!LIST_FILL[k] || !$(`[data-act="list-q"][data-k="${k}"]`, view)) return;
  for (const key in LZ) delete LZ[key];
  LIST_FILL[k](); mountLazy(0);
  if (SEL.on) syncSel();
}, 140);

const FILTERS = [["all", "전체"], ["fav", "아끼는 곡"], ["unheard", "아직 안 들은 곡"], ["memo", "메모 있는 곡"], ["heavy", "단골 이상"]];
const SORTS = [["new", "최근 수집순"], ["old", "처음 수집순"], ["recent", "최근 들은 순"], ["title", "제목순"], ["artist", "아티스트순"], ["hot", "최근 많이 들은 순"], ["plays", "많이 들은 순 (누적)"], ["year", "발매일순"]]; // hot: 최근 90일 (F-02.5)
const ko = new Intl.Collator("ko", { numeric: true }); // 글자순 정렬에서 숫자는 수로 비교 (1, 2, … 10 순)
function collectionTracks(filter, sort) {
  let T = L.tracks.slice();
  if (filter === "fav") T = T.filter((t) => t.fav);
  else if (filter === "unheard") T = T.filter((t) => !t.plays);
  else if (filter === "memo") T = T.filter((t) => t.memo);
  else if (filter === "heavy") T = T.filter((t) => t.plays >= 20);
  return T.sort(trackCmp(sort));
}
function trackCmp(sort) {
  return {
    new: (a, b) => b.n - a.n, old: (a, b) => a.n - b.n,
    recent: (a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || b.n - a.n, // 한 번도 안 들은 곡은 뒤로 (그 안에선 최근 수집순)
    title: (a, b) => ko.compare(a.title, b.title), artist: (a, b) => ko.compare(a.artist, b.artist) || ko.compare(a.album, b.album) || (a.track || 0) - (b.track || 0),
    plays: (a, b) => b.plays - a.plays || (b.lastPlayed || 0) - (a.lastPlayed || 0),
    hot: (a, b) => { const rp = L.recentPlays; return rp ? (rp[b.id] || 0) - (rp[a.id] || 0) || b.plays - a.plays : b.plays - a.plays; }, // 예전 폰 앱이면 누적
    year: (a, b) => (b.year || 0) - (a.year || 0) || b.n - a.n,
  }[sort] || ((a, b) => b.n - a.n);
}
pages.collection = (arg) => {
  // 필터 칩은 없앴다. 주소로 들어온 필터(#/collection/unheard 등)만 쓰고, 그냥 들어오면 전체
  // #/collection/sort-recent 처럼 들어오면 그 정렬로 연다 (홈의 「모두 보기」)
  if (arg && arg.startsWith("sort-") && SORTS.some(([k]) => k === arg.slice(5))) { colState.sort = arg.slice(5); saveCol(); }
  colState.filter = arg && FILTERS.some((f) => f[0] === arg) ? arg : "all";
  $("#topbar-title").textContent = "곡 목록";
  return `<div class="page">
    <div class="hero col-hero"><div class="hero-text">
      <h1>곡 목록</h1>
      <div class="hero-meta"><b>${U.num(L.tracks.length)}곡</b><span class="sep"></span><span>${U.fmtLong(L.tracks.reduce((s, t) => s + (t.duration || 0), 0))}</span></div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="collection" title="재생"><i class="ic ic-play"></i></button>
      <button class="icon-btn${P.shuffle ? " on" : ""}" data-act="list-shuffle" data-list="collection" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
    </div>
    ${listSearch("collection", selBtn("collection", true), `<label class="select list-tail"><select data-act="col-sort">${SORTS.map(([k, n]) => `<option value="${k}"${k === colState.sort ? " selected" : ""}>${n}</option>`).join("")}</select></label>`)}
    <div data-list="collection" id="col-list"></div>
  </div>`;
};
pages.collection.after = () => LIST_FILL.collection();

// ───────── 페이지: 새로 들인 곡 (홈 「새로 들인 곡」의 모두 보기) — NEW 표시가 붙는 곡만, 최근 수집순 ─────────
pages.fresh = () => {
  const T = L.tracks.filter(isFresh).sort((a, b) => b.n - a.n);
  $("#topbar-title").textContent = "새로 들인 곡";
  return `<div class="page">
    <div class="hero"><div class="hero-text"><div class="hero-kicker">최근 2주 동안 컬렉션에 들어온 노래</div><h1>새로 들인 곡</h1><div class="hero-meta"><b>${U.num(T.length)}곡</b>${T.length ? `<span class="sep"></span><span>${U.fmtLong(T.reduce((s, t) => s + (t.duration || 0), 0))}</span>` : ""}</div></div></div>
    <div class="actions"><button class="play-fab" data-act="list-play" data-list="fresh" title="재생"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="fresh" title="셔플 재생"><i class="ic ic-shuffle"></i></button>${T.length ? selBtn("fresh") : ""}</div>
    ${T.length ? trackList("fresh", T, "collection") : `<div class="empty"><b>최근 2주 동안 새로 들인 곡이 없어요</b></div>`}
  </div>`;
};

// ───────── 페이지: 아끼는 곡 / 연대 ─────────
pages.liked = () => {
  const T = L.tracks.filter((t) => t.fav).sort((a, b) => (b.favAt || b.n) - (a.favAt || a.n));
  $("#topbar-title").textContent = "아끼는 곡";
  setTint("350 40% 30%");
  return `<div class="page">
    <div class="hero">${heroTape(likedPl(), "liked")}<div class="hero-text"><div class="hero-kicker">테이프</div><h1>아끼는 곡</h1><div class="hero-meta"><b>${T.length}곡</b><span class="sep"></span><span>${U.fmtLong(T.reduce((s, t) => s + t.duration, 0))}</span></div></div></div>
    <div class="actions"><button class="play-fab" data-act="list-play" data-list="liked"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="liked" title="셔플 재생"><i class="ic ic-shuffle"></i></button>${T.length ? selBtn("liked") : ""}</div>
    ${T.length ? trackList("liked", T, "index") : `<div class="empty"><b>아직 아끼는 곡이 없어요</b>곡 옆의 하트를 눌러 담아 보세요.</div>`}
  </div>`;
};
pages.year = (arg) => {
  const d = parseInt(arg, 10);
  const T = L.tracks.filter((t) => t.year >= d && t.year < d + 10).sort((a, b) => (a.year - b.year) || ko.compare(a.artist, b.artist));
  $("#topbar-title").textContent = d + "년대";
  setTint(U.hue(String(d)) + " 30% 28%");
  return `<div class="page">
    <div class="hero">${collectionTape("year-" + d, d + "년대", T, "year")}<div class="hero-text"><div class="hero-kicker">시대별 컬렉션</div><h1>${d}년대</h1><div class="hero-meta"><b>${T.length}곡</b><span class="sep"></span><span>${d}~${d + 9}년에 나온 테이프 박스 속 곡</span></div></div></div>
    <div class="actions"><button class="play-fab" data-act="list-play" data-list="year"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="year"><i class="ic ic-shuffle"></i></button>${selBtn("year")}</div>
    ${trackList("year", T, "collection")}
  </div>`;
};

// ───────── 페이지: 앨범·아티스트 ─────────
const libSort = { albums: "recent", artists: "count", playlists: "recent", boxes: "recent", artistSongs: "old", osts: "release" }; // 폰 DB(Prefs)의 값은 시작할 때 덮어쓴다
const saveLibSort = () => Prefs.set({ libSort: Object.assign({}, libSort) });
function sortedAlbums() {
  const A = Array.from(L.albums.values());
  const s = libSort.albums;
  return A.sort(s === "name" ? (a, b) => ko.compare(a.title, b.title) : s === "artist" ? (a, b) => ko.compare(a.artist, b.artist) || (a.year || 0) - (b.year || 0) : s === "year" ? (a, b) => (b.year || 0) - (a.year || 0) : s === "plays" ? (a, b) => b.plays - a.plays : (a, b) => b.addedAt - a.addedAt);
}
// ── OST: 앨범 제목으로 작품마다 묶는다 (js/ost.js). 설정의 「OST 모드」를 켜면 앨범 목록 맨 위에 따로 ──
const ostMode = () => !!Prefs.get("ostMode", false);
// 크로스페이드 (폰·PC 같이 적용): 켜짐 여부와 겹치는 길이(1~12초, 기본 6초). 기본은 꺼짐
const xfOn = () => !!Prefs.get("xfadeOn", false);
const xfSec = () => Math.max(1, Math.min(12, +Prefs.get("xfadeSec", 6) || 6));
// 앨범 메뉴에서 직접 넣고 뺀 것 { 앨범 열쇠: true | false } (폰 DB에 두어 폰·PC 같이)
const ostForce = () => Prefs.get("ostForce", {}) || {};
// 작품 화면 메뉴 「앨범 추가」로 작품에 직접 붙인 앨범 { 앨범 열쇠: { w: 작품 열쇠 } }
const ostJoin = () => Prefs.get("ostJoin", {}) || {};
// 직접 등록한 작품 { 작품 열쇠(m:…): { name } } · 좋아요한 작품 { 작품 열쇠: true }
const ostMade = () => Prefs.get("ostMade", {}) || {};
const ostLike = () => Prefs.get("ostLike", {}) || {};
// 이름을 바꾼 작품 { 작품 열쇠: 이름 } (자동으로 묶인 작품도). 직접 등록한 작품의 이름은 ostMade에
const ostRename = () => Prefs.get("ostName", {}) || {};
const ostNames = () => { const o = {}, R = ostRename(), M = ostMade(); for (const k in R) o[k] = { name: R[k] }; for (const k in M) o[k] = { name: M[k].name, made: true }; return o; };
let ostLikeOnly = false; // OST 목록: 좋아하는 작품만 (이 화면에서만 쓰는 거르기)
let ostCache = { albums: null, force: "", works: [], keys: new Set() };
function ostWorks() { // 라이브러리를 다시 읽거나 직접 지정이 바뀔 때만 새로 묶는다
  const f = JSON.stringify([ostForce(), ostJoin(), ostNames()]);
  if (ostCache.albums !== L.albums || ostCache.force !== f) {
    const works = Ost.group(Array.from(L.albums.values()), ostForce(), ostJoin(), ostNames()), keys = new Set();
    works.forEach((w) => w.albums.forEach((a) => keys.add(a.key)));
    ostCache = { albums: L.albums, force: f, works, keys };
  }
  return ostCache.works;
}
const isOstAlbum = (key) => (ostWorks(), ostCache.keys.has(key));
// OST 앨범 열쇠 모음. 곡 수천 개를 거를 때는 한 번 받아 넘긴다: ostWorks()는 부를 때마다 설정을 글자로 바꿔 비교해서,
// 곡마다 부르면 장르 조건 하나 거르는 데 폰에서 1초 가까이 걸렸다 (라디오 채널 넘기기가 늦던 원인, #2)
const ostKeys = () => (ostWorks(), ostCache.keys);
// quiet: 고르기 창에서 (알림·화면 새로 그리기 없이)
function toggleOstAlbum(key, quiet) {
  const a = L.albums.get(key); if (!a) return;
  const on = !isOstAlbum(key);
  // 넣을 때: 규칙만으로도 OST면 지정 없이, 아니면 「넣음」. 뺄 때: 늘 「뺌」으로 적어 제목이 맞아도 다시 저절로 들어오지 않게
  // 어느 쪽이든 작품에 붙여 둔 것은 함께 푼다
  const F = Object.assign({}, ostForce()); delete F[key];
  const J = Object.assign({}, ostJoin()); delete J[key];
  const auto = Ost.group(Array.from(L.albums.values()), F, J).some((w) => w.albums.some((x) => x.key === key));
  Prefs.set({ ostForce: { [key]: on ? (auto ? null : true) : false }, ostJoin: { [key]: null } });
  if (quiet) return;
  toast(on ? `「${a.title}」을(를) OST에 넣었어요` : `「${a.title}」을(를) OST에서 뺐어요`);
  rerender();
}
const ostWork = (key) => ostWorks().find((w) => w.key === key);
const workTracks = (w) => w.albums.flatMap((a) => a.tracks);
// 작품 정렬은 앨범 정렬을 따른다 (작품 안 앨범 중 가장 최근·높은 값으로)
// how: 「name」 제목 오름차순 · 「release」 발매순(최근부터) · 그 밖은 앨범 정렬 값
function sortWorks(W, how) {
  const s = how || libSort.albums, mx = (w, f) => Math.max(...w.albums.map(f));
  if (s === "release") return W.slice().sort((a, b) => mx(b, (x) => x.year || 0) - mx(a, (x) => x.year || 0) || ko.compare(a.name, b.name));
  const sum = (w) => w.albums.reduce((n, a) => n + a.plays, 0);
  return W.slice().sort(s === "name" || s === "artist" ? (a, b) => ko.compare(a.name, b.name)
    : s === "year" ? (a, b) => mx(b, (x) => x.year || 0) - mx(a, (x) => x.year || 0)
    : s === "plays" ? (a, b) => sum(b) - sum(a)
    : (a, b) => mx(b, (x) => x.addedAt) - mx(a, (x) => x.addedAt));
}
// 작품 카드: 대표 앨범(Part 1)의 앨범아트에 작품 이름만. 발매순으로 늘어놓을 때는 아래에 연도(작품 안 가장 최근 앨범, 정렬 기준과 같게)
const workYear = (w) => Math.max(0, ...w.albums.map((a) => a.year || 0));
function ostCard(w, withYear) {
  const T = workTracks(w), y = withYear === true ? workYear(w) : 0;
  const a = { key: w.rep.key, okey: w.key, title: w.name, ini: w.name.replace(/^『/, ""), tracks: T, plays: T.reduce((n, t) => n + t.plays, 0) };
  const html = lpAlbum(a, y ? String(y) : "", "#/ost/" + encodeURIComponent(w.key));
  return ostLike()[w.key] ? html.replace('<a class="lp ', '<a class="lp ost-liked ') : html;
}
// 검색 결과의 OST 작품 카드 (앨범 카드와 같은 모양)
function ostSearchCard(w) {
  const y = workYear(w);
  return `<a class="card" data-ost="${esc(w.key)}" href="#/ost/${encodeURIComponent(w.key)}">${art(w.rep, 300)}<b>${esc(w.name)}</b><span>${y || ""}</span></a>`;
}
// 장르 「OST」: 장르 태그가 OST인 곡 + OST 앨범의 곡 (커버 앨범의 곡은 태그가 OST여도 뺀다)
// 장르 「OST」에 드는 곡: OST 앨범(제목 규칙·직접 고른 앨범)의 곡 + 장르 태그가 OST인 곡 (커버 앨범·직접 뺀 앨범 제외)
const isOstTrack = (t, F = ostForce(), K = ostKeys()) => K.has(albumKeyOf(t)) || (Ost.isOstGenre(t.genre) && !Ost.isCover(t.album) && F[albumKeyOf(t)] !== false);
const ostTracks = () => { const F = ostForce(), K = ostKeys(); return L.tracks.filter((t) => isOstTrack(t, F, K)); };
// 장르 화면의 곡. OST 모드에서는 OST 곡을 원래 장르에서 빼고 「OST」에만 둔다 (곡 상세에 OST로 보이는 것과 맞춤, F-10.3)
// 연주 아티스트의 곡은 「연주곡」 (F-22.2). OST 모드의 OST 곡은 OST가 우선
const genreOf = (t, F, om, K) => (om && isOstTrack(t, F, K) ? "OST" : isInstTrack(t) ? "연주곡" : t.genre);
// 장르 g에 드는가: 「OST」는 OST 곡 모두(태그 + OST 앨범), 그 밖은 화면에 보이는 장르가 같은 곡. 장르 화면·조건·검색이 같이 쓴다
const genreHas = (t, g, F, om, K) => (g === "OST" ? isOstTrack(t, F, K) : genreOf(t, F, om, K) === g);
const genreTracks = (g) => { const F = ostForce(), om = ostMode(), K = ostKeys(); return L.tracks.filter((t) => genreHas(t, g, F, om, K)).sort((a, b) => b.n - a.n); };
// 모든 장르와 그 곡 (곡 수가 많은 순). OST 계열 태그는 「OST」 하나로 모은다
function allGenres() {
  const F = ostForce(), om = ostMode(), K = ostKeys(), m = {};
  L.tracks.forEach((t) => { const g = genreOf(t, F, om, K); if (g && String(g).trim() && g !== "OST" && !Ost.isOstGenre(g)) (m[g] = m[g] || []).push(t); });
  const OT = ostTracks(); if (OT.length) m.OST = OT;
  return Object.keys(m).map((name) => ({ name, tracks: m[name] })).sort((a, b) => b.tracks.length - a.tracks.length);
}
// 아티스트의 최근 90일 들은 횟수 (F-02.5): 그 아티스트 곡들의 90일 횟수 합
function artistRecent(r) { const rp = L.recentPlays; return rp ? r.tracks.reduce((n, t) => n + (rp[t.id] || 0), 0) : r.plays; } // 예전 폰 앱이면 누적
function sortedArtists() {
  const R = listedArtists();
  const s = libSort.artists;
  const byName = (a, b) => ko.compare(a.name, b.name);
  if (s === "recent") { const m = new Map(R.map((r) => [r, artistRecent(r)])); return R.sort((a, b) => m.get(b) - m.get(a) || b.plays - a.plays || byName(a, b)); }
  return R.sort(s === "name" ? byName : s === "plays" ? (a, b) => b.plays - a.plays : s === "first" ? (a, b) => a.first - b.first
    : s === "countAsc" ? (a, b) => a.tracks.length - b.tracks.length || byName(a, b) // 소장 곡 적은 순
    : (a, b) => b.tracks.length - a.tracks.length || byName(a, b)); // 소장 곡 많은 순 (기본)
}
// 나의 테이프 순서: 최근에 틀어 본 테이프부터, 안 틀어 본 건 그 뒤에 (아끼는 곡 먼저) 최근에 고친 순
// 나의 테이프 정렬: 최근 들은 순(기본) · 최근 만든 순 · 이름순. 상자도 같은 기준
const TAPE_SORTS = [["recent", "최근 들은 순"], ["made", "최근 만든 순"], ["name", "이름순"]];
function tapeSorted(list, isBox) {
  if (isBox) return pinSystemBoxes(tapeSortedRaw(list, true));
  return tapeSortedRaw(list, false);
}
function tapeSortedRaw(list, isBox) {
  const k = isBox ? libSort.boxes : libSort.playlists, played = tapePlayedMap(), key = (x) => (isBox ? "box:" : "") + x.id;
  if (k === "name") return list.slice().sort((a, b) => ko.compare(a.name, b.name));
  if (k === "made") return list.slice().sort((a, b) => (b.created || 0) - (a.created || 0)); // 아끼는 곡(만든 날 없음)은 맨 뒤
  return isBox ? list.slice().sort((a, b) => (played[key(b)] || 0) - (played[key(a)] || 0) || (b.updated || 0) - (a.updated || 0)) : list; // 테이프는 sortedTapes()가 이미 최근 들은 순
}
// 상자를 최근에 들은 순으로 (상자 안 테이프 중 가장 최근에 들은 때, 같으면 원래 순서)
function boxesByRecent(list) {
  const played = tapePlayedMap(), at = (b) => Math.max(played["box:" + b.id] || 0, ...b.items.map((id) => played[id] || 0));
  return pinSystemBoxes(list.slice().sort((a, b) => at(b) - at(a)));
}
function sortedTapes() {
  const played = tapePlayedMap();
  return (sysHidden() ? [] : SYS_IDS.map(systemTape)).concat(histHidden() ? [] : histBox().items.map(histTape).filter(Boolean), L.playlists).sort((a, b) => (played[b.id] || 0) - (played[a.id] || 0) || (b.id === "liked") - (a.id === "liked") || (b.updated || 0) - (a.updated || 0));
}
pages.albums = () => {
  const A = sortedAlbums();
  const s = libSort.albums;
  $("#topbar-title").textContent = "앨범";
  return `<div class="page">
    <div class="section-head with-tool" style="margin-top:8px"><div><h2 style="font-size:30px">앨범</h2><p>${U.num(A.length)}장</p></div>
    <div class="head-tools">${headSearch("albums")}<label class="select"><select data-act="lib-sort" data-k="albums">${[["recent", "최근 수집순"], ["name", "이름순"], ["artist", "아티스트순"], ["year", "발매연도순"], ["plays", "많이 들은 순"]].map(([k, n]) => `<option value="${k}"${k === s ? " selected" : ""}>${n}</option>`).join("")}</select></label></div></div>
          <div id="lib-grid"></div></div>`;
};
pages.albums.after = () => LIST_FILL.albums();
pages.artists = (arg) => {
  if (arg === "sort-plays") { libSort.artists = "plays"; saveLibSort(); } // 예전 주소 (누적 많이 들은 순)
  if (arg === "sort-recent") { libSort.artists = "recent"; saveLibSort(); } // 홈 「최근 많이 들은 아티스트」의 모두 보기 (F-02.5)
  const R = sortedArtists();
  const s = libSort.artists;
  $("#topbar-title").textContent = "아티스트";
  return `<div class="page">
    <div class="section-head with-tool" style="margin-top:8px"><div><h2 style="font-size:30px">아티스트</h2><p>${U.num(R.length)}명</p></div>
    <div class="head-tools">${headSearch("artists")}<label class="select"><select data-act="lib-sort" data-k="artists">${[["count", "소장 곡 많은 순"], ["countAsc", "소장 곡 적은 순"], ["name", "이름순"], ["recent", "최근 많이 들은 순"], ["plays", "많이 들은 순 (누적)"], ["first", "처음 만난 순"]].map(([k, n]) => `<option value="${k}"${k === s ? " selected" : ""}>${n}</option>`).join("")}</select></label></div></div>
          <div id="lib-grid"></div></div>`;
};
pages.artists.after = () => LIST_FILL.artists();
// OST 전체 보기: 작품 모두
const OST_SORTS = [["name", "제목순"], ["release", "최근 발매순"]];
const ostHow = () => (OST_SORTS.some(([k]) => k === libSort.osts) ? libSort.osts : "release");
// 앨범 목록 화면과 같은 머리줄: 제목 · 검색창 · 정렬 (폰은 검색·정렬 줄이 위에 붙는다)
pages.osts = () => {
  const W = ostWorks(), how = ostHow();
  $("#topbar-title").textContent = "OST 앨범";
  return `<div class="page">
    <div class="section-head with-tool" style="margin-top:8px"><div><h2 style="font-size:30px;white-space:nowrap">OST 앨범</h2><p>작품 ${U.num(W.length)}개 · 앨범 ${U.num(W.reduce((n, w) => n + w.albums.length, 0))}장</p></div>
    <div class="head-tools"><label class="ost-like-only${ostLikeOnly ? " on" : ""}" title="좋아요한 작품만 보기"><input type="checkbox" data-act="ost-like-only"${ostLikeOnly ? " checked" : ""}><i class="ic ic-heart${ostLikeOnly ? "-fill" : ""}"></i><span>좋아하는 작품만</span></label>${headSearch("osts")}<label class="select"><select data-act="lib-sort" data-k="osts">${OST_SORTS.map(([k, n]) => `<option value="${k}"${k === how ? " selected" : ""}>${n}</option>`).join("")}</select></label><button class="btn head-new" data-act="ost-new" title="작품 등록"><i class="ic ic-plus"></i><span>작품 등록</span></button></div></div>
    <div id="lib-grid"></div></div>`;
};
pages.osts.after = () => LIST_FILL.osts();
// OST 작품 하나: Part 1, 2, 3… 앨범을 모두
pages.ost = (key) => {
  const w = ostWork(key);
  if (!w) return notFound();
  const T = workTracks(w);
  lists.ost = T.map((t) => t.id);
  tintFromArt(w.rep);
  $("#topbar-title").textContent = w.name;
  topMore("ost-more", "작품 메뉴");
  return `<div class="page">
    <div class="hero">${art(w.rep, 600)}<div class="hero-text">
      <div class="hero-kicker">OST${w.made ? " · 직접 등록한 작품" : ""}${ostLike()[w.key] ? " · ♥" : ""}</div><h1 class="${w.name.length > 22 ? "long" : ""}">${esc(w.name)}</h1>
      <div class="hero-meta"><b>앨범 ${w.albums.length}장</b><span class="sep"></span><span>소장 ${T.length}곡, ${U.fmtLong(T.reduce((s, t) => s + t.duration, 0))}</span></div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="ost" title="작품 OST 모두 재생"><i class="ic ic-play"></i></button>
      <button class="icon-btn" data-act="list-shuffle" data-list="ost" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
    </div>
    ${section("앨범", `${w.albums.length}장`, `<div class="lp-grid">${w.albums.map((a) => lpAlbum(a, (a.year ? a.year + " · " : "") + a.artist)).join("")}</div>`)}
  </div>`;
};
pages.album = (key) => {
  const a = L.albums.get(key);
  if (!a) return notFound();
  const T = a.tracks;
  const plays = T.reduce((s, t) => s + t.plays, 0);
  tintFromArt(a);
  $("#topbar-title").textContent = a.title;
  const more = Array.from(L.albums.values()).filter((x) => x.key !== a.key && x.artist === a.artist).sort((x, y) => (y.year || 0) - (x.year || 0));
  const work = isOstAlbum(a.key) ? ostWorks().find((w) => w.albums.some((x) => x.key === a.key)) : null;
  const workLink = work ? `<a class="kicker-link" href="#/ost/${encodeURIComponent(work.key)}" title="작품 보기">${esc(work.name)} OST ›</a>` : "";
  return `<div class="page">
    <div class="hero">${art(a, 600)}<div class="hero-text">
      <div class="hero-kicker">앨범${workLink}</div><h1 class="${a.title.length > 22 ? "long" : ""}">${esc(a.title)}</h1>
      <div class="hero-meta"><b><a href="#/artist/${encodeURIComponent(splitArtists(a.artist)[0])}">${esc(a.artist)}</a></b>${a.year ? `<span class="sep"></span><span>${a.year}</span>` : ""}<span class="sep"></span><span>소장 ${T.length}곡, ${U.fmtLong(T.reduce((s, t) => s + t.duration, 0))}</span></div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="album"><i class="ic ic-play"></i></button>
      <button class="icon-btn" data-act="list-shuffle" data-list="album" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
      ${selBtn("album")}
      <span class="dimmer" style="font-size:13px">모두 ${U.num(plays)}번 재생</span>
    </div>
    ${trackList("album", T, "album")}
    ${more.length ? section(a.artist + "의 다른 앨범", null, `<div class="shelf scroll" data-hscroll>${more.map((x) => albumCard(x, (x.year || "") + " · " + x.tracks.length + "곡")).join("")}</div>`) : ""}
  </div>`;
};
// 아티스트의 앨범 모두 보기: 발매 연도별로 묶어서
pages["artist-albums"] = (name) => {
  const r = L.artists.get(name);
  if (!r) return notFound();
  $("#topbar-title").textContent = r.name + "의 앨범";
  const albums = Array.from(r.albums).map((k) => L.albums.get(k)).sort((a, b) => (b.year || 0) - (a.year || 0) || ko.compare(a.title, b.title));
  return `<div class="page">
    <div class="section-head" style="margin-top:8px"><div><h2 style="font-size:30px"><a href="#/artist/${encodeURIComponent(r.name)}">${esc(r.name)}</a>의 앨범</h2><p>${albums.length}장</p></div></div>
    ${yearGroups(albums, (a) => a.year, (a) => lpAlbum(a, "소장 " + a.tracks.length + "곡"), "lp-grid", "장")}
  </div>`;
};
pages.artist = (name) => {
  const r = L.artists.get(name);
  if (!r) return notFound();
  const top = topAlbumOf(r);
  tintFromArt(top);
  $("#topbar-title").textContent = r.name;
  const T = r.tracks.slice().sort(trackCmp(libSort.artistSongs));
  const hot = r.tracks.filter((t) => t.plays).sort((a, b) => b.plays - a.plays).slice(0, 5);
  const albums = Array.from(r.albums).map((k) => L.albums.get(k)).sort((a, b) => (b.year || 0) - (a.year || 0));
  const firstT = r.tracks.reduce((a, b) => (b.n < a.n ? b : a));
  const songSort = `<label class="select"><select data-act="lib-sort" data-k="artistSongs">${SORTS.filter(([k]) => k !== "artist").map(([k, n]) => `<option value="${k}"${k === libSort.artistSongs ? " selected" : ""}>${n}</option>`).join("")}</select></label>`;
  return `<div class="page">
    <div class="hero round">${followBtn(r.name)}${isInst(r.name) ? '<span class="hero-inst" title="연주 아티스트"><i class="ic ic-clef"></i></span>' : ""}${art(top, 600)}<div class="hero-text">
      <div class="hero-kicker">아티스트</div><h1>${esc(r.name)}</h1>
      <div class="hero-meta"><b>소장 ${r.tracks.length}곡</b><span class="sep"></span><span>앨범 ${albums.length}장</span><span class="sep"></span><span>${U.num(r.plays)}번 재생</span></div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="artist-all"><i class="ic ic-play"></i></button>
      <button class="icon-btn" data-act="list-shuffle" data-list="artist-all" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
      ${selBtn("artist-all")}
      <span class="dimmer" style="font-size:13px">${U.fmtDateKo(r.first)}, 「${esc(firstT.title)}」로 처음 만났어요</span>
    </div>
    ${hot.length ? section("내가 많이 들은 곡", null, trackList("artist-hot", hot, "index")) : ""}
    ${section("앨범", `${albums.length}장`, `<div class="lp-row" data-hscroll>${albums.map((a) => lpAlbum(a, (a.year ? a.year + " · " : "") + "소장 " + a.tracks.length + "곡")).join("")}</div>`, "#/artist-albums/" + encodeURIComponent(r.name))}
    ${section("소장한 모든 곡", `${r.tracks.length}곡`, trackList("artist-all", T, "collection"), null, songSort)}
  </div>`;
};

// ───────── 페이지: 곡 상세보기 ─────────
// 곡 상세 정보 줄의 장르 (F-02.4). OST 계열 태그는 장르 화면이 「OST」 하나로 모으므로 그쪽으로 보낸다
// OST 모드에서는 사람이 OST로 정한 앨범의 곡이 원래 태그(발라드 등)와 상관없이 「OST」로 보인다
function genreLink(t) {
  const g = genreOf(t, ostForce(), ostMode());
  if (!g || !String(g).trim()) return "";
  // 장르 화면(genreTracks)은 태그를 그대로 비교하므로 링크에도 다듬지 않은 태그를 쓴다
  return `<span class="sep"></span><a class="track-genre" href="#/genre/${encodeURIComponent(Ost.isOstGenre(g) ? "OST" : g)}">${esc(String(g).trim())}</a>`;
}
pages.track = (id) => {
  const t = L.byId.get(id);
  if (!t) return notFound();
  tintFromArt(t);
  $("#topbar-title").textContent = t.title;
  topMore("more", "더 보기", t.id);
  const albumT = (L.albums.get(t.albumKey) || { tracks: [] }).tracks;
  const inLists = L.playlists.filter((p) => p.items.includes(t.id));
  const rank = L.tracks.filter((x) => x.plays > t.plays).length + 1;
  return `<div class="page">
    <div class="hero"><button class="icon-btn hero-fav${t.fav ? " on" : ""}" data-act="fav" data-id="${esc(t.id)}" title="${t.fav ? "아끼는 곡에서 빼기" : "아끼는 곡으로"}"><i class="ic ${t.fav ? "ic-heart-fill" : "ic-heart"}"></i></button><div class="hero-art">${art(t, 600)}</div><div class="hero-text">
      <div class="hero-kicker">곡</div><h1 class="${t.title.length > 22 ? "long" : ""}">${esc(t.title)}</h1>
      <div class="hero-meta"><b>${artistLinks(t)}</b>${t.album ? `<span class="sep"></span><a href="${albumHref(t)}">${esc(t.album)}</a>` : ""}${t.year ? `<span class="sep"></span><span>${t.year}</span>` : ""}${genreLink(t)}<span class="sep"></span><span>${U.fmtDur(t.duration)}</span></div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="track-play" data-id="${esc(t.id)}"><i class="ic ic-play"></i></button>
    </div>
    <div class="plaque">
      <div><span>수집한 날</span><b>${U.fmtDate(t.addedAt)}</b></div>
      <div><span>들은 횟수</span><b>${U.num(t.plays)}<small>회${t.plays ? " · " + U.num(rank) + "위" : ""}</small></b></div>
      <div><span>함께한 시간</span><b>${U.fmtLong(t.listenedMs)}</b></div>
      <div><span>처음 들은 날</span><b>${t.firstPlayed ? U.fmtDate(t.firstPlayed) : "—"}</b></div>
      <div><span>마지막으로 들은 날</span><b>${t.lastPlayed ? U.ago(t.lastPlayed) : "—"}</b></div>
    </div>
    <div class="memo-box"><h3>이 곡에 남기는 메모</h3>
      <textarea data-act="memo" data-id="${esc(t.id)}" placeholder="이 노래를 처음 들은 곳, 떠오르는 사람, 그때의 계절…">${esc(t.memo || "")}</textarea>
      <div class="hint"><span>${inLists.length ? "담긴 테이프: " + inLists.map((p) => `<a href="#/playlist/${encodeURIComponent(p.id)}" style="color:var(--text-2)">${esc(p.name)}</a>`).join(", ") : ""}</span><span id="memo-state"></span></div>
    </div>
    <div class="lyr-box"><h3>가사</h3><pre id="track-lyrics" class="dimmer">불러오는 중…</pre></div>
    ${albumT.length > 1 ? section("테이프 박스 속 같은 앨범 곡", t.album, trackList("track-album", albumT, "album")) : ""}
    <p class="dimmer track-foot" style="font-size:12px;margin-top:30px">${t.genre ? esc(t.genre) + " · " : ""}${t.track ? (t.disc > 1 ? t.disc + "-" : "") + t.track + "번 트랙 · " : ""}${langPicker(t)}</p>
  </div>`;
};
// 곡 언어: 「자동」이면 짐작한 언어를 함께 보여 준다. 고르면 폰 DB에 남고 추천 컬렉션도 그 값을 따른다
function langPicker(t) {
  const auto = !t.lang && t.lg ? (Lang.PICK.find((p) => p[0] === t.lg) || [, ""])[1] : "";
  return `<label class="select lang-pick">언어 <select data-act="track-lang" data-id="${esc(t.id)}">${Lang.PICK.map(([k, n]) => `<option value="${k}"${(t.lang || "") === k ? " selected" : ""}>${!k && auto ? `자동 (${auto})` : n}</option>`).join("")}</select></label>`;
}
pages.track.after = (id) => {
  getLyrics(id).then((d) => {
    const el = $("#track-lyrics"); if (!el) return;
    const syn = d && d.synced ? d.synced.map((l) => l[1]).join("\n").trim() : "";
    const text = syn || (d && d.plain);
    el.textContent = text ? text.trim() : d && d.failed ? "폰과 연결이 끊겨 가사를 불러오지 못했어요" : "가사가 없어요";
    el.classList.toggle("dimmer", !text);
  });
};

// ───────── 페이지: 재생목록 ─────────
let plEdit = false, boxEdit = false; // 재생목록·상자 편집 중 (다른 화면으로 가면 끝)
function sysTapePage(id) {
  const p = tapeById(id); if (!p) return notFound();
  const T = p.items.map((i) => L.byId.get(i)).filter(Boolean), bx = boxOf(id);
  $("#topbar-title").textContent = p.name;
  if (T[0]) tintFromArt(T[0]); else setTint("30 10% 22%");
  return `<div class="page">
    <div class="hero">${heroTape(p, "playlist")}<div class="hero-text">
      <div class="hero-kicker">${bx ? `<a href="${boxHref(bx)}" class="kicker-box"><i class="ic ic-box"></i>${esc(bx.name)}</a>` : "테이프"}</div><h1 class="${p.name.length > 20 ? "long" : ""}">${esc(p.name)}</h1>
      <p class="hero-desc">${esc(p.desc || "")}</p>
      <div class="hero-meta"><b>${T.length}곡</b><span class="sep"></span><span>${U.fmtLong(T.reduce((s, t) => s + t.duration, 0))}</span></div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="playlist"><i class="ic ic-play"></i></button>
      <button class="icon-btn" data-act="list-shuffle" data-list="playlist" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
      ${p.year ? `<button class="btn recap-open" data-act="recap" data-year="${esc(p.year)}">결산 카드 보기</button>` : ""}
      ${T.length ? selBtn("playlist") : ""}
    </div>
    ${T.length ? trackList("playlist", T, "index") : `<div class="empty" style="padding:24px"><b>아직 담긴 곡이 없어요</b>기록이 쌓이면 저절로 채워져요.</div>`}
  </div>`;
}
pages.playlist = (id) => {
  if (isSysTape(id) && id !== "liked") return sysTapePage(id); // 시스템·히스토리 테이프는 보기만
  const p = L.playlists.find((x) => x.id === id);
  if (!p) return notFound();
  const T = p.items.map((i) => L.byId.get(i)).filter(Boolean);
  $("#topbar-title").textContent = p.name;
  const rule = p.rule; if (rule) plEdit = false; // 조건 테이프는 곡을 직접 고치지 않는다
  topMore("pl-more", "테이프 메뉴", null, T.length && !rule ? editBtn("pl-edit", plEdit) : "");
  if (T[0]) tintFromArt(T[0]); else setTint("30 10% 22%");
  return `<div class="page">
    <div class="hero">${heroTape(p, "playlist")}<div class="hero-text">
      <div class="hero-kicker">${rule ? "조건 테이프" : "테이프"}${boxOf(p.id) ? ` · <a href="${boxHref(boxOf(p.id))}" class="kicker-box"><i class="ic ic-box"></i>${esc(boxOf(p.id).name)}</a>` : ""}</div><h1 class="${p.name.length > 20 ? "long" : ""}">${esc(p.name)}</h1>
      ${p.desc ? `<p class="hero-desc">${esc(p.desc)}</p>` : ""}
      <div class="hero-meta"><b>${T.length}곡</b><span class="sep"></span><span>${U.fmtLong(T.reduce((s, t) => s + t.duration, 0))}</span>${p.created ? `<span class="sep"></span><span>${U.fmtDate(p.created)}에 만듦</span>` : ""}</div>
      ${rule ? `<div class="rule-chips">${ruleSummary(rule).map((x) => `<span>${esc(x)}</span>`).join("")}<button class="rule-edit" data-act="rule-edit">조건 고치기</button></div>` : ""}
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="playlist"><i class="ic ic-play"></i></button>
      <button class="icon-btn" data-act="list-shuffle" data-list="playlist" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
      ${T.length && !plEdit ? selBtn("playlist") : ""}
    </div>
    ${T.length ? trackList("playlist", T, plEdit ? "edit" : "index") : rule ? `<div class="empty" style="padding:24px"><b>조건에 맞는 곡이 없어요</b>「조건 고치기」로 조건을 바꿔 보세요. 기록이 쌓이면 저절로 채워져요.</div>` : `<div class="empty" style="padding:24px"><b>아직 비어 있어요</b>아래 「곡 추가하기」로 담거나, 곡 메뉴의 「테이프에 담기」를 써 보세요.</div>`}
    ${!rule && (plEdit || !T.length) ? `<div class="tracklist"><button class="row add-row" data-act="pl-add-open"><span class="ck off"></span><span class="no"><i class="ic ic-plus"></i></span><span class="t"><b>곡 추가하기</b></span></button></div>` : ""}
  </div>`;
};
// 상세 화면 맨 위 줄(뒤로 버튼 줄) 오른쪽 끝의 점 세 개 메뉴. pre는 그 왼쪽에 붙는 버튼(편집 등)
const topMore = (act, title, id, pre) => { $("#topbar-extra").innerHTML = `${pre || ""}<button class="round-btn" data-act="${act}"${id ? ` data-id="${esc(id)}"` : ""} title="${esc(title)}"><i class="ic ic-more"></i></button>`; };
// 점 세 개 메뉴 왼쪽의 편집 버튼 (편집 중에는 체크 표시로 끝낸다)
const editBtn = (act, on) => `<button class="round-btn${on ? " on" : ""}" data-act="${act}" title="${on ? "편집 끝내기" : "편집 (순서 바꾸기·빼기·추가)"}"><i class="ic ${on ? "ic-check" : "ic-pen"}"></i></button>`;
pages.playlist.after = (id) => { if (plEdit) enableDrag(id); };

function enableDrag(pid) {
  const box = $('.tracklist[data-list="playlist"]'); if (!box) return;
  let drag = null;
  box.addEventListener("pointerdown", (e) => {
    const h = e.target.closest("[data-handle]"); if (!h) return;
    const rowEl = h.closest(".row"); e.preventDefault();
    drag = { el: rowEl, from: +rowEl.dataset.i, to: +rowEl.dataset.i };
    rowEl.classList.add("dragging"); h.setPointerCapture(e.pointerId);
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const rows = $$(".row", box);
    rows.forEach((r) => r.classList.remove("drop-before", "drop-after"));
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const r = over && over.closest(".row[data-i]"); if (!r || !box.contains(r)) return;
    const rect = r.getBoundingClientRect(); const after = e.clientY > rect.top + rect.height / 2;
    r.classList.add(after ? "drop-after" : "drop-before");
    let to = +r.dataset.i + (after ? 1 : 0); if (to > drag.from) to--;
    drag.to = to;
    // 가장자리에 가면 자동 스크롤
    const vr = view.getBoundingClientRect();
    if (e.clientY < vr.top + 80) view.scrollTop -= 12; else if (e.clientY > vr.bottom - 80) view.scrollTop += 12;
  });
  const end = () => {
    if (!drag) return;
    const { from, to } = drag; drag = null;
    $$(".row", box).forEach((r) => r.classList.remove("drop-before", "drop-after", "dragging"));
    if (from !== to) {
      const p = L.playlists.find((x) => x.id === pid);
      const items = p.items.slice(); const [x] = items.splice(from, 1); items.splice(to, 0, x);
      savePlaylist(p, { items });
    }
  };
  box.addEventListener("pointerup", end); box.addEventListener("pointercancel", end);
}

// 재생목록(대기열) 줄: 오른쪽 손잡이(가로줄 세 개)를 잡고 끌어 순서를 바꾼다
document.addEventListener("pointerdown", (e) => {
  const h = e.target.closest(".q-grip"); if (!h) return;
  const rowEl = h.closest(".q-row[data-q]"), box = rowEl && rowEl.closest(".queue"); if (!box) return;
  e.preventDefault(); e.stopPropagation();
  const scroller = box.closest(".np-side-body, #panel-body");
  const from = +rowEl.dataset.q; let to = from;
  rowEl.classList.add("dragging");
  try { h.setPointerCapture(e.pointerId); } catch (err) {}
  const clear = () => $$(".q-row", box).forEach((r) => r.classList.remove("drop-before", "drop-after"));
  const mv = (ev) => {
    clear();
    const over = document.elementFromPoint(ev.clientX, ev.clientY);
    const r = over && over.closest(".q-row[data-q]");
    if (r && box.contains(r)) {
      const rect = r.getBoundingClientRect(), after = ev.clientY > rect.top + rect.height / 2;
      r.classList.add(after ? "drop-after" : "drop-before");
      to = +r.dataset.q + (after ? 1 : 0); if (to > from) to--;
    }
    if (scroller) { const sr = scroller.getBoundingClientRect(); if (ev.clientY < sr.top + 50) scroller.scrollTop -= 10; else if (ev.clientY > sr.bottom - 50) scroller.scrollTop += 10; }
  };
  const up = () => {
    window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
    clear(); rowEl.classList.remove("dragging");
    U._suppressClick = Date.now(); // 놓은 자리의 줄이 눌린 것으로 처리되지 않게
    if (to !== from) P.move(from, to);
  };
  window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
}, true);

// 조건 테이프의 곡을 지금 기록으로 다시 채운다. 바뀐 테이프만 폰에 쓴다 (폰·PC가 같은 조건으로 같은 값을 낸다)
function refreshRuleTapes() {
  if (!L.tracks.length || !L.playlists.some((p) => p.rule)) return false; // 라이브러리를 못 읽었을 때 테이프를 비우지 않게
  const isOst = ruleOst();
  let changed = false;
  for (const p of L.playlists) {
    if (!p.rule) continue;
    const items = ruleItems(p.rule, isOst);
    if (items.length === p.items.length && items.every((id, i) => id === p.items[i])) continue;
    p.items = items; changed = true;
    API.updatePlaylist(p.id, { items }).catch(() => {});
  }
  if (changed) renderSidebar();
  return changed;
}
// 조건 테이프의 「OST」 조건: 장르 OST와 같은 기준 (OST 앨범 고르기 포함)
function ruleOst() { const s = new Set(ostTracks().map((x) => x.id)); return (t) => s.has(t.id); }
function savePlaylist(p, patch, quiet) {
  Object.assign(p, patch, { updated: Date.now() });
  renderSidebar();
  if (route().name === "playlist" && route().arg === p.id) rerender();
  return API.updatePlaylist(p.id, patch).catch((e) => toast("저장하지 못했어요: " + e.message));
}

// ───────── 페이지: 검색 ─────────
let lastQuery = "";
// opts.artistFirst: 곡 순서를 「제목이 똑같은 곡 → 그 가수의 곡 → 나머지」로 (테이프에 곡 추가하기)
// opts.limit: 곡을 몇 개까지 (기본 50). opts.all: 갈래마다 개수 제한 없이 (검색 결과 모두 보기 화면)
function search(q, opts) {
  q = U.norm(q); if (!q) return null;
  const o = opts || {};
  const cho = U.isChoQuery(q);
  const hit = (o) => cho ? o._cho.includes(q) : o._q.includes(q);
  const score = (s, name) => { const n = U.norm(name); return n === q ? 0 : n.startsWith(q) ? 1 : 2; };
  // 가수 이름을 그대로 적었는지 (여러 가수가 부른 곡은 그중 한 명만 같아도). 초성으로 적었으면 초성으로 비교
  // 2: 똑같음 / 1: 가수 이름이 검색어로 시작함 ("볼빨간사춘기 (BOL4)"처럼 뒤에 붙은 태그) / 0: 아님
  const nameMatch = (name) => { let n = U.norm(name); if (cho) n = U.chosung(n); return n === q ? 2 : n.startsWith(q) ? 1 : 0; };
  const byArtist = (t) => Math.max(nameMatch(t.artist), ...t._artists.map(nameMatch));
  // 순서: 제목이 똑같은 곡 → 가수 이름이 똑같은 곡 → 가수 이름이 검색어로 시작하는 곡 → 제목이 검색어로 시작하는 곡 → 나머지
  const tScore = o.artistFirst
    ? (t) => { const s = score(0, t.title); if (s === 0) return 0; const a = byArtist(t); return a === 2 ? 1 : a === 1 ? 2 : s + 2; }
    : (t) => score(0, t.title);
  const tracks = L.tracks.filter(hit).sort((a, b) => tScore(a) - tScore(b) || b.plays - a.plays).slice(0, o.all ? Infinity : o.limit || 50);
  const artists = listedArtists().filter(hit).sort((a, b) => score(0, a.name) - score(0, b.name) || b.tracks.length - a.tracks.length).slice(0, o.all ? Infinity : 50);
  // 앨범·OST는 제목이 맞는 정도로 나눈 뒤 같은 단계 안에서는 최근 발매순, 발매 연도가 같으면 제목순
  // OST 모드면 OST 앨범은 앨범 갈래에서 빼고 작품으로 묶어 OST 갈래에 따로
  const ostOn = ostMode();
  const osts = ostOn ? ostWorks().filter((w) => { const n = U.norm(w.name + " " + w.albums.map((a) => a.title + " " + a.artist).join(" ")); return (cho ? U.chosung(n) : n).includes(q); })
    .sort((a, b) => score(0, a.name.replace(/[『』]/g, "")) - score(0, b.name.replace(/[『』]/g, "")) || workYear(b) - workYear(a) || ko.compare(a.name, b.name)).slice(0, o.all ? Infinity : 50) : [];
  const albums = Array.from(L.albums.values()).filter((a) => hit(a) && !(ostOn && isOstAlbum(a.key))).sort((a, b) => score(0, a.title) - score(0, b.title) || (b.year || 0) - (a.year || 0) || ko.compare(a.title, b.title)).slice(0, o.all ? Infinity : 50);
  // 테이프(재생목록)는 이름과 설명으로 찾는다. 목록이 자주 바뀌어 미리 만들어 둔 색인 없이 그때그때 본다
  const nameHit = (pl) => { const n = U.norm(pl.name + " " + (pl.desc || "")); return cho ? U.chosung(n).includes(q) : n.includes(q); };
  const tapes = sortedTapes().filter(nameHit) // 임의 테이프는 검색에 넣지 않는다
    .sort((a, b) => score(0, a.name) - score(0, b.name)).slice(0, o.all ? Infinity : 50);
  // 테이프 상자는 이름으로 찾는다 (검색 결과의 「테이프」 갈래에 테이프보다 앞에)
  const boxes = pinSystemBoxes(allBoxes().filter((b) => { const n = U.norm(b.name); return cho ? U.chosung(n).includes(q) : n.includes(q); }))
    .sort((a, b) => score(0, a.name) - score(0, b.name));
  // 「jpop」·「일본」·「팝송」처럼 언어 이름을 적었으면 그 언어 곡 (검색 결과 맨 위에)
  const lk = Lang.fromQuery(q);
  const lang = lk ? Object.assign({ tracks: langTracks(lk).sort((a, b) => b.plays - a.plays || b.n - a.n) }, Lang.INFO[lk]) : null;
  // 장르 이름에 검색어가 들었으면 그 장르 곡 (F-10.4). 한 글자는 너무 많이 걸려 두 글자부터
  const genres = q.length < 2 ? [] : allGenres().filter((x) => { const n = U.norm(x.name); return (cho ? U.chosung(n) : n).includes(q); })
    .sort((a, b) => score(0, a.name) - score(0, b.name) || b.tracks.length - a.tracks.length).slice(0, 3)
    .map((x) => ({ name: x.name, tracks: x.tracks.slice().sort((a, b) => b.plays - a.plays || b.n - a.n) }));
  return { tracks, artists, albums, osts, tapes, boxes, lang, genres };
}
pages.search = () => {
  $("#topbar-title").textContent = "검색";
  const genres = {}; allGenres().forEach((x) => { genres[x.name] = x.tracks; });
  const G = Object.keys(genres); // 모든 장르 (F-10.3, 적게 든 장르도 찾아 들을 수 있게)
  const LG = langCollections().filter((x) => x.tracks.length); // 장르 태그와 별개로 언어로 묶은 갈래 (한국어 곡·일본어 곡·영어 곡)
  return `<div class="page">
    <div class="search-box" style="width:min(480px,100%)"><i class="ic ic-search"></i><input id="q" type="search" placeholder="무엇을 듣고 싶으세요? (초성도 돼요)" value="${esc(lastQuery)}" autocomplete="off"><div class="search-hist" id="search-hist" hidden></div></div>
    <div id="search-res"></div>
    <div id="search-browse">${G.length || LG.length ? section("장르로 둘러보기", null, `<div class="genre-grid">${LG.map((x) => `<a class="genre" href="#/lang/${x.key}" style="--g:hsl(${U.hue(x.name)} 45% 36%)">${esc(x.name)}${art(x.tracks[0], 120)}</a>`).join("")}${G.map((g) => `<a class="genre" href="#/genre/${encodeURIComponent(g)}" style="--g:hsl(${U.hue(g)} 45% 36%)">${esc(g)}${art(genres[g][0], 120)}</a>`).join("")}</div>`) : ""}</div>
  </div>`;
};
// 최근 검색어: 폰 DB(Prefs)에 두어 폰·PC가 같은 기록을 본다. 새로 찾은 말이 맨 앞, 같은 말은 하나만
const SEARCH_HIST_MAX = 10;
const searchHist = () => { const h = Prefs.get("searchHist", []); return Array.isArray(h) ? h.filter((x) => typeof x === "string" && x.trim()) : []; };
// 목록을 통째로 저장하므로, 다른 기기(폰·PC)가 그사이 남긴 검색어를 덮지 않게 폰의 지금 기록에 더한다
async function rememberSearch(q) {
  q = String(q || "").trim(); if (!q) return;
  await Prefs.refresh();
  const h = searchHist();
  if (h[0] === q) return;
  return Prefs.set({ searchHist: [q, ...h.filter((x) => U.norm(x) !== U.norm(q))].slice(0, SEARCH_HIST_MAX) });
}
const forgetSearch = (q) => Prefs.refresh().then(() => Prefs.set({ searchHist: searchHist().filter((x) => x !== q) }));
pages.search.after = () => {
  const inp = $("#q");
  // 갈래마다 5개까지만 보이고, 「모두 보기」는 그 갈래의 결과만 모은 화면으로 넘어간다
  const SHOW = 5;
  const part = (kind, title, items, body) => {
    const more = items.length > SHOW ? `<a href="${searchAllHref(kind, inp.value)}">모두 보기</a>` : "";
    return section(title, null, body(items.slice(0, SHOW), false)).replace("</h2></div></div>", `</h2></div>${more}</div>`);
  };
  const run = () => {
    lastQuery = inp.value;
    const r = search(inp.value);
    $("#search-browse").hidden = !!r;
    const box = $("#search-res");
    if (!r) { box.innerHTML = ""; return; }
    const lang = r.lang && r.lang.tracks.length ? r.lang : null;
    if (!lang && !r.genres.length && !r.tracks.length && !r.artists.length && !r.albums.length && !r.osts.length && !r.tapes.length && !r.boxes.length) { box.innerHTML = `<div class="empty"><b>테이프 박스에 「${esc(inp.value)}」에 맞는 곡이 없어요</b>철자를 확인하거나 다른 말로 찾아보세요.</div>`; return; }
    // 곡 → 테이프 → 앨범 → 아티스트 순. 검색어가 아티스트 이름과 딱 맞으면 아티스트를 맨 위로
    const parts = [
      r.tracks.length ? part("tracks", "곡", r.tracks, (l) => trackList("search", l, "collection")) : "",
      r.tapes.length || r.boxes.length ? part("tapes", "테이프", [...r.boxes, ...r.tapes], (l) => `<div class="tape-row" data-hscroll>${l.map((x) => (r.boxes.includes(x) ? boxItem(x) : tapeItem(x))).join("")}</div>`) : "",
      r.albums.length ? part("albums", "앨범", r.albums, (l, open) => `<div class="shelf${open ? "" : " scroll"}"${open ? "" : " data-hscroll"}>${l.map((a) => albumCard(a)).join("")}</div>`) : "",
      r.osts.length ? part("osts", "OST", r.osts, (l) => `<div class="shelf scroll" data-hscroll>${l.map(ostSearchCard).join("")}</div>`) : "",
      r.artists.length ? part("artists", "아티스트", r.artists, (l, open) => `<div class="shelf${open ? "" : " scroll"}"${open ? "" : " data-hscroll"}>${l.map(artistCard).join("")}</div>`) : "",
    ];
    const nq = U.norm(inp.value);
    if (r.artists.some((a) => U.norm(a.name) === nq)) parts.unshift(parts.splice(parts.length - 1, 1)[0]);
    // 장르 갈래는 언어 갈래 다음, 다른 갈래보다 앞에. 「모두 보기」는 그 장르 화면으로
    r.genres.slice().reverse().forEach((g, i) => parts.unshift(section(`${g.name} ${U.num(g.tracks.length)}곡`, null, trackList("search-genre-" + i, g.tracks.slice(0, SHOW), "collection"), g.tracks.length > SHOW ? "#/genre/" + encodeURIComponent(g.name) : null)));
    if (lang) parts.unshift(part("lang", `${lang.name} ${U.num(lang.tracks.length)}곡`, lang.tracks, (l) => trackList("search-lang", l, "collection")));
    box.innerHTML = `<div style="margin-top:26px">${parts.join("")}</div>`;
    if (SEL.on) syncSel();
  };
  inp.addEventListener("input", U.debounce(() => run(), 120));
  // 검색창을 누르면 아래로 최근 검색어. 글자를 적기 시작하면 접고, 다 지우면 다시 편다
  const hist = $("#search-hist");
  let hi = -1; // 키보드(↑↓)로 고른 줄
  const hideHist = () => { hist.hidden = true; hi = -1; };
  // 펼칠 때마다 폰에서 최신 기록을 받아 와 다시 그린다 (다른 기기에서 찾은 말도 보이게)
  const showHist = (fresh) => {
    if (fresh !== false) Prefs.refresh().then(() => { if (document.activeElement === inp && (!inp.value || !hist.hidden)) showHist(false); });
    const h = searchHist();
    if (!h.length || document.activeElement !== inp) { hideHist(); return; }
    hi = -1;
    hist.innerHTML = `<div class="sh-head"><span>최근 검색어</span><button type="button" data-sh-clear>모두 지우기</button></div>`
      + h.map((q) => `<div class="sh-item" data-q="${esc(q)}"><span class="sh-q">${esc(q)}</span><button type="button" class="sh-del" data-sh-del title="이 검색어 지우기"><i class="ic ic-x"></i></button></div>`).join("");
    hist.hidden = false;
  };
  const markHi = () => $$(".sh-item", hist).forEach((el, i) => el.classList.toggle("on", i === hi));
  const useHist = (q) => {
    inp.value = q; hideHist(); run(); rememberSearch(q);
    if (isMobile()) inp.blur(); else inp.focus(); // 폰은 키보드를 내려 결과가 보이게
  };
  inp.addEventListener("focus", () => showHist());
  inp.addEventListener("click", () => { if (hist.hidden) showHist(); });
  inp.addEventListener("input", () => { if (!inp.value) showHist(); else hideHist(); });
  inp.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== inp) hideHist(); }, 150));
  inp.addEventListener("keydown", (e) => {
    const items = hist.hidden ? [] : $$(".sh-item", hist);
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
      e.preventDefault();
      hi = e.key === "ArrowDown" ? (hi + 1) % items.length : (hi <= 0 ? items.length : hi) - 1;
      markHi();
    } else if (e.key === "Enter") {
      if (hi >= 0 && items[hi]) { e.preventDefault(); useHist(items[hi].dataset.q); return; }
      run(); rememberSearch(inp.value); hideHist();
      if (isMobile()) inp.blur();
    } else if (e.key === "Escape" && !hist.hidden) { e.stopPropagation(); hideHist(); }
  });
  hist.addEventListener("mousedown", (e) => e.preventDefault()); // 누르는 동안 검색창이 포커스를 잃지 않게
  hist.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.target.closest("[data-sh-clear]")) { Prefs.set({ searchHist: [] }); hideHist(); return; }
    const it = e.target.closest(".sh-item"); if (!it) return;
    if (e.target.closest("[data-sh-del]")) { it.remove(); forgetSearch(it.dataset.q).then(() => showHist(false)); return; }
    useHist(it.dataset.q);
  });
  // 결과를 눌렀으면(재생·이동·모두 보기) 그 검색어를 기록에 남긴다
  $("#search-res").addEventListener("click", () => rememberSearch(inp.value), true);
  if (lastQuery) run();
  // 검색 탭으로 들어와도 검색창에 커서를 두지 않는다: 장르로 둘러보러 온 것일 수 있다 (F-10.3)
};
// 검색 결과 모두 보기: #/search-all/갈래/검색어 (주소에 검색어가 있어 뒤로 가기·새로고침에도 같은 결과)
const SEARCH_KINDS = { tracks: "곡", tapes: "테이프", albums: "앨범", osts: "OST", artists: "아티스트", lang: "" };
const searchAllHref = (kind, q) => `#/search-all/${kind}/${encodeURIComponent(q)}`;
pages["search-all"] = (arg) => {
  const i = arg.indexOf("/"), kind = i < 0 ? arg : arg.slice(0, i), q = i < 0 ? "" : arg.slice(i + 1);
  if (!(kind in SEARCH_KINDS)) return notFound();
  lastQuery = q; // 뒤로 가면 검색 화면에 같은 검색어가 남아 있게
  const r = search(q, { all: true });
  const lang = r && r.lang && r.lang.tracks.length ? r.lang : null;
  const label = kind === "lang" ? (lang ? lang.name : "언어") : SEARCH_KINDS[kind];
  $("#topbar-title").textContent = `「${q}」 ${label}`;
  let items = [], body = "";
  if (r && (kind === "tracks" || kind === "lang")) {
    items = kind === "lang" ? (lang ? lang.tracks : []) : r.tracks;
    const at = new Map(items.map((t, n) => [t.id, n]));
    lists["search-all"] = items.map((t) => t.id);
    body = items.length ? `<div class="actions"><button class="play-fab" data-act="list-play" data-list="search-all" title="모두 재생"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="search-all" title="셔플 재생"><i class="ic ic-shuffle"></i></button>${selBtn("search-all")}</div>
      <div class="tracklist" data-list="search-all">${tlHead("collection")}${lazyItems(items, (t) => row(t, at.get(t.id), "collection"), 60, 60)}</div>` : "";
  } else if (r && kind === "tapes") {
    items = [...r.boxes, ...r.tapes];
    body = `<div class="tape-grid">${items.map((x) => (r.boxes.includes(x) ? boxItem(x) : tapeItem(x))).join("")}</div>`;
  } else if (r && kind === "albums") {
    items = r.albums;
    body = `<div class="lp-grid">${lazyItems(items, (a) => lpAlbum(a))}</div>`;
  } else if (r && kind === "osts") {
    items = r.osts;
    body = `<div class="lp-grid">${items.map((w) => ostCard(w, true)).join("")}</div>`;
  } else if (r && kind === "artists") {
    items = r.artists;
    body = `<div class="shelf artist-grid">${lazyItems(items, artistCard, 45, 45)}</div>`;
  }
  const unit = kind === "tracks" || kind === "lang" ? "곡" : kind === "artists" ? "명" : kind === "albums" ? "장" : "개";
  return `<div class="page">
    <div class="section-head" style="margin-top:8px"><div><h2 style="font-size:30px">${esc(label)}</h2><p>「${esc(q)}」 검색 결과 ${U.num(items.length)}${unit}</p></div></div>
    ${items.length ? body : `<div class="empty"><b>「${esc(q)}」에 맞는 ${esc(label)}이(가) 없어요</b></div>`}
  </div>`;
};
pages.genre = (g) => {
  const T = genreTracks(g);
  $("#topbar-title").textContent = g;
  setTint(U.hue(g) + " 40% 30%");
  return `<div class="page"><div class="hero">${collectionTape("genre-" + g, g, T, "genre")}<div class="hero-text"><div class="hero-kicker">장르</div><h1>${esc(g)}</h1><div class="hero-meta"><b>${T.length}곡</b></div></div></div>
    <div class="actions"><button class="play-fab" data-act="list-play" data-list="genre"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="genre"><i class="ic ic-shuffle"></i></button>${selBtn("genre")}</div>
    ${trackList("genre", T, "collection")}</div>`;
};

pages.lang = (k) => {
  const x = Lang.INFO[k]; if (!x) return notFound();
  const T = langTracks(k);
  $("#topbar-title").textContent = x.name;
  setTint(U.hue(x.name) + " 40% 30%");
  return `<div class="page"><div class="hero">${collectionTape("lang-" + k, x.name, T, "lang")}<div class="hero-text"><div class="hero-kicker">추천 컬렉션</div><h1>${esc(x.name)}</h1><div class="hero-meta"><b>${U.num(T.length)}곡</b><span class="sep"></span><span>${x.label}로 부른 테이프 박스 속 곡</span></div></div></div>
    <div class="actions"><button class="play-fab" data-act="list-play" data-list="lang"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="lang"><i class="ic ic-shuffle"></i></button>${T.length ? selBtn("lang") : ""}</div>
    ${T.length ? trackList("lang", T, "collection") : `<div class="empty"><b>아직 ${x.label} 곡이 없어요</b>곡 화면에서 언어를 직접 고를 수도 있어요.</div>`}
    <p class="dimmer" style="font-size:12px;margin-top:24px">제목·가사·같은 가수의 다른 곡으로 언어를 짐작해요. 틀린 곡은 곡 화면 아래에서 언어를 고쳐 주세요.</p></div>`;
};

pages.time = (k) => {
  const x = Daypart.INFO[k]; if (!x) return notFound();
  const T = partTracks(k);
  $("#topbar-title").textContent = x.name;
  setTint(U.hue(x.name) + " 40% 30%");
  return `<div class="page"><div class="hero">${collectionTape("time-" + k, x.name, T, "time")}<div class="hero-text"><div class="hero-kicker">추천 컬렉션</div><h1>${esc(x.name)}</h1><div class="hero-meta"><b>${U.num(T.length)}곡</b><span class="sep"></span><span>${Daypart.range(k)}</span></div></div></div>
    <div class="actions"><button class="play-fab" data-act="list-play" data-list="time"><i class="ic ic-play"></i></button><button class="icon-btn" data-act="list-shuffle" data-list="time"><i class="ic ic-shuffle"></i></button>${T.length ? selBtn("time") : ""}</div>
    ${T.length ? trackList("time", T, "collection") : `<div class="empty"><b>아직 ${x.label}에 들은 곡이 없어요</b>${Daypart.range(k)}에 곡을 들으면 여기에 모여요.</div>`}</div>`;
};

// ───────── 페이지: 라이브러리 (폰) ─────────
pages.library = () => {
  $("#topbar-title").textContent = "라이브러리";
  const albums = sortedAlbums(), artists = sortedArtists();
  // 나의 테이프 및 상자: 상자 밖 테이프를 맨 앞에, 그 뒤로 상자들. 상자 안 테이프는 상자를 열거나 모두 보기에서
  const B = tapeSorted(allBoxes(), true), boxed = new Set();
  B.forEach((b) => b.items.forEach((id) => boxed.add(id)));
  const loose = sortedTapes().filter((pl) => !boxed.has(pl.id));
  const sub = [loose.length ? `테이프 ${U.num(loose.length)}개` : "", B.length ? `상자 ${U.num(B.length)}개` : ""].filter(Boolean).join(" · ");
  return `<div class="page">
    <div class="section-head" style="margin-top:4px"><h2 style="font-size:26px">라이브러리</h2><button class="icon-btn" data-act="new-playlist" title="새 테이프"><i class="ic ic-plus"></i></button></div>
    ${section("테이프 & 상자", sub, `<div class="tape-row lib-shelf${loose.length ? "" : " boxes-first"}" data-hscroll>${loose.slice(0, ROW_MAX).map(tapeItem).join("")}${B.map(boxItem).join("")}<button class="tape-new" data-act="new-playlist"><i class="ic ic-plus"></i><span>새 테이프 만들기</span></button></div>`, "#/playlists")}
    ${section("앨범", `${U.num(albums.length)}장`, `<div class="lp-row" data-hscroll>${albums.slice(0, ROW_MAX).map((a) => lpAlbum(a)).join("")}</div>`, "#/albums")}
    ${section("아티스트", `${U.num(artists.length)}명`, `<div class="shelf scroll artist-row" data-hscroll>${artists.slice(0, ROW_MAX).map(artistCard).join("")}</div>`, "#/artists")}
  </div>`;
};
// 최근 들은 테이프 전용 화면 (홈 「최근 들은 테이프」의 모두 보기): 들은 테이프만, 가장 최근이 맨 앞. 누르면 바로 재생
pages["recent-tapes"] = () => {
  $("#topbar-title").textContent = "최근 들은 테이프";
  const T = recentTapes(500);
  return `<div class="page">
    <div class="section-head" style="margin-top:8px"><div><h2 style="font-size:30px">최근 들은 테이프</h2><p>${T.length ? `${T.length}개 · 가장 최근에 들은 테이프부터` : "아직 들은 테이프가 없어요"}</p></div></div>
    ${T.length ? `<div class="tape-grid recent-grid">${T.map(recentTapeItem).join("")}</div>` : `<div class="empty"><b>아직 들은 테이프가 없어요</b>테이프를 10초쯤 들으면 여기에 쌓여요.</div>`}
  </div>`;
};
// 나의 테이프 (재생목록 모음)
pages.playlists = () => {
  $("#topbar-title").textContent = "테이프 & 상자";
  return `<div class="page">
    <div class="section-head" style="margin-top:8px"><div><h2 style="font-size:30px">테이프 &amp; 상자</h2><p>테이프 ${sortedTapes().length}개${L.boxes.length ? ` · 상자 ${L.boxes.length}개` : ""}</p></div></div>
    <div class="section-head grid-head"><div><h2>상자</h2><p id="box-sub"></p></div><div class="head-tools"><button class="btn head-new" data-act="new-box"><i class="ic ic-box"></i>새 상자</button>${headSearch("boxes")}${tapeSortSel("boxes")}</div></div>
    <div id="box-grid"></div>
    <div class="section-head grid-head"><div><h2>테이프</h2><p id="tape-sub"></p></div><div class="head-tools"><button class="btn head-new" data-act="new-playlist"><i class="ic ic-plus"></i>새 테이프</button>${headSearch("playlists")}${tapeSortSel("playlists")}</div></div>
    <div id="tape-grid"></div>
  </div>`;
};
const tapeSortSel = (k) => `<label class="select"><select data-act="lib-sort" data-k="${k}">${TAPE_SORTS.map(([v, n]) => `<option value="${v}"${v === libSort[k] ? " selected" : ""}>${n}</option>`).join("")}</select></label>`;
pages.playlists.after = () => { LIST_FILL.boxes(); LIST_FILL.playlists(); };
// 상자 하나: 안에 든 테이프들. 상자를 누르면 테이프를 차례로 이어서 재생
pages.box = (id) => {
  const b = allBoxes().find((x) => x.id === id);
  if (!b) return notFound();
  const T = boxTapes(b), ids = boxTrackIds(b);
  lists.box = ids;
  $("#topbar-title").textContent = b.name;
  topMore("box-more", "상자 메뉴", null, T.length && (!b.system || b.id === SYS_BOX) ? editBtn("box-edit", boxEdit) : "");
  setTint("32 30% 22%");
  const dur = ids.reduce((s, i) => s + (L.byId.get(i).duration || 0), 0);
  return `<div class="page">
    <div class="hero"><div class="hero-tape"${b.system ? "" : ` data-unbox="${esc(b.id)}"`}>${tbox(b, { big: true, attrs: `data-act="list-play" data-list="box" title="상자 통째로 재생"` })}</div><div class="hero-text">
      <div class="hero-kicker">${b.history ? "히스토리 상자 · 해마다·달마다 가장 많이 들은 30곡" : b.system ? "시스템 상자 · 기록으로 저절로 채워져요" : "테이프 상자"}</div><h1 class="${b.name.length > 20 ? "long" : ""}">${esc(b.name)}</h1>
      <div class="hero-meta"><b>테이프 ${T.length}개</b><span class="sep"></span><span>${U.num(ids.length)}곡</span>${dur ? `<span class="sep"></span><span>${U.fmtLong(dur)}</span>` : ""}</div>
    </div></div>
    <div class="actions">
      <button class="play-fab" data-act="list-play" data-list="box" title="상자 통째로 재생"><i class="ic ic-play"></i></button>
      <button class="icon-btn" data-act="list-shuffle" data-list="box" title="셔플 재생"><i class="ic ic-shuffle"></i></button>
    </div>
    ${b.system ? (T.length ? (boxEdit && b.id === SYS_BOX ? editGrid(b, T, false) : b.history ? histGroups(T) : `<div class="tape-grid">${T.map(tapeItem).join("")}</div>`) : `<div class="empty" style="padding:24px"><b>아직 기록이 없어요</b>${b.history ? "이번 달부터 곡을 들을 때마다 기록해서, 그 달에 가장 많이 들은 30곡을 테이프로 남겨요." : ""}</div>`)
      : !T.length ? `<div class="empty" style="padding:24px"><b>아직 빈 상자예요</b>아래 「테이프 추가하기」로 골라 넣거나, 테이프를 꾹 눌러(오른쪽 클릭) 「상자에 넣기」를 써 보세요.</div>
      <div class="tape-grid"><button class="tape-new" data-act="box-add-open"><i class="ic ic-plus"></i><span>테이프 추가하기</span></button></div>`
      : boxEdit ? editGrid(b, T, true)
      : `<div class="tape-grid">${T.map(tapeItem).join("")}<button class="tape-new" data-act="box-add-open"><i class="ic ic-plus"></i><span>테이프 추가하기</span></button></div>`}
  </div>`;
};
// 히스토리 상자: 「연말 결산」을 위에, 그 아래 「월별」은 해마다 묶는다 (둘 다 최근부터)
function histGroups(T) {
  const years = T.filter((p) => isYearTape(p.id)), byYear = new Map();
  for (const p of T) if (!isYearTape(p.id) && p.month) { const y = p.month.slice(0, 4); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(p); }
  const grid = (list) => `<div class="tape-grid">${list.map(tapeItem).join("")}</div>`;
  const ys = [...byYear.keys()].sort((a, b) => b.localeCompare(a));
  return (years.length ? `<section class="hist-group"><h2 class="hist-head">연말 결산</h2>${grid(years)}</section>` : "")
    + (ys.length ? `<section class="hist-group"><h2 class="hist-head">월별</h2>${ys.map((y) => `<h3 class="hist-sub">${y}년</h3>${grid(byYear.get(y).sort((a, b) => b.month.localeCompare(a.month)))}`).join("")}</section>` : "");
}
// 상자 편집 화면: 손잡이로 끌어 순서 바꾸기. 내 상자는 빼기·추가하기도 (시스템 상자는 순서만)
function editGrid(b, T, full) {
  return `<div class="tape-grid editing" data-box-edit="${esc(b.id)}">${T.map((pl, i) => `<div class="tape-edit" data-i="${i}" data-pl-edit="${esc(pl.id)}">${tapeItem(pl)}<span class="tape-grip" data-handle title="끌어서 순서 바꾸기"><i class="ic ic-drag"></i></span>${full ? `<button class="tape-x" data-act="box-remove" data-pl="${esc(pl.id)}" title="상자에서 빼기"><i class="ic ic-x"></i></button>` : ""}</div>`).join("")}${full ? `<button class="tape-new" data-act="box-add-open"><i class="ic ic-plus"></i><span>테이프 추가하기</span></button>` : ""}</div>`;
}
pages.box.after = (id) => { if (boxEdit) enableBoxDrag(id); };
// 상자 편집: 오른쪽 위 손잡이를 잡고 끌어 테이프 순서를 바꾼다 (상자 재생 순서)
function enableBoxDrag(bid) {
  const grid = $(".tape-grid.editing", view); if (!grid) return;
  let drag = null;
  const clear = () => $$(".tape-edit", grid).forEach((c) => c.classList.remove("drop-before", "drop-after"));
  grid.addEventListener("pointerdown", (e) => {
    const h = e.target.closest("[data-handle]"); if (!h) return;
    const cell = h.closest(".tape-edit"); e.preventDefault(); e.stopPropagation();
    drag = { el: cell, from: +cell.dataset.i, to: +cell.dataset.i };
    cell.classList.add("dragging"); try { h.setPointerCapture(e.pointerId); } catch (err) {}
  });
  grid.addEventListener("pointermove", (e) => {
    if (!drag) return;
    clear();
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const c = over && over.closest(".tape-edit"); if (!c || !grid.contains(c)) return;
    const rect = c.getBoundingClientRect(), after = e.clientX > rect.left + rect.width / 2;
    c.classList.add(after ? "drop-after" : "drop-before");
    let to = +c.dataset.i + (after ? 1 : 0); if (to > drag.from) to--;
    drag.to = to;
    const vr = view.getBoundingClientRect();
    if (e.clientY < vr.top + 80) view.scrollTop -= 12; else if (e.clientY > vr.bottom - 80) view.scrollTop += 12;
  });
  const end = () => {
    if (!drag) return;
    const { el, from, to } = drag; drag = null;
    clear(); el.classList.remove("dragging");
    U._suppressClick = Date.now();
    if (from !== to) {
      if (bid === SYS_BOX) { // 시스템 상자: 순서만 화면 상태(폰 DB)에 저장
        const order = sysBox().items; const [x] = order.splice(from, 1); order.splice(to, 0, x);
        setSysOrder(order); rerender(); renderSidebar(); return;
      }
      const b = L.boxes.find((x) => x.id === bid); if (!b) return;
      // 화면에 보이는 테이프(지워진 재생목록 제외) 기준으로 옮긴다
      const shown = boxTapes(b).map((pl) => pl.id); const [x] = shown.splice(from, 1); shown.splice(to, 0, x);
      saveBox(b, { items: shown });
    }
  };
  grid.addEventListener("pointerup", end); grid.addEventListener("pointercancel", end);
}
// 모음(시대별·장르) 상세 위쪽: 앨범아트 합성 대신 그 모음을 담은 카세트. 누르면 처음부터 재생
function collectionTape(id, name, T, listName) {
  const pl = { id, name, items: T.map((t) => t.id) };
  const t = T.find((x) => x.id === P.currentId) || T.find((x) => x.albumKey) || T[0];
  const now = !!P.current && T.some((x) => x.id === P.currentId);
  return `<div class="hero-tape">${cassette(pl, t, { now, noHeart: true, attrs: `data-act="list-play" data-list="${listName}" title="이 테이프 재생"` })}</div>`;
}
function heroTape(pl, listName) {
  return `<div class="hero-tape">${cassette(pl, bandTrack(pl), { now: isPlayingPl(pl), attrs: `data-act="pl-tape-play" data-list="${listName}" data-plid="${esc(pl.id)}" title="이 테이프 재생"` })}</div>`;
}
// 사이드바: 작은 카세트 + 오른쪽에 재생목록 이름
const plItem = (pl) => `<a class="side-pl side-tape" href="${tapeHref(pl)}" title="${esc(pl.name)}">${cassette(pl, bandTrack(pl), { now: isPlayingPl(pl), noHeart: true, attrs: `data-plid="${esc(pl.id)}"` })}<div><b>${esc(pl.name)}</b><small>테이프 · ${pl.items.length}곡</small></div></a>`;
// 사이드바 상자: 누르면 사이드바 안에서 그 상자의 테이프로 (화면은 그대로)
const sideBoxItem = (b) => `<div class="side-pl side-box" role="button" tabindex="0" data-act="side-box" data-bx="${esc(b.id)}" title="「${esc(b.name)}」 상자 열기">${tbox(b)}<div><b>${esc(b.name)}</b><small>상자 · 테이프 ${boxTapes(b).length}개</small></div></div>`;
// PC 사이드바 접기 (F-14.6): 아이콘·그림만 남는 띠. 창 크기·화면 배치처럼 기기마다 다르게 쓰므로 모든 기기 공용 설정(Prefs)이 아니라 이 기기에만 기억한다
function sideFold(on) {
  $("#app").classList.toggle("side-folded", on);
  const b = $("#sidebar .side-fold"); if (b) { b.title = b.ariaLabel = on ? "사이드바 펴기" : "사이드바 접기"; }
  try { localStorage.setItem("mc.sideFold", on ? "1" : "0"); } catch (e) {}
}
try { if (localStorage.getItem("mc.sideFold") === "1") sideFold(true); } catch (e) {}
let sideBox = null; // 사이드바에서 열어 본 상자 (null이면 맨 바깥: 상자들 + 상자 밖 테이프)
// 사이드바에서 지금 화면에 해당하는 줄 표시 (테이프는 주소, 상자는 상자 화면일 때)
function markSideOn() {
  $$(".side-pl").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + curRoute || (!!a.dataset.bx && "/box/" + encodeURIComponent(a.dataset.bx) === curRoute)));
}
function renderSidebar() {
  const bx = sideBox && allBoxes().find((b) => b.id === sideBox);
  if (!bx) sideBox = null;
  const head = $("#side-lib-head"), list = $("#side-playlists");
  if (bx) {
    head.innerHTML = `<span class="side-lib-title">${esc(bx.name)}</span><button class="icon-btn" data-act="side-out" title="라이브러리로"><i class="ic ic-left"></i></button>`;
    const T = boxTapes(bx);
    list.innerHTML = T.length ? T.map(plItem).join("") : `<p class="side-empty">빈 상자예요</p>`;
  } else {
    head.innerHTML = `<span>라이브러리</span>`;
    const boxed = new Set(); allBoxes().forEach((b) => b.items.forEach((id) => boxed.add(id)));
    list.innerHTML = boxesByRecent(allBoxes()).map(sideBoxItem).join("") + sortedTapes().filter((p) => !boxed.has(p.id)).map(plItem).join(""); // 테이프는 최근에 들은 순
  }
  markSideOn();
}

// ───────── 라디오 탭 (F-23.4): 채널 목록과 채널마다 지금 나오는 곡만. 편성표(다음 곡들)는 보여 주지 않는다 ─────────
pages.radio = () => {
  $("#topbar-title").textContent = "라디오";
  const C = Radio.channels();
  if (!C.length) return `<div class="page"><div class="section-head" style="margin-top:4px"><h2 style="font-size:26px">라디오</h2></div>
    <div class="empty radio-empty"><i class="ic ic-radio"></i><p>아직 채널이 없어요. 설정에서 채널을 만들면 내 컬렉션이 편성표대로 하루 종일 흘러나와요.</p><a class="btn" href="#/settings">채널 만들러 가기</a></div></div>`;
  // 방송 중인 채널이 위, 방송 시간이 아닌 채널이 아래. 그 안에서는 고른 정렬(채널 번호·방송 시간) 순. 곡이 없어 못 트는 채널은 편성을 읽은 뒤(after) 아래로 옮긴다
  const t = Radio.now(), off = (c) => Radio.onAirFrom(c.hours)(t) > t, how = radioSort();
  const S = C.slice().sort((a, b) => off(a) - off(b) || radioCmp(how, { no: a.no, st: Radio.startHour(a.hours) }, { no: b.no, st: Radio.startHour(b.hours) }));
  return `<div class="page"><div class="section-head radio-head" style="margin-top:4px"><h2 style="font-size:26px">라디오</h2><span class="radio-count"><span class="rc-ch">채널 </span>${C.length}개 · 방송 중 <span data-air-count>${S.filter((c) => !off(c) && !radioOffNow(c)).length}</span>개</span>
    ${reqOn() ? `<span class="radio-req-btns"><button class="btn ghost" data-act="radio-req-notice" title="신청곡 편성" aria-label="신청곡 편성"><i class="ic ic-notice"></i><span class="rq-t">신청곡 편성</span></button></span>` : ""}
    <label class="select radio-sort"><select data-act="radio-sort" aria-label="채널 정렬">${[["no", "채널 번호"], ["hours", "방송 시간"]].map(([k, n]) => `<option value="${k}"${k === how ? " selected" : ""}>${n}</option>`).join("")}</select></label></div>
    <div class="radio-list">${S.map((c) => `<button class="radio-ch${P.radio === c.id ? " on" : ""}${off(c) || radioOffNow(c) ? " off" : ""}" data-act="radio-play" data-ch="${esc(c.id)}" data-no="${c.no}" data-st="${Radio.startHour(c.hours)}">
      ${radioCardInner(c)}</button>`).join("")}</div></div>`;
};
// 라디오 탭 정렬 (F-23.4): 채널 번호(기본) 또는 방송 시간(하루 종일 → 방송 시작이 이른 순). 같으면 번호 순. 모든 기기에 같이
const radioSort = () => (Prefs.get("radioSort", null) === "hours" ? "hours" : "no");
const radioCmp = (how, a, b) => (how === "hours" ? a.st - b.st : 0) || a.no - b.no;
// 채널 한 줄의 속: 번호판 · 이름 · 장르 · 방송 시간 · 방송 상태. 라디오 탭과 재생 화면 채널 목록이 같이 쓴다
const radioCardInner = (c) => `${Radio.plate(c)}
      <span class="radio-txt"><b>${esc(c.name)}</b><span class="radio-meta">${esc(Radio.genreText(c))}</span></span>
      <span class="radio-side"><span class="radio-hours">${Radio.hoursText(c.hours)}</span><span class="radio-live" data-ch-live="${esc(c.id)}"${radioLiveLast.has(c.id) ? ` title="${esc(radioLiveLast.get(c.id).title)}"` : ""}>${P.radio === c.id ? "듣는 중" : radioLiveLast.has(c.id) ? radioLiveLast.get(c.id).label : "ON AIR"}</span></span>`;
// 마지막으로 읽은 방송 상태 (방송 중이 아닌 채널만). 목록을 다시 그릴 때(채널을 넘길 때 등) 이것으로 먼저 그려, 편성을 다시 읽는 동안 어두운 채널이 밝아졌다 어두워지며 깜빡이지 않게
const radioLiveLast = new Map();
const radioOffNow = (c) => radioLiveLast.has(c.id);
// 방송 상태 채우기: 편성을 읽어 방송 중이 아니면 「OFF AIR」(방송 시간이 아님)·「곡 없음」(F-23.11). 다 읽으면 done
function radioLiveFill(done) {
  const each = (id, f) => document.querySelectorAll(`[data-ch-live="${CSS.escape(id)}"]`).forEach(f);
  Radio.channels().forEach((c) => {
    Radio.onAir(c.id).then((id) => {
      if (id && L.byId.has(id)) return radioLiveLast.delete(c.id), each(c.id, (n) => { n.closest("[data-ch]").classList.remove("off"); n.textContent = P.radio === c.id ? "듣는 중" : "ON AIR"; n.title = ""; });
      const next = Radio.onAirFrom(c.hours)(Radio.now()), wait = next > Radio.now();
      radioLiveLast.set(c.id, { label: wait ? "OFF AIR" : "곡 없음", title: wait ? `방송 시간이 아니에요 · ${new Date(next).getHours()}시 시작` : "편성할 곡이 없어요" });
      each(c.id, (n) => {
        n.closest("[data-ch]").classList.add("off");
        n.textContent = P.radio === c.id ? "듣는 중" : wait ? "OFF AIR" : "곡 없음"; // 조용한 채널도 들을 수 있다 (F-23.19)
        n.title = wait ? `방송 시간이 아니에요 · ${new Date(next).getHours()}시 시작` : "편성할 곡이 없어요";
      });
    }).catch(() => each(c.id, (n) => (n.title = "편성을 불러오지 못했어요"))).finally(() => done && done());
  });
}
// 지금 방송 중인지는 편성을 읽어(비었으면 이어 짜서) 본다. 방송 시간이 지나가니 탭을 보는 동안 가끔 다시.
// 방송 중이 아니면 오른쪽 표시가 「OFF AIR」(방송 시간이 아님) 또는 「곡 없음」(편성할 곡이 없음, F-23.11)
pages.radio.after = () => {
  const fill = () => radioLiveFill(reorder);
  // 읽어 보니 방송 중이 아닌 채널(곡 없음 등)이 생겼으면 아래로: 방송 중 → 아님, 각각 고른 정렬 순
  const reorder = () => {
    const box = $(".radio-list"); if (!box) return;
    const how = radioSort(), k = (el) => ({ no: +el.dataset.no, st: +el.dataset.st });
    const cards = [...box.children], want = cards.slice().sort((a, b) => a.classList.contains("off") - b.classList.contains("off") || radioCmp(how, k(a), k(b)));
    if (want.some((c, i) => c !== cards[i])) want.forEach((c) => box.appendChild(c));
    const n = $("[data-air-count]"); if (n) n.textContent = cards.filter((c) => !c.classList.contains("off")).length; // 편성을 읽어 곡 없는 채널까지 뺀 수
  };
  fill();
  clearInterval(pages.radio._t);
  pages.radio._t = setInterval(() => { if (route().name === "radio") fill(); else clearInterval(pages.radio._t); }, 15000);
};
