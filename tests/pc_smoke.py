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
    """pywebview 창 대신. 미니 재생바(F-20) 시험을 위해 크기·자리·늘 위·JS 호출을 기록한다"""
    def __init__(self):
        self.x, self.y, self.width, self.height, self.on_top = 100, 80, 1280, 820, False
        self.events = types.SimpleNamespace(minimized=FakeEvent())
        self.has_track = True
        self.js = []
    def load_url(self, url): calls.append(("load_url", url))
    def evaluate_js(self, code, *a, **k):
        self.js.append(code)
        return self.has_track if code.startswith("Mini.can") else None
    def restore(self): self.js.append("restore")
    def resize(self, w, h): self.width, self.height = w, h
    def move(self, x, y): self.x, self.y = x, y


wv = types.ModuleType("webview")
wv.create_window = lambda *a, **k: (calls.append(("create_window", a[0] if a else k.get("title"))), FakeWindow())[1]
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
    tp.main()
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
    """F-20 미니 재생바: 창 크기·자리 바꾸기 (WinForms가 없는 가짜 창에서는 pywebview 기능만으로)"""
    work = (0, 0, 1920, 1040)  # 작업 표시줄을 뺀 화면
    assert tp.mini_pos(work, (480, 150), 16) == (1920 - 480 - 16, 1040 - 150 - 16)
    assert tp.clamp_pos((-50, 2000), work, (480, 150)) == (0, 1040 - 150)  # F-20.2 화면 밖으로 나가지 않음
    w = FakeWindow()
    m = tp.Mini(w, work_area=lambda: work)
    w.events.minimized += m.on_minimized
    w.has_track = False
    w.events.minimized.fire()
    assert not m.active and (w.width, w.height) == (1280, 820), "곡이 없는데 미니로 바뀜"
    w.has_track = True
    w.events.minimized.fire()  # F-20.1
    assert m.active and w.on_top and (w.width, w.height) == tp.MINI_SIZE, (w.width, w.height, w.on_top)
    assert (w.x, w.y) == tp.mini_pos(work, tp.MINI_SIZE, tp.MINI_MARGIN) and "restore" in w.js and "Mini.enter()" in w.js
    m.move(-5000, 0)  # F-20.2
    assert (w.x, w.y) == (0, tp.mini_pos(work, tp.MINI_SIZE, tp.MINI_MARGIN)[1]), (w.x, w.y)
    m.exit()  # F-20.3
    assert not m.active and not w.on_top and (w.x, w.y, w.width, w.height) == (100, 80, 1280, 820) and "Mini.leave()" in w.js
    m.move(10, 10)
    assert (w.x, w.y) == (100, 80), "미니가 아닐 때 창이 움직임"
    print("  ok  F-20.1·F-20.2·F-20.3 미니 재생바 창 바꾸기")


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
    print("  ok  F-14.4 끊긴 뒤 같은 폰 다시 찾기")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    os.environ.setdefault("APPDATA", os.path.join(ROOT, ".pc_smoke_data"))  # CI(리눅스)에서 설정 폴더 자리
    tp = run([])
    check_parse_addr(tp)
    check_refind(tp)
    check_mini(tp)
    run(["--debug"])
    print("PC 프로그램 시작 시험 통과")
