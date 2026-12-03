// 시작: 라이브러리를 읽고 재생기를 붙인 뒤 첫 화면을 그린다
"use strict";

// ───────── 시작 ─────────
// 상자를 모르는 예전 폰 앱이면 상자 없이
const loadBoxes = () => API.boxes().then((b) => b || []).catch(() => []);
// 히스토리 상자(달별 기록). 받지 못했으면 가진 기록을 지우지 않고 잠시 뒤 다시 받는다
// (PC 창이 처음 뜰 때 요청이 몰려 한 번 실패하면 다시 켤 때까지 빈 상자로 남던 문제)
function loadHistory(retry = 0) {
  if (!API.history) { L.history = []; return Promise.resolve(); }
  const years = API.years ? API.years().catch(() => L.years || []) : Promise.resolve([]); // 연말 결산 (같은 상자)
  // 홈 「가장 많이 들은 곡」 최근 90일 (F-02.5). 못 읽으면 앞의 값을 그대로 둔다
  const recent = API.recentPlays ? API.recentPlays().then((r) => (L.recentPlays = r && typeof r === "object" ? r : {}), () => {}) : Promise.resolve();
  return Promise.all([API.history(), years, recent]).then(([h, y]) => { L.history = Array.isArray(h) ? h : []; L.years = Array.isArray(y) ? y : []; }).catch(() => {
    if (!Array.isArray(L.history)) L.history = [];
    if (!Array.isArray(L.years)) L.years = [];
    if (retry < 3) setTimeout(() => loadHistory(retry + 1).then(redrawHistory), 3000 * (retry + 1));
  });
}
let histDrawn = "";
// 기록이 달라졌을 때만 사이드바와 지금 화면(상자·테이프 목록)을 다시 그린다
function redrawHistory() {
  const k = JSON.stringify([L.history || [], (L.years || []).map((y) => y.items)]);
  if (k === histDrawn || !P) return;
  histDrawn = k;
  renderSidebar();
  if (["box", "playlists", "playlist"].includes(route().name)) rerender();
}
// 예전 폰 앱(시간 기록 없음)이면 시간대 컬렉션 없이
const loadHours = () => (API.hours ? API.hours() : Promise.resolve({})).then((h) => (L.hours = h && typeof h === "object" ? h : {})).catch(() => (L.hours = {}));
// 폰 DB에 둔 화면 상태(정렬 등)를 화면 변수에 옮긴다
const applyPrefs = () => { Object.assign(libSort, Prefs.get("libSort", {})); Object.assign(colState, Prefs.get("col", {})); };
// 테이프 저장 폴더의 파일을 밖에서 고쳤으면 반영해 다시 읽는다. 시작할 때와, PC 창으로 돌아올 때 (폰 앱은 폰이 알려 준다)
let pullAt = 0;
function pullFiles() {
  if (!API.syncFiles || Date.now() - pullAt < 5000) return;
  pullAt = Date.now();
  API.syncFiles().then((r) => { if (r && r.changed) { reloadLibrary(); toast("저장 폴더에서 고친 테이프를 반영했어요"); } }).catch(() => {});
}
// PC 창은 처음 열 때 받은 화면 코드를 계속 쓴다. 폰 앱을 업데이트해 버전이 바뀌면 새 화면 코드를 받도록 새로 고친다
// (옛 화면 코드는 새 폰 앱의 기능·동기화를 몰라 어긋난다). PC에서 소리를 내는 중이면 멈출 때까지 미룬다
let phoneVer = "", verReload = false;
function checkPhoneVer() {
  if (window.NativeBridge || !phoneVer) return;
  API.status().then((s) => {
    if (!s || !s.version || s.version === phoneVer) return;
    verReload = true;
    if (!(P && P.playing && P.owner === P.dev)) location.reload();
  }).catch(() => {});
}
// PC 창으로 돌아오면: 폰에서 듣는 동안 바뀐 이번 달 히스토리 테이프도 다시 받는다 (폰 앱은 돌아올 때 라이브러리째 다시 읽는다)
let histAt = 0;
window.addEventListener("focus", () => {
  if (window.NativeBridge) return;
  pullFiles();
  if (P && Date.now() - histAt > 5000) { histAt = Date.now(); loadHistory().then(redrawHistory); checkPhoneVer(); }
});
// 다른 화면이 데이터를 바꿨을 때: 잇달아 바꿔도(테이프 여러 개 담기 등) 한 번만 다시 읽는다
const reloadSoon = U.debounce(() => reloadLibrary().catch(() => {}), 400);
async function reloadLibrary() {
  const [lib, pls, bxs] = await Promise.all([API.library(), API.playlists(), loadBoxes(), loadHistory(), loadHours(), Prefs.load()]);
  applyPrefs();
  indexLibrary(lib.tracks || []); L.playlists = pls || []; L.boxes = bxs;
  refreshRuleTapes(); // 조건 테이프: 바뀐 기록·곡으로 다시 채운다
  // 라디오: 빠진 곡이 편성에 있으면 그 뒤를 다시 짜고, 듣는 중이면 새 편성으로 다시 맞춘다 (지금 곡이 빠졌으면 바로 다음 곡, F-23.10)
  if (P.radio) { const ch = P.radio; Radio.prune(ch).then((r) => { if (r && P.radio === ch && P.playing) P.playRadio(ch); }).catch(() => {}); }
  // 곡이 새로 들어와 저절로 다시 읽을 때도 적던 검색창은 그대로 (커서 자리까지)
  const ae = document.activeElement, fid = ae && ae.id && ae.matches("#view input") ? ae.id : null;
  const caret = fid ? [ae.selectionStart, ae.selectionEnd] : null;
  renderSidebar(); rerender(); renderBar();
  const again = fid && document.getElementById(fid);
  if (again && again !== document.activeElement) { again.focus(); try { again.setSelectionRange(caret[0], caret[1]); } catch (e) {} }
}
// 개발 (디버그 앱 + PC 개발 서버 pc/dev_proxy.py): 화면 파일이 바뀌면 CSS만일 땐 스타일만 갈아 끼우고(재생·화면 그대로),
// 그 밖의 파일이면 새로고침한다. 개발 서버가 없으면 조용히 기다렸다가 다시 붙는다
function devWatch() {
  let v = "", fails = 0;
  const swapCss = (nv) => $$('link[rel="stylesheet"][href^="css/"]').forEach((l) => {
    const n = l.cloneNode(); n.href = l.getAttribute("href").split("?")[0] + "?v=" + nv;
    n.onload = () => l.remove(); l.after(n); // 새 스타일이 다 읽힌 뒤 옛것을 빼서 깜빡이지 않게
  });
  const loop = () => fetch("/__dev/wait?v=" + v, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((o) => {
      fails = 0;
      if (v && o.v !== v) {
        if (!o.css) { location.reload(); return; }
        swapCss(o.v); toast("스타일을 새로 읽었어요");
      }
      v = o.v; loop();
    })
    .catch(() => setTimeout(loop, Math.min(30000, 2000 * ++fails)));
  loop();
}
async function boot() {
  if (window.Mini && Mini.view) return Mini.startView(); // PC 미니 재생바 창: 본 창의 모습만 비추고 재생기·라이브러리는 띄우지 않는다
  try {
    const st = await API.status();
    L.debug = !!st.debug;
    phoneVer = st.version || "";
    if (L.debug) devWatch();
    if (!st.authorized) return showGate();
    const [lib, pls, bxs] = await Promise.all([API.library(), API.playlists(), loadBoxes(), loadHistory(), loadHours(), Prefs.load()]);
    indexLibrary(lib.tracks || []); L.playlists = pls || []; L.boxes = bxs; applyPrefs();
    refreshRuleTapes(); // 조건 테이프 (기간 조건은 날이 바뀌면 달라진다)
    pullFiles();
    plFlushWhenReady(); // PC 프로그램: 폰에 아직 못 보낸 재생목록 파일
  } catch (e) {
    if (e instanceof API.Unauthorized) return showGate();
    $("#view").innerHTML = `<div class="page"><div class="empty"><b>폰에 연결할 수 없어요</b>폰 앱에서 「PC에서 접속」이 켜져 있는지, 같은 Wi-Fi인지 확인해 주세요.<br><br><button class="btn" onclick="location.reload()">다시 시도</button></div></div>`;
    return;
  }
  P = new Player((id) => L.byId.get(id));
  // 새로 재생을 시작하면 (PC·폰 모두) 카세트 재생 화면으로 바로 넘어간다
  const playList = P.playList.bind(P);
  P.playList = (...args) => { saveResume(); playList(...args); if (fp.hidden) openFull(); }; // 다른 테이프로 바꾸기 전에 듣던 자리를 남긴다
  // 테이프마다 이어 듣기 (pages.js): 멈추거나 곡이 바뀔 때 자리를 남기고, 지난날 멈춘 테이프는 재생 전에 첫 곡으로
  P.resumeOf = resumeOf;
  const eject = P.eject.bind(P), play = P.play.bind(P), toggle = P.toggle.bind(P);
  P.eject = () => { saveResume(); eject(); };
  P.play = () => { rewindIfStale(); play(); };
  P.toggle = () => { if (!P.playing) rewindIfStale(); toggle(); };
  let rsSig = null; const saveResumeSoon = U.debounce(saveResume, 800);
  P.on("state", () => {
    if (P.remoteName) { rsSig = null; return; } // 소리 내는 기기가 남긴다
    const s = [JSON.stringify(P.context), P.currentId, P.index, P.playing].join("|");
    if (rsSig !== null && s !== rsSig) saveResumeSoon(); // 처음 되살린 상태는 기록하지 않는다 (지난날 자리를 오늘로 옮기지 않게)
    rsSig = s;
  });
  setInterval(() => { if (!P.remoteName) rewindIfStale(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (document.hidden && !P.remoteName && P.currentId) saveResume(); });
  P.on("state", onState);
  P.on("state", radioLook); P.on("queue", radioLook); // 라디오 모습 (F-23.3)
  P.on("relink", checkPhoneVer);
  P.on("sleep", sleepLook); // 수면 타이머를 맞추고 끄거나 곡 끝을 기다리기 시작하면 바로 (1초마다 다시 그리기를 기다리지 않게)
  P.on("state", () => { if (verReload && !(P.playing && P.owner === P.dev)) location.reload(); }); // 미뤄 둔 새로 고침
  // 테이프를 '들었다'고 치는 기준: 한 곡을 실제로 10초 들으면 (곡 재생 횟수 기준과는 따로).
  // 재생 시간 알림(time)은 PC·폰 모두 오므로 여기서 직접 센다. 화면이 잠들어 못 센 경우를 위해 곡 재생 횟수 기록 때도 한 번 더
  const TAPE_MS = 10000;
  let tl = { key: null, ms: 0, last: 0, done: false };
  P.on("time", () => {
    const c = P.context, k = (P.currentId || "") + "|" + JSON.stringify(c ? [c.type, c.id || "", c.name || ""] : null), now = performance.now();
    if (tl.key !== k) tl = { key: k, ms: 0, last: now, done: false };
    if (P.playing) tl.ms += Math.min(1500, Math.max(0, now - tl.last)); // 탐색·일시정지 시간은 넣지 않는다
    tl.last = now;
    if (!tl.done && tl.ms >= TAPE_MS) { tl.done = true; markTapePlayed(); }
  });
  P.on("played", markTapePlayed);
  P.on("played", U.debounce(() => loadHours(), 1500)); // 시간대 컬렉션 (다음에 그릴 때 반영)
  P.on("played", U.debounce(() => loadHistory().then(() => { renderSidebar(); if (["box", "playlist"].includes(route().name) && /^(hist|hist-)/.test(route().arg)) rerender(); }), 1500)); // 이번 달 히스토리 테이프
  P.on("queue", () => {
    if (panelOpen && panelTab === "queue") renderPanel(); if (npSide === "queue") renderNpSide(npQueueTop()); // 순서 바꾸기·빼기·곡 누르기에 스크롤이 튀지 않게
    refreshHomeNow();
    // 폰 홈 화면 위젯의 카세트에도 같은 테이프 이름을 적는다
    syncWidgetName();
  });
  P.on("time", updateTime);
  P.on("played", onPlayed);
  P.on("played", U.debounce(() => { if (refreshRuleTapes() && route().name === "playlist") rerender(); }, 1500)); // 들은 횟수가 조건인 테이프
  P.on("listened", ({ id, ms }) => { const t = L.byId.get(id); if (t) t.listenedMs += ms; });
  P.on("error", () => toast("이 곡을 재생하지 못했어요"));
  // 폰과 끊긴 동안은 화면 전체를 덮어 조작을 막는다 (F-14.4). 받아 둔 데이터로 듣거나 바꾸면 폰과 어긋난다
  let cover = null;
  const eatKey = (e) => { e.stopPropagation(); e.preventDefault(); };
  P.on("link", ({ ok }) => {
    if (!ok && !cover) {
      cover = document.createElement("div");
      cover.id = "link-cover"; cover.setAttribute("role", "alert");
      cover.innerHTML = `<div class="lc-box"><span class="lc-spin"></span><b>폰과 연결이 끊겼어요</b><small>다시 찾는 중이에요 · 폰과 PC가 같은 Wi-Fi에 있는지 확인해 주세요</small></div>`;
      document.body.appendChild(cover);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      window.addEventListener("keydown", eatKey, true); // 단축키(스페이스 등)도
    } else if (ok && cover) {
      cover.remove(); cover = null;
      window.removeEventListener("keydown", eatKey, true);
      toast("폰과 다시 연결됐어요");
      checkPhoneVer(); // 폰 앱을 업데이트하면 연결이 잠깐 끊긴다
    }
  });
  P.on("native", (m) => { if (m.type === "exportdir") { if (route().name === "settings") rerender(); toast("고른 폴더에 테이프를 저장해요"); } if (m.type === "library") reloadLibrary(); if (m.type === "data") reloadSoon(); if (m.type === "resume") reloadLibrary().catch(() => {}); });
  renderSidebar();
  P.resume();
  rewindIfStale(); // 지난날 멈춰 둔 테이프면 첫 곡으로
  P.startSync(); // 다른 기기(PC·폰)에서 듣던 곡을 이어 보여 준다
  // 라디오 신청곡 발표 (F-25.5): 23시가 지나면 다음 날 신청을 편성에 넣는다. 화면이 떠 있는 동안 1분마다 본다 (폰이 신청마다 한 화면에만 맡김)
  const ann = () => { if (Radio.channels().length) Radio.announce().catch((e) => console.warn("신청곡 발표", e)); };
  setTimeout(ann, 5000); setInterval(ann, 60000);
  render();
  onState();
  renderPanel();
  window.addEventListener("resize", U.debounce(() => { renderBar(); }, 200));
}
function showGate() {
  const g = $("#gate"); g.hidden = false;
  g.innerHTML = `<div class="gate-box"><div class="brand-mark"></div><h1>폰의 컬렉션에 연결</h1><p>폰 앱 「설정 · 연결」에 보이는 PIN 6자리를 입력해 주세요</p>
    <div class="pin">${"<input inputmode=numeric maxlength=1>".repeat(6)}</div><div class="gate-err"></div></div>`;
  const ins = $$(".pin input", g); ins[0].focus();
  ins.forEach((inp, i) => {
    inp.addEventListener("input", () => {
      inp.value = inp.value.replace(/\D/g, "").slice(-1);
      if (inp.value && i < 5) ins[i + 1].focus();
      const pin = ins.map((x) => x.value).join("");
      if (pin.length === 6) API.pair(pin).then(() => { g.hidden = true; boot(); }).catch((e) => { $(".gate-err", g).textContent = e.message === "locked" ? "잠시 뒤에 다시 시도해 주세요" : e.message === "wrong pin" ? "PIN이 맞지 않아요" : "폰에 연결하지 못했어요 (" + e.message + ")"; ins.forEach((x) => (x.value = "")); ins[0].focus(); });
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Backspace" && !inp.value && i > 0) ins[i - 1].focus(); });
    inp.addEventListener("paste", (e) => { const s = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 6); if (s.length) { e.preventDefault(); s.split("").forEach((c, k) => (ins[k].value = c)); ins[Math.min(5, s.length)].dispatchEvent(new Event("input")); } });
  });
}

boot();
