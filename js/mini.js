// PC 미니 재생바 (F-20, ADR-0007). PC 프로그램 창을 내리면 창을 하나 더 띄우지 않고 본 창을 작게 바꾼다.
// 창 크기·자리·테두리는 PC 쪽(pc/tape_player.py Mini)이 바꾸고, 여기서는 재생 화면의 왼쪽 영역만 보이게 한다.
// 같은 창·같은 재생기라 미니에서 누른 것이 본 창과 똑같이 바뀐다.
(function () {
  "use strict";

  const root = document.documentElement;
  const api = () => (window.pywebview && window.pywebview.api) || null;
  const on = () => root.classList.contains("mini");
  let wasOpen = false; // 들어가기 전에 재생 화면을 보고 있었나 (돌아갈 때 그대로)

  // 곡이 하나도 없으면 미니로 바꾸지 않는다 (보여 줄 카세트가 없다)
  const can = () => typeof P !== "undefined" && !!P.current; // P(재생기, app.js)는 최상위 let이라 window.P로는 안 보인다

  function enter() {
    if (on()) return true;
    if (!can()) return false;
    wasOpen = !fp.hidden;
    root.classList.add("mini");
    if (!wasOpen) openFull();
    fitTitle();
    return true;
  }

  function leave() {
    if (!on()) return;
    root.classList.remove("mini");
    const b = fp.querySelector(".np-meta b");
    if (b) b.classList.remove("mq-run"); // 본 창 제목은 흘리지 않고 말줄임
    if (!wasOpen) closeFull();
  }

  // 칸보다 긴 제목은 흘려 보여 준다 (재생바와 같은 marquee). 곡이 바뀌면 재생 화면이 다시 그려지므로 그때마다 잰다
  let fitRaf = 0;
  function fitTitle() {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(() => {
      fitRaf = 0;
      if (on()) marquee(fp.querySelector(".np-meta b"));
    });
  }
  new MutationObserver(() => { if (on()) fitTitle(); }).observe(fp, { childList: true });
  window.addEventListener("resize", () => { if (on()) fitTitle(); });

  // 카세트: 본 창에서는 재생/일시정지지만, 미니에서는 창 되돌리기 (F-20.3).
  // 재생 화면의 클릭 처리(events.js)보다 먼저 받아 막는다
  const onTape = (e) => on() && e.target.closest && e.target.closest("#fullplayer .np-tape-wrap");
  document.addEventListener("pointerdown", (e) => { if (onTape(e)) e.stopPropagation(); }, true); // 테이프를 끌어 꺼내기(폰 배치)가 시작되지 않게
  document.addEventListener("click", (e) => {
    if (!onTape(e)) return;
    e.preventDefault(); e.stopPropagation();
    const a = api();
    if (a && a.mini_exit) a.mini_exit();
  }, true);

  // 끌어서 옮기기 (F-20.2): 단추·막대가 아닌 곳. 창이 포인터 밑에서 함께 움직이므로 화면 좌표(screenX)의 차이로 센다
  let drag = null;
  const handle = (t) => t.closest && t.closest("#fullplayer") && !t.closest("button, a, input, select, .range, [data-act], .np-tape-wrap");
  document.addEventListener("pointerdown", (e) => {
    if (!on() || e.button !== 0 || !handle(e.target)) return;
    drag = { x: e.screenX, y: e.screenY, dx: 0, dy: 0, raf: 0 };
    e.preventDefault();
  });
  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    drag.dx += e.screenX - drag.x; drag.dy += e.screenY - drag.y;
    drag.x = e.screenX; drag.y = e.screenY;
    if (drag.raf) return;
    drag.raf = requestAnimationFrame(() => { // 한 화면에 한 번만 보낸다 (PC 쪽 호출이 밀리지 않게)
      const a = api(), d = drag;
      if (!d) return;
      d.raf = 0;
      if (a && a.mini_move && (d.dx || d.dy)) a.mini_move(d.dx, d.dy);
      d.dx = d.dy = 0;
    });
  });
  const stop = () => { if (drag && drag.raf) cancelAnimationFrame(drag.raf); drag = null; };
  document.addEventListener("pointerup", stop);
  document.addEventListener("pointercancel", stop);

  window.Mini = { can, enter, leave };
})();
