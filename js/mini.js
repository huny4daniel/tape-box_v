// PC 미니 재생바 (F-20, ADR-0008). 본 창과 따로 된 작은 창이고, 둘은 동시에 보이지 않는다 (본 창을 내리면 미니가 뜬다).
// 소리·재생기·라이브러리는 본 창에만 있다. 미니 창(같은 index.html을 ?mini=1로 연다)은 본 창이 보내 주는
// 재생 화면 왼쪽 영역(카세트·제목·음량·재생 위치·단추)의 모습과 상태를 그대로 그리고, 누른 것은 본 창으로 돌려보낸다.
// 두 창 사이 전달은 PC 프로그램(pc/tape_player.py Mini)이 한다 — 폰을 거치지 않아 바로 반영되고, 미니가 따로 소리를 낼 일이 없다.
(function () {
  "use strict";

  const VIEW = /[?&]mini=1(&|$)/.test(location.search);
  const root = document.documentElement;
  const api = () => (window.pywebview && window.pywebview.api) || null;
  const send = (name, arg) => { const a = api(); if (a && a[name]) a[name](arg); };

  // ───────── 본 창 (재생기가 있는 창) ─────────
  // P(재생기, app.js)는 최상위 let이라 window.P로는 안 보인다
  const can = () => typeof P !== "undefined" && !!P && !!P.current;

  function state() {
    const rc = P.radio && Radio.channel(P.radio);
    return { playing: !!P.playing, shuffle: !!P.shuffle, repeat: P.repeat, pos: P.pos || 0, dur: P.dur || 0, vol: P.volume, remote: remoteTag(), link: P.linkOk !== false, radio: rc ? rc.name : "", air: radioAir(), ver: typeof phoneVer !== "undefined" ? phoneVer : "" };
  }
  // 곡(또는 테이프)이 바뀌었을 때만 모습(HTML)을 다시 보낸다. 나머지는 상태만
  const keyOf = () => { const t = P.current, c = P.context; return t ? t.id + "|" + (c ? [c.type, c.id || "", c.name || ""].join("/") : "") + "|" + (t.fav ? 1 : 0) : ""; };
  function snapshot() {
    if (!can()) return null;
    const t = P.current;
    return Object.assign({ key: keyOf(), html: `${npBgHtml(t)}<div class="np-main"><section class="np-deck">${npDeckHtml(t)}</section></div>`, art: t.albumKey || "", tint: t.albumKey + t.album }, state());
  }
  let hosting = false, bound = false, sentKey = null, timer = 0;
  function push() {
    if (!hosting || timer) return;
    timer = setTimeout(() => { // 재생 시간 알림이 잦아 묶어서 보낸다
      timer = 0;
      if (!hosting || !can()) return;
      const k = keyOf();
      send("mini_push", JSON.stringify(k === sentKey ? state() : snapshot()));
      sentKey = k;
    }, 120);
  }
  // PC 프로그램이 미니를 띄우거나 숨길 때 부른다
  function host(on) {
    hosting = !!on; sentKey = null;
    if (hosting && !bound && typeof P !== "undefined" && P) {
      bound = true;
      ["state", "time", "queue", "played", "link"].forEach((ev) => P.on(ev, push));
    }
    if (hosting) push();
  }
  // 미니에서 누른 것 (PC 프로그램이 넘겨준다)
  function cmd(c) {
    if (!c || typeof P === "undefined" || !P) return;
    if (P.linkOk === false) return push(); // 폰과 끊긴 동안은 조작을 받지 않는다 (F-14.4, 본 창은 덮개로 막혀 있다)
    switch (c.act) {
      case "toggle": P.toggle(); break;
      case "prev": P.prev(); break;
      case "next": P.next(); break;
      case "shuffle": P.toggleShuffle(); break;
      case "repeat": P.cycleRepeat(); renderBar(); renderFull(); break;
      case "seek": if (P.dur) P.seek(c.f * P.dur); break;
      case "vol": P.volume = c.f; break;
      case "mute": P.toggleMute(); syncVol(); break;
      case "link": closeFull(); location.hash = c.href; break; // 가수 이름 등: 본 창에서 그 화면 (F-20.5)
      case "resend": sentKey = null; break; // 미니 창이 새로 고쳐져 모습(HTML)부터 다시 받아야 한다
    }
    push();
  }

  // ───────── 미니 창 (본 창의 모습만 비춘다) ─────────
  let cur = { key: null, pos: 0, dur: 0, vol: 1 };
  const $f = (s) => fp.querySelector(s);
  // 재생 위치·길이 숫자는 카세트 라벨과 재생 위치 막대 아래 두 곳에 있다 (하나만 고치면 다른 쪽이 멈춰 보인다)
  const setTimes = (k, ms) => fp.querySelectorAll(`[data-time="${k}"]`).forEach((e) => (e.textContent = U.fmtDur(ms)));
  // 미니 창이 처음 받은 화면 코드의 버전. 폰 앱을 업데이트하면 본 창은 새로 고쳐지지만(boot.js checkPhoneVer) 미니 창은 따로 열린 창이라
  // 예전 화면 코드로 남아 새 모습(라디오 전원 단추 등)이 빠진다. 본 창이 알려 준 버전과 다르면 한 번 새로 고친다
  let myVer = "";
  function apply(s) {
    if (!s) return;
    if (s.ver && myVer && s.ver !== myVer) {
      let done = ""; try { done = sessionStorage.getItem("mc.miniReload") || ""; } catch (e) {}
      if (done !== s.ver) { // 본 창이 아직 예전 버전(소리 내는 중이라 새로 고침을 미룸)일 때 끝없이 새로 고치지 않게, 버전마다 한 번만
        try { sessionStorage.setItem("mc.miniReload", s.ver); } catch (e) {}
        location.reload(); return;
      }
    }
    if (s.html && s.key !== cur.key) {
      fp.innerHTML = s.html;
      cur.key = s.key;
      if (s.radio) fp.style.setProperty("--fp", RADIO_TINT); // 라디오는 늘 같은 배경색
      else U.tintFrom(API.artUrl(s.art, 64), s.tint).then((c) => fp.style.setProperty("--fp", c)).catch(() => {});
      const seek = $f('[data-range="seek"]'), vol = $f('[data-range="vol"]');
      if (seek) bindRange(seek, () => (cur.dur ? cur.pos / cur.dur : 0), (f) => send("mini_cmd", JSON.stringify({ act: "seek", f })), (f) => setTimes("pos", f * cur.dur));
      if (vol) bindRange(vol, () => cur.vol, (f) => send("mini_cmd", JSON.stringify({ act: "vol", f })), (f) => send("mini_cmd", JSON.stringify({ act: "vol", f })));
      requestAnimationFrame(() => { marquee($f(".np-meta b")); rsMarquee(fp); });
    }
    Object.assign(cur, { pos: s.pos, dur: s.dur, vol: s.vol });
    root.classList.toggle("link-off", s.link === false);
    // 라디오 (F-23.3): 본 창과 같은 모습. 미니 창에는 재생기가 없어 받은 채널 이름으로
    root.classList.toggle("radio-on", !!s.radio); root.classList.toggle("radio-paused", !!s.radio && !s.playing);
    fp.querySelectorAll(".radio-tag em").forEach((e) => setTagName(e, s.radio ? (s.playing ? s.radio : "라디오 꺼짐") : "")); // 끊김 (F-14.4): 제목 자리에 알리고 단추·막대를 막는다
    fp.querySelectorAll(".radio-tag .radio-air").forEach((e) => { e.textContent = s.radio ? s.air || "" : ""; e.classList.toggle("off", s.air === "OFF AIR"); }); // 채널 이름 옆 ON AIR·OFF AIR (F-23.16)
    const pi = $f(".np-play .ic"); if (pi) pi.className = "ic " + (s.playing ? "ic-pause" : "ic-play");
    const pb = $f(".np-play"); if (pb) pb.dataset.remote = s.remote || "";
    const sh = $f('[data-np="shuffle"]'); if (sh) sh.classList.toggle("on", !!s.shuffle);
    const rp = $f('[data-np="repeat"]'); if (rp) { rp.classList.toggle("on", s.repeat !== "off"); rp.firstElementChild.className = "ic " + (s.repeat === "one" ? "ic-repeat1" : "ic-repeat"); }
    fp.querySelectorAll(".tape.big").forEach((tp) => { tp.classList.add("now"); tp.classList.toggle("paused", !s.playing); });
    const seek = $f('[data-range="seek"]'), vol = $f('[data-range="vol"]');
    if (!(seek && seek.classList.contains("drag"))) setTimes("pos", s.pos);
    setTimes("dur", s.dur);
    if (seek && !seek.classList.contains("drag")) setRange(seek, s.dur ? Math.min(1, s.pos / s.dur) : 0);
    if (vol && !vol.classList.contains("drag")) setRange(vol, s.vol);
    volIcons(s.vol);
  }

  // 휠로 음량 (F-11.4): 바로 막대에 보이고 본 창으로 보낸다
  function wheelVol(d) {
    if (root.classList.contains("link-off")) return;
    cur.vol = Math.max(0, Math.min(1, Math.round((cur.vol + d) * 100) / 100));
    const vol = $f('[data-range="vol"]'); if (vol) setRange(vol, cur.vol);
    send("mini_cmd", JSON.stringify({ act: "vol", f: cur.vol }));
  }

  // 접기 단추는 접으면 숨을 쪽을 가리킨다: 오른쪽 가장자리 가까이면 >, 왼쪽이면 < (F-20.7). PC 프로그램이 알려 준다
  const TUCK = { right: "M9 5l7 7-7 7", left: "M15 5l-7 7 7 7" };
  function setSide(side) {
    const p = document.querySelector(".mini-tuck path");
    if (p && TUCK[side]) p.setAttribute("d", TUCK[side]);
  }

  // 창에 다 들어가는지 (F-20.1): 글꼴·화면 배율·Windows 글자 크기 설정에 따라 내용 높이가 달라진다.
  // 내용이 차지하는 높이(CSS px, 줄이지 않은 크기)를 PC 프로그램에 알려 주면 창을 키우거나 fit으로 내용을 줄여 맞춘다
  function need() {
    root.style.zoom = "";
    const main = $f(".np-main"), deck = $f(".np-deck");
    if (!main || !deck) return 0;
    let top = Infinity, bot = -Infinity;
    for (const el of deck.children) {
      const r = el.getBoundingClientRect();
      if (!r.height) continue; // 미니에서 숨긴 것
      top = Math.min(top, r.top); bot = Math.max(bot, r.bottom);
    }
    if (bot < top) return 0;
    const cs = getComputedStyle(main);
    return Math.ceil(bot - top + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom));
  }
  function fit(z) {
    root.style.zoom = z && z < 1 ? String(z) : "";
    marquee($f(".np-meta b"));
  }

  function startView() {
    root.classList.add("mini");
    fp.hidden = false; fp.innerHTML = "";
    if (typeof API !== "undefined" && API.status) API.status().then((st) => { myVer = (st && st.version) || ""; }).catch(() => {});
    // 새로 고쳐진 미니 창은 본 창이 모습을 다시 보내야 그려진다 (본 창은 곡이 바뀔 때만 모습을 보낸다)
    const resend = () => send("mini_cmd", JSON.stringify({ act: "resend" }));
    if (api()) resend(); else window.addEventListener("pywebviewready", resend, { once: true });
    // 왼쪽 위 접기(>), 오른쪽 위 끄기(X). 재생 화면(fp)은 곡이 바뀔 때마다 새로 그려지므로 그 밖에 둔다
    document.body.insertAdjacentHTML("beforeend",
      `<button class="mini-btn mini-tuck" data-mini="tuck" title="접어 두기"><svg viewBox="0 0 24 24"><path d="${TUCK.right}"/></svg></button>` +
      `<button class="mini-btn mini-quit" data-mini="close" title="미니 재생바 닫기"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` +
      `<div class="mini-off" role="alert"><span class="lc-spin"></span><span><b>폰과 연결이 끊겼어요</b><small>다시 찾는 중이에요</small></span></div>`);
    // 누른 것은 모두 여기서 받아 본 창으로 보낸다 (이 창에는 재생기가 없어 원래의 클릭 처리를 거치면 안 된다)
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (!t.closest) return;
      e.preventDefault(); e.stopPropagation();
      const mb = t.closest(".mini-btn");
      if (mb) return send("mini_cmd", JSON.stringify({ act: mb.dataset.mini })); // 접기 (F-20.7), 닫기 (F-20.9)
      if (t.closest(".np-tape-wrap, .np-radio-wrap")) return send("mini_cmd", JSON.stringify({ act: "exit" })); // 카세트·라디오 → 본 창 (F-20.3)
      if (root.classList.contains("link-off")) return; // 끊긴 동안 (F-14.4). 접기·끄기·본 창 열기·끌어 옮기기만 된다
      const link = t.closest('a[href^="#"]');
      if (link) return send("mini_cmd", JSON.stringify({ act: "link", href: link.getAttribute("href") })); // F-20.5
      const b = t.closest("[data-act]");
      if (b && ["toggle", "prev", "next", "shuffle", "repeat", "mute"].includes(b.dataset.act)) send("mini_cmd", JSON.stringify({ act: b.dataset.act })); // F-20.4
    }, true);
    document.addEventListener("keydown", (e) => e.stopPropagation(), true); // 단축키(스페이스 등)도 재생기가 없으니 받지 않는다
    window.addEventListener("resize", () => marquee($f(".np-meta b")));
    // 끌어서 옮기기 (F-20.2): 단추·막대가 아닌 곳. 창이 포인터 밑에서 함께 움직이므로 화면 좌표(screenX)의 차이로 센다
    let drag = null;
    document.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.target.closest || e.target.closest("button, a, .range, .np-tape-wrap, .np-radio-wrap")) return;
      drag = { x: e.screenX, y: e.screenY, dx: 0, dy: 0, raf: 0, first: true };
      e.preventDefault();
    }, true);
    document.addEventListener("pointermove", (e) => {
      if (!drag) return;
      drag.dx += e.screenX - drag.x; drag.dy += e.screenY - drag.y;
      drag.x = e.screenX; drag.y = e.screenY;
      if (drag.raf) return;
      drag.raf = requestAnimationFrame(() => { // 한 화면에 한 번만 보낸다 (PC 쪽 호출이 밀리지 않게)
        const d = drag; if (!d) return;
        d.raf = 0;
        if (d.dx || d.dy) { const a = api(); if (a && a.mini_move) a.mini_move(d.dx, d.dy, d.first); d.first = false; } // first: 달라붙기 전 자리를 새로 잡는다
        d.dx = d.dy = 0;
      });
    });
    const stop = () => { if (drag && drag.raf) cancelAnimationFrame(drag.raf); drag = null; };
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
  }

  window.Mini = { view: VIEW, can, snapshot: () => JSON.stringify(snapshot()), host, cmd, apply, startView, wheelVol, setSide, need, fit };
})();
