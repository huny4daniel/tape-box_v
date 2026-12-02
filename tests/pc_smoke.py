"""PC 프로그램 시작 시험: 창 띄우기(pywebview)만 가짜로 바꿔 main()을 끝까지 돌린다.
창을 실제로 열 수 없는 CI에서도, 시작하자마자 죽는 오류(정의되지 않은 이름 등)를 잡는다.

    python tests/pc_smoke.py
"""
import importlib
import importlib.util
import os
import sys
import types

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "pc"))

calls = []


class FakeEvent:
    def __init__(self): self.handlers = []
    def __iadd__(self, f): self.handlers.append(f); return self
    def fire(self): [f() for f in self.handlers]


class FakeWindow:
    """pywebview 창 대신. 미니 재생바(F-20) 시험을 위해 보이기·자리·JS 호출을 기록한다"""
    def __init__(self, *a, **k):
        self.x, self.y = 100, 80
        self.visible = not k.get("hidden", False)
        self.events = types.SimpleNamespace(minimized=FakeEvent(), restored=FakeEvent(), maximized=FakeEvent(), closed=FakeEvent())
        self.has_track = True
        self.dpr = None  # 화면 배율 (devicePixelRatio). None이면 모르는 것으로
        self.need = None  # 미니 내용 높이 (Mini.need, CSS px)
        self.size = None
        self.js = []
        self.url = None
    def load_url(self, url): calls.append(("load_url", url)); self.url = url
    def evaluate_js(self, code, *a, **k):
        self.js.append(code)
        if code == "window.devicePixelRatio":
            return self.dpr
        if code == "Mini.need()":
            return self.need
        if code.startswith("Mini.can"):
            return self.has_track
        if code.startswith("Mini.snapshot"):
            return '{"key": "t1", "html": "<div></div>"}'
        if code.startswith("Mini.apply") and code.endswith(", true"):
            return True
        return None
    def show(self): self.visible = True
    def hide(self): self.visible = False
    def restore(self): self.visible = True; self.js.append("restore")
    def move(self, x, y): self.x, self.y = x, y
    def resize(self, w, h): self.size = (w, h)
    def destroy(self): self.js.append("destroy"); self.visible = False


wv = types.ModuleType("webview")
wv.create_window = lambda *a, **k: (calls.append(("create_window", a[0] if a else k.get("title"))), FakeWindow(**k))[1]
wv.start = lambda *a, **k: calls.append(("start", sorted(k)))
sys.modules["webview"] = wv
if importlib.util.find_spec("psutil") is None:  # 네트워크 주소를 읽는 데만 쓴다. 없으면 빈 값으로
    ps = types.ModuleType("psutil")
    ps.net_if_addrs = lambda: {}
    ps.net_if_stats = lambda: {}
    sys.modules["psutil"] = ps


def run(args):
    sys.argv = ["tape_player.py"] + args
    sys.modules.pop("tape_player", None)
    calls.clear()
    tp = importlib.import_module("tape_player")
    real_claim = tp.claim_single
    tp.claim_single = lambda name=None: True  # 이 PC에 진짜 프로그램이 켜져 있어도 시험은 돈다 (중복 실행은 check_single에서)
    tp.main()
    tp.claim_single = real_claim
    names = [c[0] for c in calls]
    assert "create_window" in names and "start" in names, f"창을 만들지 않았음: {calls}"
    print(f"  ok  {' '.join(args) or '(기본)'} → 창 제목 「{calls[0][1]}」")
    return tp


def check_parse_addr(tp):
    """연결 화면에 직접 넣는 폰 주소 해석"""
    port = tp.PORT
    for text, want in [("192.168.0.5", "192.168.0.5"), (f" https://192.168.0.5:{port}/ ", "192.168.0.5"),
                       (f"192.168.0.5:{port}", "192.168.0.5"), ("phone.local", "phone.local"),
                       ("192.168.0.5:1", None), ("", None), ("a b", None)]:
        host, err = tp.parse_addr(text)
        assert host == want and (err is None) == (want is not None), f"{text!r} → {host!r}, {err!r}"
    print("  ok  폰 주소 직접 넣기 해석")


def check_mini(tp):
    """F-20 미니 재생바: 본 창과 미니 창 중 하나만 보이게, 오른쪽 아래에 띄우기, 끌기, 되돌리기"""
    work = (0, 0, 1920, 1040)  # 작업 표시줄을 뺀 화면
    assert tp.mini_pos(work, (400, 164), 16) == (1920 - 400 - 16, 1040 - 164 - 16)
    assert tp.clamp_pos((-50, 2000), work, (400, 164)) == (0, 1040 - 164)  # F-20.2 화면 밖으로 나가지 않음
    main, view = FakeWindow(), FakeWindow(hidden=True)
    m = tp.Mini(main, view, work_area=lambda: work)
    main.events.minimized += m.on_minimized
    main.events.restored += m.on_restored
    m.load("http://127.0.0.1:8662/")
    assert view.url == "http://127.0.0.1:8662/?mini=1", view.url
    main.visible = False
    main.has_track = False
    main.events.minimized.fire()
    assert not view.visible, "곡이 없는데 미니를 띄움"
    main.has_track = True
    main.events.minimized.fire()  # F-20.1
    assert view.visible and not main.visible and m.shown, "내렸는데 미니가 안 뜸"
    assert (view.x, view.y) == tp.mini_pos(work, tp.MINI_SIZE, tp.MINI_MARGIN) and "Mini.host(true)" in main.js
    assert 'Mini.setSide("right")' in view.js  # F-20.7 오른쪽 아래에서 시작 → 접기 화살표는 >
    m.push('{"playing": true}')
    assert view.js[-1] == 'Mini.apply({"playing": true})'
    m.cmd({"act": "next"})  # F-20.4 미니에서 누른 것은 본 창으로
    assert main.js[-1] == 'Mini.cmd({"act": "next"})' and view.visible
    m.move(-5000, 0, True)  # F-20.2 화면 끝까지 끌면 (F-20.6 자석으로 가장자리에서 16px)
    assert (view.x, view.y) == (tp.MINI_MARGIN, tp.mini_pos(work, tp.MINI_SIZE, tp.MINI_MARGIN)[1]), (view.x, view.y)
    m.cmd({"act": "exit"})  # F-20.3 카세트 → 본 창, 미니는 숨김
    assert main.visible and not view.visible and not m.shown and "Mini.host(false)" in main.js
    main.events.minimized.fire()
    main.visible = True
    main.events.restored.fire()  # 작업 표시줄에서 본 창을 열어도 미니는 숨김 (둘이 함께 보이지 않게)
    assert not view.visible and not m.shown
    main.events.maximized += m.on_restored
    main.events.minimized.fire()
    main.visible = True
    main.events.maximized.fire()  # F-20.10 최대화했던 본 창을 작업 표시줄에서 열 때도 미니는 숨김
    assert not view.visible and not m.shown
    main.events.minimized.fire()
    m.cmd({"act": "link", "href": "#/artist/A"})  # F-20.5 본 창으로 돌아가 그 화면
    assert main.visible and not view.visible and main.js[-1] == 'Mini.cmd({"act": "link", "href": "#/artist/A"})'
    print("  ok  F-20.1~F-20.5 미니 재생바 창 전환")

    # F-20.6 가장자리에 달라붙기: 28px 안이면 가장자리에서 16px, 구석이면 두 변 모두. 더 멀면 그대로
    size = tp.MINI_SIZE
    right, bottom = 1920 - 16 - size[0], 1040 - 16 - size[1]
    assert tp.snap_pos((right - 20, 500), size, work) == (right, 500)
    assert tp.snap_pos((30, bottom + 10), size, work) == (16, bottom)
    assert tp.snap_pos((right - 60, 500), size, work) == (right - 60, 500)
    main, view, handle = FakeWindow(), FakeWindow(hidden=True), FakeWindow(hidden=True)
    m = tp.Mini(main, view, handle, work_area=lambda: work)
    main.events.minimized += m.on_minimized
    main.events.restored += m.on_restored
    main.events.minimized.fire()
    m.move(-300, -300, True)
    m.move(0, -300)
    sx, sy = view.x, view.y
    m.move(-50, 0, True)  # 왼쪽으로 조금 → 오른쪽 가장자리에 붙어 있던 미니가 떨어진다
    assert (view.x, view.y) == (sx - 50, sy), ((sx, sy), (view.x, view.y))
    m.move(-2000, 0)  # 왼쪽 끝 가까이 → 왼쪽 가장자리에서 16px
    assert view.x == 16, view.x

    # F-20.7 접어 두기: 가장 가까운 가장자리(왼쪽)에 손잡이, 미니는 숨김
    assert tp.nearest_edge((16, 400, 400, 164), work) == "left"
    assert tp.nearest_edge((300, 16, 400, 164), work) == "left" and tp.nearest_edge((1300, 860, 400, 164), work) == "right"  # 위·아래 가장자리 가까이여도 왼쪽·오른쪽에만
    assert 'Mini.setSide("left")' in view.js, "왼쪽으로 옮겼는데 접기 화살표를 바꾸지 않음"
    assert tp.handle_rect("right", (1500, 860, 400, 164), work, (26, 84)) == (1920 - 26, 860 + 82 - 42, 26, 84)
    m.cmd({"act": "tuck"})
    assert m.tucked and handle.visible and not view.visible and 'setEdge("left")' in handle.js
    assert (handle.x, handle.y) == (0, view.y + size[1] // 2 - tp.HANDLE_SIZE[1] // 2), (handle.x, handle.y)
    m.push('{"playing": false}')
    assert not view.js[-1].startswith('Mini.apply({"playing": false})'), "접힌 미니에 상태를 보냄"
    # F-20.8 다시 펴기: 손잡이는 숨고 미니가 접기 전 자리에, 접힌 동안의 상태를 다시 받는다
    vx, vy = view.x, view.y
    m.untuck()
    assert not m.tucked and not handle.visible and view.visible and (view.x, view.y) == (vx, vy) and main.js[-1] == "Mini.host(true)"
    m.cmd({"act": "tuck"})
    main.visible = True
    main.events.restored.fire()  # 본 창을 다시 열면 손잡이도 숨김
    assert not handle.visible and not view.visible and not m.shown and not m.tucked
    # F-20.9 X: 미니 재생바만 닫는다 (본 창은 내려간 채, 프로그램은 그대로)
    main.events.closed += m.close
    main.visible = False
    main.events.minimized.fire()
    m.cmd({"act": "close"})
    assert not view.visible and not m.shown and "destroy" not in main.js and not main.visible and "Mini.host(false)" in main.js
    main.events.minimized.fire(); m.cmd({"act": "tuck"}); m.cmd({"act": "close"})
    assert not handle.visible and not view.visible and not m.shown and not m.tucked  # 접힌 손잡이도 같이
    main.events.closed.fire()  # 본 창을 닫으면 미니·손잡이도 닫힌다
    assert "destroy" in view.js and "destroy" in handle.js
    print("  ok  F-20.6~F-20.10 달라붙기·접기·펴기·미니 닫기")

    # F-20.1 화면 배율이 150%인 노트북: 미니 창을 화면이 그려지는 배율만큼 키워 위아래가 잘리지 않게
    main, view, handle = FakeWindow(), FakeWindow(hidden=True), FakeWindow(hidden=True)
    view.dpr = 1.5
    m = tp.Mini(main, view, handle, work_area=lambda: work)
    main.events.minimized += m.on_minimized
    main.events.minimized.fire()
    want = (int(tp.MINI_SIZE[0] * 1.5), int(tp.MINI_SIZE[1] * 1.5))
    assert view.size == want, (view.size, want)
    assert (view.x, view.y) == tp.mini_pos(work, want, int(tp.MINI_MARGIN * 1.5)), (view.x, view.y)
    x0 = view.x
    m.move(-100, 0, True)  # 끄는 거리(CSS px)도 같은 배율로 (달라붙는 거리보다 멀리)
    assert view.x == x0 - 150, (x0, view.x)
    print("  ok  F-20.1 화면 배율 150%에서 미니 창 크기")

    # F-20.1 내용이 창보다 크면: 넘친 만큼을 반씩 나눠 창은 키우고 내용은 줄인다 (둘을 곱하면 딱 맞음)
    assert tp.mini_fit(150) == (1.0, 1.0) and tp.mini_fit(None) == (1.0, 1.0)
    g, z = tp.mini_fit(205)
    assert 1 < g < 1.25 and z < 1 and abs(tp.MINI_SIZE[1] * g / z - 205) < 0.01, (g, z)
    assert tp.mini_fit(10000)[0] <= 2 ** 0.5  # 잘못 잰 값으로 창이 너무 커지지 않음
    main, view = FakeWindow(), FakeWindow(hidden=True)
    view.dpr, view.need = 1.25, 205
    m = tp.Mini(main, view, work_area=lambda: work)
    main.events.minimized += m.on_minimized
    main.events.minimized.fire()
    assert view.size == (int(tp.MINI_SIZE[0] * g * 1.25), int(tp.MINI_SIZE[1] * g * 1.25)), view.size
    assert f"Mini.fit({z})" in view.js, view.js
    print("  ok  F-20.1 내용이 넘치면 창은 키우고 내용은 줄임")


def check_refind(tp):
    """F-14.4 쓰던 중 끊김: 같은 인증서의 폰만 다시 찾는다 (지난 주소 먼저, 없으면 훑기)"""
    phones = {"192.168.0.5": ("ready", "fp1"), "192.168.0.9": ("ready", "fp1"), "192.168.0.7": ("ready", "other")}
    chk = lambda h: phones.get(h, (None, None))  # noqa: E731
    def scan_of(found):
        return lambda want, stop=None: (found, *phones.get(found, (None, None))) if found else (None, None, None)
    assert tp.refind("fp1", "192.168.0.5", chk, scan_of(None)) == "192.168.0.5"  # 같은 주소에 돌아옴
    assert tp.refind("fp1", "192.168.0.1", chk, scan_of("192.168.0.9")) == "192.168.0.9"  # 주소가 바뀜
    assert tp.refind("fp1", "192.168.0.1", chk, scan_of("192.168.0.7")) is None  # 다른 인증서는 따라가지 않음
    assert tp.refind("fp1", "192.168.0.1", chk, scan_of(None)) is None  # 아직 없음
    # F-14.5 폰이 돌아오면 몇 초 안에 이어 쓴다: 다시 찾기 사이 쉼과 중계가 새로 붙는 시간이 짧다
    assert tp.REFIND_GAP <= 1 and tp.phonelink.Relay.CONNECT_S <= 2
    print("  ok  F-14.4 끊긴 뒤 같은 폰 다시 찾기")


def check_scan(tp):
    """F-14.1 폰 찾기: 네트워크를 훑어 폰 앱이 답하는 주소를 찾고, 기억한 지문의 폰을 먼저 고른다"""
    import asyncio
    phones = {"192.168.0.7": ("ready", "other"), "192.168.0.9": ("ready", "fp1")}

    class W:
        def close(self):
            pass

    async def fake_open(h, port):
        if h not in phones:
            raise OSError("닫힌 포트")
        return None, W()
    real_open, real_check = asyncio.open_connection, tp.check
    asyncio.open_connection, tp.check = fake_open, lambda h: phones.get(h, (None, None))
    try:
        hosts = [f"192.168.0.{i}" for i in range(2, 20)]
        assert asyncio.run(tp._scan(hosts, "fp1")) == ("192.168.0.9", "ready", "fp1")  # 기억한 폰이 먼저
        assert asyncio.run(tp._scan(hosts, "fp-없음")) in (("192.168.0.7", "ready", "other"), ("192.168.0.9", "ready", "fp1"))  # 없으면 다른 폰이라도 (사람이 확인)
        assert asyncio.run(tp._scan(["192.168.0.3"])) == (None, None, None)
    finally:
        asyncio.open_connection, tp.check = real_open, real_check
    print("  ok  F-14.1 네트워크를 훑어 폰 찾기 (기억한 폰 먼저)")


def check_single(tp):
    """두 번 켜면 두 번째는 창을 만들지 않고 켜져 있는 창을 앞으로 가져온 뒤 끝난다"""
    if os.name == "nt":
        name = r"Local\TapeBox.PC.Test." + str(os.getpid())
        assert tp.claim_single(name) is True
        assert tp.claim_single(name) is False, "같은 표시를 두 번 쥘 수 있음"
    real_claim, real_focus, focused = tp.claim_single, tp.focus_existing, []
    tp.claim_single, tp.focus_existing = (lambda name=None: False), (lambda: focused.append(1))
    calls.clear()
    try:
        tp.main()
    finally:
        tp.claim_single, tp.focus_existing = real_claim, real_focus
    assert not [c for c in calls if c[0] == "create_window"] and focused == [1], calls
    print("  ok  이미 켜져 있으면 창을 또 만들지 않고 켜진 창을 앞으로")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    os.environ.setdefault("APPDATA", os.path.join(ROOT, ".pc_smoke_data"))  # CI(리눅스)에서 설정 폴더 자리
    tp = run([])
    check_parse_addr(tp)
    check_scan(tp)
    check_refind(tp)
    check_mini(tp)
    check_single(tp)
    run(["--debug"])
    print("PC 프로그램 시작 시험 통과")
