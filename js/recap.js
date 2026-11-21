// 연말 결산 카드: 히스토리 상자의 「○○년 연말결산」 테이프에서 연다.
// 옆으로 넘기는 카드 몇 장 (그해 들은 양 → 곡 → 아티스트 → 앨범 → 달별 → 처음 만난 곡 → 올해의 테이프)
// 기록은 tapes.js의 yearRecap이 모은다. 올해 것은 듣는 대로 바뀐다
"use strict";

function recapModal(year) {
  const R = yearRecap(year);
  if (!R || !R.plays) { toast("아직 그해 기록이 없어요"); return; }
  const n = (x) => U.num(x);
  const rank = (list, row) => `<ol class="rc-rank">${list.map((x, i) => `<li><span class="rc-no">${i + 1}</span>${row(x)}</li>`).join("")}</ol>`;
  const songRow = ({ t, n: c }) => `${art(t, 96, "rc-art")}<div class="rc-txt"><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></div><span class="rc-cnt">${n(c)}번</span>`;
  const artistRow = (a) => `<div class="rc-txt"><b>${esc(a.name)}</b></div><span class="rc-cnt">${n(a.n)}번</span>`;
  const albumRow = (a) => `${art(a.t, 96, "rc-art")}<div class="rc-txt"><b>${esc(a.title)}</b><small>${esc(a.artist)}</small></div><span class="rc-cnt">${n(a.n)}번</span>`;
  const max = Math.max(1, ...R.months);
  const bars = `<div class="rc-bars">${R.months.map((v, i) => `<div class="rc-bar${i + 1 === R.topMonth ? " on" : ""}" title="${i + 1}월 ${n(v)}번"><i style="height:${Math.round((v / max) * 100)}%"></i><span>${i + 1}</span></div>`).join("")}</div>`;
  const card = (kicker, title, body) => `<section class="rc-card"><div class="rc-kicker">${kicker}</div><h2>${title}</h2>${body}</section>`;
  const cards = [
    card(`${R.year}년 연말결산${R.now ? " · 진행 중" : ""}`, `${R.year}년에<br>${n(R.plays)}번 들었어요`,
      `<div class="rc-big"><div><b>${n(R.songCount)}</b><span>곡</span></div><div><b>${U.fmtLong(R.ms)}</b><span>약 이만큼</span></div></div><p class="rc-note">들은 시간은 들은 횟수와 곡 길이로 어림했어요${R.now ? ". 올해는 듣는 대로 바뀌어요" : ""}</p>`),
    R.songs.length && card("가장 많이 들은 곡", esc(R.songs[0].t.title), rank(R.songs, songRow)),
    R.artists.length && card("가장 많이 들은 아티스트", esc(R.artists[0].name), rank(R.artists, artistRow)),
    R.albums.length && card("가장 많이 들은 앨범", esc(R.albums[0].title), rank(R.albums, albumRow)),
    R.topMonth && card("가장 많이 들은 달", `${R.topMonth}월`, bars),
    card("처음 만난 곡", R.met ? `${n(R.met)}곡을 처음 들었어요` : "새로 들은 곡이 없어요",
      (R.metTop.length ? rank(R.metTop.map((t) => ({ t, n: t.plays })), songRow) : "") + (R.added ? `<p class="rc-note">컬렉션에는 ${n(R.added)}곡을 새로 들였어요</p>` : "")),
    card("올해의 테이프", `${R.year}년 연말결산`, `<p class="rc-note">${R.year}년에 가장 많이 들은 ${R.items.length}곡을 테이프로 남겨 두었어요</p>
      <div class="rc-end"><button class="btn primary" data-rc-play><i class="ic ic-play"></i>테이프 재생</button></div>`),
  ].filter(Boolean);

  openModal(`<div class="rc-top"><div class="rc-dots">${cards.map((_, i) => `<i data-rc-dot="${i}"></i>`).join("")}</div><button class="round-btn" data-close title="닫기"><i class="ic ic-x"></i></button></div>
    <div class="rc-track" tabindex="-1">${cards.join("")}</div>
    <div class="rc-nav"><button class="round-btn" data-rc-go="-1" title="이전 카드"><i class="ic ic-left"></i></button><button class="round-btn" data-rc-go="1" title="다음 카드"><i class="ic ic-left rc-flip"></i></button></div>`, "recap");
  const track = $(".rc-track", modal), dots = $$("[data-rc-dot]", modal);
  const cur = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  const go = (i) => track.scrollTo({ left: Math.max(0, Math.min(cards.length - 1, i)) * track.clientWidth, behavior: "smooth" });
  const mark = () => { const i = cur(); dots.forEach((d, k) => d.classList.toggle("on", k === i)); };
  track.addEventListener("scroll", U.debounce(mark, 60));
  mark();
  $(".modal-box.recap", modal).addEventListener("click", (e) => {
    const g = e.target.closest("[data-rc-go]"); if (g) { go(cur() + +g.dataset.rcGo); return; }
    const d = e.target.closest("[data-rc-dot]"); if (d) { go(+d.dataset.rcDot); return; }
    if (e.target.closest("[data-rc-play]")) { closeModal(); const p = tapeById("hist-y" + R.year); if (p) P.playList(p.items.filter((id) => L.byId.has(id)), 0, { type: "playlist", id: p.id, name: p.name }); }
  });
  modal.addEventListener("keydown", function onKey(e) {
    if (modal.hidden) { modal.removeEventListener("keydown", onKey); return; }
    if (e.key === "ArrowRight") go(cur() + 1); else if (e.key === "ArrowLeft") go(cur() - 1);
  });
  setTimeout(() => track.focus({ preventScroll: true }), 30);
}
