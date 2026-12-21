"""화면 시험: 폰 없이 가짜 데이터(tests/fake/mock.js)로 화면을 띄워, 주요 화면과 동작이 스크립트 오류 없이 되는지 본다.

    python tests/ui_smoke.py          (CI: 릴리즈 빌드 전에 돈다)

- 저장소의 index.html을 그대로 쓰되, api.js 뒤에 가짜 데이터를 끼워 넣은 시험용 페이지를 만들어 띄운다
- 소리는 소리 없는 짧은 음원으로 바꿔 재생도 실제처럼 흘러가게 한다
- 화면마다: 내용이 그려졌는지, 스크립트 오류(pageerror)가 없는지. 하나라도 어긋나면 종료 코드 1
"""
import os
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# api.js 뒤에 끼워 넣는다: 가짜 데이터로 API를 바꾸고, 소리는 소리 없는 음원으로
INJECT = """<script src="tests/fake/mock.js"></script>
<script>
(function () {
  // 소리 없는 20초 WAV (8kHz 8bit 모노)
  const sec = 20, rate = 8000, n = sec * rate, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  const url = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  Object.assign(window.API, window.MOCK_API, { streamUrl: () => url });
})();
</script>
"""


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.split("?")[0] == "/__test__.html":
            with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as f:
                html = f.read()
            anchor = '<script src="js/api.js"></script>'
            assert anchor in html, "index.html에서 api.js를 찾지 못함"
            body = html.replace(anchor, anchor + "\n" + INJECT, 1).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


def launch(p):
    args = ["--autoplay-policy=no-user-gesture-required"]
    try:
        return p.chromium.launch(args=args)
    except Exception:  # 로컬에서 playwright 브라우저를 안 받았으면 설치된 크롬으로
        return p.chromium.launch(channel="chrome", args=args)


# 폰 앱 안의 화면: 가짜 NativeBridge(부른 것을 적어 둠)로 폰 재생기(NativeEngine)를 쓰게 한다
NATIVE = """window.__nb = [];
window.NativeBridge = new Proxy({}, { get: (_, k) => (...a) => { window.__nb.push([k, ...a]); return k === "getState" ? "{}" : ""; } });"""


def native_radio(browser, base, fails):
    """F-23.15 폰: 채널 넘기기는 편성 보충을 기다리지 않고 바로 넘어간다 (#2)"""
    pg = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True)
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.add_init_script(NATIVE)
    pg.goto(base)
    pg.evaluate("localStorage.clear()")
    pg.reload()
    pg.wait_for_timeout(1500)
    r = pg.evaluate("""async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = { native: P.native };
      const g = allGenres().map((x) => x.name);
      const a = Radio.create("하나", { genres: [g[0]] }), b = Radio.create("둘", { genres: [g[1] || g[0]] });
      await P.playRadio(a); await wait(200);
      window.__native({ type: "state", playing: true }); // 실제 재생 서비스처럼 틀었다고 알린다 (꺼진 동안은 넘기지 않으므로, F-23.15)
      r.first = P.radio === a;
      // 편성 읽기·보충이 오래 걸려도 (폰에서 가끔 그랬다) 누르자마자 넘어가고, 재생 서비스에 그 채널을 틀게 한다
      const en = Radio.ensure, lv = Radio.live, slow = (f) => (...x) => wait(3000).then(() => f(...x));
      Radio.ensure = slow(en); Radio.live = slow(lv);
      window.__nb.length = 0; window.__radioEdited = [];
      P.next(); await wait(300);
      r.now = P.radio === b && window.__nb.some((x) => x[0] === "radioPlay" && x[1] === b);
      P.next(); await wait(300); r.back = P.radio === a; // 한 번 더 누르면 바로 다음 (두 칸 건너뛰지 않음)
      Radio.ensure = en; Radio.live = lv;
      // 편성이 없던 채널: 뒤에서 짠 편성을 재생 서비스가 바로 읽게 알린다 (조용한 항목을 틀고 있으므로)
      const c = Radio.create("셋", { genres: [g[0]] });
      window.__radioEdited = [];
      await P.playRadio(c); await wait(800);
      r.filled = P.radio === c && window.__radioEdited.includes(c);
      // 이미 넉넉히 짜여 있는 채널로 넘길 때는 재생 서비스를 건드리지 않는다
      await wait(3000); await Radio.ensure(b); // 늦게 돌던 보충이 끝나고 「둘」도 넉넉히 짜인 뒤
      await P.playRadio(a); await wait(800); window.__radioEdited = [];
      await P.playRadio(b); await wait(800);
      r.quiet = !window.__radioEdited.includes(b);
      return r;
    }""")
    name = "[폰 앱] F-23.15 채널 넘기기는 편성 보충을 기다리지 않고 바로"
    ok = r["native"] and r["first"] and r["now"] and r["back"] and r["filled"] and r["quiet"] and not errors
    if ok:
        print("  ok  " + name)
    else:
        fails.append(f"{name}: {r} {errors[:2]}")
    pg.close()


def landscape_radio(browser, base, fails):
    """F-23.16 폰 가로: 재생 화면 왼쪽에 라디오가 테이프처럼 크게 보이고 화면 안에 들어간다"""
    pg = browser.new_page(viewport={"width": 844, "height": 390}, has_touch=True)
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(base)
    pg.evaluate("localStorage.clear()")
    pg.reload()
    pg.wait_for_selector("#view .page", timeout=15000)
    r = pg.evaluate("""async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms)), box = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
      P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400); openFull(); await wait(500);
      const tape = box("#fullplayer .np-tape-wrap");
      const ch = Radio.create("가로", { genres: [allGenres()[0].name] });
      await P.playRadio(ch); await wait(800);
      const set = box("#fullplayer .radio-set"), meta = box("#fullplayer .np-meta");
      return { tapeW: tape && Math.round(tape.width), w: set && Math.round(set.width), top: set && Math.round(set.top), bottom: set && Math.round(set.bottom),
               left: !!(set && meta) && set.right <= meta.left, h: innerHeight,
               ant: Math.round(box("#fullplayer .rs-antenna > i").top - box("#fullplayer .np-top").bottom) };
    }""")
    name = "[폰 가로] F-23.16 재생 화면 왼쪽에 라디오가 보이고 화면 안에 들어감"
    ok = r["w"] and r["w"] >= 0.6 * r["tapeW"] and r["top"] >= 0 and r["bottom"] <= r["h"] and r["left"] and r["ant"] >= 0 and not errors
    if ok:
        print("  ok  " + name)
    else:
        fails.append(f"{name}: {r} {errors[:2]}")
    pg.close()


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}/__test__.html"
    fails = []

    # 라디오 채널 창의 조건 줄 (F-23.23): 줄 칸 바꾸기·줄 더하기
    RR_HELPER = """
    window.rrSet = async (el, sel, v) => { const s = el.querySelector(sel); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 40)); };
    window.rrAdd = async (f, type, join, not) => {
      f.querySelector(".rr-add").click();
      const el = [...f.querySelectorAll(".rr-row")].pop();
      await rrSet(el, ".rr-type", type); if (join) await rrSet(el, ".rr-join", join); if (not) await rrSet(el, ".rr-not", "1");
      return el;
    };
    window.rrGenres = (rule) => [].concat(...((rule && rule.rows) || []).filter((x) => x.type === "genres" && !x.not).map((x) => x.v));
    """

    with sync_playwright() as p:
        browser = launch(p)
        for label, vp, mobile in (("PC", {"width": 1280, "height": 800}, False), ("폰", {"width": 390, "height": 844}, True)):
            pg = browser.new_page(viewport=vp, has_touch=mobile)
            errors = []
            pg.on("pageerror", lambda e: errors.append(str(e)))
            pg.add_init_script(RR_HELPER)
            pg.goto(base)
            pg.evaluate("localStorage.clear()")
            pg.reload()
            pg.wait_for_selector("#view .page", timeout=15000)

            def check(name, ok, detail=""):
                if errors:
                    fails.append(f"[{label}] {name}: 스크립트 오류 {errors[:2]}")
                    errors.clear()
                elif not ok:
                    fails.append(f"[{label}] {name}: {detail or '기대한 화면이 아님'}")
                else:
                    print(f"  ok  [{label}] {name}")

            ids = pg.evaluate("API.library().then(l => ({ al: l.tracks[0].albumKey, ar: l.tracks[0].artist, t: l.tracks[0].id, yr: Math.floor((l.tracks.find(t => t.year) || {year: 1990}).year / 10) * 10 }))")
            routes = [
                ("홈", "#/"), ("검색", "#/search"), ("곡 목록", "#/collection"), ("테이프 & 상자", "#/playlists"),
                ("앨범", "#/albums"), ("아티스트", "#/artists"), ("라이브러리", "#/library"), ("설정", "#/settings"),
                ("아끼는 곡", "#/liked"), ("테이프", "#/playlist/p1"), ("상자", "#/box/b1"), ("시스템 상자", "#/box/sys"),
                ("히스토리 상자", "#/box/hist"), ("시스템 테이프", "#/playlist/top"), ("최근 들은 테이프", "#/recent-tapes"),
                ("앨범 상세", "#/album/" + ids["al"]), ("아티스트 상세", "#/artist/" + ids["ar"]), ("아티스트 앨범", "#/artist-albums/" + ids["ar"]),
                ("곡 상세", "#/track/" + ids["t"]), ("시대별", f"#/year/{ids['yr']}"), ("언어 컬렉션", "#/lang/ko"), ("시간대 컬렉션", "#/time/night"),
                ("OST 장르", "#/genre/OST"), ("OST 전체", "#/osts"), ("OST 작품", "#/ost/w:100일의거짓말"), ("검색 결과 모두 보기", "#/search-all/tracks/비"),
            ]
            for name, hsh in routes:
                pg.evaluate("h => { location.hash = h.replace(/^(#\\/[^/]+\\/)(.+)$/, (m, a, b) => a + encodeURIComponent(b)); }", hsh)
                pg.wait_for_timeout(250)
                n = pg.evaluate("document.querySelector('#view .page')?.innerText.trim().length || 0")
                check(name, n > 0, "화면이 비어 있음")

            # 동작: 검색, 테이프 재생 → 재생 화면, 곡 메뉴, 테이프 담기 창, 상자에 넣을 테이프 창
            pg.evaluate("location.hash = '#/search'"); pg.wait_for_timeout(200)
            pg.fill("#q", "비"); pg.wait_for_timeout(400)
            check("F-10.1 검색 결과", pg.locator("#search-res .section").count() > 0, "검색 결과가 없음")
            # 곡 추가 검색: 가수 이름을 그대로 적으면 「제목이 똑같은 곡 → 그 가수의 곡 → 나머지」
            order = pg.evaluate("""() => {
              const name = L.tracks[0]._artists[0], q = U.norm(name);
              const r = search(name, { artistFirst: true, limit: 1000 }).tracks;
              const rank = (t) => U.norm(t.title) === q ? 0 : (U.norm(t.artist) === q || t._artists.some((a) => U.norm(a) === q)) ? 1 : 2;
              const ranks = r.map(rank);
              return { ok: ranks.every((v, i) => i === 0 || ranks[i - 1] <= v), artist: ranks.filter((v) => v === 1).length,
                       all: L.tracks.filter((t) => t._artists.some((a) => U.norm(a) === q)).length };
            }""")
            # 곡 언어: 홈 「추천 컬렉션」, 검색어 「케이팝」, 곡 화면에서 언어 고르기
            pg.evaluate("location.hash = '#/'"); pg.wait_for_timeout(300)
            top = pg.evaluate("""async () => {
              const rp = await API.recentPlays(), sec = [...document.querySelectorAll('#view .section')].find((s) => s.querySelector('h2') && s.querySelector('h2').textContent === '최근 많이 들은 곡');
              if (!sec) return { found: false };
              const rows = [...sec.querySelectorAll('[data-list="home-top"] [data-id]')], ids = rows.map((r) => r.dataset.id);
              const want = Object.keys(rp).sort((a, b) => rp[b] - rp[a]).slice(0, 10);
              return { found: true, order: JSON.stringify(ids) === JSON.stringify(want), n: rows[0] && rows[0].querySelector('.dur').textContent.trim(), first: rp[want[0]], cum: L.byId.get(want[0]).plays, ids: ids.slice(0, 3), want: want.slice(0, 3) };
            }""")
            check("F-02.5 홈 「최근 많이 들은 곡」은 최근 90일 횟수 순, 재생 칸도 90일 횟수", top["found"] and top["order"] and top["n"] == str(top["first"]), str(top))
            ar = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms));
              const sec = [...document.querySelectorAll('#view .section')].find((s) => s.querySelector('h2') && s.querySelector('h2').textContent === '최근 많이 들은 아티스트');
              if (!sec) return { found: false };
              const cards = [...sec.querySelectorAll('[data-artist]')], names = cards.map((c) => c.dataset.artist);
              const want = listedArtists().map((r) => [r.name, artistRecent(r)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
              const firstSub = cards[0].querySelector('span').textContent, firstN = artistRecent(L.artists.get(names[0]));
              const more = sec.querySelector('a[href^="#/artists/"]').getAttribute('href');
              const keep = libSort.artists;
              location.hash = more; await wait(500);
              const sel = document.querySelector('[data-act="lib-sort"][data-k="artists"]');
              const opts = [...sel.options].map((o) => o.textContent);
              const grid = [...document.querySelectorAll('#lib-grid [data-artist]')].slice(0, 3).map((c) => c.dataset.artist);
              const gridSub = (document.querySelector('#lib-grid [data-artist] span') || {}).textContent;
              const r = { found: true, sameSet: want.slice(0, names.length).every((n, i) => artistRecent(L.artists.get(n)) === artistRecent(L.artists.get(names[i]))), firstSub, firstN, sort: sel.value, opts, gridTop: grid[0] === want[0], gridSub };
              libSort.artists = keep; saveLibSort(); location.hash = '#/'; await wait(300);
              return r;
            }""")
            check("F-02.5 홈 「최근 많이 들은 아티스트」는 90일 횟수 순·카드에 그 횟수, 모두 보기는 최근 많이 들은 순(누적 순도 남음)", ar["found"] and ar["sameSet"] and ar["firstSub"] == f"{ar['firstN']}번 재생" and ar["sort"] == "recent" and "많이 들은 순 (누적)" in ar["opts"] and "최근 많이 들은 순" in ar["opts"] and ar["gridTop"] and ar["gridSub"].startswith("최근 "), str(ar))
            check("홈 추천 컬렉션", pg.evaluate("[...document.querySelectorAll('#view .section h2')].some(h => h.textContent === '추천 컬렉션')"), "추천 컬렉션이 없음")
            pg.evaluate("location.hash = '#/search'"); pg.wait_for_timeout(200)
            pg.fill("#q", "케이팝"); pg.wait_for_timeout(400)
            check("언어 검색", pg.evaluate("document.querySelector('#search-res .section h2')?.textContent.startsWith('한국어 곡')"), "언어 곡 갈래가 맨 위에 없음")
            # F-10.4 장르 이름으로 찾으면 그 장르 갈래가 맨 위에, 모두 보기는 장르 화면
            gq = pg.evaluate("allGenres().map((x) => x.name).find((g) => g !== 'OST' && U.norm(g).length >= 2 && !Lang.fromQuery(U.norm(g)))")
            pg.fill("#q", gq); pg.wait_for_timeout(400)
            gs1 = pg.evaluate("g => { const h = document.querySelector('#search-res .section'); const a = h && h.querySelector('.section-head a'); return { head: h && h.querySelector('h2').textContent, n: genreTracks(g).length, more: a && a.getAttribute('href') }; }", gq)
            check("F-10.4 장르 검색", gs1["head"] == f"{gq} {gs1['n']:,}곡" and (gs1["n"] <= 5 or gs1["more"] == "#/genre/" + __import__("urllib.parse").parse.quote(gq, safe="~()*!.'")), f"{gq} {gs1}")
            pg.fill("#q", ""); pg.wait_for_timeout(200)
            # F-10.3 검색 탭으로 들어오면 검색창에 커서가 없다
            pg.evaluate("location.hash = '#/'"); pg.wait_for_timeout(300)
            pg.evaluate("location.hash = '#/search'"); pg.wait_for_timeout(400)
            check("F-10.3 검색 탭에서 커서 두지 않기", pg.evaluate("document.activeElement !== document.querySelector('#q')"), "검색창에 커서가 있음")
            # F-10.3 장르가 16개보다 많아도 모두 나온다 (가짜 곡의 장르를 잠깐 20개로 늘려 그려 본다)
            gb = pg.evaluate("""() => {
              const keep = L.tracks.map((t) => t.genre);
              L.tracks.forEach((t, i) => { t.genre = "장르" + (i % 20); });
              const box = document.createElement("div"); box.innerHTML = pages.search();
              const n = box.querySelectorAll("#search-browse a.genre[href^='#/genre/']").length;
              L.tracks.forEach((t, i) => { t.genre = keep[i]; });
              const ost = (() => { L.tracks.forEach((t, i) => { t.genre = "장르" + (i % 20); }); const k = ostTracks().length ? 1 : 0; L.tracks.forEach((t, i) => { t.genre = keep[i]; }); return k; })(); // 제목이 OST인 앨범은 장르 「OST」로 따로 잡힌다
              return { n, want: new Set(L.tracks.map((t, i) => i % 20)).size + ost };
            }""")
            check("F-10.3 장르로 둘러보기", gb["n"] == gb["want"] and gb["n"] > 16, f"보인 장르 {gb['n']} / 있는 장르 {gb['want']}")
            # F-02.4 곡 상세에 장르: 누르면 그 장르 화면, OST 계열은 「OST」, 태그가 없으면 안 나옴
            tg = pg.evaluate("""() => {
              const box = document.createElement("div"), one = (t) => { box.innerHTML = pages.track(t.id); return box.querySelector(".hero-meta a.track-genre"); };
              const t = L.tracks.find((x) => x.genre && !Ost.isOstGenre(x.genre)), o = L.tracks.find((x) => x.genre && Ost.isOstGenre(x.genre));
              const a = one(t), b = o ? one(o) : null, keep = t.genre; t.genre = ""; const none = one(t); t.genre = keep;
              return { plain: !!a && a.textContent === t.genre && a.getAttribute("href") === "#/genre/" + encodeURIComponent(t.genre),
                       ost: !o || (!!b && b.getAttribute("href") === "#/genre/OST"), none: !none };
            }""")
            check("F-02.4 곡 상세 장르", tg["plain"] and tg["ost"] and tg["none"], str(tg))
            # F-02.4 OST 모드: OST 앨범의 곡은 원래 태그가 아니라 「OST」, 모드를 끄면 원래 태그
            to = pg.evaluate("""() => {
              const box = document.createElement("div"), one = (t) => { box.innerHTML = pages.track(t.id); const a = box.querySelector(".hero-meta a.track-genre"); return a && a.textContent; };
              const t = L.tracks.find((x) => isOstAlbum(albumKeyOf(x)) && x.genre && !Ost.isOstGenre(x.genre));
              if (!t) return { found: false };
              const was = Prefs.get("ostMode", null), keep = t.genre;
              Prefs.set({ ostMode: true }); const on = one(t);
              Prefs.set({ ostMode: null }); const off = one(t);
              Prefs.set({ ostMode: was });
              return { found: true, on, off, keep };
            }""")
            check("F-02.4 OST 모드면 곡 상세 장르가 OST", to["found"] and to["on"] == "OST" and to["off"] == to["keep"], str(to))
            # F-10.3 OST 모드: OST 앨범의 곡은 원래 장르 화면에서 빠지고 OST에만, 모드를 끄면 원래 장르에도
            go = pg.evaluate("""() => {
              const t = L.tracks.find((x) => isOstAlbum(albumKeyOf(x)) && x.genre && !Ost.isOstGenre(x.genre));
              if (!t) return { found: false };
              const was = Prefs.get("ostMode", null), has = (g) => genreTracks(g).includes(t);
              Prefs.set({ ostMode: true }); const on = { orig: has(t.genre), ost: has("OST") };
              Prefs.set({ ostMode: null }); const off = { orig: has(t.genre), ost: has("OST") };
              Prefs.set({ ostMode: was });
              return { found: true, on, off };
            }""")
            check("F-10.3 OST 모드면 OST 곡은 OST 장르에만", go["found"] and not go["on"]["orig"] and go["on"]["ost"] and go["off"]["orig"] and go["off"]["ost"], str(go))
            # F-22 연주 아티스트: 설정의 체크 목록에서 지정·풀기, 장르는 연주곡, 카드·곡 줄에 뱃지(테이프·NEW 제외), 아티스트 화면은 지정됐을 때만 표시
            ia = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms));
              const t = L.tracks.find((x) => !isFresh(x) && x.genre && !Ost.isOstGenre(x.genre) && !isOstAlbum(albumKeyOf(x)));
              const name = t._artists[0], orig = t.genre, box = document.createElement("div");
              artistMenu(name, 10, 10); const menuItem = !!document.querySelector('#menu [data-m="artist-inst"]'); closeMenu();
              const heroMark = () => { box.innerHTML = pages.artist(name); return !!box.querySelector(".hero-inst"); };
              // 설정 → 연주곡 → 연주 아티스트 고르기: 이름으로 찾아 체크
              const pick = async (kind, q, sel) => {
                document.querySelector(`[data-act="inst-pick"][data-kind="${kind}"]`).click(); await wait(50);
                const inp = document.querySelector("#ost-q"); inp.value = q; inp.dispatchEvent(new Event("input")); await wait(250);
                const b = document.querySelector(sel); if (b) b.click(); await wait(50);
                const on = !!(b && document.querySelector(sel + ".on")); closeModal(); await wait(50); return on;
              };
              location.hash = "#/settings"; await wait(300);
              const r = { before: { menuItem, hero: heroMark(), inst: isInst(name) } };
              r.picked = await pick("artist", name, `[data-inst-artist="${CSS.escape(name)}"]`);
              const F = ostForce(), om = ostMode();
              box.innerHTML = pages.track(t.id); const link = box.querySelector(".hero-meta a.track-genre");
              const al = L.albums.get(t.albumKey);
              box.innerHTML = albumCard(al) + lpAlbum(al); const albumBadge = box.querySelectorAll(".inst-badge").length === 2;
              box.innerHTML = trackCard(t); const cardBadge = !!box.querySelector(".inst-badge");
              box.innerHTML = trackList("x-test", [t], "collection"); const rowBadge = !!box.querySelector(".inst-badge");
              box.innerHTML = trackList("playlist", [t], "index"); const tapeBadge = !!box.querySelector(".inst-badge");
              r.on = { inst: isInst(name), hero: heroMark(), genre: genreOf(t, F, om), link: link && link.textContent,
                       inInst: genreTracks("연주곡").includes(t), inOrig: genreTracks(orig).includes(t), albumBadge, cardBadge, rowBadge, tapeBadge };
              r.unpicked = !(await pick("artist", name, `[data-inst-artist="${CSS.escape(name)}"]`));
              r.after = { inst: isInst(name), genre: genreOf(t, ostForce(), ostMode()) === orig };
              // 연주 앨범: 앨범을 고르면 그 앨범 곡만 연주곡, 앨범·곡에 뱃지. 아티스트는 그대로
              const other = L.tracks.find((x) => x.albumKey !== t.albumKey && x._artists[0] === name);
              r.album = { picked: await pick("album", al.title, `[data-inst-album="${CSS.escape(al.key)}"]`) };
              box.innerHTML = albumCard(al); r.album.badge = !!box.querySelector(".inst-badge");
              box.innerHTML = trackCard(t); r.album.trackBadge = !!box.querySelector(".inst-badge");
              Object.assign(r.album, { genre: genreOf(t, ostForce(), ostMode()), artistInst: isInst(name), otherAlbum: other ? genreOf(other, ostForce(), ostMode()) !== "연주곡" : true });
              r.album.unpicked = !(await pick("album", al.title, `[data-inst-album="${CSS.escape(al.key)}"]`));
              r.album.after = genreOf(t, ostForce(), ostMode()) === orig;
              location.hash = "#/"; await wait(200);
              return r;
            }""")
            b, o, af, alb = ia["before"], ia["on"], ia["after"], ia["album"]
            check("F-22.1 연주 아티스트: 메뉴 없이 설정 체크 목록에서 지정·풀기", not b["menuItem"] and not b["inst"] and not b["hero"] and ia["picked"] and o["inst"] and o["hero"] and ia["unpicked"] and not af["inst"], str(ia))
            check("F-22.1 연주 앨범: 설정 체크 목록에서 지정·풀기, 그 앨범 곡만 연주곡", alb["picked"] and alb["badge"] and alb["trackBadge"] and alb["genre"] == "연주곡" and not alb["artistInst"] and alb["otherAlbum"] and alb["unpicked"] and alb["after"], str(alb))
            check("F-22.2 연주 아티스트 곡은 장르가 연주곡", o["genre"] == "연주곡" and o["link"] == "연주곡" and o["inInst"] and not o["inOrig"] and af["genre"], str(o))
            check("F-22.3 연주 뱃지 (테이프 화면 제외)", o["albumBadge"] and o["cardBadge"] and o["rowBadge"] and not o["tapeBadge"], str(o))
            # F-22.3 NEW와 겹치면 NEW만
            nw = pg.evaluate("""() => {
              const t = L.tracks.find((x) => isFresh(x)); if (!t) return { found: false };
              const name = t._artists[0], box = document.createElement("div"); toggleInst(name);
              box.innerHTML = trackCard(t); const r = { found: true, newR: !!box.querySelector(".new-ribbon"), inst: !!box.querySelector(".inst-badge") };
              toggleInst(name); return r;
            }""")
            check("F-22.3 NEW와 겹치면 NEW만", nw["found"] and nw["newR"] and not nw["inst"], str(nw))
            # F-23 라디오: 설정에서 채널 만들기 → 라디오 탭 → 흐르는 편성에 끼어들기, 멈춤은 소리만, 기록 없음
            rd = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), vis = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length > 0; };
              const r = {};
              location.hash = "#/settings"; await wait(300);
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              const f = document.querySelector("#rule-form");
              f.name.value = "시험 채널"; f.querySelector('input[name="genres"]').click(); await wait(250);
              r.count = document.querySelector("#rule-count").textContent;
              f.requestSubmit(); await wait(200);
              const C = Radio.channels(); r.made = C.length === 1 && C[0].name === "시험 채널" && rrGenres(C[0].rule).length > 0;
              const ch = C[0].id;
              location.hash = "#/radio"; await wait(1500);
              const card = document.querySelector(`.radio-ch[data-ch="${ch}"]`).textContent;
              const lv = await Radio.live(ch), cur = L.byId.get(lv.items[0][1]);
              r.tab = { live: document.querySelector(`[data-ch-live="${ch}"]`).textContent, cards: document.querySelectorAll(".radio-ch").length, noSong: !card.includes(cur.title) && !card.includes(L.byId.get(lv.items[1][1]).title) };
              // 2분째 방송 중인 곡에 끼어들면 그 지점부터 (F-23.1)
              const loads = []; const ld = P.local.load.bind(P.local); P.local.load = (q, i, pos, ap) => { loads.push({ id: q[i], pos }); return ld(q, i, pos, ap); };
              const plays = []; const rp = API.reportPlay; API.reportPlay = (...a) => { plays.push(a); return rp(...a); };
              document.querySelector(`[data-act="radio-play"][data-ch="${ch}"]`).click(); await wait(600);
              r.toFull = !document.querySelector("#fullplayer").hidden && !!document.querySelector("#fullplayer .radio-set"); closeFull(); await wait(100); // 틀면 재생 화면으로
              const l0 = loads[loads.length - 1], live0 = await Radio.live(ch);
              r.join = { radio: P.radio === ch, id: l0 && l0.id === live0.items[0][1], pos: l0 ? Math.abs(l0.pos - live0.pos) : -1 };
              r.look = { on: document.documentElement.classList.contains("radio-on"), seek: vis('#playerbar [data-range="seek"]'), prev: vis('#playerbar [data-act="prev"]') || vis('#playerbar .pb-mini [data-act="prev"]'), next: vis('#playerbar [data-act="next"]') || vis('#playerbar .pb-mini [data-act="next"]'),
                         shuffle: [...document.querySelectorAll('#playerbar [data-act="shuffle"]')].some((e) => getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length > 0),
                         play: vis("#playerbar .pb-play") || vis("#playerbar .pb-mini-play"), title: vis("#playerbar .pb-now > div > b") || vis("#playerbar .pb-now .art"), plate: vis("#playerbar .pb-now > .ch-plate b"), tag: document.querySelector("#playerbar .radio-tag em").textContent };
              // 탐색은 듣지 않는다. 채널이 하나뿐이면 다음을 눌러도 그대로 (넘어갈 채널이 없다)
              const i0 = P.index; await P.next(); P.seek(0); await wait(100); r.locked = P.index === i0 && P.radio === ch;
              // 멈추면 채널만 (F-23.2), 다시 틀면 그동안 흐른 만큼 건너뛴 지금 방송 지점부터
              P.pause(); await wait(200);
              const pvis = (s) => [...document.querySelectorAll(s)].some((e) => getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length > 0);
              r.paused = { cls: document.documentElement.classList.contains("radio-paused"), title: vis("#playerbar .pb-now > div > b"), plate: vis("#playerbar .pb-now > .ch-plate"),
                           plateNo: pvis("#playerbar .pb-now > .ch-plate b") || pvis("#playerbar .pb-now > .ch-plate small"), step: pvis('#playerbar [data-act="prev"]') || pvis('#playerbar [data-act="next"]'), power: pvis("#playerbar .pb-play") || pvis("#playerbar .pb-mini-play"), kicker: vis("#playerbar .pb-radio-kicker"), time: vis('#playerbar [data-time="pos"]'), tag: document.querySelector("#playerbar .radio-tag em").textContent };
              const n0 = loads.length; await wait(1200); P.toggle(); await wait(600);
              const l1 = loads[loads.length - 1], live1 = await Radio.live(ch);
              r.rejoin = loads.length > n0 && l1.id === live1.items[0][1] && Math.abs(l1.pos - live1.pos) < 1500 && l1.pos > l0.pos;
              // 곡 사이 2초 쉼 (F-23): PC는 쉬는 동안 소리 없이 기다리되 듣는 중(라디오 꺼짐 아님), 멈추면 꺼짐
              if (!P.native) {
                // 곡을 일부러 일찍 끝낸 것이라 편성과 맞추기(_radioCheck)가 끼어들지 않게 잠시 끈다
                const L0 = P.local, rc0 = P._radioCheck, nx = L0.next; let nexted = 0;
                P._radioCheck = () => {}; L0.next = function (auto) { nexted++; return nx.call(this, auto); };
                await wait(200);
                const rg = L0.radioGap; L0.radioGap = () => 600;
                const A = L0.audio; if (A.paused) await A.play().catch(() => {}); // 실제로 곡 끝까지 가게 (pause → ended 순서 그대로)
                A.currentTime = Math.max(0, A.duration - 0.05); await wait(400);
                r.gapOn = P.playing && !!L0._gapT && !document.documentElement.classList.contains("radio-paused");
                await wait(600); r.gapNext = nexted === 1 && !L0._gapT; L0.radioGap = rg;
                L0.radioWait(5000, true); P.pause(); await wait(150);
                r.gapPause = !P.playing && !L0._gapT;
                P._radioCheck = rc0; L0.next = nx;
                await P.playRadio(ch); await wait(300);
              } else { r.gapOn = r.gapNext = r.gapPause = true; }
              // 기록에 넣지 않는다 (F-23.7): 한참 들은 것처럼 시간을 흘려도 보내지 않는다
              P.local._lis = { id: P.currentId, ms: 600000, counted: false, last: performance.now() - 2000 }; P.local._tickListen(); P.local._finishListen();
              r.noRecord = plays.length === 0;
              // 곡이나 테이프를 틀면 라디오는 끝
              P.playList(L.tracks.slice(0, 2).map((t) => t.id), 0, null, { autoplay: false }); await wait(200);
              r.exit = !P.radio && !document.documentElement.classList.contains("radio-on") && vis('#playerbar [data-act="next"]') + vis('#playerbar .pb-mini [data-act="next"]') > 0;
              closeFull();
              P.local.load = ld; API.reportPlay = rp;
              Prefs.set({ radioCh: { [ch]: null } }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.5 설정에서 채널 만들기 (맞는 곡 수·시간 보임)", rd["made"] and "곡" in rd["count"] and "시간" in rd["count"], str(rd))
            check("F-23.4 라디오 탭: 채널만, 곡 정보·편성표 없음", rd["tab"]["cards"] == 1 and rd["tab"]["live"] == "ON AIR" and rd["tab"]["noSong"], str(rd["tab"]))
            check("F-23.1 틀면 재생 화면으로, 지금 방송 중인 곡의 그 지점부터", rd["toFull"] and rd["join"]["radio"] and rd["join"]["id"] and 0 <= rd["join"]["pos"] < 1500, str(rd["join"]))
            lk = rd["look"]
            check("F-23.3 라디오 모습: 막대·셔플·곡 정보 없이 번호판·채널 이름, 재생 단추·채널 이전·다음", lk["on"] and not lk["seek"] and not lk["shuffle"] and lk["prev"] and lk["next"] and lk["play"] and not lk["title"] and lk["plate"] and lk["tag"] == "시험 채널" and rd["locked"], str(lk))
            pz = rd["paused"]
            check("F-23.2 멈추면 채널만, 다시 틀면 흐른 만큼 건너뛴 지점부터", pz["cls"] and not pz["title"] and pz["plate"] and pz["kicker"] and not pz["time"] and pz["tag"] == "라디오 꺼짐" and rd["rejoin"], str(rd))
            check("F-23.3 꺼지면 재생바에 전원 단추만, 번호판은 글자 없는 빈 번호판", pz["power"] and not pz["step"] and pz["plate"] and not pz["plateNo"], str(pz))
            check("F-23.7 라디오로 들은 곡은 기록에 넣지 않음", rd["noRecord"], str(rd))
            check("F-23 곡 사이 쉼: 쉬는 동안 듣는 중, 지나면 다음 곡, 멈추면 꺼짐", rd["gapOn"] and rd["gapNext"] and rd["gapPause"], str({k: rd.get(k) for k in ("gapOn", "gapNext", "gapPause")}))
            check("F-23 곡·테이프를 틀면 라디오는 끝", rd["exit"], str(rd))
            # F-23 채널 번호·넘기기·고치기·지우기·라디오 재생 화면
            rn = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              const g = allGenres().map((x) => x.name), cuts = [];
              const rc = API.radioCut; API.radioCut = (c, f) => { cuts.push([c, f]); return rc(c, f); };
              // 만들기: 번호를 비우면 가장 큰 번호 다음, 적으면 그 번호, 이미 쓰는 번호면 막는다 (F-23.5)
              const make = async (name, no, genre) => {
                location.hash = "#/settings"; await wait(250);
                document.querySelector('[data-act="radio-new"]').click(); await wait(80);
                const f = document.querySelector("#rule-form");
                f.name.value = name; f.no.value = no; f.querySelector(`input[name="genres"][value="${CSS.escape(genre)}"]`).click(); await wait(200);
                f.requestSubmit(); await wait(150);
                const open = !!document.querySelector("#rule-form"); if (open) closeModal();
                return open;
              };
              await make("하나", "", g[0]); await make("다섯", "5", g[1] || g[0]); await make("여섯", "", g[2] || g[0]);
              r.dupBlocked = await make("겹침", "5", g[0]);
              const C = Radio.channels(); r.nos = C.map((c) => c.no + ":" + c.name);
              const [c1, c5, c6] = C;
              // CH 5는 방송 시간이 아니게 (편성이 짜이기 전에. 이미 나오는 곡은 끝까지 나오므로)
              const h = new Date(Radio.now()).getHours();
              await Radio.update(c5.id, { hours: { from: (h + 3) % 24, to: (h + 4) % 24 } });
              // 라디오 탭에 번호
              location.hash = "#/radio"; await wait(800);
              r.tabNo = [...document.querySelectorAll(".radio-ch > .ch-plate b")].map((e) => "CH " + e.textContent);
              r.tabMeta = [...document.querySelectorAll(".radio-ch")].map((e) => e.querySelector(".radio-meta").textContent + " · " + e.querySelector(".radio-hours").textContent);
              r.tabOff = document.querySelector(`[data-ch-live="${c5.id}"]`).textContent;
              r.tabCount = (document.querySelector(".radio-count") || {}).textContent;
              r.tabOrder = [...document.querySelectorAll(".radio-ch")].map((e) => e.dataset.no).join(",");
              r.tabArt = document.querySelectorAll(".radio-ch .art").length;
              // 정렬 (F-23.4): 방송 중·아님은 그대로 나누고, 그 안에서 채널 번호(기본) 또는 방송 시간 순. CH 1만 지금부터 2시간 방송으로 바꿔 본다
              { const prevH = Radio.channel(c1.id).hours || null; await Radio.update(c1.id, { hours: { from: h, to: (h + 2) % 24 } });
                const order = () => [...document.querySelectorAll(".radio-ch")].map((e) => e.dataset.no).join(",");
                rerender(); await wait(600); r.sortNo = order(); r.sortDef = (document.querySelector('[data-act="radio-sort"]') || {}).value;
                const sel = document.querySelector('[data-act="radio-sort"]'); sel.value = "hours"; sel.dispatchEvent(new Event("change", { bubbles: true })); await wait(600);
                r.sortHours = order();
                const sel2 = document.querySelector('[data-act="radio-sort"]'); sel2.value = "no"; sel2.dispatchEvent(new Event("change", { bubbles: true })); await wait(300);
                await Radio.update(c1.id, { hours: prevH }); rerender(); await wait(300); }
              // 넘기기 (F-23.15): 방송 시간이 아닌 CH 5도 건너뛰지 않고 들어가 조용히 켜 둠 (F-23.19), 끝에서는 처음으로
              await P.playRadio(c1.id); await wait(300);
              await P.next(); await wait(300);
              r.quiet = P.radio === c5.id && P.playing && !P.currentId && P.current && P.current.silent && P.local.audio.paused && !document.body.classList.contains("no-bar");
              openFull(); await wait(300); r.offAir = (document.querySelector("#fullplayer .np-meta .radio-air") || {}).textContent; closeFull(); // 조용한 채널은 OFF AIR
              // 조용한 채널의 잡음 (F-23.22): 기본 지지직 끊김이 되풀이, 설정을 끄면 그치고 다른 소리를 고르면 바뀐다. 재생바에도 OFF AIR
              { const nz = () => P.local._nz; await wait(700); // 채널을 바꾸면 잡음은 0.4초 끊겼다가 들린다
                r.noise = { on: !!nz() && !nz().paused && nz().loop && nz().src.endsWith("sfx/radio-noise-c.wav"), bar: (document.querySelector("#playerbar .radio-air") || {}).textContent };
                Prefs.set({ radioNoise: "off" }); P.local._noiseSync(); r.noise.off = nz().paused;
                Prefs.set({ radioNoise: "a" }); P.local._noiseSync(); await wait(100); r.noise.a = !nz().paused && nz().src.endsWith("radio-noise-a.wav");
                Prefs.set({ radioNoise: null }); P.local._noiseSync(); await wait(100);
                // 다른 조용한 채널로 넘긴 것처럼 다시 조용히 켜면: 잠깐 끊겼다가 다시 들린다 (F-23.22)
                const was = !nz().paused; P.local.radioSilent(); const cut = nz().paused; await wait(700);
                r.noise.hop = was && cut && !nz().paused; }
              await P.next(); await wait(300); r.skip = P.radio === c6.id;
              r.noise.stop = P.local._nz.paused; r.noise.barOn = (document.querySelector("#playerbar .radio-air") || {}).textContent; // 방송 중인 채널로 가면 잡음은 그치고 ON AIR
              await P.next(); await wait(300); r.wrap = P.radio === c1.id;
              await P.prev(); await wait(300); r.back = P.radio === c6.id;
              // 편성을 기다리는 사이 다음을 또 누르면 그 채널에서부터 넘긴다 (같은 채널을 다시 틀어 앞의 것을 취소하지 않게)
              { const lv0 = Radio.live; Radio.live = (ch) => wait(400).then(() => lv0(ch));
                const a1 = P.next(); await wait(50); const a2 = P.next(); await Promise.all([a1, a2]); await wait(100);
                Radio.live = lv0; r.rapid = P.radio === c5.id; }
              // 방송 시간이 아닌 채널끼리 넘겨도 재생 화면의 라디오 번호판·채널 이름이 바뀐다 (둘 다 곡이 없어 다시 그리지 않았다)
              { const q2 = Radio.create("조용 둘", {}, { from: (h + 3) % 24, to: (h + 4) % 24 }, 5.5);
                await P.playRadio(c5.id); await wait(300); openFull(); await wait(300);
                await P.next(); await wait(400);
                const fq = document.querySelector("#fullplayer");
                r.quietSet = { radio: P.radio === q2, no: (fq.querySelector(".rs-plate b") || {}).textContent, name: (fq.querySelector(".rs-name i") || {}).textContent };
                closeFull(); await Radio.remove(q2); }
              await P.playRadio(c6.id); await wait(300);
              // 재생 화면: 카세트 대신 라디오, 바늘과 번호 (F-23.16). 멈춰도 재생 단추는 가운데 (F-23.3)
              openFull(); await wait(400);
              const fp = document.querySelector("#fullplayer"), plate = fp.querySelector(".rs-plate b");
              r.set = { radio: !!fp.querySelector(".radio-set"), tape: !!fp.querySelector(".np-tape-wrap"), no: plate && plate.textContent, cur: (fp.querySelector(".rs-mark.cur") || {}).textContent, prev: (fp.querySelector(".rs-mark.prev") || {}).textContent, next: (fp.querySelector(".rs-mark.next") || {}).textContent };
              const mid = () => { const b = fp.querySelector(".np-play").getBoundingClientRect(), c = fp.querySelector(".np-ctrl").getBoundingClientRect(); return Math.abs((b.left + b.right) / 2 - (c.left + c.right) / 2); };
              // 곡 정보·단추는 테이프를 들을 때와 같은 자리 (없는 것은 자리를 남기고 감춤). 정보 줄 위쪽을 기준으로 잰다 (F-23.16)
              const lay = () => { const top = fp.querySelector(".np-meta").getBoundingClientRect().top, R = (s) => fp.querySelector(s).getBoundingClientRect();
                return [R(".np-meta b").top - top, R(".np-vol").left, R(".np-seek").top - top, R(".np-ctrl").top - top, R(".np-play").left].map(Math.round).join(","); };
              const tag = fp.querySelector(".np-meta .radio-tag").getBoundingClientRect(), title = fp.querySelector(".np-meta b").getBoundingClientRect();
              r.tagAbove = tag.bottom <= title.top - 6 && fp.querySelector(".np-meta .radio-tag em").textContent.length > 0;
              const airEl = fp.querySelector(".np-meta .radio-air"), em = fp.querySelector(".np-meta .radio-tag em").getBoundingClientRect();
              const hrsEl = fp.querySelector(".np-meta .radio-hrs");
              r.onAir = airEl.textContent === "ON AIR" && airEl.getBoundingClientRect().left >= em.right // 채널 이름 오른쪽
                && hrsEl.textContent === Radio.hoursText(Radio.channel(P.radio).hours) && hrsEl.getBoundingClientRect().left >= airEl.getBoundingClientRect().right; // 그 옆에 방송 시간
              r.noTime = getComputedStyle(fp.querySelector('[data-time="pos"]')).visibility === "hidden" && getComputedStyle(fp.querySelector('[data-range="seek"] .track')).height === "1px";
              r.fixedBg = fp.style.getPropertyValue("--fp") === RADIO_TINT && !fp.querySelector(".np-bg img") && !fp.querySelector(".rs-print");
              r.layRadio = lay(); r.antenna = !!fp.querySelector(".radio-set .rs-antenna");
              // 라디오 안 비율은 화면 너비와 상관없이 라디오 너비를 따른다 (넓고 낮은 PC 창에서 몸통이 눌리던 것)
              const sb = fp.querySelector(".radio-set").getBoundingClientRect(), bb = fp.querySelector(".rs-body").getBoundingClientRect();
              r.prop = bb.height / sb.height > 0.45 && bb.bottom <= sb.bottom;
              const box = (e) => { const b = e.getBoundingClientRect(); return [b.top, b.width, b.height].map(Math.round).join(","); };
              r.boxRadio = box(fp.querySelector(".radio-set"));
              const pl = fp.querySelector(".rs-plate").getBoundingClientRect(), nm = fp.querySelector(".rs-name").getBoundingClientRect();
              r.song = fp.querySelector(".rs-song span").textContent === P.current.title && pl.right <= nm.left && Math.abs(pl.top - nm.top) < 4;
              // 긴 곡 제목은 표시창 안에서 흐른다 (F-23.16), 짧으면 그대로
              const song = fp.querySelector(".rs-song span > b"), shortRun = song.classList.contains("mq-run");
              song.firstElementChild.textContent = "아주 긴 곡 제목이 표시창을 넘쳐서 흘러가야 하는 곡 이름입니다"; marquee(song); await wait(50);
              r.marquee = !shortRun && song.classList.contains("mq-run") && getComputedStyle(song.firstElementChild).animationName === "pb-mq";
              song.firstElementChild.textContent = P.current.title; marquee(song);
              // 칸보다 긴 채널 이름도 흐른다, 짧으면 그대로
              { const nmS = fp.querySelector(".rs-name span > b"), was = nmS.firstElementChild.textContent, shortNm = nmS.classList.contains("mq-run");
                nmS.firstElementChild.textContent = "아주아주아주아주긴채널이름입니다"; marquee(nmS); await wait(50);
                r.nameMarquee = !shortNm && nmS.classList.contains("mq-run") && getComputedStyle(nmS.firstElementChild).animationName === "pb-mq";
                const frame = (e) => { const cs = getComputedStyle(e); return (cs.maskImage || cs.webkitMaskImage || "none") === "none"; };
                r.frameSharp = frame(nmS.parentElement) && frame(song.parentElement); // 테두리 있는 칸은 흐리지 않는다
                nmS.firstElementChild.textContent = was; marquee(nmS); }
              const pw = () => { const b = fp.querySelector(".np-play"), i = b.querySelector(".ic"), bar = document.querySelector("#playerbar .pb-play .ic"); const isP = (e) => !!e && getComputedStyle(e).getPropertyValue("--i").includes("v8.5"); return { np: isP(i), bar: isP(bar), op: +getComputedStyle(b).opacity }; };
              r.powerOn = pw();
              r.center = mid(); await wait(300); P.pause(); await wait(300); r.centerPaused = mid(); r.layPaused = lay(); r.powerOff = pw();
              r.airPaused = fp.querySelector(".np-meta .radio-air").textContent === "" && fp.querySelector(".np-meta .radio-hrs").textContent === "" && fp.querySelector(".np-meta .radio-tag em").textContent === "라디오 꺼짐";
              // 재생목록 단추는 채널 목록을 연다 (편성표 대신)
              fp.querySelector('.np-q-btn').click(); await wait(300);
              const chs = [...fp.querySelectorAll(".np-side-body .np-ch")];
              r.chList = chs.length === Radio.channels().length && !fp.querySelector(".np-side-body .q-row") && chs.some((e) => e.classList.contains("on") && e.dataset.ch === P.radio)
                && chs.every((e) => { const c = Radio.channel(e.dataset.ch); return e.querySelector(".radio-meta").textContent === Radio.genreText(c) && e.querySelector(".radio-hours").textContent === Radio.hoursText(c.hours) && !!e.querySelector(".radio-live"); }); // 라디오 탭과 같은 줄 (F-23.16)
              fp.classList.remove("q-open");
              // 꺼진 동안은 전원 단추만, 손잡이·눈금판 번호·이전·다음으로 넘어가지 않는다 (F-23.3·F-23.15)
              { const shown = (e) => !!e && getComputedStyle(e).visibility !== "hidden" && e.getClientRects().length > 0;
                r.offCtrl = { step: shown(fp.querySelector('.np-ctrl [data-act="prev"]')) || shown(fp.querySelector('.np-ctrl [data-act="next"]')), power: shown(fp.querySelector(".np-play")) };
                const was = P.radio;
                fp.querySelector('.rs-knob[data-act="next"]').click(); await wait(300);
                fp.querySelector(".rs-mark.prev").click(); await wait(300);
                await P.next(); await wait(300);
                r.offStay = P.radio === was && !P.playing; }
              P.toggle(); await wait(400); // 켜면 듣던 채널, 다시 넘길 수 있다
              fp.querySelector('.rs-knob[data-act="next"]').click(); await wait(500); r.knob = P.radio === c1.id;
              closeFull();
              // 홈 맨 위는 지금 듣는 라디오, 오른쪽 그림도 라디오 (F-23.17)
              location.hash = "#/"; await wait(400);
              const hn = document.querySelector("#home-now");
              r.home = { genre: hn.querySelector("p").textContent === Radio.genreText(Radio.channel(P.radio)), kicker: hn.querySelector(".hero-kicker").textContent, radio: (hn.querySelector(".home-now-radio .ch-plate b") || {}).textContent === String(Radio.channel(P.radio).no), tape: !!hn.querySelector(".tape"), name: hn.querySelector("h1").textContent };
              // 번호판은 테이프와 같은 크기 자리(.home-now-tape와 같은 너비·비율)의 위아래 가운데: 테이프를 들을 때와 높이 가운데가 같다
              { const box = hn.querySelector(".home-now-radio").getBoundingClientRect(), pl = hn.querySelector(".home-now-radio .ch-plate").getBoundingClientRect();
                r.home.mid = Math.abs((pl.top + pl.bottom) / 2 - (box.top + box.bottom) / 2) < 2 && Math.abs(box.width / box.height - 1.6) < 0.02; }
              // 라디오는 최근 들은 테이프에 넣지 않는다 (F-23.7)
              markTapePlayed(); r.noRecent = !recentTapes(50).some((x) => x.pl.name === Radio.channel(P.radio).name) && keepTempTape() === null;
              // 테이프와 자리 비교
              P.playList(L.tracks.slice(0, 5).map((t) => t.id), 0, { type: "playlist", id: "p1", name: "테이프" }, { autoplay: false }); await wait(300);
              openFull(); await wait(400); r.layTape = lay(); r.boxTape = box(fp.querySelector(".np-tape-wrap > .tape"));
              // 대기열 곡을 오른쪽 클릭하면 곡 메뉴, 지금 곡이 아니면 「대기열에서 빼기」
              npSide = "queue"; renderNpSide(); await wait(150);
              const qr = fp.querySelector(".np-side-body .q-row:not(.now)");
              if (qr) qr.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
              await wait(100);
              const mn = document.querySelector("#menu");
              r.qMenu = !!qr && !mn.hidden && mn.textContent.includes("대기열에서 빼기") && mn.textContent.includes(L.byId.get(P.queue[+qr.dataset.q]).title);
              if (r.qMenu) { const n0 = P.queue.length; mn.querySelector('[data-m="qremove"]').click(); await wait(150); r.qMenu = P.queue.length === n0 - 1; }
              closeMenu(); closeFull();
              // 고치기: 조건을 바꾸면 지금 곡 다음부터 다시 짠다 (F-23.10), 이름만 바꾸면 그대로
              cuts.length = 0;
              await Radio.update(c6.id, { name: "여섯 바뀜" }); r.renameNoCut = cuts.length === 0 && Radio.channel(c6.id).name === "여섯 바뀜";
              const lv = await Radio.live(c6.id), end = lv.items[0][0] + lv.items[0][2];
              await Radio.update(c6.id, { rule: { genres: [g[0]] } }); r.recut = cuts.length === 1 && cuts[0][0] === c6.id && cuts[0][1] === end;
              // 예전 규칙·다른 화면의 예전 설정으로 짠 곡이 남아 있으면 그 곡부터 다시 짠다 (F-23.10). 남은 곡이 맞으면 그대로
              { const m = Radio.matcher(Radio.channel(c6.id).rule), bad = L.tracks.find((t) => !m(t)), A0 = (await API.radio(c6.id, 0, 9e15)).items;
                const k = A0.findIndex((x) => x[0] > Radio.now() + 60000), at0 = A0[k][0];
                await API.radioCut(c6.id, at0); await API.radioExtend(c6.id, A0[k - 1][0] + A0[k - 1][2], [[at0, bad.id, 200000]]);
                cuts.length = 0; await Radio.ensure(c6.id);
                const A1 = (await API.radio(c6.id, 0, 9e15)).items;
                r.stale = cuts.length === 1 && cuts[0][1] === at0 && !A1.some((x) => x[1] === bad.id && x[0] >= at0) && A1.length > k;
                cuts.length = 0; await Radio.ensure(c6.id); r.keep = cuts.length === 0; }
              // 고치기 창에서 다른 채널 번호로 바꾸려 하면 막는다
              radioModal(c6.id); await wait(80);
              const f = document.querySelector("#rule-form"); r.editNo = f.no.value; r.nameMax = f.name.maxLength;
              const opts = [...f.querySelector(".rr-type").options].map((o) => o.value);
              r.noOpts = ["genres", "decades", "keywords", "artists", "lang", "fav", "often", "years", "added"].every((k) => opts.includes(k)) && !f.querySelector('input[name="ost"]') && !f.querySelector('input[name="playsMin"]') && !f.querySelector('input[name="idleDays"]');
              // 「아니다」 줄: 잇는 칸은 「그리고」로 고정, 그 장르 곡은 맞는 곡에서 빠진다 (F-23.23)
              const exRow = await rrAdd(f, "genres", "or", true);
              r.exChip = exRow.classList.contains("not") && exRow.querySelector(".rr-join-s").hidden && !exRow.querySelector(".rr-join-fix").hidden;
              const NOT = (v) => ({ type: "genres", v, not: true, join: "and" });
              const all = L.tracks.filter(Radio.matcher({})).length, gN = genreTracks(g[0]).length, exM = Radio.matcher({ rows: [NOT([g[0]])] }), exN = L.tracks.filter(exM).length;
              r.exclude = gN > 0 && exN === all - gN && !L.tracks.filter(exM).some((t) => genreTracks(g[0]).includes(t));
              // 「또는」으로 이은 줄: 테이프에 든 곡 + 그 장르 곡, 「아니다」 줄은 마지막에 (F-23.23)
              { const tp = myTapes().find((p) => (p.items || []).length), ids = (x) => new Set(L.tracks.filter(x).map((t) => t.id));
                const inT = new Set(tp.items), inG = new Set(genreTracks(g[1] || g[0]).map((t) => t.id)), gx = g[1] || g[0];
                const TP = { type: "tapes", v: [tp.id] }, GX = { type: "genres", v: [gx], join: "or" };
                const U2 = ids(Radio.matcher({ rows: [TP, GX] })), want = new Set([...inT, ...inG].filter((id) => L.byId.has(id)));
                const E = ids(Radio.matcher({ rows: [TP, GX, NOT([gx])] }));
                const A = L.tracks.find((t) => t.artist && !inT.has(t.id) && !inG.has(t.id)), U3 = A && ids(Radio.matcher({ rows: [TP, GX, { type: "artists", v: [A.artist], join: "or" }] }));
                r.orTypes = U2.size === want.size && [...want].every((id) => U2.has(id)) && [...E].every((id) => !inG.has(id)) && E.size === [...want].filter((id) => !inG.has(id)).length && (!A || (U3.has(A.id) && U3.size > U2.size)); }
              // 연주곡 빼기는 장르 「연주곡」 아니다 줄: 예전 「연주곡 제외」와 같은 곡 (F-23.23)
              const ia = L.tracks[0].artist; Prefs.set({ artistInst: { [ia]: Date.now() } });
              const iN = L.tracks.filter((t) => isInstTrack(t)).length, niM = Radio.matcher({ rows: [NOT(["연주곡"])] }), niN = L.tracks.filter(niM).length;
              r.noInst = iN > 0 && niN === all - iN && !L.tracks.filter(niM).some((t) => isInstTrack(t)) && L.tracks.filter(Radio.matcher({ noInst: true })).length === niN;
              Prefs.set({ artistInst: { [ia]: null } });
              f.no.value = "1"; f.requestSubmit(); await wait(100);
              r.editDupBlocked = !!document.querySelector("#rule-form") && Radio.channel(c6.id).no === 6; closeModal();
              // 듣는 채널을 지우면 라디오가 끝난다. 지우기는 고치기 창에서 한 번 더 눌러야 (F-23.5)
              await P.playRadio(c1.id); await wait(200);
              radioModal(c1.id); await wait(80);
              document.querySelector("#radio-del").click(); await wait(80); r.delArmed = !!Radio.channel(c1.id) && !!document.querySelector("#rule-form");
              document.querySelector("#radio-del").click(); await wait(300);
              r.deleted = !Radio.channel(c1.id) && !P.radio && cuts.some(([c, f]) => c === c1.id && f === 0);
              API.radioCut = rc;
              Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.5 채널 번호: 비우면 다음 번호, 겹치면 막기, 탭에 번호", rn["nos"] == ["1:하나", "5:다섯", "6:여섯"] and rn["dupBlocked"] and rn["tabNo"] == ["CH 1", "CH 6", "CH 5"], str(rn))
            check("F-23.4 라디오 탭: 앨범아트 대신 번호판, 장르·방송 시간, 채널 수·방송 중 채널 수", rn["tabArt"] == 0 and len(rn["tabMeta"]) == 3 and all(":00 ~ " in m and " · " in m for m in rn["tabMeta"]) and rn["tabMeta"][0].endswith("00:00 ~ 24:00") and not rn["tabMeta"][2].endswith("00:00 ~ 24:00") and rn["tabOff"] == "OFF AIR" and rn["tabCount"] == "채널 3개 · 방송 중 2개" and rn["tabOrder"] == "1,6,5", str([rn.get("tabMeta"), rn.get("tabOff"), rn.get("tabCount"), rn.get("tabOrder")]))
            check("F-23.22 조용한 채널의 잡음: 기본 지지직 끊김 되풀이, 끄면 그침, 고르면 바뀜, 방송 중인 채널로 가면 그침", rn["noise"]["on"] and rn["noise"]["off"] and rn["noise"]["a"] and rn["noise"]["stop"], str(rn["noise"]))
            check("F-23.22 조용한 채널로 넘기면 잡음이 잠깐 끊겼다가 다시 들린다", rn["noise"].get("hop"), str(rn["noise"]))
            check("F-23.3 재생바 채널 이름 옆 ON AIR·OFF AIR", rn["noise"]["bar"] == "OFF AIR" and rn["noise"]["barOn"] == "ON AIR", str(rn["noise"]))
            check("F-23.4 라디오 탭 정렬: 기본 채널 번호, 방송 시간을 고르면 방송 중인 것 안에서 시작 순", rn["sortDef"] == "no" and rn["sortNo"] == "1,6,5" and rn["sortHours"] == "6,1,5", str([rn.get("sortNo"), rn.get("sortHours"), rn.get("sortDef")]))
            check("F-23.15·F-23.19 채널 넘기기: 방송 시간이 아닌 채널도 들어가 조용히, 끝에서 처음으로, 기다리는 사이 또 누르면 그다음으로", rn["quiet"] and rn["skip"] and rn["wrap"] and rn["back"] and rn["rapid"] and rn["knob"], str(rn))
            check("F-23.15·F-23.16 방송 시간이 아닌 채널끼리 넘겨도 재생 화면 라디오의 번호·이름이 바뀜", rn["quietSet"] == {"radio": True, "no": "5.5", "name": "조용 둘"}, str(rn.get("quietSet")))
            check("F-23.15 꺼진 동안은 재생 화면에 전원 단추만, 손잡이·눈금판·다음으로 넘어가지 않음", rn["offCtrl"]["power"] and not rn["offCtrl"]["step"] and rn["offStay"], str(rn.get("offCtrl")) + " " + str(rn.get("offStay")))
            check("F-23.16 라디오 재생 화면: 카세트 대신 라디오, 지금 채널 번호", rn["set"]["radio"] and not rn["set"]["tape"] and rn["set"]["no"] == "6" and rn["set"]["cur"] == "6" and rn["set"]["prev"] == "5" and rn["set"]["next"] == "1", str(rn["set"]))
            check("F-23.3 재생 단추는 가운데 (멈춰도)", rn["center"] < 2 and rn["centerPaused"] < 2, str(rn))
            check("F-23.3 라디오의 가운데 단추는 전원 모양 (재생 화면·재생바), 꺼지면 흐림", rn["powerOn"]["np"] and rn["powerOn"]["bar"] and rn["powerOn"]["op"] == 1 and rn["powerOff"]["np"] and rn["powerOff"]["op"] < 1, str((rn["powerOn"], rn["powerOff"])))
            check("F-23.16 곡 정보·단추는 테이프와 같은 자리, 채널 이름은 제목 위, 안테나", rn["layRadio"] == rn["layTape"] == rn["layPaused"] and rn["boxRadio"].split(",")[1:] == rn["boxTape"].split(",")[1:] and 0 <= int(rn["boxTape"].split(",")[0]) - int(rn["boxRadio"].split(",")[0]) <= 24 and rn["song"] and rn["marquee"] and rn["nameMarquee"] and rn["frameSharp"] and rn["noTime"] and rn["fixedBg"] and rn["tagAbove"] and rn["chList"] and rn["antenna"] and rn["prop"], str(rn))
            check("F-23.16 채널 이름 옆 ON AIR, 조용한 채널은 OFF AIR, 꺼지면 「라디오 꺼짐」만", rn["onAir"] and rn["offAir"] == "OFF AIR" and rn["airPaused"], str([rn.get("onAir"), rn.get("offAir"), rn.get("airPaused")]))
            check("대기열 곡 오른쪽 클릭 메뉴·대기열에서 빼기", rn["qMenu"], str(rn.get("qMenu")))
            # F-23.16 ON AIR는 곡이 아니라 방송 시간 기준: 곡이 나오는 중이어도 끝 시각이 지나면 OFF AIR
            ab = pg.evaluate("""async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms));
              const id = Radio.create("끝 시각", {}, null); await P.playRadio(id); await wait(800);
              const air = () => (document.querySelector("#playerbar .radio-air") || {}).textContent;
              const before = air(), song = !!(P.current && P.current.id);
              const h = new Date(Radio.now()).getHours(); // 지금 시는 빼고 다음 시부터 한 시간만 방송 (지금 곡은 끝까지 그대로 나옴, F-23.5)
              await Radio.update(id, { hours: { from: (h + 1) % 24, to: (h + 2) % 24 } }); radioLook(); await wait(100);
              const out = { before, song, after: air(), still: !!(P.current && P.current.id) };
              P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400); Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              return out; }""")
            check("F-23.16 ON AIR는 방송 시간 기준 (곡이 나와도 끝 시각이 지나면 OFF AIR)", ab["before"] == "ON AIR" and ab["song"] and ab["after"] == "OFF AIR" and ab["still"], str(ab))
            check("F-23.17 홈 맨 위는 지금 듣는 라디오", rn["home"]["kicker"] == "지금 듣고 있는 라디오" and rn["home"]["genre"] and rn["home"]["radio"] and not rn["home"]["tape"] and rn["home"]["name"] == "하나" and rn["home"]["mid"], str(rn["home"]))
            check("F-23.7 라디오는 최근 들은 테이프에 넣지 않음", rn["noRecent"], str(rn))
            check("F-23.10 조건을 고치면 지금 곡 다음부터 다시 짬, 이름만은 그대로", rn["renameNoCut"] and rn["recut"], str(rn))
            check("F-23.10 예전 조건으로 짠 곡이 남은 편성은 그 곡부터 다시 짬, 맞으면 그대로", rn.get("stale") and rn.get("keep"), str({k: rn.get(k) for k in ("stale", "keep")}))
            check("F-23.5 고치기: 다른 채널 번호로는 못 바꿈, F-23.23 또는 줄·아니다 줄(마지막에 뺌), 듣던 채널 지우면 라디오 끝", rn["editNo"] == "6" and rn["nameMax"] == 10 and rn["noOpts"] and rn["exChip"] and rn["exclude"] and rn["orTypes"] and rn["noInst"] and rn["editDupBlocked"] and rn["delArmed"] and rn["deleted"], str(rn))
            # F-23.5 듣는 중에 채널 설정을 고치면 지금 곡은 다시 열지 않고(끊김 없이) 다음 곡부터 새 편성 — 이 화면에서 고칠 때·다른 화면에서 고칠 때
            rs = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              window.__radioEdited = [];
              const id = Radio.create("고칠 채널", {}, null);
              await P.playRadio(id); await wait(600);
              const L = P.local, cur = L.currentId, src = L.audio.src; let loads = 0;
              const on = () => loads++; L.audio.addEventListener("loadstart", on);
              const gap0 = () => { const A = P._radioAir; return A[1][0] - (A[0][0] + A[0][2]); };
              // 이 화면에서: 곡 소개를 켬 → 지금 곡 뒤 쉼이 소개 자리로, 듣던 곡은 그대로
              await Radio.update(id, { intro: true }); await P.radioSoft(id); await wait(300);
              const p1 = Radio.partsOf(gap0());
              r.keep = L.currentId === cur && L.audio.src === src && loads === 0 && P.playing && P.radio === id;
              r.next = P._radioAir[0][1] === cur && L.queue[1] === P._radioAir[1][1] && !!p1 && p1.introAt > 0;
              r.told = window.__radioEdited.includes(id);
              // 다른 화면에서 고침(설정만 바뀌어 들어옴): 어긋남 맞추기가 알아채고 다음 곡부터
              await Radio.update(id, { intro: false }); P._radioCheck(); await wait(500);
              const p2 = Radio.partsOf(gap0());
              r.other = L.currentId === cur && L.audio.src === src && loads === 0 && P.playing && !!p2 && p2.introAt === 0 && gap0() === Radio.GAP;
              L.audio.removeEventListener("loadstart", on);
              P.pause(); await Radio.remove(id); await wait(100);
              return r;
            }""")
            check("F-23.5 듣는 중 채널을 고치면 지금 곡은 그대로(다시 열지 않음), 다음 곡부터 새 편성·안내, 재생 서비스에 알림", rs["keep"] and rs["next"] and rs["told"], str(rs))
            check("F-23.5 다른 화면에서 고친 것도 듣던 곡은 그대로 두고 다음 곡부터", rs["other"], str(rs))
            # F-23.11 맞는 곡이 없는 채널, F-23.10 지금 곡 파일이 없어지면 바로 다음 곡
            rx = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              const none = Radio.create("빈 채널", { genres: ["이런 장르는 없음"] }, null);
              location.hash = "#/radio"; await wait(800);
              const n = document.querySelector(`[data-ch-live="${none}"]`);
              r.none = { text: n.textContent, title: n.title, off: n.closest(".radio-ch").classList.contains("off") };
              document.querySelector(`[data-act="radio-play"][data-ch="${none}"]`).click(); await wait(300);
              r.none.full = !document.querySelector("#fullplayer").hidden; closeFull(); // 조용한 채널도 재생 화면으로
              r.none.toast = document.querySelector("#toast").textContent;
              r.none.quiet = P.radio === none && P.playing && !P.currentId && P.local.audio.paused;
              r.none.side = (document.querySelector(`[data-ch-live="${none}"]`) || {}).textContent;
              // 멈췄다 다시 켜도 조용한 채널 그대로
              P.toggle(); await wait(100); r.none.off = !P.playing && P.radio === none; P.toggle(); await wait(300); r.none.on = P.playing && P.radio === none;
              // 켜 둔 사이 맞는 곡이 생기면(조건을 고침) 그때부터 들린다 (F-23.19)
              // (가끔 돌던 맞추기가 고치기 전 편성을 읽는 중일 수 있어, 다음 맞추기까지 기다린다)
              await Radio.update(none, { rule: {} });
              const started = () => P.radio === none && !!P.currentId && !!L.byId.get(P.currentId) && !P.local._silent;
              for (let k = 0; k < 70 && !started(); k++) { P._radioCheck(); await wait(100); }
              r.none.starts = started();
              // 듣는 중에 지금 곡이 라이브러리에서 빠짐 (폰에서 파일을 지우고 다시 읽음)
              const all = Radio.create("모든 곡", {}, null);
              await P.playRadio(all); await wait(500);
              const gone = P.currentId, lib = API.library;
              API.library = () => lib().then((o) => Object.assign({}, o, { tracks: o.tracks.filter((t) => t.id !== gone) }));
              await reloadLibrary(); await wait(800);
              const lv = await Radio.live(all), t = Radio.now(), air = (await API.radio(all, t, t + Radio.AHEAD)).items;
              r.gone = { radio: P.radio === all, moved: !!P.currentId && P.currentId !== gone, fromNow: P.local.pos < 2500 && lv.pos < 2500, notInAir: !air.some((x) => x[1] === gone) };
              API.library = lib; await reloadLibrary();
              P.eject(); Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              // 새로 열면(지난번에 라디오를 듣다 끝냄) 라디오는 골라져 있지 않다 (F-23.2)
              P._pending = { q: [L.tracks[0].id, L.tracks[1].id], i: 0, p: 0, c: { type: "radio", id: all, name: "모든 곡" } }; P.resume(); await wait(100);
              r.fresh = !P.radio && !P.current && document.body.classList.contains("no-bar");
              return r;
            }""")
            check("F-23.11·F-23.19 곡 없는 채널은 「곡 없음」, 눌러도 막지 않고 조용히 켜짐", rx["none"]["text"] == "곡 없음" and rx["none"]["title"] == "편성할 곡이 없어요" and rx["none"]["off"] and "편성할 곡" not in rx["none"]["toast"] and rx["none"]["full"] and rx["none"]["quiet"] and rx["none"]["on"], str(rx["none"]))
            check("F-23.19 조용한 채널을 켜 둔 사이 곡이 생기면 저절로 들림", rx["none"]["starts"], str(rx["none"]))
            check("F-23.10 지금 곡 파일이 없어지면 지금부터 다음 곡, 편성에서도 빠짐", all(rx["gone"].values()), str(rx["gone"]))
            check("F-23.2 새로 열면 지난번 라디오를 골라 두지 않음", rx["fresh"], str(rx.get("fresh")))
            # F-23.6 채널 창의 시간대 탭: 밤에만 따로 정한 조건, 기본 따르기로 되돌리면 없어짐
            rs = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {}, g = allGenres().map((x) => x.name);
              const chip = (f, x) => f.querySelector(`input[name="genres"][value="${CSS.escape(x)}"]`);
              const mode = async (f, v) => { const e = f.querySelector(`input[name="slotMode"][value="${v}"]`); e.checked = true; e.dispatchEvent(new Event("change", { bubbles: true })); await wait(50); };
              location.hash = "#/settings"; await wait(250);
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              const f = document.querySelector("#rule-form");
              f.name.value = "시간대"; chip(f, g[0]).click();
              r.tabs = [...f.querySelectorAll(".rf-tab")].map((b) => b.textContent).join();
              f.querySelector('.rf-tab[data-tab="night"]').click(); await wait(50);
              r.follow = !f.querySelector('input[name="genres"]') && document.querySelector("#rule-count").textContent.includes("기본 조건");
              await mode(f, "own");
              r.copied = chip(f, g[0]).checked; // 따로 정하면 기본 조건을 옮겨 놓고 고친다
              chip(f, g[0]).click(); chip(f, g[1]).click(); await rrAdd(f, "often", "or");
              f.querySelector('.rf-tab[data-tab="base"]').click(); await wait(50);
              r.baseBack = chip(f, g[0]).checked && !chip(f, g[1]).checked && !f.querySelector('.rr-row[data-type="often"]');
              r.dot = f.querySelector('.rf-tab[data-tab="night"]').classList.contains("set") && !f.querySelector('.rf-tab[data-tab="dawn"]').classList.contains("set");
              f.requestSubmit(); await wait(150);
              const c = Radio.channels().find((x) => x.name === "시간대");
              r.saved = !!c && JSON.stringify(rrGenres(c.rule)) === JSON.stringify([g[0]]) && JSON.stringify(rrGenres(c.slots.night)) === JSON.stringify([g[1]]) && c.slots.night.rows.some((x) => x.type === "often" && x.join === "or") && Object.keys(c.slots).join() === "night";
              radioModal(c.id); await wait(80);
              const f2 = document.querySelector("#rule-form");
              r.editDot = f2.querySelector('.rf-tab[data-tab="night"]').classList.contains("set");
              f2.querySelector('.rf-tab[data-tab="night"]').click(); await wait(50);
              r.editShown = chip(f2, g[1]).checked && !!f2.querySelector('.rr-row[data-type="often"]');
              await mode(f2, "base");
              // 시간대 탭은 방송 시간에 걸치는 것만, 방송 시간을 바꾸면 바로 바뀐다
              const tabs2 = () => [...f2.querySelectorAll(".rf-tab")].map((b) => b.textContent).join();
              const setAir = async (v, a, b) => {
                const x = f2.querySelector(`input[name="air"][value="${v}"]`); x.checked = true; x.dispatchEvent(new Event("change", { bubbles: true }));
                if (a != null) { f2.hFrom.value = String(a); f2.hTo.value = String(b); f2.hTo.dispatchEvent(new Event("change", { bubbles: true })); }
                await wait(50);
              };
              await setAir("set", 18, 2); r.air1 = tabs2();
              await setAir("set", 9, 12); r.air2 = tabs2(); r.backBase = f2.querySelector(".rf-tab.on").dataset.tab === "base";
              await setAir("all"); r.air3 = tabs2();
              f2.requestSubmit(); await wait(300);
              r.cleared = !Radio.channel(c.id).slots && JSON.stringify(rrGenres(Radio.channel(c.id).rule)) === JSON.stringify([g[0]]);
              Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.6 채널 창 시간대 탭: 밤에만 따로 정한 조건 저장, 기본 따르기로 되돌리면 없어짐", rs["tabs"] == "기본,새벽,아침,오전,오후,저녁,밤" and rs["air1"] == "기본,새벽,저녁,밤" and rs["air2"] == "기본,오전" and rs["air3"] == rs["tabs"] and all(v for k, v in rs.items() if not k.startswith("air") and k != "tabs"), str(rs))
            # F-23.21 시간대로 방송 시간, F-23.5 소수 채널 번호
            ra = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              const pick = async (f, v) => { const x = f.querySelector(`input[name="air"][value="${v}"]`); x.checked = true; x.dispatchEvent(new Event("change", { bubbles: true })); await wait(50); };
              const part = async (f, k) => { const x = f.querySelector(`input[name="airParts"][value="${k}"]`); x.checked = !x.checked; x.dispatchEvent(new Event("change", { bubbles: true })); await wait(50); };
              location.hash = "#/settings"; await wait(250);
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              const f = document.querySelector("#rule-form");
              f.name.value = "아침밤"; f.no.value = "12.5"; f.no.dispatchEvent(new Event("input", { bubbles: true }));
              await pick(f, "parts");
              r.chipsShown = !f.querySelector(".rf-parts").hidden && f.querySelector(".rf-hours").hidden;
              f.requestSubmit(); await wait(80);
              r.noneBlocked = !!document.querySelector("#rule-form"); // 시간대를 하나도 안 고르면 저장하지 않음
              await part(f, "night"); await part(f, "morning");
              r.tabs = [...f.querySelectorAll(".rf-tab")].map((b) => b.textContent).join();
              await wait(200); r.plateView = document.querySelector("#rc-no-view").textContent;
              f.requestSubmit(); await wait(200);
              const c = Radio.channels().find((x) => x.name === "아침밤");
              r.saved = !!c && c.no === 12.5 && JSON.stringify(c.hours) === JSON.stringify({ parts: ["morning", "night"] });
              r.text = c && Radio.hoursText(c.hours);
              // 고치기 창에서 고른 시간대가 그대로, 잘못된 번호는 막음
              radioModal(c.id); await wait(80);
              const f2 = document.querySelector("#rule-form");
              r.editKept = f2.air.value === "parts" && [...f2.querySelectorAll('input[name="airParts"]:checked')].map((i) => i.value).join() === "morning,night";
              f2.no.value = "1.25"; f2.requestSubmit(); await wait(80);
              r.badNoBlocked = !!document.querySelector("#rule-form") && Radio.channel(c.id).no === 12.5; closeModal();
              location.hash = "#/radio"; await wait(300);
              const card = document.querySelector(`.radio-ch[data-ch="${c.id}"]`);
              r.tab = card ? card.querySelector(".ch-plate b").textContent + "|" + card.querySelector(".radio-hours").textContent : "";
              Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.21 시간대로 방송 시간·F-23.5 소수 번호", ra["tabs"] == "기본,아침,밤" and ra["text"] == "06:00 ~ 09:00 · 21:00 ~ 24:00" and ra["tab"] == "12.5|06:00 ~ 09:00 · 21:00 ~ 24:00" and ra["plateView"] == "12.5" and all(v for k, v in ra.items() if k not in ("tabs", "text", "tab", "plateView")), str(ra))
            # F-05.5 아티스트·키워드 여러 개 (적고 Enter → 칩, Enter로 창이 저장되지 않음), F-05.6 장르 칩은 지금 조건에 있는 장르만
            arts = pg.evaluate("() => { const m = new Map(); L.tracks.forEach((t) => { const a = String(t.artist || '').split(',')[0].trim(); if (a && a !== UNKNOWN_ARTIST) m.set(a, (m.get(a) || 0) + 1); }); return [...m.keys()].slice(0, 2); }")
            pg.evaluate("() => ruleModal(null, {})"); pg.wait_for_timeout(150)
            box = '#rule-form .rf-tags[data-many="artists"] .rf-tagin'
            for a in arts:
                pg.fill(box, a); pg.press(box, "Enter"); pg.wait_for_timeout(120)
            pg.fill('#rule-form .rf-tags[data-many="keywords"] .rf-tagin', "zzz없는글자"); pg.press('#rule-form .rf-tags[data-many="keywords"] .rf-tagin', "Enter"); pg.wait_for_timeout(100)
            pg.click('#rule-form .rf-tags[data-many="keywords"] .rf-tag-x'); pg.wait_for_timeout(200)
            tg = pg.evaluate("""(arts) => {
              const f = document.querySelector("#rule-form"), r = readRuleForm(f), U2 = (x) => U.norm(x);
              const want = L.tracks.filter((t) => arts.some((a) => U2(t.artist || "").includes(U2(a))));
              // 골라도 그대로인 장르(맞는 곡이 하나도 없거나, 맞는 곡이 모두 그 장르)는 감춤 (F-05.6)
              const G = new Set(allGenres().filter((x) => { const n = x.tracks.filter((t) => want.includes(t)).length; return n > 0 && n < want.length; }).map((x) => x.name));
              const shown = [...f.querySelectorAll('input[name="genres"]')].filter((i) => !i.closest(".rf-chip").hidden).map((i) => i.value);
              const out = { open: !!f, artists: r.artists, keywords: r.keywords || null, chips: f.querySelectorAll('.rf-tags[data-many="artists"] .rf-tag').length,
                count: document.querySelector("#rule-count").textContent.includes(want.length + "곡"),
                genresFit: shown.length === G.size && shown.every((g) => G.has(g)), fewer: shown.length < allGenres().length || G.size === allGenres().length };
              closeModal(); return out;
            }""", arts)
            check("F-05.5 아티스트 여러 개 칩·F-05.6 지금 조건의 장르만", len(arts) == 2 and tg["open"] and tg["artists"] == arts and tg["keywords"] is None and tg["chips"] == 2 and tg["count"] and tg["genresFit"] and tg["fewer"], f"{arts} {tg}")
            # F-05.5 아티스트 칸을 누르면 아래에 체크 목록: 글자로 좁히고, 누르면 칩을 넣고 다시 누르면 뺌, 다른 곳을 누르면 닫힘
            pg.evaluate("() => ruleModal(null, {})"); pg.wait_for_timeout(150)
            pg.click(box); pg.wait_for_timeout(150)
            pk = {"open": pg.evaluate("() => { const p = document.querySelector('#rule-form .rf-tags[data-many=\"artists\"] .rf-pick'); return !!p && !p.hidden && p.querySelectorAll('.rf-pick-it').length > 0; }"),
                  "kwNone": pg.evaluate("() => !document.querySelector('#rule-form .rf-tags[data-many=\"keywords\"] .rf-pick')")}
            pg.fill(box, arts[0]); pg.wait_for_timeout(120)
            pk["narrow"] = pg.evaluate("(a) => [...document.querySelectorAll('#rule-form .rf-pick-it')].every((b) => U.norm(b.dataset.a).includes(U.norm(a)))", arts[0])
            pg.click(f'#rule-form .rf-pick-it[data-a="{arts[0]}"]'); pg.wait_for_timeout(150)
            pk["added"] = pg.evaluate("(a) => readRuleForm(document.querySelector('#rule-form')).artists", arts[0])
            pk["checked"] = pg.evaluate("(a) => document.querySelector(`#rule-form .rf-pick-it[data-a=\"${a}\"]`).classList.contains('on')", arts[0])
            pk["focus"] = pg.evaluate("() => document.activeElement && document.activeElement.classList.contains('rf-tagin')")
            pg.click(f'#rule-form .rf-pick-it[data-a="{arts[0]}"]'); pg.wait_for_timeout(150)
            pk["removed"] = pg.evaluate("() => document.querySelectorAll('#rule-form .rf-tags[data-many=\"artists\"] .rf-tag').length === 0")
            pg.click('#rule-form .rf-tags[data-many="keywords"] .rf-tagin'); pg.wait_for_timeout(150)
            pk["closed"] = pg.evaluate("() => document.querySelector('#rule-form .rf-pick').hidden")
            pg.evaluate("() => closeModal()")
            check("F-05.5 아티스트 고르기 목록", pk["open"] and pk["kwNone"] and pk["narrow"] and pk["added"] == [arts[0]] and pk["checked"] and pk["focus"] and pk["removed"] and pk["closed"], str(pk))
            # F-23.5 라디오 테이프 줄, F-23.23 라디오 창은 칩을 감추지 않음
            tc = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              const tick = async (f, name, v) => { const x = f.querySelector(`input[name="${name}"][value="${CSS.escape(v)}"]`); x.checked = !x.checked; x.dispatchEvent(new Event("change", { bubbles: true })); await wait(60); };
              // 테이프는 아티스트처럼 눌러서 찾는 목록 (F-23.5): 칸을 누르면 목록, 목록에 보이는 테이프
              const tin = () => f.querySelector('.rf-tags[data-many="tapes"] .rf-tagin');
              const tapeList = () => [...f.querySelectorAll('.rf-tags[data-many="tapes"] .rf-pick-it')].map((b) => b.dataset.a);
              location.hash = "#/settings"; await wait(250);
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              const f = document.querySelector("#rule-form"); f.name.value = "테이프";
              await rrSet(f.querySelector(".rr-row"), ".rr-type", "tapes"); // 새 채널의 빈 줄을 테이프로
              const T = L.playlists.filter((p) => !p.rule && (p.items || []).length && p.items.length < L.tracks.length);
              tin().focus(); await wait(80);
              r.hasTapeChips = T.length > 0 && T.every((p) => tapeList().includes(p.id)) && !f.querySelector('.rf-tags[data-many="tapes"] .rf-pick').hidden;
              r.noSys = !tapeList().includes("liked") && !tapeList().some((id) => isSysTape(id) || isHistTape(id));
              const p = T[0];
              tin().value = p.name; tin().dispatchEvent(new Event("input", { bubbles: true })); await wait(60);
              r.narrow = tapeList().length >= 1 && tapeList().every((id) => U.norm(L.playlists.find((x) => x.id === id).name).includes(U.norm(p.name)));
              f.querySelector(`.rf-pick-it[data-a="${CSS.escape(p.id)}"]`).click(); await wait(80);
              r.chip = [...f.querySelectorAll('.rf-tags[data-many="tapes"] .rf-tag')].map((x) => x.textContent.replace("×", "")).join() === p.name;
              tin().value = ""; tin().dispatchEvent(new Event("input", { bubbles: true })); await wait(60);
              const ids = new Set(p.items), inP = L.tracks.filter((t) => ids.has(t.id));
              r.count = document.querySelector("#rule-count").textContent.includes(inP.length + "곡");
              // 고른 뒤에도 다른 테이프는 모두 보인다 (줄 순서에 따라 늘리기도 줄이기도 해서 감추지 않음, F-23.23)
              r.noHide = T.every((x) => tapeList().includes(x.id));
              r.text = document.querySelector("#rr-text").textContent.includes(`테이프 ${p.name}`);
              r.picked = tapeList().includes(p.id);
              f.requestSubmit(); await wait(200);
              const c = Radio.channels().find((x) => x.name === "테이프");
              r.saved = !!c && c.rule.rows.length === 1 && c.rule.rows[0].type === "tapes" && JSON.stringify(c.rule.rows[0].v) === JSON.stringify([p.id]) && L.tracks.filter(Radio.matcher(c.rule)).length === inP.length;
              await wait(100); const row = document.querySelector(`.rc-row[data-ch="${c.id}"]`);
              r.summary = !!row && row.textContent.includes(`테이프 ${p.name}`);
              Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.5 라디오 테이프 줄·F-23.23 칩을 감추지 않음", all(tc.values()), str(tc))
            # F-23.5 OST 모드에서만 작품 조건 (테이프처럼 찾아 고름, 다른 종류와 「하나라도」)
            wc = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {}, was = Prefs.get("ostMode", null);
              const ids = (rule) => new Set(L.tracks.filter(Radio.matcher(rule)).map((t) => t.id));
              location.hash = "#/settings"; await wait(250);
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              r.offHidden = ![...document.querySelector("#rule-form .rr-type").options].some((o) => o.value === "works"); closeModal();
              Prefs.set({ ostMode: true }); await wait(50);
              const W = ostWorks(); r.hasWorks = W.length > 0; if (!W.length) { Prefs.set({ ostMode: was }); return r; }
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              const f = document.querySelector("#rule-form"); f.name.value = "작품";
              await rrSet(f.querySelector(".rr-row"), ".rr-type", "works");
              const win = f.querySelector('.rf-tags[data-many="works"] .rf-tagin'); win.focus(); await wait(80);
              const list = () => [...f.querySelectorAll('.rf-tags[data-many="works"] .rf-pick-it')].map((b) => b.dataset.a);
              r.list = W.every((w) => list().includes(w.key));
              const w = W[0], inW = new Set(workTracks(w).map((t) => t.id));
              f.querySelector(`.rf-tags[data-many="works"] .rf-pick-it[data-a="${CSS.escape(w.key)}"]`).click(); await wait(80);
              r.chip = [...f.querySelectorAll('.rf-tags[data-many="works"] .rf-tag')].map((x) => x.textContent.replace("×", "")).join() === w.name;
              f.requestSubmit(); await wait(200);
              const c = Radio.channels().find((x) => x.name === "작품");
              const got = c && ids(c.rule);
              r.saved = !!c && c.rule.rows[0].type === "works" && JSON.stringify(c.rule.rows[0].v) === JSON.stringify([w.key]) && got.size === inW.size && [...inW].every((id) => got.has(id));
              const g = allGenres().find((x) => x.tracks.some((t) => !inW.has(t.id))), inG = new Set(g.tracks.map((t) => t.id));
              const U2 = ids({ rows: [{ type: "works", v: [w.key] }, { type: "genres", v: [g.name], join: "or" }] }), want = new Set([...inW, ...inG]);
              r.orTypes = U2.size === want.size && [...want].every((id) => U2.has(id));
              await wait(100); const row = document.querySelector(`.rc-row[data-ch="${c.id}"]`);
              r.summary = !!row && row.textContent.includes(`작품 ${w.name}`);
              Prefs.set({ ostMode: null }); await wait(50);
              r.offIgnored = ids(c.rule).size === L.tracks.length && JSON.stringify(Radio.channel(c.id).rule.rows[0].v) === JSON.stringify([w.key]);
              Prefs.set({ ostMode: was, radioCh: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.5 라디오 작품 조건 (OST 모드만)", all(wc.values()), str(wc))
            # F-23.23 조건 줄 쌓기: 줄 더하기·잇기·아니다·문장·곡 수, 끌어서 순서, ×, 저장, 예전 꼴 채널은 고치지 않으면 그대로
            rw = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {}, g = allGenres().filter((x) => x.tracks.length).map((x) => x.name);
              const cnt = () => document.querySelector("#rule-count").textContent, txt = () => document.querySelector("#rr-text").textContent;
              const decs = [...new Set(L.tracks.filter((t) => t.year > 0).map((t) => Math.floor(t.year / 10) * 10))];
              location.hash = "#/settings"; await wait(250);
              document.querySelector('[data-act="radio-new"]').click(); await wait(80);
              const f = document.querySelector("#rule-form"); f.name.value = "줄 쌓기";
              const rows = () => [...f.querySelectorAll(".rr-row")];
              r.oneBlank = rows().length === 1 && rows()[0].querySelector(".rr-join-s").hidden && txt() === "→ 모든 곡"; // 새 채널은 빈 줄 하나, 첫 줄은 잇는 칸 없음
              const tick = async (el, name, v) => { const x = el.querySelector(`input[name="${name}"][value="${CSS.escape(String(v))}"]`); x.click(); await wait(60); };
              await tick(rows()[0], "genres", g[0]);
              const r2 = await rrAdd(f, "genres", "or"); await tick(r2, "genres", g[1]);
              const r3 = await rrAdd(f, "decades", "and"); await tick(r3, "decades", decs[0]);
              await wait(200);
              const want = L.tracks.filter((t) => (genreTracks(g[0]).includes(t) || genreTracks(g[1]).includes(t)) && t.year && Math.floor(t.year / 10) * 10 === decs[0]);
              r.textA = txt() === `→ ${g[0]} 또는 ${g[1]} 중 ${decs[0]}년대 곡`;
              r.countA = cnt().includes(want.length + "곡") || (!want.length && cnt().includes("없어요"));
              // 끌어서 맨 아래로: 「g0 / 그리고 연대 / 또는 g1」이 되어 뜻이 바뀐다
              const grip = rows()[1].querySelector(".rr-grip"), lastB = rows()[2].getBoundingClientRect();
              grip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 7, clientY: grip.getBoundingClientRect().top + 5 }));
              document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 7, clientY: lastB.bottom + 20 }));
              document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 7 })); await wait(200);
              r.dragged = rows().map((x) => x.dataset.type).join() === "genres,decades,genres" && txt() === `→ ${g[0]} 중 ${decs[0]}년대 곡, 또는 ${g[1]} 곡`;
              // 아니다 줄: 어디에 있든 마지막에 빼고, 잇는 칸은 「그리고」로 고정
              const r4 = await rrAdd(f, "genres", "or", true); await tick(r4, "genres", g[1]); await wait(200);
              r.notText = txt().endsWith(`, ${g[1]}${/[가-힣]$/.test(g[1]) && (g[1].charCodeAt(g[1].length - 1) - 0xac00) % 28 ? "은" : /[가-힣]$/.test(g[1]) ? "는" : "은(는)"} 빼고`) && r4.querySelector(".rr-join-s").hidden;
              // ×로 지우기
              r4.querySelector(".rr-x").click(); await wait(120);
              r.removed = rows().length === 3 && !txt().includes("빼고");
              f.requestSubmit(); await wait(250);
              const c = Radio.channels().find((x) => x.name === "줄 쌓기");
              r.saved = !!c && JSON.stringify(c.rule.rows.map((x) => [x.join, x.type, !!x.not])) === JSON.stringify([["or", "genres", false], ["and", "decades", false], ["or", "genres", false]]);
              await wait(100); const set = document.querySelector(`.rc-row[data-ch="${c.id}"]`);
              r.summary = !!set && set.textContent.includes(`${g[0]} 중 ${decs[0]}년대 곡, 또는 ${g[1]} 곡`);
              // 예전 꼴 채널: 창에서 같은 뜻의 줄로 보이고, 고치지 않고 저장하면 예전 조건 그대로 (편성이 다시 짜이지 않음)
              const old = { genres: [g[0]], noInst: true }, oid = Radio.create("예전", old, null);
              const k0 = Radio.planKey(Radio.channel(oid));
              radioModal(oid); await wait(120);
              const f2 = document.querySelector("#rule-form"), R2 = [...f2.querySelectorAll(".rr-row")];
              r.oldRows = R2.length === 2 && R2[1].classList.contains("not") && R2[1].querySelector('input[name="genres"][value="연주곡"]').checked && R2[0].querySelector(`input[name="genres"][value="${CSS.escape(g[0])}"]`).checked;
              f2.requestSubmit(); await wait(250);
              r.oldKept = Radio.planKey(Radio.channel(oid)) === k0 && JSON.stringify(Radio.channel(oid).rule) === JSON.stringify(old);
              Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-23.23 조건 줄 쌓기 (또는·그리고·아니다, 문장·곡 수, 끌어서 순서, 지우기, 저장, 예전 채널은 그대로)", all(rw.values()), str(rw))
            # F-23.16 눈금판의 이전·다음 번호를 누르면 그 채널로 (재생 화면만, 홈의 작은 라디오는 누를 수 없음)
            dl = pg.evaluate("""async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              const a = Radio.create("눈금 하나", {}, null), b = Radio.create("눈금 둘", {}, null), c = Radio.create("눈금 셋", {}, null);
              await P.playRadio(b); await wait(600); openFull(); await wait(400);
              const marks = () => [...document.querySelectorAll("#fullplayer .rs-mark")].map((e) => e.tagName + ":" + e.className.split(" ")[1]);
              r.buttons = marks().join() === "BUTTON:prev,SPAN:cur,BUTTON:next";
              document.querySelector("#fullplayer button.rs-mark.next").click(); await wait(900);
              r.next = P.radio === c && !fp.hidden;
              document.querySelector("#fullplayer button.rs-mark.prev").click(); await wait(900);
              r.prev = P.radio === b;
              const box = document.createElement("div"); box.innerHTML = radioSetHtml(true); r.homeSpan = !box.querySelector("button.rs-mark");
              P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400); closeFull(); Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(300);
              return r; }""")
            check("F-23.16 눈금판 번호를 누르면 그 채널로", all(dl.values()), str(dl))
            # 채널 이름 줄(재생바·재생 화면)도 칸보다 길면 흐른다, 짧으면 그대로 (F-23.16)
            tg2 = pg.evaluate("""async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms));
              const id = Radio.create("흐름 시험", {}, null); location.hash = "#/radio"; await wait(800);
              document.querySelector(`[data-act="radio-play"][data-ch="${id}"]`).click(); await wait(1000);
              const pb = document.querySelector("#playerbar .radio-tag em"), np = document.querySelector("#fullplayer .np-meta .radio-tag em");
              const short = pb.classList.contains("mq-run") || np.classList.contains("mq-run");
              const long = "아주 긴 채널 이름 시험입니다 ".repeat(12); // PC 재생 화면은 넓어서 화면 너비를 넘을 만큼
              setTagName(pb, long); setTagName(np, long); await wait(100);
              const run = (e) => e.classList.contains("mq-run") && getComputedStyle(e.firstElementChild).animationName === "pb-mq";
              const out = { short, pb: run(pb), np: run(np), text: pb.textContent === long };
              P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400); closeFull(); Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(300); return out; }""")
            check("F-23.16 채널 이름 줄도 넘치면 흐름 (재생바·재생 화면)", not tg2["short"] and tg2["pb"] and tg2["np"] and tg2["text"], str(tg2))
            # 폰에서 테이프를 들으며 가사 메모지를 펼쳐 둔 채 라디오를 틀어도 오류 없이 라디오 화면 (메모지 자리가 없다)
            if mobile:
                mm = pg.evaluate("""async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)), T = [], ot = window.toast; window.toast = (m) => { T.push(m); return ot(m); };
                  P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(300); openFull(); await wait(300); setMemo(true); await wait(100);
                  const memo = npMemo; const id = Radio.create("메모 시험", {}, null); location.hash = "#/radio"; await wait(800);
                  document.querySelector(`[data-act="radio-play"][data-ch="${id}"]`).click(); await wait(1000);
                  const ok = { memo, toast: T.join("|"), radio: !!document.querySelector("#fullplayer .radio-set") };
                  window.toast = ot; P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400); setMemo(false); closeFull(); Prefs.set({ radioCh: null }); location.hash = "#/"; await wait(300); return ok; }""")
                check("F-23.16 메모지를 펼쳐 둔 채 라디오를 틀어도 오류 없음", mm["memo"] and mm["toast"] == "" and mm["radio"], str(mm))
            pg.evaluate("h => { location.hash = h; }", "#/track/" + ids["t"]); pg.wait_for_timeout(300)
            pg.select_option('[data-act="track-lang"]', "ja"); pg.wait_for_timeout(300)
            check("F-09.2 곡 언어 고르기", pg.evaluate("t => L.byId.get(t).lg === 'ja' && L.byId.get(t).lang === 'ja'", ids["t"]), "고른 언어가 반영 안 됨")
            pg.select_option('[data-act="track-lang"]', ""); pg.wait_for_timeout(200)
            check("곡 추가 검색: 가수 곡이 앞에", order["ok"] and order["artist"] == order["all"] > 0, str(order))
            pg.evaluate("location.hash = '#/playlist/p1'"); pg.wait_for_timeout(300)
            pg.click('.actions [data-act="list-play"]'); pg.wait_for_timeout(800)
            check("F-11.1 재생 → 재생 화면", pg.evaluate("!document.querySelector('#fullplayer').hidden && !!document.querySelector('#fullplayer .np-tape-wrap .tape')"), "재생 화면이 안 열림")
            pg.evaluate("document.querySelector('[data-act=close-full]')?.click()"); pg.wait_for_timeout(200)
            pg.click('.tracklist[data-list="playlist"] .row >> nth=0', button="right"); pg.wait_for_timeout(200)
            check("곡 메뉴", pg.locator("#menu .menu-box button").count() > 3, "메뉴가 안 열림")
            if pg.locator('#menu [data-m="addpl"]').count():
                pg.click('#menu [data-m="addpl"]'); pg.wait_for_timeout(300)
                check("테이프에 담기 창", pg.locator("#modal .pick-tape").count() > 0, "창이 비어 있음")
                pg.evaluate("document.querySelector('#modal [data-close]')?.click()")
            pg.evaluate("location.hash = '#/box/b1'"); pg.wait_for_timeout(300)
            pg.click(".tape-grid .tape-new"); pg.wait_for_timeout(300)
            check("상자에 넣을 테이프 창", pg.locator("#modal .pick-search").count() == 1, "창이 안 열림")
            first = pg.evaluate("document.querySelector('#modal .pick-tapes > *')?.dataset.pl")
            check("상자에 넣을 테이프 창: 맨 앞이 새 테이프 만들기", first == "__new", f"맨 앞 칸: {first}")
            pg.click('#modal .pick-tapes [data-pl="__new"]'); pg.wait_for_timeout(300)
            check("새 테이프 만들기 → 새 테이프 창", pg.locator("#modal #pl-form").count() == 1, "새 테이프 창이 안 열림")
            pg.evaluate("document.querySelector('#modal [data-close]')?.click()")
            # 시스템 상자: 편집하면 순서만 바꿀 수 있고(빼기·추가 없음), 바꾼 순서가 상자에 반영된다
            pg.evaluate("location.hash = '#/box/sys'"); pg.wait_for_timeout(300)
            pg.evaluate("document.querySelector('[data-act=box-edit]')?.click()"); pg.wait_for_timeout(300)
            grid = pg.evaluate("({ grips: document.querySelectorAll('.tape-grid.editing [data-handle]').length, x: document.querySelectorAll('.tape-grid.editing .tape-x, .tape-grid.editing .tape-new').length })")
            moved = pg.evaluate("() => { const o = sysBox().items; const want = [o[1], o[0], ...o.slice(2)]; setSysOrder(want); return JSON.stringify(sysBox().items) === JSON.stringify(want); }")
            check("시스템 상자: 순서 바꾸기", grid["grips"] > 0 and grid["x"] == 0 and moved, f"{grid} moved={moved}")
            if mobile:  # 꺼내기는 폰 화면에만 있다. 상자 속 테이프를 듣다 꺼내면 선반이 그 상자·그 테이프 자리로 열린다
                for bx, plq in (("b1", "boxTapes(allBoxes().find((b) => b.id === 'b1'))[0]?.id"), ("sys", "sysBox().items[0]"),
                                ("hist", "histBox().items[0]")):
                    pl = pg.evaluate(plq)
                    if not pl:
                        continue
                    shelf = pg.evaluate("""async (pl) => {
                      const t = tapeById(pl); P.playList(t.items.filter((id) => L.byId.has(id)), 0, { type: "playlist", id: pl, name: t.name });
                      openFull(); await new Promise((r) => setTimeout(r, 400));
                      ejectTape(document.querySelector('#fullplayer .np-tape-wrap .tape')); await new Promise((r) => setTimeout(r, 900));
                      const on = document.querySelector('#fullplayer .np-shelf-box.on'), row = document.querySelector('#fullplayer .np-tape-row');
                      const cell = row && row.querySelector(`.np-shelf-tape[data-pl="${CSS.escape(pl)}"]`);
                      const r = row && row.getBoundingClientRect(), c = cell && cell.getBoundingClientRect();
                      const res = { box: on && on.dataset.bx, seen: !!c && c.left >= r.left - 1 && c.right <= r.right + 1 };
                      closeFull(); return res;
                    }""", pl)
                    check(f"꺼내기: {bx} 상자 테이프 → 그 자리", shelf["box"] == bx and shelf["seen"], str(shelf))
                # 랜덤 테이프는 꽂을 때마다 새 30곡
                runs = pg.evaluate("""async () => {
                  const out = [];
                  for (let i = 0; i < 3; i++) {
                    P.eject(); npEjected = true; openFull(); insertTape("random");
                    out.push(P.queue.slice().sort().join(","));
                    await new Promise((r) => setTimeout(r, 30));
                  }
                  closeFull(); return out;
                }""")
                check("랜덤 테이프: 꽂을 때마다 바뀜", len(set(runs)) == 3, f"{len(set(runs))}/3 가지")
            # F-01.4 아티스트 태그가 빈 곡: 곡 목록엔 그대로, 아티스트 목록·라이브러리·홈·검색 아티스트엔 「알 수 없는 아티스트」가 없음
            unk = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), t = L.tracks[0], r = {};
              const keep = { artist: t.artist, _artists: t._artists };
              t.artist = UNKNOWN_ARTIST; t._artists = [UNKNOWN_ARTIST];
              L.artists.set(UNKNOWN_ARTIST, { name: UNKNOWN_ARTIST, tracks: [t], albums: new Set([t.albumKey]), first: t.addedAt, plays: 999, _q: U.norm(UNKNOWN_ARTIST), _cho: "" });
              const has = () => !!document.querySelector(`.card[data-artist="${UNKNOWN_ARTIST}"]`);
              location.hash = "#/artists"; await wait(300); r.list = has();
              location.hash = "#/library"; await wait(300); r.lib = has();
              location.hash = "#/"; await wait(300); r.home = has();
              r.listed = listedArtists().some((x) => x.name === UNKNOWN_ARTIST);
              r.trackKept = L.tracks.includes(t);
              L.artists.delete(UNKNOWN_ARTIST); Object.assign(t, keep); rerender();
              return r;
            }""")
            check("F-01.4 「알 수 없는 아티스트」는 아티스트로 나오지 않음", not unk["list"] and not unk["lib"] and not unk["home"] and not unk["listed"] and unk["trackKept"], str(unk))
            # 아티스트 팔로우: 카드 메뉴로 팔로우 → 목록이 팔로우 / 일반으로 나뉘고, 각 묶음 안은 고른 정렬 그대로
            pg.evaluate("location.hash = '#/artists'"); pg.wait_for_timeout(300)
            names = pg.evaluate("[...document.querySelectorAll('#lib-grid .card[data-artist]')].slice(2, 5).map((c) => c.dataset.artist)")
            for n in names:
                pg.click(f'#lib-grid .card[data-artist="{n}"]', button="right"); pg.wait_for_timeout(150)
                pg.click('#menu [data-m="artist-follow"]'); pg.wait_for_timeout(250)
            pg.select_option('[data-act="lib-sort"][data-k="artists"]', "name"); pg.wait_for_timeout(300)
            grp = pg.evaluate("""() => {
              const heads = [...document.querySelectorAll('#lib-grid .era-head h3')].map((h) => h.firstChild.textContent);
              const grids = document.querySelectorAll('#lib-grid .artist-grid');
              const names = (g) => [...g.querySelectorAll('.card[data-artist]')].map((c) => c.dataset.artist);
              const f = grids[0] ? names(grids[0]) : [], sorted = f.slice().sort((a, b) => ko.compare(a, b));
              return { heads, f, sortedOk: JSON.stringify(f) === JSON.stringify(sorted), marks: grids[0] ? grids[0].querySelectorAll('.follow-mark').length : 0,
                       restMarked: grids[1] ? grids[1].querySelectorAll('.follow-mark').length : -1 };
            }""")
            check("아티스트 팔로우: 묶음 · 정렬", grp["heads"] == ["팔로우 아티스트", "일반 아티스트"] and sorted(grp["f"]) == sorted(names)
                  and grp["sortedOk"] and grp["marks"] == len(names) and grp["restMarked"] == 0, str(grp))
            pg.evaluate("h => { location.hash = h; }", "#/artist/" + names[0].replace("%", "%25").replace("#", "%23").replace("/", "%2F")); pg.wait_for_timeout(300)
            pg.click('#view [data-act="artist-follow"]'); pg.wait_for_timeout(200)
            off = pg.evaluate("n => !document.querySelector('#view [data-act=artist-follow]').classList.contains('on') && !Prefs.get('artistFollow', {})[n]", names[0])
            check("아티스트 상세: 팔로우 버튼", off, "눌러도 팔로우가 풀리지 않음")
            pg.evaluate("n => { for (const x of n) Prefs.set({ artistFollow: { [x]: null } }); libSort.artists = 'count'; }", names)
            # 히스토리 상자: 「연말 결산」이 위, 그 아래 「월별」은 해마다 소제목 (최근부터)
            pg.evaluate("location.hash = '#/box/hist'"); pg.wait_for_timeout(300)
            hist = pg.evaluate("""() => ({ heads: [...document.querySelectorAll('.hist-head')].map((h) => h.textContent),
              subs: [...document.querySelectorAll('.hist-sub')].map((h) => h.textContent),
              years: [...document.querySelectorAll('.hist-group')][0]?.querySelectorAll('.tape-grid > *').length || 0 })""")
            cy, dec = pg.evaluate("[String(new Date().getFullYear()), new Date().getMonth() === 11]")
            yr = str(int(cy) - 1) # 올해 연말 결산은 12월부터 보이므로 지난해 것으로 본다
            check("히스토리 상자: 연말 결산 · 월별 묶음", hist["heads"] == ["연말 결산", "월별"] and hist["subs"] == [f"{cy}년", f"{yr}년"] and hist["years"] == (2 if dec else 1), str(hist))
            pg.evaluate("h => { location.hash = h; }", f"#/playlist/hist-y{yr}"); pg.wait_for_timeout(300)
            check("연말결산 테이프 이름", pg.inner_text("#view h1") == f"{yr}년 연말결산", pg.inner_text("#view h1"))
            pg.click('#view [data-act="recap"]'); pg.wait_for_timeout(300)
            cards = pg.locator("#modal .rc-card").count()
            check("결산 카드", cards >= 5, f"카드 {cards}장")
            pg.click('#modal [data-rc-go="1"]'); pg.wait_for_timeout(600)
            check("결산 카드: 다음 장", pg.evaluate("document.querySelectorAll('#modal [data-rc-dot]')[1]?.classList.contains('on')"), "넘어가지 않음")
            pg.evaluate("document.querySelector('#modal [data-close]')?.click()"); pg.wait_for_timeout(200)
            # 조건 테이프: 만들면 조건에 맞는 곡이 채워지고 곡을 직접 고치는 버튼은 없다
            pg.evaluate("location.hash = '#/playlists'"); pg.wait_for_timeout(300)
            check("테이프 화면에 조건 테이프 버튼 없음", pg.locator('#view [data-act="new-rule"]').count() == 0, "남아 있음")
            pg.click('#view [data-act="new-playlist"]'); pg.wait_for_timeout(300)
            pg.click('#modal [data-act="new-rule"]'); pg.wait_for_timeout(300)
            pg.fill('#rule-form [name="name"]', "많이 들은 곡")
            pg.fill('#rule-form [name="playsMin"]', "1"); pg.fill('#rule-form [name="limit"]', "10"); pg.wait_for_timeout(300)
            cnt = pg.inner_text("#rule-count")
            pg.click('#rule-form .btn.primary'); pg.wait_for_timeout(500)
            rule = pg.evaluate("""() => { const p = L.playlists.find((x) => x.name === '많이 들은 곡'); if (!p) return null;
              const T = p.items.map((i) => L.byId.get(i));
              return { n: p.items.length, ok: T.every((t) => t.plays >= 1) && T.every((t, i) => !i || T[i - 1].plays >= t.plays), route: location.hash.includes(p.id),
                       edit: !!document.querySelector('[data-act=pl-edit]'), chips: document.querySelectorAll('.rule-chips span').length }; }""")
            check("조건 테이프", rule and 0 < rule["n"] <= 10 and rule["ok"] and rule["route"] and not rule["edit"] and rule["chips"] >= 2, f"{rule} {cnt}")
            # OST 작품 화면 ⋯ → 앨범 추가: 고른 앨범이 원래 앨범들 뒤에 붙는다
            pg.evaluate("location.hash = '#/ost/' + encodeURIComponent('w:100일의거짓말')"); pg.wait_for_timeout(400)
            n0 = pg.locator("#view .lp-grid > *").count()
            pg.click('#topbar-extra [data-act="ost-more"]'); pg.wait_for_timeout(200)
            pg.click('#menu [data-m="ost-join"]'); pg.wait_for_timeout(300)
            pick = pg.evaluate("""() => { const w = ostWork('w:100일의거짓말'), inW = new Set(w.albums.map((a) => a.key));
              const a = Array.from(L.albums.values()).find((x) => !inW.has(x.key) && !isOstAlbum(x.key)); return a && { key: a.key, title: a.title }; }""")
            pg.fill("#ost-q", pick["title"]); pg.wait_for_timeout(400)
            pg.click(f'#ost-list [data-join="{pick["key"]}"]'); pg.wait_for_timeout(200)
            pg.evaluate("document.querySelector('#modal [data-close]').click()"); pg.wait_for_timeout(400)
            last = pg.evaluate("() => { const w = ostWork('w:100일의거짓말'); return w.albums[w.albums.length - 1].key; }")
            n1 = pg.locator("#view .lp-grid > *").count()
            check("OST 작품: 앨범 추가", last == pick["key"] and n1 == n0 + 1, f"{n0}→{n1} 마지막={last}")
            pg.evaluate("k => Prefs.set({ ostJoin: { [k]: null } })", pick["key"])
            # 상자 화면: 편집 모드가 아니어도 테이프를 끌어 다른 테이프 뒤에 놓으면 순서가 바뀐다 (PC 마우스)
            if label == "PC":
                pg.evaluate("""async () => { for (const n of ['끌기 가', '끌기 나']) { const np = await API.createPlaylist(n, L.tracks.slice(0, 2).map((t) => t.id)); L.playlists.push(np); L.boxes[0].items.push(np.id); } }""")
                pg.evaluate("location.hash = '#/box/' + L.boxes[0].id"); pg.wait_for_timeout(500)
                before = pg.evaluate("boxTapes(L.boxes[0]).map((p) => p.id)")
                T = pg.locator("#view .tape-grid .tape[data-pl]")
                s0 = T.nth(0).bounding_box(); t2 = T.nth(len(before) - 1).bounding_box()
                pg.mouse.move(s0["x"] + s0["width"] / 2, s0["y"] + s0["height"] / 2); pg.mouse.down()
                pg.mouse.move(t2["x"] + t2["width"] - 8, t2["y"] + t2["height"] / 2, steps=12); pg.mouse.up(); pg.wait_for_timeout(400)
                after = pg.evaluate("boxTapes(L.boxes[0]).map((p) => p.id)")
                check("F-03.2 상자: 끌어서 테이프 순서 바꾸기", after == before[1:] + before[:1], f"{before} → {after}")
            # OST 목록: 기본 최근 발매순 · 우클릭 좋아요 → 좋아하는 작품만 · 이름 바꾸기 · 작품 등록 · OST에서 해제
            if label == "PC":
                pg.evaluate("location.hash = '#/osts'"); pg.wait_for_timeout(400)
                srt = pg.input_value('[data-act="lib-sort"][data-k="osts"]')
                card = pg.locator("#view .lp[data-ost]").first; wk = card.get_attribute("data-ost")
                card.click(button="right"); pg.wait_for_timeout(150); pg.click('#menu [data-m="ost-like"]'); pg.wait_for_timeout(300)
                pg.click(".ost-like-only"); pg.wait_for_timeout(300)
                only = pg.evaluate("[...document.querySelectorAll('#view .lp[data-ost]')].map((e) => e.dataset.ost)")
                pg.click(".ost-like-only"); pg.wait_for_timeout(300)
                pg.locator(f'#view .lp[data-ost="{wk}"]').click(button="right"); pg.wait_for_timeout(150); pg.click('#menu [data-m="ost-rename"]'); pg.wait_for_timeout(200)
                pg.fill("#ost-name-form [name=name]", "바꾼 작품 이름"); pg.click("#ost-name-form .btn.primary"); pg.wait_for_timeout(300)
                nm = pg.evaluate("k => ostWork(k).name", wk)
                pg.click('[data-act="ost-new"]'); pg.wait_for_timeout(200)
                pg.fill("#ost-new-form [name=name]", "직접 만든 작품"); pg.click("#ost-new-form .btn.primary"); pg.wait_for_timeout(300)
                ak = pg.evaluate("() => Array.from(L.albums.values()).find((x) => !isOstAlbum(x.key)).key")
                pg.fill("#ost-q", pg.evaluate("k => L.albums.get(k).title", ak)); pg.wait_for_timeout(400)
                pg.click(f'#ost-list [data-join="{ak}"]'); pg.wait_for_timeout(200)
                pg.evaluate("document.querySelector('#modal [data-close]').click()"); pg.wait_for_timeout(500)
                made = pg.inner_text("#view h1") == "『직접 만든 작품』"
                pg.click('#topbar-extra [data-act="ost-more"]'); pg.wait_for_timeout(150)
                mk = pg.evaluate("decodeURIComponent(location.hash.slice(6))")
                pg.evaluate("closeMenu()"); pg.evaluate("location.hash = '#/osts'"); pg.wait_for_timeout(400)
                pg.locator(f'#view .lp[data-ost="{mk}"]').click(button="right"); pg.wait_for_timeout(150); pg.click('#menu [data-m="ost-release"]'); pg.wait_for_timeout(200)
                pg.click("#ost-rel-ok"); pg.wait_for_timeout(400)
                gone = not pg.evaluate("k => isOstAlbum(k)", ak) and not pg.evaluate("k => !!ostWork(k)", mk)
                check("OST 작품: 좋아요 · 이름 · 등록 · 해제", srt == "release" and only == [wk] and nm == "『바꾼 작품 이름』" and made and gone, f"{srt} {only} {nm} {made} {gone}")
                pg.evaluate("k => Prefs.set({ ostLike: { [k]: null }, ostName: { [k]: null } })", wk)
            # OST 작품 화면 ⋯ → 앨범 빼기: 뺀 앨범은 OST에서 빠지고 「뺌」으로 남아 다시 저절로 들어오지 않는다
            pg.evaluate("location.hash = '#/ost/' + encodeURIComponent('w:100일의거짓말')"); pg.wait_for_timeout(400)
            drop = pg.evaluate("ostWork('w:100일의거짓말').albums[0].key")
            pg.click('#topbar-extra [data-act="ost-more"]'); pg.wait_for_timeout(150); pg.click('#menu [data-m="ost-drop"]'); pg.wait_for_timeout(300)
            pg.click(f'#ost-list [data-drop="{drop}"]'); pg.wait_for_timeout(200)
            pg.evaluate("document.querySelector('#modal [data-close]').click()"); pg.wait_for_timeout(400)
            dropped = pg.evaluate("k => !isOstAlbum(k) && Prefs.get('ostForce', {})[k] === false && !ostWork('w:100일의거짓말').albums.some((a) => a.key === k)", drop)
            check("OST 작품: 앨범 빼기", dropped, "빠지지 않음")
            pg.evaluate("k => Prefs.set({ ostForce: { [k]: null } })", drop)
            # 재생 화면 ⋯ → 지금 재생목록을 테이프로 만들기: 대기열 곡·순서 그대로
            pg.evaluate("() => { const al = Array.from(L.albums.values())[0]; P.playList(al.tracks.map((t) => t.id), 0, { type: 'album', id: al.key, name: al.title }); openFull(); }"); pg.wait_for_timeout(500)
            pg.click('#fullplayer .np-top [data-act="more"]'); pg.wait_for_timeout(200)
            pg.click('#menu [data-m="queue-save"]'); pg.wait_for_timeout(300)
            pg.fill("#modal .mtape-input", "대기열 테이프"); pg.click('#pl-form .btn.primary'); pg.wait_for_timeout(500)
            qs = pg.evaluate("() => { const p = L.playlists.find((x) => x.name === '대기열 테이프'); return !!p && p.items.join() === P.queue.join() && location.hash.includes(p.id); }")
            check("재생 화면: 재생목록을 테이프로", qs, "만들지 못함")
            # OST 일관성: 작품 화면 ⋯ 메뉴 = 우클릭 메뉴 · 앨범 「OST에서 빼기」는 늘 「뺌」 · 이름 바꾼 작품의 원래 제목으로 등록하면 그 작품으로
            if label == "PC":
                pg.evaluate("location.hash = '#/ost/' + encodeURIComponent('w:100일의거짓말')"); pg.wait_for_timeout(400)
                pg.click('#topbar-extra [data-act="ost-more"]'); pg.wait_for_timeout(150)
                ms = pg.evaluate("[...document.querySelectorAll('#menu [data-m]')].map((b) => b.dataset.m)"); pg.evaluate("closeMenu()")
                ak = pg.evaluate("ostWork('w:100일의거짓말').albums[0].key")
                pg.evaluate("k => toggleOstAlbum(k, true)", ak); out = pg.evaluate("k => Prefs.get('ostForce', {})[k] === false && !isOstAlbum(k)", ak)
                pg.evaluate("k => toggleOstAlbum(k, true)", ak); back = pg.evaluate("k => Prefs.get('ostForce', {})[k] === undefined && isOstAlbum(k)", ak)
                pg.evaluate("Prefs.set({ ostName: { 'w:100일의거짓말': '딴 이름' } })")
                pg.evaluate("location.hash = '#/osts'"); pg.wait_for_timeout(300)
                pg.click('[data-act="ost-new"]'); pg.fill("#ost-new-form [name=name]", "100일의 거짓말"); pg.click("#ost-new-form .btn.primary"); pg.wait_for_timeout(300)
                dup = pg.evaluate("!Prefs.get('ostMade', {})['w:100일의거짓말'] && !!document.querySelector('#modal #ost-list')")
                pg.evaluate("document.querySelector('#modal [data-close]').click(); Prefs.set({ ostName: { 'w:100일의거짓말': null } })"); pg.wait_for_timeout(200)
                check("OST 일관성", ms == ["ost-play", "ost-like", "ost-join", "ost-drop", "ost-rename", "ost-release"] and out and back and dup, f"{ms} {out} {back} {dup}")
            # 크로스페이드: 기본 꺼짐, 켜면 길이 고르기가 보인다
            pg.evaluate("location.hash = '#/settings'"); pg.wait_for_timeout(400)
            xf0 = pg.evaluate("!document.querySelector('[data-act=xfade]').classList.contains('on') && !document.querySelector('[data-act=xfade-sec]')")
            pg.click('[data-act="xfade"]'); pg.wait_for_timeout(300)
            xf1 = pg.evaluate("document.querySelector('[data-act=xfade]').classList.contains('on') && !!document.querySelector('[data-act=xfade-sec]') && Prefs.get('xfadeOn') === true")
            check("F-11.3 설정: 크로스페이드", xf0 and xf1, f"기본 꺼짐={xf0} 켬={xf1}")
            pg.click('[data-act="xfade"]'); pg.wait_for_timeout(200)
            # 오늘의 믹스에서 뺄 곡: 장르 칩 두 개를 고르면(F-05.3) 두 장르 곡이 믹스에서 빠지고, 지우면 조건이 없어진다
            pg.evaluate("location.hash = '#/settings'"); pg.wait_for_timeout(400)
            gs = pg.evaluate("allGenres().map((x) => x.name).filter((g) => g !== 'OST').slice(0, 2)")
            pg.click('[data-act="mixex-add"]'); pg.wait_for_timeout(200)
            empty = "하나 이상" in pg.inner_text("#rule-count")
            for g in gs:
                pg.click(f'#rule-form .rf-chip:has(input[value="{g}"]) span'); pg.wait_for_timeout(150)
            pg.wait_for_timeout(250)
            cnt = "걸리는 곡" in pg.inner_text("#rule-count")
            pg.click("#rule-form .btn.primary"); pg.wait_for_timeout(300)
            mx = pg.evaluate("gs => { const ex = mixExclude(); return ex.length === 1 && JSON.stringify(ex[0].genres) === JSON.stringify(gs) && systemTape('dailymix').items.every((id) => !gs.includes((L.byId.get(id) || {}).genre)) && document.querySelectorAll('.mixex-row').length === 1; }", gs)
            pg.click('[data-act="mixex-del"]'); pg.wait_for_timeout(300)
            gone = pg.evaluate("mixExclude().length === 0 && !document.querySelector('.mixex-row')")
            check("설정: 오늘의 믹스에서 뺄 곡", len(gs) == 2 and empty and cnt and mx and gone, f"genres={gs} 빈칸안내={empty} 개수={cnt} 빠짐={mx} 지움={gone}")
            # F-05.3 장르 칩: 조건은 화면에 보이는 장르로 — 연주 아티스트 곡은 「연주곡」 칩에 걸리고 원래 장르 칩에는 안 걸린다. 예전 글자 조건도 보이는 장르로
            gc = pg.evaluate("""() => {
              const t = L.tracks.find((x) => x.genre && !Ost.isOstGenre(x.genre) && !isOstAlbum(albumKeyOf(x))), name = t._artists[0], orig = t.genre;
              toggleInst(name);
              const all = L.tracks.filter((x) => isInstTrack(x)).length;
              const r = { all, chip: L.tracks.filter(ruleMatch({ genres: ["연주곡"] })).length, old: L.tracks.filter(ruleMatch({ genre: "연주" })).length,
                          origHas: ruleMatch({ genres: [orig] })(t), two: L.tracks.filter(ruleMatch({ genres: ["연주곡", orig] })).length,
                          sum: L.tracks.filter((x) => isInstTrack(x) || genreOf(x, ostForce(), ostMode()) === orig).length,
                          summary: ruleSummary({ genres: ["연주곡", orig] }, true)[0] };
              mixExcludeModal(); const chips = [...document.querySelectorAll('#rule-form .rf-chip input')].map((i) => i.value); closeModal();
              r.chipList = chips.includes("연주곡") && chips.includes("OST") === !!ostTracks().length;
              toggleInst(name); r.orig = orig; return r;
            }""")
            check("F-05.3 장르 칩", gc["all"] > 1 and gc["chip"] == gc["all"] and gc["old"] == gc["all"] and not gc["origHas"] and gc["two"] == gc["sum"] and gc["chipList"] and gc["summary"] == f"장르 「연주곡·{gc['orig']}」", str(gc))
            if not mobile:  # PC 미니 재생바 (F-20, js/mini.js): 본 창은 모습·상태를 보내고 조작을 받는다. 미니 창은 ?mini=1로 연 같은 화면
                pg.evaluate("() => { P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); }"); pg.wait_for_timeout(500)
                pg.evaluate("closeFull(); location.hash = '#/'"); pg.wait_for_timeout(200)
                pg.evaluate("P.volume = 0.5"); pg.wait_for_timeout(100)
                pg.hover("#playerbar .pb-vol"); pg.mouse.wheel(0, -100); pg.wait_for_timeout(150)
                up = pg.evaluate("P.volume")
                pg.mouse.wheel(0, 100); pg.mouse.wheel(0, 100); pg.wait_for_timeout(150)
                down = pg.evaluate("P.volume")
                pg.evaluate("openFull()"); pg.wait_for_timeout(400)
                pg.hover("#fullplayer .np-vol .range"); pg.mouse.wheel(0, -100); pg.wait_for_timeout(150)
                full = pg.evaluate("P.volume")
                pg.evaluate("closeFull(); window.scrollTo(0, 0)"); pg.wait_for_timeout(200)
                check("F-11.4 음량 막대 위 휠로 음량 한 칸 2% (재생바·재생 화면)", abs(up - 0.52) < 1e-6 and abs(down - 0.48) < 1e-6 and abs(full - 0.5) < 1e-6, f"위={up} 아래={down} 재생 화면={full}")
                # 스피커를 누르면 음소거, 다시 누르면 전 음량 (재생바·재생 화면). 화면이 쓰는 P에 있어야 한다 (엔진에만 있으면 눌러도 오류)
                pg.evaluate("P.volume = 0.4"); pg.wait_for_timeout(50)
                pg.click("#playerbar .vol-mute"); pg.wait_for_timeout(100)
                mb = pg.evaluate("P.volume")
                pg.click("#playerbar .vol-mute"); pg.wait_for_timeout(100)
                mb2 = pg.evaluate("P.volume")
                pg.evaluate("openFull()"); pg.wait_for_timeout(400)
                pg.click("#fullplayer .np-vol .vol-mute"); pg.wait_for_timeout(100)
                mf = pg.evaluate("({ v: P.volume, ic: document.querySelector('#fullplayer .vol-mute .ic').className })")
                pg.click("#fullplayer .np-vol .vol-mute"); pg.wait_for_timeout(100)
                mf2 = pg.evaluate("P.volume")
                pg.evaluate("closeFull(); window.scrollTo(0, 0)"); pg.wait_for_timeout(200)
                check("음소거: 스피커를 누르면 소리 0·아이콘 바뀜, 다시 누르면 전 음량 (재생 화면·재생바)",
                      mf["v"] == 0 and "ic-mute" in mf["ic"] and abs(mf2 - 0.4) < 1e-6 and mb == 0 and abs(mb2 - 0.4) < 1e-6, f"재생 화면={mf},{mf2} 재생바={mb},{mb2}")
                # 막대 위 휠은 스크롤을 막고(기본 동작 취소), 막대 밖에서는 평소대로 스크롤된다 (막대 탓에 스크롤이 죽지 않았는지 비교)
                pg.evaluate("""() => { window.__wp = []; window.addEventListener('wheel', (e) => window.__wp.push(e.defaultPrevented), { passive: true });
                  const v = document.querySelector('#view'); v.scrollTop = 0; }""")
                pg.hover("#playerbar .pb-vol"); pg.mouse.wheel(0, 300); pg.wait_for_timeout(300)
                bar = pg.evaluate("({ top: document.querySelector('#view').scrollTop, win: scrollY, prevented: window.__wp.slice() })")
                vb = pg.evaluate("(() => { const r = document.querySelector('#view').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()")
                pg.mouse.move(vb["x"], vb["y"]); pg.mouse.wheel(0, 300); pg.wait_for_timeout(300)
                off = pg.evaluate("({ top: document.querySelector('#view').scrollTop, prevented: window.__wp.slice(bar.length) })".replace("bar.length", str(len(bar["prevented"]))))
                pg.evaluate("document.querySelector('#view').scrollTop = 0")
                check("F-11.4 음량 막대 위 휠은 페이지를 스크롤하지 않음",
                      bar["top"] == 0 and bar["win"] == 0 and bar["prevented"] and all(bar["prevented"]) and off["top"] > 0 and not any(off["prevented"]),
                      f"막대 위={bar} 막대 밖={off}")
                host = pg.evaluate("""async () => {
                  window.__push = [];
                  window.pywebview = { api: { mini_push: (j) => { window.__push.push(JSON.parse(j)); return Promise.resolve(); } } };
                  const snap = JSON.parse(Mini.snapshot());
                  Mini.host(true); await new Promise((r) => setTimeout(r, 300));
                  const n0 = window.__push.length;
                  const was = P.playing; Mini.cmd({ act: 'toggle' }); await new Promise((r) => setTimeout(r, 300));
                  const toggled = P.playing !== was, last = window.__push[window.__push.length - 1] || {};
                  Mini.host(false);
                  return { can: Mini.can(), html: /np-tape-wrap/.test(snap.html) && /np-ctrl/.test(snap.html) && !/np-side/.test(snap.html), pushed: n0 > 0,
                           toggled, pushedState: last.playing === P.playing, fullClosed: fp.hidden };
                }""")
                check("F-20.4 미니: 본 창이 모습·상태를 보내고 조작을 받음", host["can"] and host["html"] and host["pushed"] and host["toggled"] and host["pushedState"] and host["fullClosed"], str(host))
                art = pg.evaluate("""async () => { Mini.cmd({ act: 'link', href: '#/artist/' + encodeURIComponent(P.current._artists[0]) });
                  await new Promise((r) => setTimeout(r, 300)); return { hash: decodeURIComponent(location.hash), open: !fp.hidden }; }""")
                check("F-20.5 미니에서 가수 누르면 본 창의 가수 화면", art["hash"].startswith("#/artist/") and not art["open"], str(art))
                snap = pg.evaluate("Mini.snapshot()")
                long = pg.evaluate("""() => { const t = P.current, title = t.title; t.title = '아주 아주 긴 곡 제목이 미니 재생바의 칸을 넘어가는 경우를 보려고 일부러 길게 쓴 제목';
                  const s = JSON.parse(Mini.snapshot()); s.key += '-long'; t.title = title; return JSON.stringify(s); }""")
                pg.evaluate("location.hash = '#/'")

                mv = browser.new_page(viewport={"width": 400, "height": 164})
                verr = []
                mv.on("pageerror", lambda e: verr.append(str(e)))
                mv.goto(base + "?mini=1"); mv.wait_for_timeout(800)
                mv.evaluate("""() => { window.__cmd = [];
                  window.pywebview = { api: { mini_cmd: (j) => { window.__cmd.push(JSON.parse(j)); return Promise.resolve(); }, mini_move: () => Promise.resolve() } }; }""")
                mv.evaluate("s => Mini.apply(JSON.parse(s))", snap); mv.wait_for_timeout(400)
                view = mv.evaluate("""() => {
                  const vis = (s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
                    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight; };
                  return { mini: document.documentElement.classList.contains('mini'), noPlayer: !P,
                    shown: ['.np-tape-wrap .tape', '.np-meta b', '.np-vol', '.np-seek', '.np-ctrl .np-play'].filter((s) => !vis('#fullplayer ' + s)),
                    hiddenApp: !vis('#view'), fits: document.querySelector('#fullplayer .np-deck').scrollHeight <= innerHeight + 1 };
                }""")
                check("F-20.1 미니 창: 재생기 없이 왼쪽 영역만 보임", view["mini"] and view["noPlayer"] and not view["shown"] and view["hiddenApp"] and view["fits"], str(view))
                # F-23.16 라디오를 들으면 미니에도 카세트 대신 라디오 (그림이 보이고 제목 위 채널 이름이 창 안)
                rsnap = pg.evaluate("""async () => { const id = Radio.create("미니 시험 채널", {}, null); await P.playRadio(id); await new Promise((r) => setTimeout(r, 600));
                  const s = Mini.snapshot(); P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await new Promise((r) => setTimeout(r, 400));
                  Prefs.set({ radioCh: null }); closeFull(); location.hash = '#/'; return s; }""")
                mv.evaluate("s => Mini.apply(JSON.parse(s))", rsnap); mv.wait_for_timeout(400)
                mr = mv.evaluate("""() => { const w = document.querySelector('#fullplayer .np-radio-wrap'), t = document.querySelector('#fullplayer .radio-tag');
                  const r = w && w.getBoundingClientRect(), tr = t && t.getBoundingClientRect();
                  return { radio: !!r && r.width > 100 && r.height > 50 && r.bottom <= innerHeight, tag: !!tr && tr.top >= 0 && tr.height > 0, tape: !document.querySelector('#fullplayer .np-tape-wrap') }; }""")
                check("F-23.16 미니 창: 라디오 그림", all(mr.values()), str(mr))
                # 라디오를 꺼도 음량 막대·전원 단추는 켤 때 자리 그대로 (채널 줄이 빠져 위로 밀리던 것)
                at = """() => ['.np-vol', '.np-ctrl .np-play'].map((s) => Math.round(document.querySelector('#fullplayer ' + s).getBoundingClientRect().top)).join(',')"""
                on_at = mv.evaluate(at)
                mv.evaluate("s => { const o = JSON.parse(s); o.playing = false; Mini.apply(o); }", rsnap); mv.wait_for_timeout(300)
                off_at = mv.evaluate(at)
                check("F-23.16 미니 창: 라디오를 꺼도 음량 막대·전원 단추 자리 그대로", on_at == off_at and mv.evaluate("document.documentElement.classList.contains('radio-paused')"), f"켬 {on_at} / 끔 {off_at}")
                mv.evaluate("s => Mini.apply(JSON.parse(s))", snap); mv.wait_for_timeout(300)
                # F-20.1 글꼴·배율 때문에 내용이 창보다 커져도 (노트북에서 위아래가 잘림): 창을 키우고 내용을 줄여 다 보이게
                n0 = mv.evaluate("Mini.need()")
                mv.evaluate("""() => { const s = document.createElement('style'); s.id = 'big';
                  s.textContent = 'html.mini #fullplayer .np-meta b { font-size: 30px; line-height: 1.4; } html.mini #fullplayer .np-ctrl { margin-top: 20px; }';
                  document.head.appendChild(s); }""")
                n1 = mv.evaluate("Mini.need()")
                r = min(n1 / 164, 2.0); g = r ** 0.5; z = g / r  # pc/tape_player.py mini_fit과 같은 셈
                mv.set_viewport_size({"width": int(400 * g), "height": int(164 * g)})
                mv.evaluate(f"Mini.fit({z})"); mv.wait_for_timeout(100)
                # 넘친 부분은 .np-deck(overflow: hidden)에서 잘린다. 같은 줌 아래의 자리끼리 비교한다
                inside = mv.evaluate("""() => { const d = document.querySelector('#fullplayer .np-deck').getBoundingClientRect();
                  return ['.np-meta b', '.np-ctrl .np-play', '.np-seek', '.np-tape-wrap .tape'].filter((s) => {
                    const r = document.querySelector('#fullplayer ' + s).getBoundingClientRect();
                    return r.top < d.top - 1 || r.bottom > d.bottom + 1; }); }""")
                check("F-20.1 미니 창: 내용이 넘치면 창을 키우고 내용을 줄여 다 보임", 100 < n0 <= 164 and n1 > 164 and z < 1 < g and not inside, f"높이 {n0}→{n1}, 창 ×{g:.2f} 내용 ×{z:.2f}, 잘림={inside}")
                mv.evaluate("() => { document.getElementById('big').remove(); Mini.fit(1); }")
                mv.set_viewport_size({"width": 400, "height": 164})
                mv.evaluate("Mini.apply({ playing: true, pos: 65000, dur: 200000, vol: 0.5 })"); mv.wait_for_timeout(200)
                times = mv.evaluate("[...document.querySelectorAll('#fullplayer [data-time]')].map((e) => e.dataset.time + '=' + e.textContent)")
                check("F-20.4 미니 창: 재생 위치·길이 숫자가 모두 따라감", times and all(t in ("pos=1:05", "dur=3:20") for t in times) and "pos=1:05" in times, str(times))
                mv.click("#fullplayer .np-ctrl .np-play"); mv.click('#fullplayer [data-act="next"]')
                mv.click("#fullplayer .np-tape-wrap .tape"); mv.click("#fullplayer .np-meta > div > span a")
                acts = [c.get("act") for c in mv.evaluate("window.__cmd")]
                check("F-20.3·F-20.4·F-20.5 미니 창: 누른 것을 본 창으로 보냄", acts == ["toggle", "next", "exit", "link"], str(acts))
                btn = mv.evaluate("""() => ['.mini-tuck', '.mini-quit'].map((s) => { const e = document.querySelector(s), r = e && e.getBoundingClientRect();
                  return !!e && r.width > 0 && getComputedStyle(e).visibility !== 'hidden' && (s === '.mini-tuck' ? r.left < 30 && r.top < 30 : r.right > innerWidth - 30 && r.top < 30); })""")
                mv.evaluate("window.__cmd = []")
                mv.click(".mini-tuck"); mv.click(".mini-quit")
                mv.hover("#fullplayer .np-vol .range"); mv.mouse.wheel(0, -100); mv.wait_for_timeout(150)
                cmds = mv.evaluate("window.__cmd")
                arrows = mv.evaluate("() => { const d = () => document.querySelector('.mini-tuck path').getAttribute('d'); const r = d(); Mini.setSide('left'); const l = d(); Mini.setSide('right'); return [r, l, d()]; }")
                check("F-20.7 미니 창: 접기 화살표는 숨을 쪽 (오른쪽 >, 왼쪽 <)", arrows == ["M9 5l7 7-7 7", "M15 5l-7 7 7 7", "M9 5l7 7-7 7"], str(arrows))
                check("F-20.7·F-20.9 미니 창: 왼쪽 위 접기·오른쪽 위 닫기", all(btn) and [c.get("act") for c in cmds[:2]] == ["tuck", "close"], f"보임={btn} {cmds[:2]}")
                check("F-11.4 미니 창: 음량 막대 위 휠을 본 창으로", len(cmds) == 3 and cmds[2].get("act") == "vol" and cmds[2].get("f", 0) > 0, str(cmds[2:]))
                mv.evaluate("s => Mini.apply(JSON.parse(s))", long); mv.wait_for_timeout(500)
                mq = mv.evaluate("(() => { const b = document.querySelector('#fullplayer .np-meta b'); return b.classList.contains('mq-run') && getComputedStyle(b.firstElementChild).animationName === 'pb-mq'; })()")
                check("F-20.1 미니 창: 긴 제목은 흘러감", mq, "흐르지 않음")
                # F-14.4 끊긴 동안: 제목 자리에 알리고 단추·휠은 막음. 카세트(본 창 열기)·접기는 됨
                mv.evaluate("() => { window.__cmd = []; Mini.apply({ playing: false, pos: 65000, dur: 200000, vol: 0.5, link: false }); }"); mv.wait_for_timeout(200)
                off = mv.evaluate("""() => { const o = document.querySelector('.mini-off'), r = o.getBoundingClientRect(), t = document.querySelector('#fullplayer .np-meta b').getBoundingClientRect();
                  document.querySelector('#fullplayer .np-ctrl .np-play').click(); document.querySelector('#fullplayer [data-act="next"]').click();
                  Mini.wheelVol(0.05); document.querySelector('#fullplayer .np-tape-wrap .tape').click(); document.querySelector('.mini-tuck').click();
                  return { shown: getComputedStyle(o).display !== 'none' && r.width > 0, overTitle: r.left <= t.left + 1 && r.bottom >= t.top && r.top <= t.bottom,
                    ctrlOff: getComputedStyle(document.querySelector('#fullplayer .np-ctrl')).pointerEvents === 'none', acts: window.__cmd.map((c) => c.act) }; }""")
                check("F-14.4 미니 창: 끊긴 동안 제목 자리에 알리고 단추·휠을 막음", off["shown"] and off["overTitle"] and off["ctrlOff"] and off["acts"] == ["exit", "tuck"], str(off))
                mv.evaluate("Mini.apply({ playing: false, pos: 65000, dur: 200000, vol: 0.5, link: true })"); mv.wait_for_timeout(100)
                check("F-14.5 미니 창: 다시 연결되면 알림을 거둠", mv.evaluate("getComputedStyle(document.querySelector('.mini-off')).display === 'none' && !document.documentElement.classList.contains('link-off')"), "남아 있음")
                # 폰 앱을 업데이트해 본 창만 새 화면 코드로 바뀌면 미니 창도 한 번 새로 고친다 (예전 코드로 남으면 새 모습이 빠짐). 같은 버전엔 되풀이하지 않는다
                mv.evaluate("window.__stay = 1")
                mv.evaluate("s => { const o = JSON.parse(s); o.ver = '9.9.9'; Mini.apply(o); }", snap); mv.wait_for_timeout(1200)
                first = mv.evaluate("window.__stay !== 1 && Mini.view")
                mv.evaluate("window.__stay = 1")
                mv.evaluate("s => { const o = JSON.parse(s); o.ver = '9.9.9'; Mini.apply(o); }", snap); mv.wait_for_timeout(600)
                again = mv.evaluate("window.__stay === 1")
                mv.evaluate("s => { const o = JSON.parse(s); o.ver = '0.0.0'; Mini.apply(o); }", snap); mv.wait_for_timeout(300)
                same = mv.evaluate("window.__stay === 1 && !!document.querySelector('#fullplayer .np-play')")
                check("F-20.4 미니 창: 본 창의 화면 버전이 바뀌면 한 번 새로 고침", first and again and same, f"새로 고침={first} 되풀이 안 함={again} 같은 버전 그대로={same}")
                if verr:
                    fails.append(f"[미니 창] 스크립트 오류 {verr[:2]}")
                mv.close()
                pg.evaluate("() => { P.eject && P.eject(); }"); pg.wait_for_timeout(200)
                check("F-20 곡이 없으면 미니를 띄우지 않음", pg.evaluate("P.current ? true : !Mini.can()"), "곡이 없는데 띄움")
            # F-14.4 쓰던 중 끊김: 재생 중이면 멈추고 화면 전체를 덮개로 막는다 / F-14.5 다시 닿으면 거두고 끊긴 자리부터 잇는다
            link = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms));
              const seen = [], box = document.querySelector('#toast');
              const mo = new MutationObserver(() => seen.push(box.textContent)); mo.observe(box, { childList: true, characterData: true, subtree: true });
              P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(1500);
              const id = P.currentId, pos = P.local.pos, was = !!P.local._want;
              const status = API.status;
              API.status = () => Promise.reject(new Error('폰에 닿지 않음'));
              let t0 = performance.now();
              while (!document.querySelector('#link-cover') && performance.now() - t0 < 8000) await wait(100);
              const lostMs = Math.round(performance.now() - t0);
              const stopped = !P.local._want && P.local.audio.paused;
              const top = document.elementFromPoint(innerWidth / 2, innerHeight - 40); // 재생바 자리
              const covered = !!(top && top.closest('#link-cover'));
              P.toggle(); Mini.cmd({ act: 'toggle' }); await wait(200);
              const blocked = !P.local._want && P.local.audio.paused;
              const miniOff = JSON.parse(Mini.snapshot()).link === false;
              API.status = status;
              t0 = performance.now();
              while (document.querySelector('#link-cover') && performance.now() - t0 < 8000) await wait(100);
              const backMs = Math.round(performance.now() - t0);
              await wait(800);
              mo.disconnect();
              return { was, lostMs, stopped, covered, blocked, miniOff, backMs, gone: !document.querySelector('#link-cover'),
                resumed: !!P.local._want, same: P.currentId === id, posKept: P.local.pos >= pos - 500, pos, now: P.local.pos,
                back: seen.some((t) => t.includes('폰과 다시 연결됐어요')) };
            }""")
            check("F-14.4 끊기면 5초 안에 멈추고 덮개로 막음 (재생·미니 조작도 막힘)", link["was"] and link["lostMs"] < 5500 and link["stopped"] and link["covered"] and link["blocked"] and link["miniOff"], str(link))
            check("F-14.5 다시 닿으면 5초 안에 덮개를 거두고 끊긴 자리부터 이어 재생", link["gone"] and link["backMs"] < 5000 and link["back"] and link["resumed"] and link["same"] and link["posKept"], str(link))
            # F-24 수면 타이머: 재생 화면 시계 단추 → 시간·분 −/+, 멈추는 방식 → 맞추기 → 남은 시간, 끄기, 시간이 되면 멈춤
            sl = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {}, fp = document.querySelector("#fullplayer");
              P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400); openFull(); await wait(400);
              const btn = () => fp.querySelector(".np-sleep"), more = fp.querySelector('.np-top [data-act="more"]');
              r.place = !!btn() && !!more && btn().getBoundingClientRect().right <= more.getBoundingClientRect().left + 1;
              localStorage.removeItem("mc.sleepMode");
              btn().click(); await wait(200);
              const hm = () => document.querySelector("#sleep-h").textContent + ":" + document.querySelector("#sleep-m").textContent;
              r.start = hm();
              { // PC는 시계 단추 바로 아래에서 열리고(단추가 창 가로 범위 안), 폰은 가운데 창
                const md = document.querySelector("#modal"), bb = btn().getBoundingClientRect(), mb = md.querySelector(".modal-box").getBoundingClientRect(), cx = bb.left + bb.width / 2;
                r.pop = isMobile() ? !md.classList.contains("pop") : md.classList.contains("pop") && mb.top >= bb.bottom && mb.top - bb.bottom < 20 && mb.left <= cx && mb.right >= cx && mb.right <= innerWidth;
              }
              const mPlus = document.querySelector('[data-sl="m"][data-d="5"]');
              for (let k = 0; k < 6; k++) mPlus.click(); // 30분 → 55분 → 1시간 0분 (넘어감)
              r.carry = hm();
              document.querySelector('[data-sl="h"][data-d="-1"]').click(); r.hDown = hm(); document.querySelector('[data-sl="h"][data-d="1"]').click();
              r.hMinDis = document.querySelector('[data-sl="h"][data-d="-1"]').disabled === false;
              r.modeDefault = document.querySelector('[data-mode="time"]').classList.contains("on");
              document.querySelector("[data-sleep-set]").click(); await wait(1300);
              r.sent = window.__sleep && window.__sleep.ms; r.sentMode = window.__sleep && window.__sleep.mode;
              r.on = btn().classList.contains("on");
              r.left = btn().querySelector("[data-sleep-left]").textContent;
              btn().click(); await wait(200);
              r.offBtn = !!document.querySelector("[data-sleep-off]");
              document.querySelector("[data-sleep-off]").click(); await wait(1200);
              r.offSent = window.__sleep && window.__sleep.ms;
              r.offed = !btn().classList.contains("on") && !btn().querySelector("[data-sleep-left]").textContent;
              // 시간이 되면: 끝 10초는 소리를 줄이고, 0이 되면 멈춘 뒤 음량은 원래대로
              P._sleepFrom(9000); await wait(400);
              r.fading = P.local.sleepK < 1 && P.local.sleepK > 0.8;
              P._sleepFrom(300); await wait(800);
              r.stopped = !P.local._want && P.sleepLeft === 0 && P.local.sleepK === 1 && window.__sleep.ms === 0;
              // 「곡 끝까지」 (F-24.5): 시간이 되어도 줄이지 않고 곡 끝을 기다렸다가 다음 곡 없이 멈춤
              P.playList(L.tracks.slice(0, 3).map((t) => t.id), 0); await wait(400);
              btn().click(); await wait(200);
              document.querySelector('[data-mode="song"]').click();
              r.hint = document.querySelector("#sleep-hint").textContent;
              document.querySelector("[data-sleep-set]").click(); await wait(600);
              r.songMode = window.__sleep.mode === "song" && localStorage.getItem("mc.sleepMode") === "song";
              const id0 = P.currentId;
              P._sleepFrom(5000); await wait(300); r.noFade = P.local.sleepK === 1;
              P._sleepFrom(100); await wait(450); // 「곡 끝」은 1초마다 다시 그리기를 기다리지 않고 바로 (CI에서 늦게 바뀌어 실패한 적 있음)
              r.waiting = P.local._want && P.local._stopAtEnd && btn().classList.contains("on") && btn().querySelector("[data-sleep-left]").textContent === "곡 끝";
              P.local.audio.dispatchEvent(new Event("ended")); await wait(500);
              r.songStop = !P.local._want && P.currentId === id0 && P.sleepEnd === 0 && window.__sleep.ms === 0 && !btn().classList.contains("on");
              btn().click(); await wait(200); r.remember = document.querySelector('[data-mode="song"]').classList.contains("on"); closeModal();
              closeFull();
              return r;
            }""")
            check("F-24.1 시계 단추(더 보기 왼쪽)에서 시간·분 −/+로 1시간을 맞추면 강조 색과 남은 시간 (분은 55에서 시간으로 넘어감)", sl["place"] and sl["start"] == "0:30" and sl["carry"] == "1:00" and sl["hDown"] == "0:00" and sl["modeDefault"] and sl["sent"] == 3600000 and sl["sentMode"] == "time" and sl["on"] and sl["left"] in ("1:00:00", "59:59", "59:58"), str(sl))
            check("F-24.1 수면 타이머 창: PC는 시계 단추 바로 아래에서 열림, 폰은 가운데", sl["pop"], str(sl))
            check("F-24.3 「타이머 끄기」로 끄면 원래 모습, 곡은 계속", sl["offBtn"] and sl["offSent"] == 0 and sl["offed"], str(sl))
            check("F-24.2 「시간 맞춰」는 끝 10초 소리를 줄이다 0이 되면 멈추고 타이머를 끔 (음량은 원래대로)", sl["fading"] and sl["stopped"], str(sl))
            check("F-24.5 「곡 끝까지」는 소리를 줄이지 않고 「곡 끝」을 보이다 듣던 곡이 끝나면 다음 곡 없이 멈춤, 방식은 다음에도 골라 둠", "끝까지" in sl["hint"] and sl["songMode"] and sl["noFade"] and sl["waiting"] and sl["songStop"] and sl["remember"], str(sl))
            # F-25 라디오 신청곡
            rq = pg.evaluate("""async () => {
              const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r = {};
              const menuHas = () => { trackMenu(L.tracks[0].id, 10, 10); const h = !!document.querySelector('#menu [data-m="radio-req"]'); closeMenu(); return h; };
              const g = [...new Set(L.tracks.map((t) => t.genre).filter(Boolean))];
              const a = Radio.create("신청 하나", {}, null), b = Radio.create("신청 둘", { genres: [g[0]] }, null);
              location.hash = "#/radio"; await wait(500);
              r.offMenu = !menuHas(); r.offBtns = !document.querySelector('[data-act="radio-req-notice"]');
              const chCtx = () => { const el = document.querySelector(`#view .radio-ch[data-ch="${a}"]`), q = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: q.left + 5, clientY: q.top + 5 })); const m = document.querySelector('#menu [data-m="ch-req"]'); return m; };
              r.offCtx = !chCtx(); closeMenu();
              location.hash = "#/settings"; await wait(400);
              document.querySelector('[data-act="radio-req-on"]').click(); await wait(300);
              r.on = Prefs.get("radioReq") === true;
              location.hash = "#/radio"; await wait(500);
              r.onMenu = menuHas(); r.onBtns = !!document.querySelector('[data-act="radio-req-notice"]') && !document.querySelector('[data-act="radio-req-new"]');
              // 곡 메뉴에서 신청 (F-25.2): 채널 고르기 + 사연
              const s1 = L.tracks[0].id;
              trackMenu(s1, 10, 10); document.querySelector('#menu [data-m="radio-req"]').click(); await wait(300);
              r.noFocus = document.activeElement !== document.querySelector("#req-story"); // 사연 칸은 눌러야 적게 (폰 키보드)
              document.querySelector(`.req-ch[data-ch="${a}"]`).click();
              const ta = document.querySelector("#req-story"); ta.value = "오늘 생일이에요"; ta.dispatchEvent(new Event("input"));
              document.querySelector("#req-send").click(); await wait(400);
              const day = Radio.reqDay(Radio.now());
              r.sent = window.__reqs.some((q) => q.ch === a && q.song === s1 && q.day === day && q.story === "오늘 생일이에요" && q.state === "wait");
              r.toast = document.querySelector("#toast").textContent;
              // 채널 카드 오른쪽 클릭 「신청하기」 → 곡 찾기 → 그 채널이 골라진 신청 창 (F-25.3), 같은 채널은 「오늘 신청함」 (F-25.4)
              const mb = (await (async () => { location.hash = "#/radio"; await wait(400); })(), (() => { const el = document.querySelector(`#view .radio-ch[data-ch="${b}"]`), q = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: q.left + 5, clientY: q.top + 5 })); return document.querySelector('#menu [data-m="ch-req"]'); })());
              mb.click(); await wait(300);
              const q = document.querySelector("#req-q"); q.value = L.tracks[1].title; q.dispatchEvent(new Event("input")); await wait(400);
              document.querySelector(`.req-hit[data-id="${L.tracks[1].id}"]`).click(); await wait(400);
              const to = document.querySelector(".req-to");
              r.pre = !document.querySelector(".req-chs") && !!to && to.textContent.includes("신청 둘") && !document.querySelector("#req-send").disabled && !!document.querySelector("#req-story");
              closeModal();
              // 곡 메뉴에서는 채널을 고르고, 그날 신청한 채널은 「오늘 신청함」 (F-25.4)
              trackMenu(L.tracks[1].id, 10, 10); document.querySelector('#menu [data-m="radio-req"]').click(); await wait(400);
              const ca = document.querySelector(`.req-ch[data-ch="${a}"]`), cb = document.querySelector(`.req-ch[data-ch="${b}"]`);
              r.blocked = ca.disabled && ca.textContent.includes("오늘 신청함") && !cb.disabled;
              closeModal();
              chCtx().click(); await wait(300);
              r.already = document.querySelector("#toast").textContent.includes("오늘 이미 신청했어요") && !document.querySelector("#req-q");
              // 발표 전에는 공지에 보이지 않는다 (F-25.6)
              await Radio.announce();
              r.waiting = window.__reqs.find((x) => x.ch === a).state === "wait" || new Date(Radio.now()).getHours() >= Radio.CUTOFF;
              document.querySelector('[data-act="radio-req-notice"]').click(); await wait(500);
              r.hidden = !document.querySelector(".req-notice .notice-ch");
              closeModal();
              // 발표: 오늘 방송 날로 들어온 신청을 흉내 내어 편성에 넣는다 (F-25.5·8·9·10)
              const today = Radio.dayKey(Radio.now());
              await Radio.ensure(a);
              const t = Radio.now(), air0 = (await API.radio(a, t, t + Radio.DAY)).items;
              const end = Radio.dayStart(today, 1), later = air0.filter((x) => x[0] > t + 10 * 60000 && x[0] < end);
              const keepId = later.length > 3 ? later[3][1] : null; // 오늘 편성에 이미 있는 곡 (F-25.8)
              const other = L.tracks.find((x) => x.genre !== g[0] && !air0.some((y) => y[1] === x.id)); // 「신청 둘」 조건(장르)에 맞지 않는 곡 (F-25.9)
              window.__reqs.length = 0;
              if (keepId) window.__reqs.push({ rid: 101, ch: a, day: today, song: keepId, story: "그대로", at: Date.now(), state: "wait" });
              window.__reqs.push({ rid: 102, ch: b, day: today, song: other.id, story: "", at: Date.now(), state: "wait" });
              await Radio.announce();
              const air1 = (await API.radio(a, t, t + Radio.DAY)).items;
              const R1 = window.__reqs.find((x) => x.rid === 101), R2 = window.__reqs.find((x) => x.rid === 102);
              r.keep = !keepId || (R1.state === "ok" && air1.filter((x) => x[1] === keepId && x[0] > t + 5 * 60000 && x[0] < end).length === 1 && air1.some((x) => x[0] === R1.start && x[1] === keepId && x[3] === "그대로"));
              r.fail = R2.state === "fail" && R2.reason === "채널 성격과 맞지 않는 곡이에요" && !("start" in R2);
              // 신청곡 앞 쉼에서 읽을 안내 (곡 소개를 꺼 둔 채널이어도)
              if (keepId) { const k = air1.findIndex((x) => x[0] === R1.start); const c = Radio.cues(air1, k - 1, Radio.info); r.say = c.intro[0] || ""; }
              // 공지 한 장 (F-25.5)
              document.querySelector('[data-act="radio-req-notice"]').click(); await wait(600);
              const nb = document.querySelector(".req-notice");
              r.notice = !!nb && nb.textContent.includes("신청곡 편성 안내") && nb.textContent.includes("라디오 편성팀") && nb.textContent.includes("편성되지 못한 곡") && nb.textContent.includes("채널 성격과 맞지 않는 곡이에요") && (!keepId || nb.textContent.includes("신청 하나"));
              closeModal();
              Prefs.set({ radioCh: null, radioReq: null }); location.hash = "#/"; await wait(200);
              return r;
            }""")
            check("F-25.1 신청곡은 기본 꺼짐, 설정에서 켜면 곡 메뉴·채널 카드 메뉴·「신청곡 편성」이 보임 (라디오 탭 「신청하기」 단추는 없음)", rq["offMenu"] and rq["offBtns"] and rq["offCtx"] and rq["on"] and rq["onMenu"] and rq["onBtns"], str(rq))
            check("F-25.2 곡 메뉴에서 채널·사연을 골라 신청 (사연 칸은 저절로 선택되지 않음)", rq["noFocus"] and rq["sent"] and "23시에 편성을 알려 드려요" in rq["toast"], str(rq))
            check("F-25.3 F-25.4 채널 카드 오른쪽 클릭 「신청하기」로 곡을 찾으면 채널 고르기 없이 그 채널로(사연만), 곡 메뉴에선 그날 신청한 채널을 고를 수 없음", rq["blocked"] and rq["pre"] and rq["already"], str(rq))
            check("F-25.6 발표 전 신청은 공지에 보이지 않음", rq["waiting"] and rq["hidden"], str(rq))
            check("F-25.8 이미 편성에 있던 곡은 그 자리에 한 번만", rq["keep"], str(rq))
            check("F-25.9 채널 성격과 맞지 않는 곡은 편성 불가와 사유", rq["fail"], str(rq))
            check("F-25.10 신청곡 앞에 「청취자 분께서 신청하신 곡입니다.」와 사연 안내", rq.get("say", "청취자 분께서 신청하신 곡입니다.|그대로").startswith("청취자 분께서 신청하신 곡입니다.|그대로"), str(rq))
            check("F-25.5 「신청곡 편성」은 날짜별 공지 한 장 (편성팀·채널별·편성 불가 사유)", rq["notice"], str(rq))
            pg.evaluate("location.hash = '#/settings'"); pg.wait_for_timeout(400)
            check("설정: 버전", "v0.0.0" in pg.inner_text("#ver-card"), pg.inner_text("#ver-card"))
            if not mobile:  # F-14.6 사이드바 접기: 아이콘만 남는 띠, 누르면 그대로 가고, 다음에 켜도 접혀 있음
                pg.evaluate("location.hash = '#/'"); pg.wait_for_timeout(300)
                side = """() => { const s = document.querySelector('#sidebar').getBoundingClientRect(), m = document.querySelector('#main').getBoundingClientRect();
                  const vis = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
                  const nav = document.querySelector('.side-nav a[data-nav="albums"]'), tape = document.querySelector('#side-playlists .side-pl');
                  return { w: Math.round(s.width), main: Math.round(m.width), icon: vis(nav.querySelector('.ic')), text: vis(nav.querySelector('span')),
                    title: nav.title, pic: vis(tape && tape.querySelector('.tape, .tbox')), name: vis(tape && tape.querySelector('b')),
                    fits: !tape || tape.getBoundingClientRect().right <= s.right + 1 }; }"""
                before = pg.evaluate(side)
                pg.click("#sidebar .side-fold"); pg.wait_for_timeout(400)
                folded = pg.evaluate(side)
                pg.click('.side-nav a[data-nav="albums"]'); pg.wait_for_timeout(300)
                went = pg.evaluate("location.hash")
                pg.reload(); pg.wait_for_selector("#view .page", timeout=15000); pg.wait_for_timeout(400)
                kept = pg.evaluate(side)
                pg.click("#sidebar .side-fold"); pg.wait_for_timeout(400)
                opened = pg.evaluate(side)
                check("F-14.6 사이드바 접기: 아이콘·그림만 남는 좁은 띠, 본문이 넓어짐, 누르면 그대로 감, 다시 켜도 접힘, 다시 펴짐",
                      before["w"] > 200 and before["text"] and folded["w"] < 90 and folded["main"] > before["main"] + 150 and folded["icon"] and not folded["text"] and folded["title"] == "앨범"
                      and folded["pic"] and not folded["name"] and folded["fits"] and went == "#/albums" and kept["w"] < 90 and opened["w"] == before["w"] and opened["text"],
                      f"전={before} 접음={folded} 이동={went} 다시 켬={kept} 폄={opened}")
            pg.close()
        native_radio(browser, base, fails)
        landscape_radio(browser, base, fails)
        browser.close()
    srv.shutdown()

    if fails:
        print("\n화면 시험 실패:")
        for f in fails:
            print("  ✗", f)
        sys.exit(1)
    print("\n화면 시험 통과")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
