// 메뉴·모달·토스트, 테이프·상자 고치기 창
"use strict";

// ───────── 메뉴·모달·토스트 ─────────
const menu = $("#menu");
function openMenu(x, y, html) {
  menu.innerHTML = `<div class="menu-box">${html}</div>`;
  menu.hidden = false;
  const box = menu.firstChild; const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
  box.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + "px";
}
function closeMenu() { menu.hidden = true; menu.innerHTML = ""; }
menu.addEventListener("click", (e) => { if (e.target === menu) closeMenu(); });
function trackMenu(id, x, y, ctx) {
  const t = L.byId.get(id); if (!t) return;
  const inPl = ctx && ctx.list === "playlist" && canEditTape(route().arg); // 시스템·히스토리·조건 테이프는 곡을 뺄 수 없다
  const tapeGo = ctx && ctx.np ? nowTapeHref() : null; // 재생 화면: 지금 듣는 테이프로
  openMenu(x, y, `
    <div class="mh">${art(t, 100)}<div><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div></div>
    <button data-m="go" data-href="#/track/${encodeURIComponent(id)}"><i class="ic ic-shelf"></i>곡 상세보기</button>
    <hr>
    <button data-m="next" data-id="${esc(id)}"><i class="ic ic-queue"></i>다음에 재생</button>
    <button data-m="queue" data-id="${esc(id)}"><i class="ic ic-plus"></i>대기열 맨 뒤에 추가</button>
    <button data-m="addpl" data-id="${esc(id)}"><i class="ic ic-stack"></i>테이프에 담기…</button>
    <button data-m="fav" data-id="${esc(id)}"><i class="ic ${t.fav ? "ic-heart-fill" : "ic-heart"}"></i>${t.fav ? "아끼는 곡에서 빼기" : "아끼는 곡으로"}</button>
    ${reqOn() && Radio.channels().length ? `<button data-m="radio-req" data-id="${esc(id)}"><i class="ic ic-radio"></i>라디오에 신청…</button>` : ""}
    ${ctx && ctx.np && P.queue.length ? `<button data-m="queue-save"><i class="ic ic-stack"></i>지금 재생목록을 테이프로 만들기</button>` : ""}
    ${inPl ? `<button data-m="plremove" data-id="${esc(id)}" data-i="${ctx.i}" class="danger"><i class="ic ic-x"></i>이 테이프에서 빼기</button>` : ""}
    ${ctx && ctx.q != null && ctx.q !== P.index ? `<button data-m="qremove" data-i="${ctx.q}" class="danger"><i class="ic ic-x"></i>대기열에서 빼기</button>` : ""}
    <hr>
    ${tapeGo ? `<button data-m="go" data-href="${tapeGo}"><i class="ic ic-tape"></i>테이프 상세보기</button>` : ""}
    ${t.album ? `<button data-m="go" data-href="${albumHref(t)}"><i class="ic ic-stack"></i>앨범 「${esc(t.album)}」</button>` : ""}
    ${t._artists.map((a) => `<button data-m="go" data-href="#/artist/${encodeURIComponent(a)}"><i class="ic ic-person"></i>${esc(a)}</button>`).join("")}`);
}
menu.addEventListener("click", (e) => {
  const b = e.target.closest("[data-m]"); if (!b) return;
  const id = b.dataset.id; closeMenu();
  switch (b.dataset.m) {
    case "next": P.playNext([id]); toast("다음에 재생해요"); break;
    case "queue": P.addToQueue([id]); toast("대기열에 추가했어요"); break;
    case "addpl": addToPlaylistModal([id]); break;
    case "radio-req": reqModal(id); break; // F-25.2
    case "fav": toggleFav(id); break;
    case "qremove": P.removeAt(+b.dataset.i); break;
    case "plremove": { const p = curPlaylist(); if (p) { const items = p.items.slice(); items.splice(+b.dataset.i, 1); savePlaylist(p, { items }); } break; }
    case "go": closeFull(); location.hash = b.dataset.href; break;
    case "pl-rename": playlistModal(curPlaylist()); break;
    case "rule-edit": { const p = curPlaylist(); if (p) ruleModal(p); break; }
    case "pl-decor": decorModal(curPlaylist()); break;
    case "pl-delete": deletePlaylist(curPlaylist()); break;
    case "pl-queue": { const p = curPlaylist(); if (p) { P.addToQueue(p.items.filter((i) => L.byId.has(i))); toast("대기열에 추가했어요"); } break; }
    case "tape-open": location.hash = tapeHref({ id: b.dataset.pl }); break;
    case "tape-delete": { const p = L.playlists.find((x) => x.id === b.dataset.pl); if (p) deletePlaylist(p, true); break; }
    case "ch-play": { const c = b.dataset.ch; if (c) { P.playRadio(c); openFull(); } break; }
    case "ch-req": reqFindModal(b.dataset.ch); break; // F-25.3
    case "box-open": location.hash = "#/box/" + encodeURIComponent(b.dataset.bx); break;
    case "box-play": { const bx = allBoxes().find((x) => x.id === b.dataset.bx), ids = bx ? boxTrackIds(bx) : []; if (ids.length) P.playList(ids, 0, boxCtx(bx), { resume: true }); else toast("빈 상자예요"); break; }
    case "box-del": { const bx = L.boxes.find((x) => x.id === b.dataset.bx); if (bx) deleteBox(bx, true); break; }
    case "tape-play": playTape(b.dataset.pl); break;
    case "sys-play": playSysTape(b.dataset.k); break;
    case "ost-join": ostJoinModal(b.dataset.w); break;
    case "ost-like": { const wk = b.dataset.w, on = !ostLike()[wk], w = ostWork(wk); Prefs.set({ ostLike: { [wk]: on ? true : null } }); toast(on ? `${w ? w.name : "작품"}을(를) 좋아해요` : "좋아요를 취소했어요"); rerender(); break; }
    case "ost-release": ostReleaseModal(b.dataset.w); break;
    case "ost-rename": ostRenameModal(b.dataset.w); break;
    case "ost-drop": ostDropModal(b.dataset.w); break;
    case "ost-play": { const w = ostWork(b.dataset.w); if (w) P.playList(workTracks(w).map((t) => t.id), 0, { type: "collection", name: w.name }); break; }
    case "queue-save": { const ids = P.queue.filter((i) => L.byId.has(i)); if (ids.length) { closeFull(); playlistModal(null, ids, null, contextTape().name); } break; } // 재생 화면: 대기열 그대로(곡·순서) 새 테이프로
    case "temp-save": { const t = sysTape(b.dataset.k); if (t) playlistModal(null, t.pl.items.filter((i) => L.byId.has(i)), null, t.pl.name); break; } // 이번에만 있는 테이프 → 같은 곡·순서로 내 테이프
    case "album-play": case "album-shuffle": { const al = L.albums.get(b.dataset.album); if (al) P.playList(al.tracks.map((t) => t.id), 0, { type: "album", id: al.key, name: al.title }, { shuffle: b.dataset.m === "album-shuffle", randomStart: b.dataset.m === "album-shuffle", resume: b.dataset.m === "album-play" }); break; }
    case "artist-play": case "artist-shuffle": { const r = L.artists.get(b.dataset.artist); if (r) P.playList(artistIds(r), 0, { type: "artist", id: r.name, name: r.name }, { shuffle: b.dataset.m === "artist-shuffle", randomStart: b.dataset.m === "artist-shuffle", resume: b.dataset.m === "artist-play" }); break; }
    case "artist-queue": { const r = L.artists.get(b.dataset.artist); if (r) { P.addToQueue(artistIds(r)); toast("대기열에 추가했어요"); } break; }
    case "artist-follow": toggleFollow(b.dataset.artist); break;
    case "ost-out": if (isOstAlbum(b.dataset.album)) toggleOstAlbum(b.dataset.album); break; // OST인 앨범만 (넣기는 설정의 OST 앨범 고르기에서)
    case "album-queue": { const al = L.albums.get(b.dataset.album); if (al) { P.addToQueue(al.tracks.map((t) => t.id)); toast("대기열에 추가했어요"); } break; }
    case "tape-box": pickBoxModal(b.dataset.pl); break;
    case "tape-unbox": { const pl = tapeById(b.dataset.pl), bx = boxOf(b.dataset.pl); moveTapes([b.dataset.pl], null); if (pl && bx) toast(`「${pl.name}」을(를) 「${bx.name}」 상자에서 꺼냈어요`); break; }
    case "box-rename": boxModal(curBox()); break;
    case "box-hide": { setBoxHidden(b.dataset.bx, true); renderSidebar(); toast("숨겼어요. 설정 → 「기본 상자」에서 다시 보이게 할 수 있어요"); location.hash = "#/playlists"; break; }
    case "box-delete": deleteBox(curBox()); break;
    case "box-queue": { const bx = curBox(); if (bx) { P.addToQueue(boxTrackIds(bx)); toast("대기열에 추가했어요"); } break; }
  }
});
const curPlaylist = () => { const r = route(); return r.name === "playlist" ? L.playlists.find((p) => p.id === r.arg) : null; };
const curBox = () => { const r = route(); return r.name === "box" ? allBoxes().find((b) => b.id === r.arg) : null; };
// 테이프 메뉴 (꾹 누르기·오른쪽 클릭): 상세보기 | 재생, 상자에 넣기·옮기기·꺼내기
function tapeMenu(plId, x, y) {
  const pl = tapeById(plId); if (!pl) return;
  const bx = boxOf(plId);
  if (isSysTape(plId)) { // 시스템·히스토리 테이프는 상자를 옮길 수 없다
    openMenu(x, y, `<div class="mh"><div><b>${esc(pl.name)}</b><span>${bx ? `「${esc(bx.name)}」 안` : "숨긴 상자"} · ${pl.items.length}곡</span></div></div>
      <button data-m="tape-open" data-pl="${esc(plId)}"><i class="ic ic-tape"></i>테이프 상세보기</button>
      <hr>
      <button data-m="tape-play" data-pl="${esc(plId)}"><i class="ic ic-play"></i>재생하기</button>`);
    return;
  }
  openMenu(x, y, `<div class="mh"><div><b>${esc(pl.name)}</b><span>${bx ? `「${esc(bx.name)}」 상자 안` : "상자 밖"} · ${pl.items.length}곡</span></div></div>
    <button data-m="tape-open" data-pl="${esc(plId)}"><i class="ic ic-tape"></i>테이프 상세보기</button>
    <hr>
    <button data-m="tape-play" data-pl="${esc(plId)}"><i class="ic ic-play"></i>재생하기</button>
    <hr>
    <button data-m="tape-box" data-pl="${esc(plId)}"><i class="ic ic-box"></i>${bx ? "다른 상자로 옮기기…" : "상자에 넣기…"}</button>
    ${bx ? `<button data-m="tape-unbox" data-pl="${esc(plId)}"><i class="ic ic-x"></i>상자에서 꺼내기</button>` : ""}
    <hr>
    <button class="danger" data-m="tape-delete" data-pl="${esc(plId)}"><i class="ic ic-trash"></i>삭제하기</button>`);
}
// 상자 메뉴: 상자 열기 | 통째로 재생하기 | 삭제하기 (시스템·히스토리 상자는 지울 수 없다)
function boxMenu(bxId, x, y) {
  const b = allBoxes().find((x) => x.id === bxId); if (!b) return;
  openMenu(x, y, `<div class="mh"><div><b>${esc(b.name)}</b><span>상자 · 테이프 ${boxTapes(b).length}개</span></div></div>
    <button data-m="box-open" data-bx="${esc(b.id)}"><i class="ic ic-box"></i>상자 열기</button>
    <hr>
    <button data-m="box-play" data-bx="${esc(b.id)}"><i class="ic ic-play"></i>통째로 재생하기</button>
    ${b.system ? "" : `<hr><button class="danger" data-m="box-del" data-bx="${esc(b.id)}"><i class="ic ic-trash"></i>삭제하기</button>`}`);
}

// 라디오 탭 채널 카드 메뉴 (F-25.3): 듣기 | 신청하기
function radioChMenu(chId, x, y) {
  const c = Radio.channel(chId); if (!c) return;
  openMenu(x, y, `<div class="mh"><div><b>${esc(c.name)}</b><span>CH ${esc(String(c.no))}</span></div></div>
    <button data-m="ch-play" data-ch="${esc(c.id)}"><i class="ic ic-radio"></i>듣기</button>
    <button data-m="ch-req" data-ch="${esc(c.id)}"><i class="ic ic-plus"></i>신청하기…</button>`);
}

// 시스템 테이프 키(album:… · artist:… · box:… · year-… · genre-… · collection) → 상세 화면 주소
function sysTapeHref(k) {
  const id = k.replace(/^(album|artist|box):/, "");
  return k.startsWith("album:") ? "#/album/" + encodeURIComponent(id) : k.startsWith("artist:") ? "#/artist/" + encodeURIComponent(id) : k.startsWith("box:") ? "#/box/" + encodeURIComponent(id)
    : k.startsWith("year-") ? "#/year/" + k.slice(5) : k.startsWith("genre-") ? "#/genre/" + encodeURIComponent(k.slice(6)) : k.startsWith("lang-") ? "#/lang/" + k.slice(5) : k.startsWith("time-") ? "#/time/" + k.slice(5) : "#/collection";
}
// 지금 듣는 테이프의 상세 화면 주소 (선택한 곡·검색 결과처럼 임의로 만든 테이프면 null)
function nowTapeHref() {
  const k = tapeKey(nowCtx()); if (!k) return null;
  if (tapeById(k)) return tapeHref({ id: k });
  return /^(album:|artist:|box:|year-|genre-|lang-|time-|collection$)/.test(k) ? sysTapeHref(k) : null;
}
// 시스템 테이프(앨범·가수·시대·장르·곡 목록·상자) 메뉴: 테이프 상세보기 | 재생하기
function sysTapeMenu(k, x, y) {
  const t = sysTape(k); if (!t) return;
  if (t.temp) { openMenu(x, y, `<div class="mh"><div><b>${esc(t.pl.name)}</b><span>${U.num(t.pl.items.length)}곡 · 이번에만 있는 테이프</span></div></div><button data-m="sys-play" data-k="${esc(k)}"><i class="ic ic-play"></i>재생하기</button><button data-m="temp-save" data-k="${esc(k)}"><i class="ic ic-plus"></i>테이프로 만들기</button>`); return; }
  const href = sysTapeHref(k);
  openMenu(x, y, `<div class="mh"><div><b>${esc(t.pl.name)}</b><span>${U.num(t.pl.items.length)}곡</span></div></div>
    <button data-m="go" data-href="${href}"><i class="ic ic-tape"></i>테이프 상세보기</button>
    <hr>
    <button data-m="sys-play" data-k="${esc(k)}"><i class="ic ic-play"></i>재생하기</button>`);
}
// 앨범 메뉴: 앨범 상세보기 | 재생하기 · 셔플 재생 · 대기열에 추가 | 아티스트
// OST 작품 메뉴 (우클릭·작품 화면 ⋯ 같은 메뉴): 작품 상세보기 | 재생하기 | 좋아요 · 앨범 추가 · 앨범 빼기 · 이름 바꾸기 | OST에서 해제
// here: 작품 화면에서 열었으면 「작품 상세보기」는 뺀다
function ostWorkMenu(wk, x, y, here) {
  const w = ostWork(wk); if (!w) return;
  const liked = !!ostLike()[wk];
  openMenu(x, y, `<div class="mh">${art(w.rep, 100)}<div><b>${esc(w.name)}</b><span>앨범 ${w.albums.length}장${w.made ? " · 직접 등록" : ""}</span></div></div>
    ${here ? "" : `<button data-m="go" data-href="#/ost/${encodeURIComponent(wk)}"><i class="ic ic-stack"></i>작품 상세보기</button>`}
    <button data-m="ost-play" data-w="${esc(wk)}"><i class="ic ic-play"></i>재생하기</button>
    <hr>
    <button data-m="ost-like" data-w="${esc(wk)}"><i class="ic ${liked ? "ic-heart-fill" : "ic-heart"}"></i>${liked ? "좋아요 취소" : "좋아요"}</button>
    <button data-m="ost-join" data-w="${esc(wk)}"><i class="ic ic-plus"></i>앨범 추가…</button>
    <button data-m="ost-drop" data-w="${esc(wk)}"><i class="ic ic-x"></i>앨범 빼기…</button>
    <button data-m="ost-rename" data-w="${esc(wk)}"><i class="ic ic-pen"></i>이름 바꾸기</button>
    <hr>
    <button data-m="ost-release" data-w="${esc(wk)}" class="danger"><i class="ic ic-x"></i>OST에서 해제</button>`);
}
// OST에서 해제: 작품의 앨범을 모두 OST에서 뺀다 (앨범은 그대로, 일반 앨범으로). 다시 넣으려면 설정의 OST 앨범 고르기
function ostReleaseModal(wk) {
  const w = ostWork(wk); if (!w) return;
  openModal(`<h3>OST에서 해제할까요?</h3><p class="dim" style="margin:0">${esc(w.name)}의 앨범 ${w.albums.length}장을 OST에서 빼요. 앨범과 곡은 그대로 남고 일반 앨범으로 보여요. 설정의 「OST 앨범 고르기」에서 다시 넣을 수 있어요.</p>
    <div class="row-btns"><button class="btn ghost" data-close>취소</button><button class="btn primary" id="ost-rel-ok" style="background:#e06464;color:#fff">해제하기</button></div>`);
  $("#ost-rel-ok").addEventListener("click", () => {
    closeModal();
    // 앨범마다 「뺌」으로 적고 작품에 붙여 둔 것도 푼다 (제목이 맞아도 다시 저절로 들어오지 않게)
    const patchF = {}, patchJ = {};
    for (const a of w.albums) { patchF[a.key] = false; patchJ[a.key] = null; }
    Prefs.set({ ostForce: patchF, ostJoin: patchJ, ostMade: { [wk]: null }, ostLike: { [wk]: null }, ostName: { [wk]: null } });
    toast(`${w.name}을(를) OST에서 해제했어요`);
    if (route().name === "ost" && route().arg === wk) location.hash = "#/osts"; else rerender();
  });
}
// 작품 화면 → 앨범 빼기: 체크를 끈 앨범은 이 작품과 OST에서 빠진다. 「뺌」으로 적어 두므로 제목이 맞아도 다시 저절로 들어오지 않는다
// (창을 닫기 전에 다시 체크하면 원래대로. 다시 넣으려면 「앨범 추가」나 설정의 「OST 앨범 고르기」)
function ostDropModal(wk) {
  const w0 = ostWork(wk); if (!w0) return;
  const albums = w0.albums.slice(), prev = new Map(); // 뺀 앨범의 원래 지정 (되돌리기)
  openModal(`<h3>${esc(w0.name)}에서 앨범 빼기</h3>
    <p class="dimmer" style="margin:-8px 0 12px;font-size:13px">체크를 끈 앨범은 이 작품과 OST에서 빠지고, 제목이 맞아도 다시 저절로 들어오지 않아요.</p>
    <div class="fd-tree ost-pick-list" id="ost-list"></div>
    <div class="fd-foot"><span id="ost-sum"></span><button class="btn" data-close>닫기</button></div>`, "add-modal ost-pick");
  const list = $("#ost-list", modal), sum = $("#ost-sum", modal);
  const draw = () => {
    list.innerHTML = albums.map((a) => `<div class="fd-row" style="--d:0"><button class="fd-check ${prev.has(a.key) ? "off" : "on"}" data-drop="${esc(a.key)}"><span class="box"></span><b>${esc(a.title)}</b><small>${esc(a.artist)}${a.year ? " · " + a.year : ""}</small></button></div>`).join("");
    sum.textContent = `앨범 ${albums.length - prev.size}장${prev.size ? ` · 뺌 ${prev.size}` : ""}`;
    modalOnClose = () => { if (route().name === "ost" && route().arg === wk && !ostWork(wk)) location.hash = "#/osts"; }; // 다 뺐으면 목록으로
  };
  list.addEventListener("click", (e) => {
    const b = e.target.closest("[data-drop]"); if (!b) return;
    const k = b.dataset.drop;
    if (prev.has(k)) { const p = prev.get(k); prev.delete(k); Prefs.set({ ostJoin: { [k]: p.j || null }, ostForce: { [k]: p.f === undefined ? null : p.f } }); draw(); return; }
    prev.set(k, { j: ostJoin()[k], f: ostForce()[k] });
    Prefs.set({ ostJoin: { [k]: null }, ostForce: { [k]: false } }); // 직접 붙인 것도 풀고 「뺌」으로
    draw();
  });
  draw();
}
// 작품 이름 바꾸기: 보이는 이름만 바뀐다 (작품 열쇠·묶는 방식은 그대로). 비우면 원래 이름으로. 직접 등록한 작품은 비울 수 없다
function ostRenameModal(wk) {
  const w = ostWork(wk); if (!w) return;
  const cur = w.name.replace(/^『|』$/g, "");
  openModal(`<h3>작품 이름 바꾸기</h3><p class="dimmer" style="margin:-8px 0 14px;font-size:13px">${w.made ? "새 이름을 적어 주세요." : "비워 두고 저장하면 앨범 제목에서 뽑은 원래 이름으로 돌아가요."}</p>
    <form id="ost-name-form"><input class="field" name="name" maxlength="60" value="${esc(cur)}" placeholder="작품 이름" autocomplete="off"${w.made ? " required" : ""}>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">저장</button></div></form>`);
  $("#ost-name-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = String(new FormData(e.target).get("name") || "").trim().replace(/^『|』$/g, "").trim();
    closeModal();
    if (w.made) { if (name) Prefs.set({ ostMade: { [wk]: { name } } }); }
    else Prefs.set({ ostName: { [wk]: name || null } });
    toast(name ? `이름을 『${name}』(으)로 바꿨어요` : "원래 이름으로 돌렸어요");
    rerender();
  });
}
// 작품 등록: 이름을 적어 빈 작품을 만들고 바로 앨범 추가 창으로. 작품 열쇠는 그 제목 (자동 감지와 같은 열쇠). 앨범을 하나도 안 넣고 닫으면 만들지 않은 것으로 한다
function ostNewModal() {
  openModal(`<h3>작품 등록</h3><p class="dimmer" style="margin:-8px 0 14px;font-size:13px">작품 이름을 적으면 이어서 이 작품에 넣을 앨범을 골라요.</p>
    <form id="ost-new-form"><input class="field" name="name" maxlength="60" placeholder="예: 오늘도 매진했습니다" autocomplete="off" required>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">다음</button></div></form>`);
  $("#ost-new-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = String(new FormData(e.target).get("name") || "").trim().replace(/^『|』$/g, "").trim(); if (!name) return;
    const nk = Ost.keyOf(name);
    const same = ostWorks().find((w) => (nk && w.key === "w:" + nk) || Ost.keyOf(w.name.replace(/^『|』$/g, "")) === nk); // 같은 열쇠(원래 제목)거나 같은 이름
    if (same) { toast(`이미 있는 작품이에요: ${same.name}`); closeModal(); ostJoinModal(same.key); return; }
    // 작품 열쇠를 등록한 제목으로 만든다 → 나중에 이 제목으로 잡히는 OST 앨범도 저절로 이 작품에 들어온다
    const k = Ost.keyOf(name), wk = k ? "w:" + k : "m:" + Date.now().toString(36);
    Prefs.set({ ostMade: { [wk]: { name } } });
    closeModal(); ostJoinModal(wk, true);
  });
}
function albumMenu(key, x, y) {
  const a = L.albums.get(key); if (!a) return;
  openMenu(x, y, `<div class="mh">${art(a, 100)}<div><b>${esc(a.title)}</b><span>${esc(a.artist)} · ${a.tracks.length}곡</span></div></div>
    <button data-m="go" data-href="#/album/${encodeURIComponent(key)}"><i class="ic ic-stack"></i>앨범 상세보기</button>
    <hr>
    <button data-m="album-play" data-album="${esc(key)}"><i class="ic ic-play"></i>재생하기</button>
    <button data-m="album-shuffle" data-album="${esc(key)}"><i class="ic ic-shuffle"></i>셔플 재생</button>
    <button data-m="album-queue" data-album="${esc(key)}"><i class="ic ic-plus"></i>대기열 맨 뒤에 추가</button>
    ${isOstAlbum(key) ? `<hr><button data-m="ost-out" data-album="${esc(key)}"><i class="ic ic-x"></i>OST에서 빼기</button>` : ""}
    <hr>
    ${splitArtists(a.artist).map((n) => `<button data-m="go" data-href="#/artist/${encodeURIComponent(n)}"><i class="ic ic-person"></i>${esc(n)}</button>`).join("")}`);
}
// 아티스트 메뉴: 아티스트 상세보기 | 재생하기 · 셔플 재생 · 대기열에 추가 | 팔로우
function artistMenu(name, x, y) {
  const r = L.artists.get(name); if (!r) return;
  const on = isFollowed(name), k = esc(name);
  openMenu(x, y, `<div class="mh">${art(topAlbumOf(r), 100)}<div><b>${esc(name)}</b><span>소장 ${r.tracks.length}곡</span></div></div>
    <button data-m="go" data-href="#/artist/${encodeURIComponent(name)}"><i class="ic ic-person"></i>아티스트 상세보기</button>
    <hr>
    <button data-m="artist-play" data-artist="${k}"><i class="ic ic-play"></i>재생하기</button>
    <button data-m="artist-shuffle" data-artist="${k}"><i class="ic ic-shuffle"></i>셔플 재생</button>
    <button data-m="artist-queue" data-artist="${k}"><i class="ic ic-plus"></i>대기열 맨 뒤에 추가</button>
    <hr>
    <button data-m="artist-follow" data-artist="${k}"${on ? ' class="on"' : ""}><i class="ic ${on ? "ic-heart-fill" : "ic-heart"}"></i>${on ? "팔로우 그만하기" : "팔로우"}</button>`);
}
// 아티스트 곡: 상세 화면 「소장한 모든 곡」과 같은 순서
const artistIds = (r) => r.tracks.slice().sort(trackCmp(libSort.artistSongs)).map((t) => t.id);

const modal = $("#modal");
// ───────── 라디오 신청곡 (F-25) ─────────
// 신청 창: 곡 하나 + 채널 하나 + 사연(비워도 됨, 100자까지). 그 방송 날에 이미 신청한 채널은 「오늘 신청함」으로 고를 수 없다 (F-25.4)
async function reqModal(id, pre) { // pre: 채널 카드에서 신청한 채널 (F-25.3) — 채널 고르기 없이 그 채널로
  const t = L.byId.get(id); if (!t) return;
  const day = Radio.reqDay(Radio.now()), done = new Set();
  try { ((await API.radioReqs(day)) || []).forEach((q) => { if (q.day === day) done.add(q.ch); }); }
  catch (e) { toast("폰에 닿지 않아 신청할 수 없어요"); return; }
  const when = new Date(Radio.now()).getHours() >= Radio.CUTOFF ? "내일 23시" : "오늘 23시";
  const fixed = pre && Radio.channel(pre);
  openModal(`<h3>라디오에 신청</h3>
    <div class="req-song">${art(t, 100)}<div><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div></div>
    ${fixed ? `<div class="req-to">${Radio.plate(fixed)}<b>${esc(fixed.name)}</b><small>에 신청해요</small></div>` : `<p class="req-label">어느 채널에 신청할까요?</p>
    <div class="req-chs">${Radio.channels().map((c) => `<button type="button" class="req-ch" data-ch="${esc(c.id)}"${done.has(c.id) ? " disabled" : ""}>${Radio.plate(c)}<b>${esc(c.name)}</b>${done.has(c.id) ? "<small>오늘 신청함</small>" : ""}</button>`).join("")}</div>`}
    <p class="req-label">사연 <small>비워도 돼요 · 라디오에서 그대로 읽어 드려요</small></p>
    <textarea class="field" id="req-story" data-nofocus maxlength="${Radio.STORY_MAX}" rows="3" placeholder="예: 오늘 생일이에요"></textarea>
    <div class="req-count"><span id="req-n">0</span> / ${Radio.STORY_MAX}</div>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button type="button" class="btn primary" id="req-send" disabled>신청하기</button></div>`, "req-modal");
  let ch = fixed ? pre : null;
  const send = $("#req-send", modal), story = $("#req-story", modal);
  if (fixed) send.disabled = false;
  $$(".req-ch", modal).forEach((b) => b.addEventListener("click", () => { ch = b.dataset.ch; $$(".req-ch", modal).forEach((x) => x.classList.toggle("on", x === b)); send.disabled = false; }));
  story.addEventListener("input", () => ($("#req-n", modal).textContent = story.value.length));
  send.addEventListener("click", async () => {
    send.disabled = true;
    try { await Radio.request(ch, id, story.value); closeModal(); toast(`신청했어요. ${when}에 편성을 알려 드려요`); }
    catch (e) { send.disabled = false; toast(e && e.message === "already" ? "이 채널엔 이미 신청했어요" : "폰에 닿지 않아 신청하지 못했어요"); }
  });
}
// 채널 카드 「신청하기」 (F-25.3): 곡을 찾아 고르면 그 채널이 골라진 신청 창
async function reqFindModal(ch) {
  const day = Radio.reqDay(Radio.now());
  try { if (((await API.radioReqs(day)) || []).some((q) => q.day === day && q.ch === ch)) { toast("이 채널엔 오늘 이미 신청했어요"); return; } }
  catch (e) { toast("폰에 닿지 않아 신청할 수 없어요"); return; }
  openModal(`<h3>신청할 곡 찾기</h3>
    <div class="search-box"><i class="ic ic-search"></i><input type="search" id="req-q" placeholder="제목·아티스트로 찾기 (초성도)" autocomplete="off" spellcheck="false"></div>
    <div class="req-found" id="req-found"></div>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>닫기</button></div>`, "req-modal");
  const inp = $("#req-q", modal), box = $("#req-found", modal);
  const draw = () => {
    if (!box.isConnected) return; // 적자마자 닫았으면
    const raw = inp.value.trim(), q = U.norm(raw), cho = q && U.isChoQuery(raw);
    if (!q) { box.innerHTML = `<p class="dimmer req-empty">신청할 곡을 찾아 골라 주세요</p>`; return; }
    const hit = (t) => { const n = U.norm(t.title + " " + t.artist); return (cho ? U.chosung(n) : n).includes(q); };
    const T = L.tracks.filter(hit).slice(0, 50);
    box.innerHTML = T.length ? T.map((t) => `<button type="button" class="req-hit" data-id="${esc(t.id)}">${art(t, 64)}<span><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></span></button>`).join("") : `<p class="dimmer req-empty">찾는 곡이 없어요</p>`;
  };
  inp.addEventListener("input", U.debounce(draw, 120));
  draw();
  box.addEventListener("click", (e) => { const b = e.target.closest("[data-id]"); if (b) reqModal(b.dataset.id, ch); });
}
// 신청곡 편성 공지 (F-25.5·6): 발표된(전날 23시가 지난) 방송 날마다 한 장, 라디오 채널 홈페이지 공지사항처럼.
// i: 최근 것부터 몇 번째 공지. 아래에서 이전·다음 공지로 넘긴다. 발표 전 신청(대기 중)은 보이지 않는다
async function reqNoticeModal(i) {
  let Q;
  try { await Radio.announce(); Q = (await API.radioReqs(Radio.dayKey(Radio.now() - 31 * Radio.DAY))) || []; }
  catch (e) { toast("폰에 닿지 않아 열 수 없어요"); return; }
  const t = Radio.now(), A = Q.filter((q) => (q.state === "ok" || q.state === "fail") && Radio.announceAt(q.day) <= t);
  const days = [...new Set(A.map((q) => q.day))].sort().reverse();
  if (!days.length) {
    openModal(`<div class="notice"><div class="notice-head"><h3>신청곡 편성</h3></div>
      <div class="notice-body"><p>아직 발표된 공지가 없어요.</p><p class="dimmer">신청한 곡은 신청한 날 23시에 다음 날 편성을 알려 드려요.</p></div>
      <div class="row-btns"><button type="button" class="btn primary" data-close>닫기</button></div></div>`, "req-notice");
    return;
  }
  const k = Math.max(0, Math.min(days.length - 1, i || 0)), day = days[k], D = A.filter((q) => q.day === day);
  const p2 = (n) => String(n).padStart(2, "0"), md = (key) => { const [, m, d] = key.split("-").map(Number); return `${m}월 ${d}일`; };
  const at = new Date(Radio.announceAt(day)), posted = `${at.getFullYear()}.${p2(at.getMonth() + 1)}.${p2(at.getDate())} 23:00`;
  const hm = (ms) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const song = (q) => { const tr = L.byId.get(q.song); return tr ? `${esc(tr.title)} - ${esc(tr.artist)}` : "지워진 곡"; };
  const chOf = (id) => Radio.channel(id), chName = (id) => { const c = chOf(id); return c ? `CH ${c.no} ${esc(c.name)}` : "지워진 채널"; };
  const noOf = (id) => { const c = chOf(id); return c ? c.no : 1e9; };
  const ok = D.filter((q) => q.state === "ok").sort((a, b) => noOf(a.ch) - noOf(b.ch) || a.start - b.start), fail = D.filter((q) => q.state === "fail");
  const chs = [...new Set(ok.map((q) => q.ch))];
  openModal(`<div class="notice">
    <div class="notice-head"><span class="notice-tag">공지</span><h3>${md(day)} 신청곡 편성 안내</h3><small>라디오 편성팀 · ${posted}</small></div>
    <div class="notice-body">
      <p>신청해 주신 곡의 편성을 알려 드립니다.</p>
      ${chs.map((c) => `<div class="notice-ch"><b>■ ${chName(c)}</b>${ok.filter((q) => q.ch === c).map((q) => `<p><span class="notice-time">${hm(q.start)}</span>${song(q)}</p>`).join("")}</div>`).join("")}
      ${fail.length ? `<div class="notice-ch notice-fail"><b>※ 편성되지 못한 곡</b>${fail.map((q) => `<p>${song(q)} (${chName(q.ch)})<br><span>→ ${esc(q.reason || "")}</span></p>`).join("")}</div>` : ""}
    </div>
    <div class="notice-foot">
      ${k + 1 < days.length ? `<button type="button" class="notice-nav" data-notice="${k + 1}">◂ ${md(days[k + 1])} 공지</button>` : "<span></span>"}
      ${k > 0 ? `<button type="button" class="notice-nav" data-notice="${k - 1}">${md(days[k - 1])} 공지 ▸</button>` : "<span></span>"}
    </div>
    <div class="row-btns"><button type="button" class="btn primary" data-close>닫기</button></div></div>`, "req-notice");
  $$("[data-notice]", modal).forEach((b) => b.addEventListener("click", () => reqNoticeModal(+b.dataset.notice)));
}

function openModal(html, cls) {
  modalOnClose = null; // 앞 창의 닫힘 처리가 새 창에 남지 않게
  modal.classList.remove("pop", "up");
  modal.innerHTML = `<div class="modal-box${cls ? " " + cls : ""}">${html}</div>`; modal.hidden = false;
  const f = $("input:not([data-nofocus]),textarea:not([data-nofocus])", modal); // data-nofocus: 눌러야 적게 (폰 키보드가 바로 올라오지 않게)
  if (f) setTimeout(() => { f.focus(); if (f.setSelectionRange && /^(text|search|url|tel|password|)$/.test(f.type || "")) f.setSelectionRange(f.value.length, f.value.length); }, 30); // 체크상자 등은 글자 선택이 없다
}
// 설정 → OST 모드 → 「OST 앨범 고르기」: 체크하면 OST에 넣고 끄면 뺀다 (제목 규칙으로 잡힌 앨범도 뺄 수 있다)
// 찾기 전에는 지금 OST인 앨범과 직접 뺀 앨범을, 찾으면 제목·아티스트가 맞는 모든 앨범을 보여 준다
function ostPickModal() {
  openModal(`<h3>OST 앨범 고르기</h3>
    <p class="dimmer" style="margin:-8px 0 12px;font-size:13px">체크하면 OST에 넣고, 끄면 빼요. 제목으로 자동으로 잡힌 앨범도 뺄 수 있어요.</p>
    <div class="search-box"><i class="ic ic-search"></i><input type="search" id="ost-q" placeholder="앨범 제목·아티스트로 찾기 (초성도)" autocomplete="off" spellcheck="false"></div>
    <div class="fd-tree ost-pick-list" id="ost-list"></div>
    <div class="fd-foot"><span id="ost-sum"></span><button class="btn" data-close>닫기</button></div>`, "add-modal ost-pick");
  const inp = $("#ost-q", modal), list = $("#ost-list", modal), sum = $("#ost-sum", modal);
  const draw = () => {
    const F = ostForce(), q = U.norm(inp.value), cho = q && U.isChoQuery(inp.value.trim());
    const hit = (a) => { const n = U.norm(a.title + " " + a.artist); return (cho ? U.chosung(n) : n).includes(q); };
    const all = Array.from(L.albums.values());
    const A = (q ? all.filter(hit) : all.filter((a) => isOstAlbum(a.key) || F[a.key] === false))
      .sort((a, b) => isOstAlbum(b.key) - isOstAlbum(a.key) || ko.compare(a.title, b.title)).slice(0, 300);
    list.innerHTML = A.length ? A.map((a) => {
      const j = ostJoin()[a.key], jw = j && ostWork(j.w);
      const on = isOstAlbum(a.key), how = jw ? ` · ${jw.name}에 붙임` : F[a.key] === true ? " · 직접 넣음" : F[a.key] === false ? " · 직접 뺌" : on ? " · 자동" : "";
      return `<div class="fd-row" style="--d:0"><button class="fd-check ${on ? "on" : "off"}" data-ost-album="${esc(a.key)}"><span class="box"></span><b>${esc(a.title)}</b><small>${esc(a.artist)}${how}</small></button></div>`;
    }).join("") : `<p class="dimmer" style="padding:14px">${q ? "찾는 앨범이 없어요" : "OST 앨범이 없어요. 위에서 찾아 넣어 주세요"}</p>`;
    const n = all.filter((a) => isOstAlbum(a.key)).length, put = Object.values(F).filter((v) => v === true).length, out = Object.values(F).filter((v) => v === false).length;
    sum.textContent = `OST 앨범 ${U.num(n)}장${put ? ` · 직접 넣음 ${put}` : ""}${out ? ` · 직접 뺌 ${out}` : ""}`;
  };
  inp.addEventListener("input", U.debounce(draw, 120));
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-ost-album]"); if (!b) return; toggleOstAlbum(b.dataset.ostAlbum, true); draw(); });
  draw();
}
// 설정 → 연주곡 → 「연주 아티스트 고르기」「연주 앨범 고르기」 (F-22.1): 체크하면 지정, 끄면 풀기
// 찾기 전에는 지금 지정된 것을, 찾으면 이름(앨범은 제목·아티스트)이 맞는 것을 보여 준다.
// 연주 아티스트의 앨범은 아티스트 쪽에서 풀어야 하므로 앨범 목록에서는 켜진 채로 막아 둔다
function instPickModal(kind) {
  const album = kind === "album", what = album ? "앨범" : "아티스트";
  openModal(`<h3>연주 ${what} 고르기</h3>
    <p class="dimmer" style="margin:-8px 0 12px;font-size:13px">체크한 ${what}의 곡은 장르에서 「연주곡」으로 보이고 작은 높은음자리표가 붙어요.</p>
    <div class="search-box"><i class="ic ic-search"></i><input type="search" id="ost-q" placeholder="${album ? "앨범 제목·아티스트로" : "아티스트 이름으로"} 찾기 (초성도)" autocomplete="off" spellcheck="false"></div>
    <div class="fd-tree ost-pick-list" id="ost-list"></div>
    <div class="fd-foot"><span id="ost-sum"></span><button class="btn" data-close>닫기</button></div>`, "add-modal ost-pick inst-pick");
  const inp = $("#ost-q", modal), list = $("#ost-list", modal), sum = $("#ost-sum", modal);
  const draw = () => {
    const q = U.norm(inp.value), cho = q && U.isChoQuery(inp.value.trim());
    const hit = (s) => { const n = U.norm(s); return (cho ? U.chosung(n) : n).includes(q); };
    let rows, n;
    if (album) {
      const all = Array.from(L.albums.values()), byArtist = (a) => isInst(splitArtists(a.artist)[0]);
      const A = (q ? all.filter((a) => hit(a.title + " " + a.artist)) : all.filter((a) => isInstAlbumKey(a.key)))
        .sort((a, b) => isInstAlbum(b) - isInstAlbum(a) || ko.compare(a.title, b.title)).slice(0, 300);
      rows = A.map((a) => {
        const lock = byArtist(a), on = lock || isInstAlbumKey(a.key);
        return `<div class="fd-row" style="--d:0"><button class="fd-check ${on ? "on" : "off"}" data-inst-album="${esc(a.key)}"${lock ? " disabled" : ""}><span class="box"></span><b>${esc(a.title)}</b><small>${esc(a.artist)}${lock ? " · 연주 아티스트" : ""}</small></button></div>`;
      });
      n = all.filter((a) => isInstAlbumKey(a.key)).length;
    } else {
      const all = Array.from(L.artists.keys());
      const A = (q ? all.filter(hit) : all.filter(isInst)).sort((a, b) => isInst(b) - isInst(a) || ko.compare(a, b)).slice(0, 300);
      rows = A.map((name) => `<div class="fd-row" style="--d:0"><button class="fd-check ${isInst(name) ? "on" : "off"}" data-inst-artist="${esc(name)}"><span class="box"></span><b>${esc(name)}</b><small>소장 ${U.num(L.artists.get(name).tracks.length)}곡</small></button></div>`);
      n = all.filter(isInst).length;
    }
    list.innerHTML = rows.length ? rows.join("") : `<p class="dimmer" style="padding:14px">${q ? `찾는 ${what}이 없어요` : `연주 ${what}이 없어요. 위에서 찾아 넣어 주세요`}</p>`;
    sum.textContent = `연주 ${what} ${U.num(n)}${album ? "장" : "명"}`;
  };
  inp.addEventListener("input", U.debounce(draw, 120));
  list.addEventListener("click", (e) => {
    const b = e.target.closest("[data-inst-album], [data-inst-artist]"); if (!b || b.disabled) return;
    if (b.dataset.instAlbum) toggleInstAlbum(b.dataset.instAlbum); else toggleInst(b.dataset.instArtist);
    draw();
  });
  draw();
}
// OST 작품 화면 → 앨범 추가: 고른 앨범을 이 작품에 직접 붙인다 (원래 앨범들 뒤에 놓인다)
// 찾기 전에는 이 작품의 앨범을, 찾으면 제목·아티스트가 맞는 모든 앨범을 보여 준다. 규칙으로 들어온 앨범은 여기서 뺄 수 없다
function ostJoinModal(wk, fresh) {
  const w0 = ostWork(wk), mk = ostMade()[wk], title = w0 ? w0.name : mk ? `『${mk.name}』` : ""; if (!title) return;
  openModal(`<h3>${esc(title)}에 앨범 추가</h3>
    <p class="dimmer" style="margin:-8px 0 12px;font-size:13px">체크한 앨범을 이 작품에 넣어요. 원래 앨범들 뒤에 놓여요.</p>
    <div class="search-box"><i class="ic ic-search"></i><input type="search" id="ost-q" placeholder="앨범 제목·아티스트로 찾기 (초성도)" autocomplete="off" spellcheck="false"></div>
    <div class="fd-tree ost-pick-list" id="ost-list"></div>
    <div class="fd-foot"><span id="ost-sum"></span><button class="btn" data-close>닫기</button></div>`, "add-modal ost-pick");
  const inp = $("#ost-q", modal), list = $("#ost-list", modal), sum = $("#ost-sum", modal);
  const draw = () => {
    const J = ostJoin(), W = ostWorks(), w = ostWork(wk), q = U.norm(inp.value), cho = q && U.isChoQuery(inp.value.trim());
    const inW = new Set(w ? w.albums.map((a) => a.key) : []), workOf = new Map();
    W.forEach((x) => x.albums.forEach((a) => workOf.set(a.key, x)));
    const hit = (a) => { const n = U.norm(a.title + " " + a.artist); return (cho ? U.chosung(n) : n).includes(q); };
    const A = q ? Array.from(L.albums.values()).filter(hit).sort((a, b) => inW.has(b.key) - inW.has(a.key) || ko.compare(a.title, b.title)).slice(0, 300) : (w ? w.albums : []);
    list.innerHTML = A.length ? A.map((a) => {
      const mine = !!(J[a.key] && J[a.key].w === wk), on = inW.has(a.key), other = !on && workOf.get(a.key);
      const how = mine ? " · 직접 넣음" : on ? " · 원래 앨범" : other ? ` · ${other.name}에 있음` : ostForce()[a.key] === false ? " · OST에서 뺀 앨범" : "";
      return `<div class="fd-row" style="--d:0"><button class="fd-check ${on ? "on" : "off"}" data-join="${esc(a.key)}"${on && !mine ? " disabled" : ""}><span class="box"></span><b>${esc(a.title)}</b><small>${esc(a.artist)}${esc(how)}</small></button></div>`;
    }).join("") : `<p class="dimmer" style="padding:14px">${q ? "찾는 앨범이 없어요" : "위에서 넣을 앨범을 찾아 주세요"}</p>`;
    const n = Object.values(J).filter((x) => x && x.w === wk).length;
    modalOnClose = () => { // 직접 등록한 작품에 앨범이 하나도 없으면 지운다. 막 만든 작품은 다 고르면 그 작품 화면으로
      const has = !!ostWork(wk);
      if (!has && ostMade()[wk]) { Prefs.set({ ostMade: { [wk]: null }, ostLike: { [wk]: null } }); if (fresh) toast("앨범을 고르지 않아 작품을 만들지 않았어요"); }
      else if (fresh && has) location.hash = "#/ost/" + encodeURIComponent(wk);
    };
    sum.textContent = `앨범 ${w ? w.albums.length : 0}장${n ? ` · 직접 넣음 ${n}` : ""}`;
  };
  inp.addEventListener("input", U.debounce(draw, 120));
  list.addEventListener("click", (e) => {
    const b = e.target.closest("[data-join]"); if (!b || b.disabled) return;
    const k = b.dataset.join, J = ostJoin();
    if (J[k] && J[k].w === wk) Prefs.set({ ostJoin: { [k]: null } }); // 직접 넣은 것 빼기
    else Prefs.set({ ostJoin: { [k]: { w: wk } }, ostForce: { [k]: null } });
    draw();
  });
  draw();
}
let modalOnClose = null; // 창이 닫힐 때 한 번 (앨범 추가 창의 빈 작품 정리 등)
function closeModal() {
  const ost = !!$(".ost-pick", modal), fn = modalOnClose; modalOnClose = null;
  modal.hidden = true; modal.innerHTML = ""; modal.classList.remove("pop", "up");
  if (fn) fn();
  if (ost) rerender();
}
modal.addEventListener("click", (e) => { if (e.target === modal || e.target.closest("[data-close]")) closeModal(); });
// 방금 연 창을 누른 단추 바로 아래에 붙인다 (PC만, 폰은 가운데 창 그대로). 단추에서 펼쳐지는 느낌이 나게 꼬리가 단추를 가리키고,
// 아래 자리가 모자라면 위로 연다. 바깥은 어둡게 덮지 않되 바깥을 누르면 닫히는 것은 같다
function anchorModal(el) {
  if (!el || isMobile() || modal.hidden) return;
  const box = $(".modal-box", modal); if (!box) return;
  modal.classList.add("pop");
  const r = el.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, pad = 8, gap = 10, cx = r.left + r.width / 2;
  const left = Math.max(pad, Math.min(innerWidth - w - pad, cx - w / 2));
  const up = r.bottom + gap + h > innerHeight - pad && r.top - gap - h >= pad;
  modal.classList.toggle("up", up);
  box.style.left = left + "px";
  box.style.top = (up ? r.top - gap - h : r.bottom + gap) + "px";
  box.style.setProperty("--ax", Math.max(16, Math.min(w - 16, cx - left)) + "px");
}
addEventListener("resize", () => { if (modal.classList.contains("pop")) closeModal(); }); // 단추가 움직이면 꼬리가 어긋나므로 닫는다

// name: 새로 만들 때 처음 적혀 있을 제목 (이번에만 있는 테이프를 테이프로 만들 때)
function playlistModal(p, thenAdd, intoBox, name) {
  // 빈 테이프를 꺼내 놓고 마스킹 테이프에 바로 제목을 적는다
  const pl = p || { id: "new", name: name || "", items: thenAdd || [] };
  const band = p ? bandTrack(p) : thenAdd && thenAdd.length ? L.byId.get(thenAdd[0]) : null;
  // 새로 만들 때는 우상단에서 조건 테이프로 바꿔 만들 수 있다 (곡을 담으며 만들 때는 직접 고른 곡이 있으니 뺀다)
  const ruleBtn = !p && !(thenAdd && thenAdd.length) ? `<button type="button" class="btn ghost modal-head-btn" data-act="new-rule"${intoBox ? ` data-into="${esc(intoBox)}"` : ""} title="조건을 걸어 두면 곡이 저절로 채워지는 테이프"><i class="ic ic-stack"></i>조건 테이프</button>` : "";
  openModal(`<div class="modal-head"><h3>${p ? "테이프 고치기" : "새 테이프"}</h3>${ruleBtn}</div>
    <p class="dimmer" style="margin:-8px 0 14px;font-size:13px">마스킹 테이프에 제목을 적어 주세요</p>
    <div class="tape-edit-wrap">${cassette(pl, band, { editName: true, noHeart: true })}</div>
    <form id="pl-form"><textarea class="field" name="desc" maxlength="300" placeholder="이 테이프에 대한 메모 (선택)">${esc(p ? p.desc || "" : "")}</textarea>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">${p ? "저장" : "만들기"}</button></div></form>`, "wide");
  const nameIn = $(".mtape-input", modal);
  if (nameIn) {
    let warned = false;
    const fit = () => {
      // 한글을 조합하는 중에는 자르지 않는다 (조합이 끝나면 다시 본다)
      let v = nameIn.value, cut = false;
      while (U.labelEm(v) > MT_MAX_EM) { v = Array.from(v).slice(0, -1).join(""); cut = true; }
      if (cut) { nameIn.value = v; if (!warned) { warned = true; toast("테이프 제목은 여기까지 적을 수 있어요"); } }
      // 적는 칸은 다 만든 테이프의 라벨보다 조금 좁다(6.2글자폭). 한도까지 적어도 다 보이게 그만큼 더 줄인다
      const k = Math.min(1, 6.2 / (U.labelEm(nameIn.value) || 1));
      nameIn.style.fontSize = k < 1 ? (8 * k).toFixed(2) + "cqw" : "";
    };
    nameIn.addEventListener("input", (e) => { if (!e.isComposing) fit(); });
    nameIn.addEventListener("compositionend", fit);
    fit();
  }
  $("#pl-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (nameIn) { const v = nameIn.value; while (U.labelEm(nameIn.value) > MT_MAX_EM) nameIn.value = Array.from(nameIn.value).slice(0, -1).join(""); if (v !== nameIn.value) toast("테이프 제목이 길어 뒷부분을 줄였어요"); }
    const fd = new FormData(e.target); const name = String(fd.get("name")).trim(); const desc = String(fd.get("desc")).trim();
    if (!name) return;
    closeModal();
    if (p) { savePlaylist(p, { name, desc }); return; }
    try {
      const np = await API.createPlaylist(name, thenAdd || []);
      np.desc = desc; if (desc) API.updatePlaylist(np.id, { desc }).catch(() => {});
      L.playlists.push(np); renderSidebar();
      const bx = intoBox && L.boxes.find((x) => x.id === intoBox);
      if (bx) { moveTapes([np.id], bx, true); toast(`「${bx.name}」 상자에 새 테이프를 넣었어요`); }
      else if (thenAdd && thenAdd.length) toast(`「${name}」에 담았어요`);
      closeFull(); location.hash = "#/playlist/" + encodeURIComponent(np.id); // 어디서 만들든 새 테이프 화면으로 바로
    } catch (err) { toast("만들지 못했어요: " + err.message); }
  });
}
// 조건 테이프 만들기·고치기: 걸어 둔 조건을 모두 만족하는 곡이 저절로 채워진다. 고르는 동안 맞는 곡 수를 바로 보여 준다
// opts(새로 만들 때): name 처음 적혀 있을 이름, intoBox 만들고 넣을 상자
// 조건 칸 (조건 테이프와 오늘의 믹스 제외 조건이 같이 쓴다). 순서·곡 수 칸은 조건 테이프에서만
function ruleFields(r, withSort) {
  const v = (k) => (r[k] == null ? "" : esc(String(r[k])));
  // 장르는 화면에 보이는 장르(연주곡·OST 포함)를 칩으로. 예전 글자 조건(r.genre)은 그 글자가 든 장르를 골라 둔 칩으로 바꾼다
  const genres = allGenres().map((x) => x.name), pick = Array.isArray(r.genres) ? r.genres.slice() : [];
  if (r.genre) { const n = U.norm(r.genre); genres.forEach((g) => { if (U.norm(g).includes(n) && !pick.includes(g)) pick.push(g); }); }
  pick.forEach((g) => { if (!genres.includes(g)) genres.push(g); }); // 지금은 곡이 없는 장르도 고른 채로 보이게
  const langOpt = [["", "상관없음"], ["ko", "한국어"], ["ja", "일본어"], ["en", "영어"], ["etc", "기타"]];
  // 시대 칩 (F-05.4): 라이브러리에 있는 곡의 발매 연대만
  const decPick = Array.isArray(r.decades) ? r.decades.map(Number) : [];
  const decades = Array.from(new Set(L.tracks.filter((t) => t.year > 0).map((t) => Math.floor(t.year / 10) * 10).concat(decPick))).sort((a, b) => a - b);
  const numIn = (k, ph) => `<input class="field" type="number" inputmode="numeric" min="0" name="${k}" value="${v(k)}" placeholder="${ph}">`;
  return `<label><span>언어</span><span class="select"><select name="lang">${langOpt.map(([k, n]) => `<option value="${k}"${(r.lang || "") === k ? " selected" : ""}>${n}</option>`).join("")}</select></span></label>
      <div class="rf-checks"><label><input type="checkbox" name="ost"${r.ost ? " checked" : ""}> OST만</label><label><input type="checkbox" name="fav"${r.fav ? " checked" : ""}> 아끼는 곡만</label></div>
      <div class="rf-wide rf-genres"><span>장르 <small>여러 개 고르면 그중 하나라도 맞는 곡</small></span><div class="rf-chips">${genres.map((g) => `<label class="rf-chip"><input type="checkbox" name="genres" value="${esc(g)}"${pick.includes(g) ? " checked" : ""}><span>${esc(g)}</span></label>`).join("")}</div></div>
      ${decades.length ? `<div class="rf-wide rf-genres"><span>시대 <small>여러 개 고르면 그중 하나라도 맞는 곡</small></span><div class="rf-chips">${decades.map((d) => `<label class="rf-chip"><input type="checkbox" name="decades" value="${d}"${decPick.includes(d) ? " checked" : ""}><span>${d}년대</span></label>`).join("")}</div></div>` : ""}
      ${tagField("keywords", "키워드", ruleList(r, "keywords", "keyword"), "제목·아티스트·앨범에 든 글자 (초성도)")}
      ${tagField("artists", "아티스트", ruleList(r, "artists", "artist"), "이 글자가 든 아티스트", true)}
      <div class="rf-range"><span>발매 연도</span>${numIn("yearFrom", "부터")}<i>~</i>${numIn("yearTo", "까지")}</div>
      <div class="rf-range"><span>들은 횟수</span>${numIn("playsMin", "이상")}<i>~</i>${numIn("playsMax", "이하")}</div>
      <div class="rf-range"><span>최근 들인 곡</span>${numIn("addedDays", "며칠")}<i>일 안</i></div>
      <div class="rf-range"><span>안 들은 지</span>${numIn("idleDays", "며칠")}<i>일 넘게</i></div>
      ${withSort ? `<label><span>순서</span><span class="select"><select name="sort">${RULE_SORTS.map(([k, n]) => `<option value="${k}"${(r.sort || "plays") === k ? " selected" : ""}>${n}</option>`).join("")}</select></span></label>
      <label><span>최대 곡 수</span>${numIn("limit", "비우면 제한 없음")}</label>` : ""}`;
}
// 여러 개 적는 칸 (아티스트·키워드, F-05.5): 적고 Enter(또는 쉼표)를 누르면 칩이 되고 ×로 뺀다.
// 칩은 숨은 입력(name=many)에 담기고, 적는 칸(name=one)에 남은 글자도 읽을 때 함께 넣는다 (Enter 없이 저장해도)
const TAG_ONE = { keywords: "keyword", artists: "artist", tapes: "tapeQ", works: "workQ" }; // tapeQ·workQ: 테이프·작품 찾는 글자 (읽지 않음)
// 목록에서만 고르는 칸: 칩의 값이 id(테이프 id·작품 열쇠)이고 보이는 것은 이름
const ID_PICK = new Set(["tapes", "works"]);
// 칩: 값(숨은 입력)과 보이는 이름. 테이프는 값이 id, 이름이 테이프 이름
const tagChip = (many, x, label) => `<span class="rf-tag"><input type="hidden" name="${many}" value="${esc(x)}">${esc(label == null ? x : label)}<button type="button" class="rf-tag-x" aria-label="「${esc(label == null ? x : label)}」 빼기">×</button></span>`;
function tagField(many, label, list, ph, pick, hint) {
  return `<div class="rf-wide rf-tags" data-many="${many}">${label == null ? "" : `<span>${label} <small>${hint || "여러 개면 그중 하나라도 맞는 곡 · 적고 Enter"}</small></span>`}
    <div class="rf-tagbox">${list.map((x) => (Array.isArray(x) ? tagChip(many, x[0], x[1]) : tagChip(many, x))).join("")}<input class="rf-tagin" name="${TAG_ONE[many]}" placeholder="${ph}" autocomplete="off" enterkeyhint="done"></div>
    ${pick ? `<div class="rf-pick" hidden></div>` : ""}</div>`;
}
// 아티스트 고르기 목록 (F-05.5): 칸을 누르면 칸이 창 위로 올라가고 그 아래에 소장 아티스트가 체크 목록으로 뜬다.
// 적은 글자(초성도)로 좁히고, 누르면 칩을 넣거나 뺀다. 브라우저 추천 목록(datalist)은 키보드에 가려 쓰지 않음
const PICK_MAX = 60;
function pickRender(box) {
  const pick = box.querySelector(".rf-pick"), inp = box.querySelector(".rf-tagin"), many = box.dataset.many;
  if (!pick || pick.hidden) return;
  const tapes = ID_PICK.has(many);
  const have = new Set([...box.querySelectorAll(`input[name="${many}"]`)].map((i) => (tapes ? i.value : U.norm(i.value))));
  const raw = inp.value.trim(), q = U.norm(raw), cho = q && U.isChoQuery(raw);
  const hit = (a) => !q || (cho ? U.chosung(U.norm(a.name)) : U.norm(a.name)).includes(q);
  // 테이프: 내 테이프 중 골라도 곡이 그대로인 것은 빼고(F-05.6, 고른 것은 남김), 이름 순 / 아티스트: 곡 많은 순
  const ids = many === "works" ? ostWorks().map((w) => ({ v: w.key, name: w.name, n: workTracks(w).length })).sort((a, b) => String(a.name).localeCompare(String(b.name), "ko", { numeric: true }))
    : tapes ? myTapes().map((p) => ({ v: p.id, name: p.name, n: (p.items || []).length })) : null;
  const src = ids ? ids.filter((x) => have.has(x.v) || !box._allow || box._allow.has(x.v))
    : listedArtists().map((a) => ({ v: a.name, name: a.name, n: a.tracks.length })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "ko"));
  const all = src.filter(hit), list = all.slice(0, PICK_MAX);
  pick.innerHTML = list.length ? list.map((a) => { const on = have.has(tapes ? a.v : U.norm(a.v));
    return `<button type="button" class="rf-pick-it${on ? " on" : ""}" data-a="${esc(a.v)}" data-label="${esc(a.name)}" aria-pressed="${on}"><i>${on ? "✓" : ""}</i><span>${esc(a.name)}</span><small>${U.num(a.n)}곡</small></button>`; }).join("")
      + (all.length > list.length ? `<p class="rf-pick-more">${U.num(all.length - list.length)}개 더 있음 · 글자를 더 적어 좁히기</p>` : "")
    : `<p class="rf-pick-more">${many === "works" ? "맞는 작품이 없음" : tapes ? "맞는 테이프가 없음" : "맞는 아티스트가 없음 · Enter로 적은 글자를 그대로 넣기"}</p>`;

}
function pickOpen(inp) {
  const box = inp.closest(".rf-tags"), pick = box && box.querySelector(".rf-pick"); if (!pick) return;
  if (pick.hidden) { pick.hidden = false; pickRender(box); }
  const up = () => box.scrollIntoView({ block: "start", behavior: "smooth" }); // 칸을 창 위로 (아래 목록이 보이게)
  requestAnimationFrame(up); setTimeout(up, 350); // 폰은 키보드가 올라와 창 높이가 바뀐 뒤에 한 번 더
}
document.addEventListener("focusin", (e) => { const inp = e.target.closest && e.target.closest(".rf-tagin"); if (inp) pickOpen(inp); });
document.addEventListener("focusout", (e) => {
  const box = e.target.closest && e.target.closest(".rf-tags"); if (!box) return;
  setTimeout(() => { const pick = box.querySelector(".rf-pick"); if (pick && !box.contains(document.activeElement)) pick.hidden = true; }, 0);
});
document.addEventListener("input", (e) => { const inp = e.target.closest && e.target.closest(".rf-tagin"); if (inp) pickRender(inp.closest(".rf-tags")); });
document.addEventListener("mousedown", (e) => { if (e.target.closest && e.target.closest(".rf-pick")) e.preventDefault(); }); // 눌러도 적는 칸 포커스 유지
document.addEventListener("click", (e) => {
  const it = e.target.closest && e.target.closest(".rf-pick-it"); if (!it) return;
  const box = it.closest(".rf-tags"), many = box.dataset.many, inp = box.querySelector(".rf-tagin"), name = it.dataset.a;
  const chip = [...box.querySelectorAll(`input[name="${many}"]`)].find((i) => (ID_PICK.has(many) ? i.value === name : U.norm(i.value) === U.norm(name)));
  if (chip) chip.closest(".rf-tag").remove(); else inp.insertAdjacentHTML("beforebegin", tagChip(many, name, it.dataset.label));
  pickRender(box);
  inp.form && inp.form.dispatchEvent(new Event("change", { bubbles: true })); // 맞는 곡 수 다시 세기
});
// 적는 칸의 글자를 칩으로 (쉼표로 여러 개를 한 번에 적어도). 같은 것은 한 번만
function tagCommit(inp) {
  const box = inp.closest(".rf-tags"), many = box.dataset.many;
  const have = new Set([...box.querySelectorAll(`input[name="${many}"]`)].map((i) => U.norm(i.value)));
  String(inp.value).split(/[,，]/).map((x) => x.trim()).filter(Boolean).forEach((x) => {
    if (have.has(U.norm(x))) return; have.add(U.norm(x));
    inp.insertAdjacentHTML("beforebegin", tagChip(many, x));
  });
  inp.value = "";
  pickRender(box);
  inp.form && inp.form.dispatchEvent(new Event("change", { bubbles: true })); // 맞는 곡 수 다시 세기
}
document.addEventListener("keydown", (e) => {
  const inp = e.target.closest && e.target.closest(".rf-tagin"); if (!inp || e.isComposing) return;
  if ((e.key === "Enter" || e.key === ",") && inp.closest('.rf-tags[data-many="tapes"], .rf-tags[data-many="works"]')) { // 테이프·작품은 적은 글자가 아니라 목록의 첫 것을 넣는다
    e.preventDefault(); const it = inp.closest(".rf-tags").querySelector(".rf-pick-it:not(.on)"); if (it && inp.value.trim()) { it.click(); inp.value = ""; pickRender(inp.closest(".rf-tags")); } return;
  }
  if (e.key === "Enter" || e.key === ",") { e.preventDefault(); if (inp.value.trim()) tagCommit(inp); } // Enter로 창이 저장되지 않게
  else if (e.key === "Backspace" && !inp.value) { const last = inp.previousElementSibling; if (last && last.classList.contains("rf-tag")) { last.remove(); pickRender(inp.closest(".rf-tags")); inp.form && inp.form.dispatchEvent(new Event("change", { bubbles: true })); } }
});
document.addEventListener("click", (e) => {
  const x = e.target.closest && e.target.closest(".rf-tag-x"); if (!x) return;
  const form = x.closest("form"), box = x.closest(".rf-tags"); x.closest(".rf-tag").remove(); pickRender(box);
  form && form.dispatchEvent(new Event("change", { bubbles: true }));
});
// 골라도 맞는 곡이 하나도 늘거나 줄지 않는 칩은 감춘다 (F-05.6). 이미 고른 칩은 그대로 둔다
//  fit: 이 칩 묶음을 빼고 다른 칸을 모두 적용한 조건 (제외 칩이면 지금 고른 제외까지 적용한 조건)
//  groupOf(값): 그 칩에 드는 곡 id Set
//  넣는 칩(ex 아님): 아무것도 안 골랐으면 맞는 곡 일부만 그 칩에 들 때(다 들면 골라도 그대로), 골라 둔 게 있으면 아직 안 걸린 곡을 더할 때만
//  빼는 칩(ex): 지금 맞는 곡 중 그 칩에 드는 곡이 있을 때만
function fitChips(form, name, fit, groupOf, ex) {
  const ins = [...form.querySelectorAll(`input[name="${name}"]`)]; if (!ins.length) return;
  const B = L.tracks.filter(fit).map((t) => t.id);
  const picks = ins.filter((i) => i.checked).map((i) => groupOf(i.value));
  const covered = !ex && picks.length ? new Set(B.filter((id) => picks.some((G) => G.has(id)))) : null;
  ins.forEach((i) => {
    if (i.checked) { i.closest(".rf-chip").hidden = false; return; }
    const G = groupOf(i.value);
    let show;
    if (ex) show = B.some((id) => G.has(id));
    else if (covered) show = B.some((id) => G.has(id) && !covered.has(id));
    else { const n = B.filter((id) => G.has(id)).length; show = n > 0 && n < B.length; }
    i.closest(".rf-chip").hidden = !show;
  });
}
function genreGroups() { const m = new Map(allGenres().map((x) => [x.name, new Set(x.tracks.map((t) => t.id))])); return (g) => m.get(g) || new Set(); }
// 라디오 편성 조건에서 고를 수 있는 테이프 (내 테이프만, F-23.5)
const myTapes = () => L.playlists.filter((p) => p && p.id && !isSysTape(p.id) && !isHistTape(p.id) && !isTempTape(p.id) && p.id !== "liked")
  .slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "ko", { numeric: true }));
// ───── 라디오 편성 조건 줄 쌓기 (F-23.23) ─────
// 줄마다 [앞 줄과 잇기 그리고/또는] [종류] [이다/아니다] [값]. 계산은 Radio.matcher (위에서부터 차례로, 「아니다」 줄은 마지막에 뺌)
// 줄 순서·잇기에 따라 같은 칩이 곡을 늘리기도 줄이기도 해서 칩 감추기(F-05.6)는 쓰지 않고, 뜻 문장·맞는 곡 수로 확인한다
const RR_LABEL = { genres: "장르", tapes: "테이프", works: "작품", decades: "시대", keywords: "키워드", artists: "아티스트", lang: "언어", fav: "아끼는 곡", often: "그 시간대에 자주 듣는 곡", years: "발매 연도", added: "최근 들인 곡", ost: "OST" };
const RR_LANG = [["ko", "한국어"], ["ja", "일본어"], ["en", "영어"], ["etc", "기타"]];
// 고를 수 있는 종류: 작품은 OST 모드에서만, 테이프는 내 테이프가 있을 때만 (이미 그 종류인 줄은 늘 남김)
const rrTypes = (cur) => Radio.ROW_TYPES.filter((k) => k === cur || (k === "works" ? ostMode() && ostWorks().length : k === "tapes" ? myTapes().length : true)).concat(cur === "ost" ? ["ost"] : []);
function rrChips(name, items, picked) {
  return `<div class="rf-chips">${items.map(([v, n]) => `<label class="rf-chip"><input type="checkbox" name="${name}" value="${esc(String(v))}"${picked.includes(v) ? " checked" : ""}><span>${esc(n)}</span></label>`).join("")}</div>`;
}
function rrValue(type, v, row) {
  const arr = Array.isArray(v) ? v : [];
  switch (type) {
    case "genres": { // 예전 글자 장르(row.g)는 그 글자가 든 장르를 골라 둔 칩으로 (조건 테이프와 같게)
      const G = allGenres().map((x) => x.name), pick = arr.slice();
      if (row && row.g) { const n = U.norm(row.g); G.forEach((g) => { if (U.norm(g).includes(n) && !pick.includes(g)) pick.push(g); }); }
      pick.forEach((g) => { if (!G.includes(g)) G.push(g); });
      return rrChips("genres", G.map((g) => [g, g]), pick);
    }
    case "decades": {
      const ds = Array.from(new Set(L.tracks.filter((t) => t.year > 0).map((t) => Math.floor(t.year / 10) * 10).concat(arr.map(Number)))).sort((x, y) => x - y);
      return ds.length ? rrChips("decades", ds.map((d) => [d, `${d}년대`]), arr.map(Number)) : `<small class="rr-none">발매 연도가 든 곡이 없어요</small>`;
    }
    case "lang": return rrChips("lang", RR_LANG, arr);
    case "keywords": return tagField("keywords", null, arr, "제목·아티스트·앨범에 든 글자 · 적고 Enter");
    case "artists": return tagField("artists", null, arr, "이 글자가 든 아티스트 · 적고 Enter", true);
    case "tapes": { const T = myTapes(); return tagField("tapes", null, arr.map((id) => T.find((p) => p.id === id)).filter(Boolean).map((p) => [p.id, p.name]), "테이프 이름으로 찾기", true); }
    case "works": { const W = ostWorks(); return tagField("works", null, arr.map((k) => W.find((w) => w.key === k)).filter(Boolean).map((w) => [w.key, w.name]), "작품 이름으로 찾기", true); }
    case "years": { const y = v || {}, f = (k) => (y[k] == null ? "" : esc(String(y[k])));
      return `<div class="rr-range"><input class="field" type="number" inputmode="numeric" min="0" name="yFrom" value="${f("from")}" placeholder="부터"><i>~</i><input class="field" type="number" inputmode="numeric" min="0" name="yTo" value="${f("to")}" placeholder="까지"></div>`; }
    case "added": return `<div class="rr-range"><input class="field" type="number" inputmode="numeric" min="0" name="days" value="${v == null ? "" : esc(String(v))}" placeholder="며칠"><i>일 안에 들인 곡</i></div>`;
  }
  return ""; // 값이 없는 종류 (아끼는 곡·그 시간대에 자주 듣는 곡)
}
function rrRow(row) {
  const r = row || { join: "or", type: "genres" }, sel = (a, b) => (a === b ? " selected" : "");
  return `<div class="rr-row" data-type="${r.type}">
    <button type="button" class="rr-grip" aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기"><i></i><i></i><i></i></button>
    <div class="rr-head">
      <span class="select rr-join-s"><select class="rr-join" aria-label="앞 줄과 잇기"><option value="and"${sel(r.join, "and")}>그리고</option><option value="or"${sel(r.join === "and" ? "and" : "or", "or")}>또는</option></select></span>
      <span class="rr-join-fix" title="「아니다」 줄은 어디에 있든 마지막에 빼요">그리고</span>
      <span class="select rr-type-s"><select class="rr-type" aria-label="종류">${rrTypes(r.type).map((k) => `<option value="${k}"${sel(r.type, k)}>${RR_LABEL[k]}</option>`).join("")}</select></span>
      <span class="select rr-not-s"><select class="rr-not" aria-label="이다 또는 아니다"><option value="">이다</option><option value="1"${r.not ? " selected" : ""}>아니다</option></select></span>
    </div>
    <div class="rr-val">${rrValue(r.type, r.v, r)}</div>
    <button type="button" class="rr-x" aria-label="이 줄 지우기" title="이 줄 지우기">×</button>
  </div>`;
}
function rrEditor(rows) {
  return `<div class="rr-list rf-wide">${rows.map(rrRow).join("")}</div>
    <div class="rr-foot rf-wide"><button type="button" class="btn ghost sm rr-add"><i class="ic ic-plus"></i>조건 추가</button><span class="rr-hint">${rows.length ? "" : "조건이 없으면 모든 곡이 나와요"}</span></div>
    <p class="rr-text rf-wide" id="rr-text"></p>`;
}
// 잇는 말 칸: 첫 「이다」 줄(앞에 「아니다」 줄만 있어도)은 이을 것이 없어 감추고, 「아니다」 줄은 「그리고」로 고정 (마지막에 빼므로)
function rrJoins(list) {
  let first = true;
  list.querySelectorAll(".rr-row").forEach((el, i) => {
    const not = el.querySelector(".rr-not").value === "1";
    el.querySelector(".rr-join-s").hidden = not || first;
    el.querySelector(".rr-join-fix").hidden = !not || i === 0;
    el.classList.toggle("not", not);
    if (!not) first = false;
  });
  const hint = list.parentNode && list.parentNode.querySelector(".rr-hint");
  if (hint) hint.textContent = list.querySelector(".rr-row") ? "" : "조건이 없으면 모든 곡이 나와요";
}
function rrRead(el) {
  const type = el.querySelector(".rr-type").value, not = el.querySelector(".rr-not").value === "1", V = el.querySelector(".rr-val");
  const row = { join: not ? "and" : el.querySelector(".rr-join").value === "and" ? "and" : "or", type };
  if (not) row.not = true;
  const checked = (n) => [...V.querySelectorAll(`input[name="${n}"]:checked`)].map((i) => i.value);
  const tags = (many) => { // 칩 + 적는 칸에 남은 글자 (Enter 없이 저장해도, readRuleForm과 같게)
    const xs = [...V.querySelectorAll(`input[name="${many}"]`)].map((i) => i.value);
    const inp = ID_PICK.has(many) ? null : V.querySelector(".rf-tagin");
    const all = xs.concat(inp ? String(inp.value).split(/[,，]/) : []).map((x) => x.trim()).filter(Boolean), seen = new Set();
    return all.filter((x) => { const k = ID_PICK.has(many) ? x : U.norm(x); return !seen.has(k) && seen.add(k); });
  };
  const num = (n) => { const i = V.querySelector(`input[name="${n}"]`), x = i ? String(i.value).trim() : ""; return x !== "" && !isNaN(+x) && +x >= 0 ? Math.floor(+x) : null; };
  switch (type) {
    case "genres": case "lang": row.v = checked(type); break;
    case "decades": row.v = checked("decades").map(Number); break;
    case "keywords": case "artists": case "tapes": case "works": row.v = tags(type); break;
    case "years": row.v = { from: num("yFrom"), to: num("yTo") }; break;
    case "added": row.v = num("days"); break;
  }
  return row;
}
const rrReadAll = (box) => ({ rows: [...box.querySelectorAll(".rr-row")].map(rrRead) });
// 같은 뜻인지 (값 순서는 따지지 않음): 고치지 않고 저장하면 예전 꼴 그대로 두어 편성이 다시 짜이지 않게 (F-23.23)
function rrSame(a, b) {
  const norm = (rule) => JSON.stringify(Radio.rowsOf(rule).filter(Radio.rowOn).map((r, i) => ({ j: i && !r.not ? r.join : "", t: r.type, n: !!r.not, g: r.g || "",
    v: Array.isArray(r.v) ? r.v.map(String).sort() : r.v == null ? null : r.v })));
  return norm(a) === norm(b);
}
// 편집기 동작 (창이 열릴 때 한 번). onChange: 줄이 바뀌면 (맞는 곡 수·문장 다시)
function rrBind(form, onChange) {
  form.addEventListener("click", (e) => {
    const add = e.target.closest(".rr-add"), x = e.target.closest(".rr-x");
    if (add) {
      const list = form.querySelector(".rr-list"); list.insertAdjacentHTML("beforeend", rrRow(null)); rrJoins(list);
      const last = list.lastElementChild; last.querySelector(".rr-type").focus(); onChange(); return;
    }
    if (x) { const list = x.closest(".rr-list"); x.closest(".rr-row").remove(); rrJoins(list); onChange(); }
  });
  form.addEventListener("change", (e) => {
    const el = e.target.closest(".rr-row"); if (!el) return;
    if (e.target.classList.contains("rr-type")) { // 종류를 바꾸면 값은 새로 (잇기·이다/아니다는 그대로)
      el.dataset.type = e.target.value; el.querySelector(".rr-val").innerHTML = rrValue(e.target.value, null, null);
    }
    if (e.target.classList.contains("rr-not") || e.target.classList.contains("rr-type")) rrJoins(el.parentNode);
  });
  // 끌어서 순서 바꾸기: 손잡이를 누른 채 위아래로. 손가락(폰)도 같게 pointer 이벤트로 (HTML 끌어 놓기는 폰에서 안 됨)
  form.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(".rr-grip"); if (!g) return;
    e.preventDefault();
    const el = g.closest(".rr-row"), list = el.parentNode; el.classList.add("drag");
    try { g.setPointerCapture(e.pointerId); } catch (_) { /* 시험 브라우저의 가짜 포인터 */ }
    const move = (ev) => {
      const others = [...list.children].filter((x) => x !== el);
      const after = others.filter((x) => { const b = x.getBoundingClientRect(); return ev.clientY > b.top + b.height / 2; }).length;
      const ref = others[after] || null;
      if (el.nextElementSibling !== ref || (ref === null && list.lastElementChild !== el)) list.insertBefore(el, ref);
    };
    const up = () => { el.classList.remove("drag"); document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up); rrJoins(list); onChange(); };
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  });
}
// 조건 칸에서 고른 값 (비워 둔 칸은 넣지 않는다)
function readRuleForm(form) {
  const fd = new FormData(form), out = {};
  const gs = fd.getAll("genres").map(String).filter(Boolean); if (gs.length) out.genres = gs;
  const ds = fd.getAll("decades").map(Number).filter((x) => x > 0); if (ds.length) out.decades = ds;
  for (const [many, one] of Object.entries(TAG_ONE)) { if (ID_PICK.has(many)) continue; // 테이프·작품은 위에서 (찾는 글자는 읽지 않음)
    const xs = fd.getAll(many).map(String).concat(String(fd.get(one) || "").split(/[,，]/)).map((x) => x.trim()).filter(Boolean);
    const seen = new Set(), uniq = xs.filter((x) => !seen.has(U.norm(x)) && seen.add(U.norm(x)));
    if (uniq.length) out[many] = uniq;
  }
  for (const k of ["lang", "sort"]) { const x = String(fd.get(k) || "").trim(); if (x) out[k] = x; }
  for (const k of ["yearFrom", "yearTo", "playsMin", "playsMax", "addedDays", "idleDays", "limit"]) { const x = String(fd.get(k) || "").trim(); if (x !== "" && !isNaN(+x) && +x >= 0) out[k] = Math.floor(+x); }
  if (fd.get("ost")) out.ost = true;
  if (fd.get("fav")) out.fav = true;
  if (out.limit === 0) delete out.limit;
  return out;
}
function ruleModal(p, opts) {
  const o = opts || {};
  const r = (p && p.rule) || {};
  openModal(`<h3>${p ? "조건 고치기" : "조건 테이프"}</h3>
    <p class="dimmer" style="margin:-8px 0 14px;font-size:13px">걸어 둔 조건을 모두 만족하는 곡이 저절로 채워져요. 비워 둔 칸은 따지지 않아요</p>
    <form id="rule-form" class="rule-form">
      <label class="rf-wide"><span>이름</span><input class="field" name="name" value="${esc(p ? p.name : o.name || "")}" placeholder="예: 자주 듣는 일본 노래" autocomplete="off"></label>
      ${ruleFields(r, true)}
      <p class="rf-count rf-wide" id="rule-count"></p>
      <div class="row-btns rf-wide">${p ? `<button type="button" class="btn ghost" id="rule-off" title="지금 곡은 그대로 두고 조건만 없애요">보통 테이프로 바꾸기</button><span style="flex:1"></span>` : ""}<button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">${p ? "저장" : "만들기"}</button></div>
    </form>`, "wide rule-modal");
  const form = $("#rule-form"), isOst = ruleOst();
  const read = () => readRuleForm(form);
  const count = () => {
    if (!form.isConnected) return;
    const r = read(); $("#rule-count").textContent = `지금 조건에 맞는 곡: ${U.num(ruleItems(r, isOst).length)}곡`;
    fitChips(form, "genres", ruleMatch(Object.assign({}, r, { genres: null }), isOst), genreGroups()); // 골라도 곡이 그대로인 장르는 감춤 (F-05.6)
  };
  form.addEventListener("input", U.debounce(count, 150));
  form.addEventListener("change", count);
  count();
  const off = $("#rule-off");
  if (off) off.addEventListener("click", () => { closeModal(); savePlaylist(p, { rule: null }); delete p.rule; rerender(); toast("보통 테이프로 바꿨어요. 이제 곡을 직접 고칠 수 있어요"); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    let name = String(new FormData(form).get("name") || "").trim();
    while (U.labelEm(name) > MT_MAX_EM) name = Array.from(name).slice(0, -1).join("");
    if (!name) { toast("이름을 적어 주세요"); return; }
    const rule = read(), items = ruleItems(rule, isOst);
    closeModal();
    if (p) { savePlaylist(p, { name, rule, items }); toast("조건을 고쳤어요"); return; }
    try {
      const np = await API.createPlaylist(name, items, rule);
      if (!np.rule) np.rule = rule;
      L.playlists.push(np); renderSidebar();
      const bx = o.intoBox && L.boxes.find((x) => x.id === o.intoBox);
      if (bx) moveTapes([np.id], bx, true);
      closeFull(); location.hash = "#/playlist/" + encodeURIComponent(np.id);
      toast(`조건에 맞는 ${items.length}곡으로 채웠어요${bx ? ` · 「${bx.name}」 상자에 넣었어요` : ""}`);
    } catch (err) { toast("만들지 못했어요: " + err.message); }
  });
}
// 라디오 채널 만들기·고치기 (F-23.5): 채널(번호·이름) · 방송 시간(F-23.12) · 편성 조건, 세 묶음으로.
// 아래 띠에 맞는 곡 수와 모두 들으면 몇 시간인지 늘 보인다. id가 있으면 그 채널 고치기 (지우기도 이 창에서)
// 번호를 비워 두면 가장 큰 번호 다음, 이미 쓰는 번호면 알리고 저장하지 않는다
function radioModal(id) {
  const newHue = Math.floor(Math.random() * 360); // 새 채널 번호판 색 (창에 보인 색 그대로 만든다)
  const edit = id ? Radio.channel(id) : null, h0 = edit && Radio.airHours(edit.hours) ? edit.hours : null;
  // 방송 시간 고르기: 24시간(all) · 시간 정하기(set, 시작~끝) · 시간대 정하기(parts, 여러 개, F-23.21)
  const air0 = !h0 ? "all" : Array.isArray(h0.parts) ? "parts" : "set", h = air0 === "set" ? h0 : null, airParts = air0 === "parts" ? h0.parts : [];
  const hourOpt = (sel) => Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === sel ? " selected" : ""}>${h}시</option>`).join("");
  openModal(`<div class="rc-modal-head">${Radio.plate(edit || { no: Radio.nextNo(), hue: newHue }, "big", "rc-no-view")}
      <div><h3>${edit ? "채널 고치기" : "새 라디오 채널"}</h3><p>${edit ? "조건을 바꾸면 지금 나오는 곡 다음부터 새 조건으로 나와요" : "조건에 맞는 곡이 규칙 없이 랜덤하게, 하루 종일 흘러나와요"}</p></div></div>
    <form id="rule-form" class="rule-form radio-form">
      <div class="rf-sec rf-wide">채널</div>
      <div class="rf-chan rf-wide">
        <label><span>번호</span><input class="field" name="no" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="자동" value="${edit ? edit.no : ""}"></label>
        <label><span>이름</span><input class="field" name="name" placeholder="예: 밤의 재즈 (${Radio.NAME_MAX}자까지)" maxlength="${Radio.NAME_MAX}" autocomplete="off" value="${edit ? esc(edit.name) : ""}"></label>
      </div>
      <div class="rf-sec rf-wide">방송 시간</div>
      <div class="rf-air rf-wide">
        <div class="rf-seg">${[["all", "24시간"], ["set", "시간 정하기"], ["parts", "시간대 정하기"]].map(([k, n]) => `<label><input type="radio" name="air" value="${k}"${air0 === k ? " checked" : ""}><span>${n}</span></label>`).join("")}</div>
        <div class="rf-chips rf-parts"${air0 === "parts" ? "" : " hidden"}>${Daypart.CODES.map((k) => `<label class="rf-chip" title="${Daypart.range(k)}"><input type="checkbox" name="airParts" value="${k}"${airParts.includes(k) ? " checked" : ""}><span>${Daypart.INFO[k].label} <small>${Daypart.range(k)}</small></span></label>`).join("")}</div>
        <div class="rf-hours"${air0 === "set" ? "" : " hidden"}><span class="select"><select name="hFrom" aria-label="시작">${hourOpt(h ? +h.from : 18)}</select></span><i>부터</i><span class="select"><select name="hTo" aria-label="끝">${hourOpt(h ? +h.to : 2)}</select></span><i>까지</i></div>
      </div>
      <div class="rf-sec rf-wide">안내 <small>켜면 곡 사이 쉼이 조금 길어져요</small></div>
      <div class="rf-voice rf-wide">
        <div class="rf-checks"><label><input type="checkbox" name="chime"${edit && edit.chime ? " checked" : ""}> 정시 알림</label><button type="button" class="btn ghost sm" data-say="chime">미리 듣기</button></div>
        <div class="rf-checks"><label><input type="checkbox" name="intro"${edit && edit.intro ? " checked" : ""}> 곡 소개</label><button type="button" class="btn ghost sm" data-say="intro">미리 듣기</button></div>
      </div>
      <div class="rf-sec rf-wide">편성 조건 <small>줄을 위에서부터 차례로 따져요. 「아니다」 줄은 어디에 있든 마지막에 빼요</small></div>
      <div class="rf-tabs rf-wide" id="rf-tabs" role="tablist" aria-label="시간대"></div>
      <div class="rf-cond" id="rf-cond"></div>
      <div class="rf-foot rf-wide">
        <p class="rf-count" id="rule-count"></p>
        <div class="row-btns">${edit ? `<button type="button" class="btn ghost danger" id="radio-del"><i class="ic ic-trash"></i>지우기</button><span style="flex:1"></span>` : ""}<button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">${edit ? "저장" : "만들기"}</button></div>
      </div>
    </form>`, "wide rule-modal radio-modal");
  const form = $("#rule-form");
  // 시간대별 조건 (F-23.6): 「기본」 탭은 하루 종일 걸리는 조건, 시간대 탭은 따로 정했을 때만 R에 있다 (아니면 기본 조건을 따른다)
  const R = Object.assign({ base: (edit && edit.rule) || {} }, (edit && edit.slots) || {});
  let tab = "base";
  const ownNow = () => tab === "base" || (form.slotMode && form.slotMode.value === "own");
  // 시간대 탭은 방송 시간에 걸치는 시간대만 (F-23.6). 보던 탭이 빠지면 기본으로
  const airMode = () => form.air.value || "all";
  const hoursNow = () => airMode() === "set" ? { from: +form.hFrom.value, to: +form.hTo.value }
    : airMode() === "parts" ? { parts: Daypart.CODES.filter((k) => form.querySelector(`[name="airParts"][value="${k}"]`).checked) } : null;
  const parts = () => { const x = hoursNow(); return x && x.parts && !x.parts.length ? [] : Radio.partsOnAir(x); };
  const drawCond = () => {
    if (tab !== "base" && !parts().includes(tab)) { save(); tab = "base"; }
    $("#rf-tabs").innerHTML = ["base"].concat(parts()).map((k) => `<button type="button" role="tab" class="rf-tab${k === tab ? " on" : ""}${k !== "base" && R[k] ? " set" : ""}" data-tab="${k}" aria-selected="${k === tab}"${k === "base" ? ' title="하루 종일 (따로 정한 시간대 빼고)"' : ` title="${Daypart.range(k)}"`}>${k === "base" ? "기본" : Daypart.INFO[k].label}</button>`).join("");
    const own = tab === "base" || !!R[tab];
    $("#rf-cond").innerHTML = (tab === "base" ? "" : `<div class="rf-slot rf-wide"><div class="rf-seg"><label><input type="radio" name="slotMode" value="base"${own ? "" : " checked"}><span>기본 조건 따르기</span></label><label><input type="radio" name="slotMode" value="own"${own ? " checked" : ""}><span>따로 정하기</span></label></div><small>${Daypart.INFO[tab].label} ${Daypart.range(tab)}</small></div>`)
      + (own ? rrEditor(Radio.rowsOf(R[tab]).length ? Radio.rowsOf(R[tab]) : [null]) : ""); // 조건이 없으면 빈 줄 하나로 (바로 값을 고르게)
    const list = $(".rr-list", form); if (list) rrJoins(list);
  };
  drawCond();
  rrBind(form, () => count());
  if (!edit) setTimeout(() => form.name.focus(), 40); // 새 채널은 이름부터 (번호는 비우면 자동)
  const read = () => rrReadAll(form);
  function save() { if (ownNow()) R[tab] = read(); else delete R[tab]; } // 보이는 탭의 칸을 R에 담는다 (탭을 바꾸거나 저장하기 전에)
  const count = () => {
    if (!form.isConnected) return; // 적자마자 저장해 창이 닫힌 뒤에 미뤄 둔 계산이 돌았다
    $(".rf-hours", form).hidden = airMode() !== "set";
    $(".rf-parts", form).hidden = airMode() !== "parts";
    const nt = String(form.no.value || "").trim(); const nv = $("#rc-no-view"); nv.textContent = nt || (edit ? edit.no : Radio.nextNo()); nv.dataset.n = nv.textContent.length;
    const slot = tab !== "base" ? Daypart.INFO[tab].label : "";
    if (!ownNow()) { $("#rule-count").innerHTML = `${slot}에는 기본 조건에 맞는 곡이 나와요`; return; }
    const rr = read(), part = slot ? tab : null;
    $("#rr-text").textContent = "→ " + Radio.ruleText(rr); // 조건의 뜻을 문장으로 (F-23.23)
    const T = L.tracks.filter(Radio.matcher(rr, part)), hr = T.reduce((n, t) => n + (t.duration || 0), 0) / 3600e3;
    $("#rule-count").innerHTML = T.length
      ? `${slot ? slot + " · " : ""}맞는 곡 <b>${U.num(T.length)}곡</b> · 모두 들으면 약 <b>${hr < 10 ? hr.toFixed(1) : Math.round(hr)}시간</b>` + (hr < 1 ? `<small>1시간보다 짧아서, 다 틀고 나면 오래전에 나온 곡부터 다시 나와요</small>` : "")
      : `<span class="warn">${slot ? `맞는 곡이 없어요 · ${slot}에는 기본 조건으로 나와요` : "조건에 맞는 곡이 없어요"}</span>`;
  };
  form.addEventListener("input", U.debounce(count, 150));
  form.addEventListener("change", (e) => {
    if (e.target.name === "slotMode") { // 따로 정하기를 고르면 기본 조건을 옮겨 놓고 고치게
      if (e.target.value === "own") R[tab] = JSON.parse(JSON.stringify(R.base)); else delete R[tab];
      drawCond();
    }
    if (["air", "hFrom", "hTo", "airParts"].includes(e.target.name)) { save(); drawCond(); } // 방송 시간이 바뀌면 보이는 시간대 탭도 (적던 조건은 담아 두고)
    count();
  });
  $("#rf-tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".rf-tab"); if (!b || b.dataset.tab === tab) return;
    save(); tab = b.dataset.tab; drawCond(); count();
  });
  count();
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = String(new FormData(form).get("name") || "").trim();
    if (!name) { toast("이름을 적어 주세요"); form.name.focus(); return; }
    if (name.length > Radio.NAME_MAX) { toast(`이름은 ${Radio.NAME_MAX}자까지예요`); form.name.focus(); return; }
    save();
    const keep = (was, now) => (was && now && rrSame(was, now) ? was : now); // 고치지 않은 조건은 예전 그대로 (F-23.23: 예전 꼴이어도 편성을 다시 짜지 않게)
    const rule = keep(edit && edit.rule, R.base), slots = {};
    parts().forEach((k) => { if (R[k]) slots[k] = keep(edit && edit.slots && edit.slots[k], R[k]); }); // 방송 시간 밖 시간대의 조건은 쓰이지 않으니 버린다
    const sl = Object.keys(slots).length ? slots : null;
    if (!Daypart.CODES.some((p) => L.tracks.some(Radio.matcher(rule, p)))) { toast("기본 조건에 맞는 곡이 없어요"); return; }
    const hx = hoursNow();
    if (hx && !hx.parts && hx.from === hx.to) { toast("방송 시작과 끝 시각이 같아요"); return; }
    if (hx && hx.parts && !hx.parts.length) { toast("방송할 시간대를 하나 이상 골라 주세요"); return; }
    const noTxt = String(form.no.value || "").trim(), no = noTxt ? Radio.parseNo(noTxt) : 0;
    if (noTxt && !(no > 0)) { toast("채널 번호는 0.1부터 999.9까지, 소수점 아래 한 자리까지예요"); form.no.focus(); return; }
    const other = no && Radio.taken(no, id);
    if (other) { toast(`CH ${no}은 이미 「${other.name}」 채널이 쓰고 있어요`); form.no.focus(); return; }
    const hours = Radio.airHours(hx) ? hx : null; // 시간대를 모두 고르면 24시간과 같다
    const voice = { chime: form.chime.checked, intro: form.intro.checked }; // 정시 알림·곡 소개 (F-23.13·14). 편성은 그대로
    closeModal();
    if (!edit) {
      Radio.create(name, rule, hours, no, newHue, sl, voice);
      rerender();
      toast(`「${name}」 채널을 만들었어요. 라디오 탭에서 들을 수 있어요`);
      return;
    }
    Radio.update(id, Object.assign({ no: no || edit.no, name, rule, hours, slots: sl }, voice)).then((replan) => {
      // 이 화면이 소리를 내고 있으면 지금 곡은 그대로, 다음 곡부터 새 편성 (폰 재생 서비스·다른 화면은 알림·설정 비교로 따라온다)
      if (replan && P.radio === id) P.radioSoft(id);
      rerender(); toast(replan ? "채널을 고쳤어요. 지금 곡 다음부터 새 조건으로 나와요" : "채널을 고쳤어요");
    }).catch((err) => toast("채널을 고치지 못했어요: " + err.message));
  });
  // 안내 미리 듣기: 지금 시각 알림, 라이브러리의 아무 곡 소개
  form.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-say]"); if (!b) return;
    const t = L.tracks[Math.floor(Math.random() * L.tracks.length)];
    const text = b.dataset.say === "chime" ? (() => { const d = new Date(); return Radio.hourText(d.getHours(), d.getMinutes()); })() : t ? Radio.introText(Date.now(), Radio.info(t.id)) : "";
    if (!text) return;
    if (P.native) { // 폰 화면(WebView)은 읽기 기능이 없다 → 라디오 안내처럼 재생 서비스가 읽는다
      let ok = false; try { ok = window.NativeBridge.radioSay(text); } catch (err) {}
      if (!ok) toast("이 폰에 한국어 음성이 없어 읽을 수 없어요");
      return;
    }
    if (!(await Radio.voiceReady())) { toast("이 기기에 한국어 목소리가 없어 읽을 수 없어요"); return; }
    Radio.hush();
    Radio.say([text]);
  });
  // 지우기는 한 번 더 눌러야 (실수로 지우지 않게). 잠시 뒤 원래대로
  const del = $("#radio-del");
  if (del) del.addEventListener("click", () => {
    if (!del.classList.contains("armed")) {
      del.classList.add("armed"); del.lastChild.textContent = "한 번 더 누르면 지워요";
      clearTimeout(del._t); del._t = setTimeout(() => { del.classList.remove("armed"); del.lastChild.textContent = "지우기"; }, 3000);
      return;
    }
    closeModal(); radioDelete(id);
  });
}
// 채널 지우기 (F-23.5): 듣고 있던 채널이면 라디오를 끝낸다
function radioDelete(id) {
  const c = Radio.channel(id); if (!c) return;
  if (P.radio === id) P.eject(); // 소리를 멈추고 대기열을 비운다
  Radio.remove(id).then(() => { rerender(); toast(`「${c.name}」 채널을 지웠어요`); }).catch((err) => toast("채널을 지우지 못했어요: " + err.message));
}
// 오늘의 믹스에서 뺄 곡: 조건 하나를 더하거나(i 없음) 고친다. 걸어 둔 칸을 모두 만족하는 곡이 믹스에서 빠진다
function mixExcludeModal(i) {
  const list = mixExclude(), edit = i != null && list[i], r = edit || {};
  openModal(`<h3>${edit ? "뺄 곡 조건 고치기" : "믹스에서 뺄 곡"}</h3>
    <p class="dimmer" style="margin:-8px 0 14px;font-size:13px">걸어 둔 칸을 모두 만족하는 곡은 오늘의 믹스에 넣지 않아요. 장르만 빼려면 장르 칩만 고르세요 (여러 개 고를 수 있어요)</p>
    <form id="rule-form" class="rule-form">
      ${ruleFields(r, false)}
      <p class="rf-count rf-wide" id="rule-count"></p>
      <div class="row-btns rf-wide">${edit ? `<button type="button" class="btn ghost" id="mixex-del">조건 지우기</button><span style="flex:1"></span>` : ""}<button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">${edit ? "저장" : "추가"}</button></div>
    </form>`, "wide rule-modal");
  const form = $("#rule-form"), isOst = ruleOst();
  const read = () => { const x = readRuleForm(form); delete x.sort; delete x.limit; return x; };
  const count = () => {
    if (!form.isConnected) return;
    const x = read(); $("#rule-count").textContent = ruleHasCond(x) ? `이 조건에 걸리는 곡: ${U.num(L.tracks.filter(ruleMatch(x, isOst)).length)}곡` : "칸을 하나 이상 채워 주세요";
    fitChips(form, "genres", ruleMatch(Object.assign({}, x, { genres: null }), isOst), genreGroups()); // F-05.6
  };
  form.addEventListener("input", U.debounce(count, 150));
  form.addEventListener("change", count);
  count();
  const del = $("#mixex-del");
  if (del) del.addEventListener("click", () => { closeModal(); mixExcludeRemove(i); });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const x = read();
    if (!ruleHasCond(x)) { toast("칸을 하나 이상 채워 주세요"); return; }
    const next = mixExclude().slice();
    if (edit) next[i] = x; else next.push(x);
    closeModal(); setMixExclude(next); rerender();
    toast(edit ? "조건을 고쳤어요. 오늘의 믹스를 새로 뽑았어요" : "이 조건에 맞는 곡은 오늘의 믹스에서 빼요. 오늘 목록도 새로 뽑았어요");
  });
}
function mixExcludeRemove(i) {
  const next = mixExclude().slice(); if (i == null || !next[i]) return;
  next.splice(i, 1); setMixExclude(next); rerender();
  toast("조건을 지웠어요. 오늘의 믹스를 새로 뽑았어요");
}
// 테이프 꾸미기: 목록·선반에서 보일 대표 배경을 테이프 속 곡의 앨범아트나 색 중에서 고른다
const DECOR_COLORS = ["#6b5a45", "#8c3b2e", "#b5652b", "#c99a2e", "#5f7a3a", "#2f6b5a", "#2e5a7a", "#3b4a8c", "#6a3f80", "#8c3b62", "#3a3a3a", "#d9cdb4"];
function decorModal(p) {
  if (!p) return;
  let sel = coverOf(p) ? p.cover : "";
  const seen = new Set(), albums = []; // 같은 앨범은 한 번만 (앨범아트가 같으니)
  for (const id of p.items) { const t = L.byId.get(id); if (t && !seen.has(t.albumKey)) { seen.add(t.albumKey); albums.push(t); } }
  const custom = /^c:#/.test(sel) && !DECOR_COLORS.includes(sel.slice(2).toLowerCase()) ? sel.slice(2) : "";
  openModal(`<h3>테이프 꾸미기</h3>
    <p class="dimmer" style="margin:-8px 0 14px;font-size:13px">목록이나 선반에서 보일 테이프 배경을 골라 주세요. 듣고 있을 땐 지금 곡의 앨범아트가 보여요</p>
    <div class="tape-edit-wrap decor-preview"></div>
    <div class="decor-sec"><h4>배경색</h4><div class="decor-colors">
      <button type="button" class="decor-auto" data-cv="" title="최근 들은 곡의 앨범아트">자동</button>
      ${DECOR_COLORS.map((c) => `<button type="button" class="decor-sw" data-cv="c:${c}" style="background:${c}" title="${c}"></button>`).join("")}
      <label class="decor-sw decor-custom${custom ? "" : " empty"}" title="직접 고르기" style="${custom ? `background:${custom}` : ""}"><input type="color" value="${custom || "#6b5a45"}"><i class="ic ic-plus"></i></label>
    </div></div>
    <div class="decor-sec arts"><h4>앨범아트${albums.length ? ` <span class="dimmer">· ${albums.length}장</span>` : ""}</h4>
      ${albums.length ? `<div class="decor-arts">${albums.map((t) => `<button type="button" class="decor-art" data-cv="t:${esc(t.id)}" title="${esc(t.album || t.title)} · ${esc(t.artist)}">${art(t, 160)}<span>${esc(t.album || t.title)}</span></button>`).join("")}</div>`
        : '<p class="dimmer" style="font-size:13px">테이프에 곡을 담으면 그 곡의 앨범아트를 고를 수 있어요</p>'}</div>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button type="button" class="btn primary" id="decor-ok">저장</button></div>`, "wide");
  const box = modal.firstChild, prev = $(".decor-preview", box), picker = $(".decor-custom input", box), cus = $(".decor-custom", box);
  const draw = () => {
    prev.innerHTML = cassette(Object.assign({}, p, { cover: sel }), bandTrack(p), { noHeart: true, decor: true });
    $$("[data-cv]", box).forEach((b) => b.classList.toggle("on", b.dataset.cv === sel));
    cus.classList.toggle("on", sel.startsWith("c:") && !DECOR_COLORS.includes(sel.slice(2)));
  };
  box.addEventListener("click", (e) => { const b = e.target.closest("[data-cv]"); if (!b) return; sel = b.dataset.cv; draw(); });
  picker.addEventListener("input", () => { sel = "c:" + picker.value.toLowerCase(); cus.style.background = picker.value; cus.classList.remove("empty"); draw(); });
  $("#decor-ok", box).addEventListener("click", () => {
    closeModal();
    if ((coverOf(p) ? p.cover : "") === sel) return;
    savePlaylist(p, { cover: sel }); toast(sel ? "테이프를 꾸몄어요" : "배경을 자동으로 되돌렸어요");
  });
  draw();
}
// 테이프 고르기 팝업 위 검색창: 테이프 이름이 맞는 것 먼저, 그다음 담긴 곡의 제목·가수가 맞는 것 (초성도). tail은 검색어가 없을 때만 끝에 붙인다
// group(pl): 묶음 번호 (0이 먼저). groupLabel[n]: n번 묶음 앞 구분선 글자
function pickHtml(items, cell, group, groupLabel) {
  if (!group) return items.map(cell).join("");
  const G = [];
  for (const pl of items) (G[group(pl)] = G[group(pl)] || []).push(pl);
  return G.map((arr, n) => arr && arr.length ? (n && G.slice(0, n).some((x) => x && x.length) ? `<div class="pick-divider"><span>${esc(groupLabel[n] || "")}</span></div>` : "") + arr.map(cell).join("") : "").join("");
}
// head·tail: 찾는 중이 아닐 때 목록 앞·뒤에 붙는 칸 (「새 테이프 만들기」 등)
function bindPickSearch(input, grid, list, cell, tail, group, groupLabel, head) {
  const draw = () => {
    const raw = input.value.trim(), q = U.norm(raw), cho = U.isChoQuery(raw);
    if (!q) { grid.innerHTML = (head || "") + pickHtml(list, cell, group, groupLabel) + (tail || ""); return; }
    const byName = [], bySong = [];
    list.forEach((pl) => {
      const n = U.norm(pl.name);
      if (cho ? U.chosung(n).includes(q) : n.includes(q)) byName.push(pl);
      else if (pl.items.some((id) => { const t = L.byId.get(id); return t && (cho ? t._cho.includes(q) : t._q.includes(q)); })) bySong.push(pl);
    });
    const found = byName.concat(bySong);
    grid.innerHTML = found.length ? pickHtml(found, cell, group, groupLabel) : '<p class="dimmer pick-empty">찾는 테이프가 없어요</p>';
  };
  input.addEventListener("input", draw);
  return draw;
}
// 곡을 테이프에 담기 (곡 메뉴·여러 곡 선택): 상자의 「테이프 추가하기」와 같은 화면. 누르면 바로 담긴다
function addToPlaylistModal(ids) {
  const one = ids.length === 1;
  const T = sortedTapes().filter((p) => canEditTape(p.id)); // 최근에 들은 순 (시스템·히스토리·조건 테이프는 저절로 채워져 담을 수 없다)
  const cell = (p) => `<div class="pick-tape" role="button" tabindex="0" data-pl="${esc(p.id)}" title="「${esc(p.name)}」에 담기">${cassette(p, bandTrack(p), { noHeart: true })}${one && p.items.includes(ids[0]) ? '<span class="already">담겨 있음</span>' : ""}</div>`;
  const tail = `<button class="tape-new" data-pl="__new"><i class="ic ic-plus"></i><span>새 테이프 만들기</span></button>`;
  openModal(`<h3>테이프에 담기</h3><p class="dimmer" style="margin:-8px 0 12px;font-size:13px">${one ? "" : `${ids.length}곡을 `}담을 테이프를 눌러 주세요</p>
    <label class="search-box pick-search"><i class="ic ic-search"></i><input type="search" placeholder="테이프 이름이나 곡으로 찾기" autocomplete="off" spellcheck="false"></label>
    <div class="pick-tapes">${T.map(cell).join("")}${tail}</div>
    <div class="row-btns"><button class="btn ghost" data-close>닫기</button></div>`, "wide");
  const grid = $(".pick-tapes", modal);
  bindPickSearch($(".pick-search input", modal), grid, T, cell, tail);
  grid.addEventListener("keydown", (e) => { const b = e.target.closest(".pick-tape"); if (b && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); b.click(); } });
  grid.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pl]"); if (!b) return;
    if (b.dataset.pl === "__new") { playlistModal(null, ids); return; }
    const p = L.playlists.find((x) => x.id === b.dataset.pl);
    const add = ids.filter((i) => !p.items.includes(i));
    closeModal();
    if (!add.length) { toast("이미 담겨 있어요"); return; }
    savePlaylist(p, { items: p.items.concat(add) });
    toast(`「${p.name}」에 담았어요`);
  });
}
// 설정 → 기록 초기화: 고른 것만 지운다. 되돌릴 수 없으니 한 번 더 묻는다
function resetRecordsModal() {
  const opt = (k, title, desc) => `<label class="reset-opt"><input type="checkbox" name="${k}"><span><b>${title}</b><small>${desc}</small></span></label>`;
  openModal(`<h3>어떤 기록을 지울까요?</h3><form id="reset-form">
    ${opt("plays", "들은 횟수", "곡마다 들은 횟수와 함께한 시간, 히스토리 상자·시간대 컬렉션")}
    ${opt("favs", "아끼는 곡 표시", "하트를 누른 곡이 모두 풀려요 (곡은 그대로)")}
    ${opt("history", "최근 들은 기록", "처음·마지막으로 들은 날, 최근 들은 테이프")}
    <p class="dimmer" style="font-size:12.5px;margin:12px 0 0">지운 기록은 되돌릴 수 없어요.</p>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button class="btn primary" id="reset-ok" disabled style="background:#e06464;color:#fff">초기화하기</button></div></form>`);
  const form = $("#reset-form"), ok = $("#reset-ok");
  form.addEventListener("change", () => { ok.disabled = !$$("input:checked", form).length; });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const what = { plays: form.plays.checked, favs: form.favs.checked, history: form.history.checked };
    if (!what.plays && !what.favs && !what.history) return;
    closeModal();
    API.resetRecords(what).then(() => {
      if (what.history) { Prefs.set({ tapePlayed: null }); for (const k in tempPlayed) delete tempPlayed[k]; }
      toast("기록을 초기화했어요");
      return reloadLibrary().then(() => renderSidebar());
    }).catch((err) => toast("초기화하지 못했어요: " + err.message));
  });
}
// stay: 메뉴에서 지웠을 때 — 지금 화면에 머물고 다시 그린다 (지운 테이프 화면을 보고 있었으면 밖으로)
function deletePlaylist(p, stay) {
  if (!p) return;
  openModal(`<h3>테이프를 삭제할까요?</h3><p class="dim" style="margin:0">「${esc(p.name)}」을(를) 삭제해요. 곡 자체는 컬렉션에 그대로 남아요.</p>
    <div class="row-btns"><button class="btn ghost" data-close>취소</button><button class="btn primary" id="pl-del-ok" style="background:#e06464;color:#fff">삭제하기</button></div>`);
  $("#pl-del-ok").addEventListener("click", () => {
    closeModal();
    L.playlists = L.playlists.filter((x) => x !== p); renderSidebar();
    if (boxOf(p.id)) moveTapes([p.id], null, true);
    API.deletePlaylist(p.id).catch((e) => toast("삭제하지 못했어요: " + e.message));
    const here = route().name === "playlist" && route().arg === p.id;
    if (!stay || here) location.hash = stay ? "#/playlists" : "#/"; else { rerender(); toast(`「${p.name}」 테이프를 삭제했어요`); }
  });
}

// ── 상자 고치기 ──
function saveBox(b, patch, quiet) {
  if (b.system) return Promise.resolve(); // 시스템 상자는 고칠 수 없다
  Object.assign(b, patch, { updated: Date.now() });
  if (!quiet) rerender();
  return API.updateBox(b.id, patch).catch((e) => toast("저장하지 못했어요: " + e.message));
}
// 테이프들을 target 상자로 옮긴다 (null이면 상자에서 꺼내기). 다른 상자에 있던 건 거기서 빠진다
function moveTapes(ids, target, quiet) {
  ids = ids.filter(canBox); // 시스템·히스토리·임의 테이프는 내 상자에 넣을 수 없다
  if (target && !canBoxInto(target.id)) return;
  for (const b of L.boxes) {
    if (b === target) continue;
    const items = b.items.filter((id) => !ids.includes(id));
    if (items.length !== b.items.length) saveBox(b, { items }, true);
  }
  if (target) { const add = ids.filter((id) => !target.items.includes(id)); if (add.length) saveBox(target, { items: target.items.concat(add) }, true); }
  if (!quiet) rerender();
}
function boxModal(b, thenPut) {
  openModal(`<h3>${b ? "상자 이름 고치기" : "새 상자"}</h3>
    <p class="dimmer" style="margin:-8px 0 14px;font-size:13px">상자 앞에 붙일 이름을 적어 주세요</p>
    <form id="box-form"><input class="field" name="name" maxlength="40" value="${esc(b ? b.name : "")}" placeholder="예: 여름에 듣는 테이프" autocomplete="off" spellcheck="false" required>
    <div class="row-btns"><button type="button" class="btn ghost" data-close>취소</button><button class="btn primary">${b ? "저장" : "만들기"}</button></div></form>`);
  $("#box-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = String(new FormData(e.target).get("name")).trim(); if (!name) return;
    closeModal();
    if (b) { saveBox(b, { name }); return; }
    try {
      const nb = await API.createBox(name, []);
      L.boxes.push(nb);
      if (thenPut && thenPut.length) { moveTapes(thenPut, nb); const pl = tapeById(thenPut[0]); toast(`「${pl ? pl.name : "테이프"}」을(를) 「${name}」 상자에 넣었어요`); }
      else location.hash = boxHref(nb);
    } catch (err) { toast("만들지 못했어요: " + err.message); }
  });
}
// 테이프 하나를 넣을 상자 고르기
function pickBoxModal(plId) {
  const pl = tapeById(plId); if (!pl) return;
  const cur = boxOf(plId);
  openModal(`<h3>「${esc(pl.name)}」을(를) 어느 상자에?</h3><div class="pick-tapes">
    ${L.boxes.map((b) => `<div class="pick-tape" role="button" tabindex="0" data-bx="${esc(b.id)}" title="「${esc(b.name)}」에 넣기">${tbox(b)}${b === cur ? '<span class="already">들어 있음</span>' : ""}</div>`).join("")}
    <button class="tape-new" data-bx="__new"><i class="ic ic-box"></i><span>새 상자 만들어 넣기</span></button>
  </div><div class="row-btns"><button class="btn ghost" data-close>닫기</button></div>`, "wide");
  const grid = $(".pick-tapes", modal);
  grid.addEventListener("keydown", (e) => { const t = e.target.closest(".pick-tape"); if (t && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); t.click(); } });
  grid.addEventListener("click", (e) => {
    const t = e.target.closest("[data-bx]"); if (!t) return;
    if (t.dataset.bx === "__new") { boxModal(null, [plId]); return; }
    const b = L.boxes.find((x) => x.id === t.dataset.bx);
    closeModal();
    if (b === cur) { toast("이미 들어 있어요"); return; }
    moveTapes([plId], b);
    toast(`「${pl.name}」을(를) 「${b.name}」 상자에 넣었어요`);
  });
}
// 재생목록 편집 → 「곡 추가하기」: 검색해서 하나씩 담는다 (담은 곡은 목록 맨 뒤에)
function addTracksModal(p) {
  openModal(`<h3>「${esc(p.name)}」에 곡 추가</h3>
    <div class="search-box"><i class="ic ic-search"></i><input type="search" id="add-q" placeholder="제목·아티스트·앨범, 초성으로도" autocomplete="off"></div>
    <div class="add-finder" id="add-res"><p class="dimmer">찾을 곡을 입력해 주세요</p></div>
    <div class="row-btns"><button class="btn primary" data-close>완료</button></div>`, "wide add-modal");
  const inp = $("#add-q", modal), res = $("#add-res", modal);
  const draw = () => {
    // 제목이 똑같은 곡 다음에 그 가수의 곡을 먼저 (가수 이름을 그대로 적었을 때). 가수의 곡이 많아도 다 보이게 넉넉히
    const r = search(inp.value, { artistFirst: true, limit: 150 });
    if (!r) { res.innerHTML = '<p class="dimmer">찾을 곡을 입력해 주세요</p>'; return; }
    res.innerHTML = r.tracks.length ? `<div class="tracklist">${r.tracks.map((t) => `<div class="row" data-id="${esc(t.id)}"><div class="t">${art(t, 120)}<div><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div></div><span class="alb">${esc(t.album)}</span>${p.items.includes(t.id) ? '<span class="added"><i class="ic ic-check"></i>담음</span>' : `<button class="btn" data-act="pl-add" data-id="${esc(t.id)}">담기</button>`}</div>`).join("")}</div>` : '<p class="dimmer">찾는 곡이 없어요</p>';
  };
  inp.addEventListener("input", U.debounce(draw, 150));
}
// 상자 편집 → 「테이프 추가하기」: 이 상자에 없는 테이프를 골라 넣는다. 다른 상자의 테이프는 이 상자로 옮겨 온다
function addTapesModal(b) {
  const pick = new Set();
  const T = sortedTapes().filter((pl) => !b.items.includes(pl.id) && !isSysTape(pl.id)); // 이 상자에 이미 든 테이프·시스템 테이프는 보이지 않는다
  const inOther = (pl) => (boxOf(pl.id) ? 1 : 0), LABEL = ["", "다른 상자에 든 테이프"]; // 상자 밖 먼저, 다른 상자에 든 건 구분선 뒤에
  // 맨 앞 칸: 새 테이프를 만들어 바로 이 상자에 넣는다 (만들면 그 테이프 화면으로 가서 곡을 담는다)
  const head = `<button class="tape-new" data-pl="__new"><i class="ic ic-plus"></i><span>새 테이프 만들기</span></button>`;
  const badge = (pl) => { if (pick.has(pl.id)) return '<span class="already">고름</span>'; const o = boxOf(pl.id); return o ? `<span class="already other">${esc(o.name)}</span>` : ""; };
  const cell = (pl) => `<div class="pick-tape${pick.has(pl.id) ? " on" : ""}" role="button" tabindex="0" data-pl="${esc(pl.id)}">${cassette(pl, bandTrack(pl), { noHeart: true })}${badge(pl)}</div>`;
  openModal(`<h3>「${esc(b.name)}」에 넣을 테이프</h3><p class="dimmer" style="margin:-8px 0 12px;font-size:13px">눌러서 고르고 「넣기」. 다른 상자의 테이프를 고르면 이 상자로 옮겨 와요</p>
    <label class="search-box pick-search"><i class="ic ic-search"></i><input type="search" placeholder="테이프 이름이나 곡으로 찾기" autocomplete="off" spellcheck="false"></label>
    <div class="pick-tapes">${head}${pickHtml(T, cell, inOther, LABEL)}</div>
    <div class="row-btns"><button class="btn ghost" data-close>취소</button><button class="btn primary" id="box-add-ok">넣기</button></div>`, "wide");
  const grid = $(".pick-tapes", modal);
  bindPickSearch($(".pick-search input", modal), grid, T, cell, "", inOther, LABEL, head); // 찾는 동안에도 고른 것은 그대로 남는다
  grid.addEventListener("keydown", (e) => { const t = e.target.closest(".pick-tape"); if (t && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); t.click(); } });
  grid.addEventListener("click", (e) => {
    if (e.target.closest('[data-pl="__new"]')) { playlistModal(null, [], b.id); return; }
    const t = e.target.closest(".pick-tape[data-pl]"); if (!t) return;
    const id = t.dataset.pl; pick.has(id) ? pick.delete(id) : pick.add(id);
    t.outerHTML = cell(tapeById(id));
    const nt = $(`.pick-tape[data-pl="${CSS.escape(id)}"]`, grid); if (nt) nt.focus({ preventScroll: true });
  });
  $("#box-add-ok").addEventListener("click", () => {
    closeModal();
    const add = T.map((pl) => pl.id).filter((id) => pick.has(id));
    if (add.length) { moveTapes(add, b); toast(`테이프 ${add.length}개를 넣었어요`); }
  });
}
function deleteBox(b, stay) {
  if (!b) return;
  openModal(`<h3>상자를 삭제할까요?</h3><p class="dim" style="margin:0">「${esc(b.name)}」 상자만 삭제해요. 안에 있던 테이프 ${b.items.length}개는 「테이프 &amp; 상자」에 그대로 남아요.</p>
    <div class="row-btns"><button class="btn ghost" data-close>취소</button><button class="btn primary" id="box-del-ok" style="background:#e06464;color:#fff">삭제하기</button></div>`);
  $("#box-del-ok").addEventListener("click", () => {
    closeModal();
    L.boxes = L.boxes.filter((x) => x !== b);
    API.deleteBox(b.id).catch((e) => toast("삭제하지 못했어요: " + e.message));
    const here = route().name === "box" && route().arg === b.id;
    if (!stay || here) location.hash = "#/playlists"; else { renderSidebar(); rerender(); toast(`「${b.name}」 상자를 삭제했어요`); }
  });
}

let toastT;
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 2200); }

function toggleFav(id) {
  const t = L.byId.get(id); if (!t) return;
  t.fav = !t.fav; t.favAt = t.fav ? Date.now() : 0;
  API.setTrack(id, { fav: t.fav }).catch(() => { t.fav = !t.fav; toast("저장하지 못했어요"); refreshAfterChange(id); });
  toast(t.fav ? "아끼는 곡에 담았어요" : "아끼는 곡에서 뺐어요");
  refreshAfterChange(id);
}
function refreshAfterChange(id) {
  renderSidebar(); renderBar(); renderFull();
  if (["liked", "home", "playlists", "library", "box"].includes(route().name)) return rerender();
  const t = L.byId.get(id); if (!t) return;
  $$('[data-act="fav"]').forEach((b) => {
    const bid = b.dataset.id || (b.closest("[data-id]") && b.closest("[data-id]").dataset.id);
    if (bid !== id) return;
    b.classList.toggle("on", !!t.fav);
    if (!b.classList.contains("tape-heart")) b.innerHTML = `<i class="ic ${t.fav ? "ic-heart-fill" : "ic-heart"}"></i>`;
  });
}
