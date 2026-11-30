"""라디오 그림 만들기 (F-23): 라디오를 듣는 동안 폰 알림·잠금 화면(시스템 재생 패널)에 앨범아트 대신 보일 그림.

    python tools/icon/make_radio_art.py

화면의 빈티지 탁상 라디오(js/nowplaying.js radioSetHtml, css/style.css)를 그대로 그려 쓴다 — 모습을 바꾸면 다시 뽑는다.
채널마다 바뀌는 번호·이름·곡 제목 칸에는 「FM」·「RADIO」·「ON AIR」를 넣은 한 장짜리 그림이다.
결과: android/app/src/main/res/drawable-nodpi/radio_art.png (640×640, 어두운 배경 가운데 라디오)
"""
import os
import sys
import threading
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "android", "app", "src", "main", "res", "drawable-nodpi", "radio_art.png")
sys.path.insert(0, os.path.join(ROOT, "tests"))
import ui_smoke  # noqa: E402  가짜 폰 API로 화면을 띄우는 시험용 서버를 그대로 쓴다


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), ui_smoke.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        b = ui_smoke.launch(p)
        pg = b.new_page(viewport={"width": 320, "height": 320}, device_scale_factor=2)
        pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/__test__.html")
        pg.wait_for_selector("#view .page", timeout=15000)
        pg.evaluate("""() => {
          document.documentElement.classList.remove("radio-paused");
          document.body.innerHTML = `<div id="art" style="position:fixed;inset:0;display:grid;place-items:center;background:radial-gradient(120% 90% at 50% 35%, #3a2a1c, #15100b 70%)">
            <div style="width:250px;margin-top:28px">${radioSetHtml(true)}</div></div>`;
          const r = document.querySelector("#art .radio-set");
          r.querySelector(".rs-plate small").remove(); r.querySelector(".rs-plate b").textContent = "FM";
          r.querySelector(".rs-name span").textContent = "RADIO";
          r.querySelector(".rs-song span").textContent = "ON AIR";
          r.querySelectorAll(".rs-mark").forEach((e) => e.remove());
          r.querySelector(".rs-needle").style.left = "50%";
        }""")
        pg.wait_for_timeout(300)
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        pg.locator("#art").screenshot(path=OUT)
        b.close()
    print("->", os.path.relpath(OUT, ROOT))


if __name__ == "__main__":
    main()
