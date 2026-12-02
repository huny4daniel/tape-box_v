"""테이프 박스 (PC)

같은 Wi-Fi에 있는 폰 앱을 찾아 그 화면을 창 하나로 띄운다.
- 지난번에 붙었던 주소를 먼저 확인하고, 없으면 PC가 붙어 있는 네트워크를 훑어 8644 포트(https)를 연 폰을 찾는다.
- 훑어서 못 찾는 네트워크(다른 대역, 넓은 회사망 등)를 위해 연결 화면에서 폰 주소를 직접 넣을 수도 있다.
- 폰과는 https로만 주고받는다. 처음 붙은 폰의 인증서 지문을 기억해 두고, 지문이 다른 기기에는 붙지 않는다 (phonelink.py).
- 창(WebView2)의 쿠키를 저장해 두므로 PIN은 처음 한 번만 넣으면 된다. PIN 입력 화면은 폰이 내려주는 화면이 그대로 띄운다.
- 폰 화면의 「설정 · 연결」에서 싱크 가사 생성기(lyricsync.py)를 설치하고 돌릴 수 있게 js_api를 연다.
"""
import asyncio
import base64
import ipaddress
import json
import os
import re
import socket
import sys
import threading
import time


def _unblock_bundle():
    """배포 zip을 탐색기로 풀면 모든 파일에 '인터넷에서 받음' 표시(Zone.Identifier)가 붙는다.
    .NET Framework는 그런 DLL(pythonnet의 Python.Runtime.dll 등)을 거부해 창이 뜨지 못하므로,
    webview를 불러오기 전에 실행 폴더 안 파일의 표시를 지운다."""
    if os.name != "nt" or not getattr(sys, "frozen", False):
        return
    for dirpath, _, files in os.walk(os.path.dirname(sys.executable)):
        for name in files:
            try:
                os.remove(os.path.join(dirpath, name) + ":Zone.Identifier")
            except OSError:
                pass


_unblock_bundle()

import psutil  # noqa: E402
import webview  # noqa: E402

import phonelink  # noqa: E402
from app_version import VERSION  # noqa: E402

from lyricsync import LyricSync

# --debug: 폰의 디버그 앱(포트 8643)에 붙는다. 원래 앱과 짝 맺은 쿠키·지난 주소를 섞지 않게 따로 둔다
DEBUG = "--debug" in sys.argv[1:]
APP_TITLE = "테이프 박스 (디버그)" if DEBUG else "테이프 박스"
PORT = 8645 if DEBUG else 8644        # 폰의 PC 접속용 https 포트 (WebServer.TLS_PORT)
RELAY_PORT = 8663 if DEBUG else 8662  # 창이 붙는 이 PC 안의 중계 서버 (늘 같은 주소라야 쿠키가 유지된다)
HOST_KEY = "host_debug" if DEBUG else "host"
FP_KEY = "cert_debug" if DEBUG else "cert"  # 처음 붙은 폰의 인증서 지문
DATA_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "tape-player")
CONFIG = os.path.join(DATA_DIR, "config.json")
PENDING = os.path.join(DATA_DIR, "pending_playlists_debug.json" if DEBUG else "pending_playlists.json")  # 폰에 아직 못 보낸 재생목록 파일
PENDING_MAX = 2 * 1024 * 1024  # 재생목록 파일 하나의 상한 (폰 서버가 받는 요청 크기 안에 들게)

CONNECT_TIMEOUT = 0.6   # 포트 하나 두드려 보는 시간
REFIND_GAP = 1          # 쓰던 중 끊긴 폰을 다시 찾는 사이 쉬는 시간 (F-14.5: 폰이 돌아오면 몇 초 안에 이어 쓴다)
CONCURRENCY = 384       # 한꺼번에 두드리는 수
MAX_HOSTS = 8192        # 네트워크가 아주 넓을 때 훑는 상한
VIRTUAL_IF = ("vethernet", "vmware", "virtualbox", "hyper-v", "wsl", "docker")  # 폰이 있을 리 없는 가상 어댑터


# ───── 설정 ─────
def load_config():
    try:
        with open(CONFIG, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_config(cfg):
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(CONFIG, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False)


# ───── 폰 알아보기 ─────
def check(host):
    """host가 폰 앱이면 ("ready" | "off", 인증서 지문), 아니면 (None, None). "off"는 「PC에서 접속」이 꺼진 상태"""
    return phonelink.check(host, PORT)


def parse_addr(text):
    """연결 화면에 넣은 주소 → (host, 오류). 「192.168.0.5」도, 폰 설정 화면의 「https://192.168.0.5:8644」도 받는다"""
    s = (text or "").strip()
    s = re.sub(r"^[a-z][a-z0-9+.-]*://", "", s, flags=re.I).split("/", 1)[0]
    if not s:
        return None, "폰 주소를 넣어 주세요"
    host, port = s, ""
    if s.count(":") == 1:
        host, port = s.split(":")
    if port and port != str(PORT):
        return None, f"PC 연결 포트는 {PORT}이에요. 폰 설정 · 연결에 나온 주소를 그대로 넣어 주세요"
    host = host.strip("[]")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?", host):
            return None, "주소 형식이 맞지 않아요 (예: 192.168.0.5)"
    return host, None


def candidate_hosts():
    """PC가 붙어 있는 사설 네트워크의 주소들. PC 자신의 주소와 가까운 순서로"""
    own, items = set(), []
    stats = psutil.net_if_stats()
    for name, addrs in psutil.net_if_addrs().items():
        st = stats.get(name)
        if (st is not None and not st.isup) or any(k in name.lower() for k in VIRTUAL_IF):
            continue
        for a in addrs:
            if a.family != socket.AF_INET or not a.netmask:
                continue
            ip = ipaddress.IPv4Address(a.address)
            if not ip.is_private or ip.is_loopback or ip.is_link_local:
                continue
            own.add(ip)
            net = ipaddress.IPv4Network(f"{a.address}/{a.netmask}", strict=False)
            if net.prefixlen < 20:  # 너무 넓은 네트워크는 PC 주변만
                net = ipaddress.IPv4Network(f"{a.address}/22", strict=False)
            for h in net.hosts():
                items.append((abs(int(h) - int(ip)), h))
    items.sort(key=lambda x: x[0])
    seen, out = set(), []
    for _, h in items:
        if h in own or h in seen:
            continue
        seen.add(h)
        out.append(str(h))
        if len(out) >= MAX_HOSTS:
            break
    return out


async def _scan(hosts, want=None, stop=None):
    """폰을 찾는다. want(기억해 둔 지문)가 있으면 그 폰을 먼저, 끝까지 없으면 지문이 다른 폰이라도 돌려준다.
    stop(threading.Event)이 켜지면 (주소를 직접 넣었다) 그 자리에서 그만두고 (None, None, None)"""
    sem = asyncio.Semaphore(CONCURRENCY)
    loop = asyncio.get_running_loop()

    async def probe(h):
        async with sem:
            try:
                _, w = await asyncio.wait_for(asyncio.open_connection(h, PORT), CONNECT_TIMEOUT)
                w.close()
            except Exception:
                return None
            state, fp = await loop.run_in_executor(None, check, h)
            return (h, state, fp) if state else None

    async def watch():
        while not stop.is_set():
            await asyncio.sleep(0.2)

    tasks = [asyncio.create_task(probe(h)) for h in hosts]
    watcher = asyncio.create_task(watch()) if stop else None
    pending = set(tasks)
    other = None
    try:
        while pending:
            done, _ = await asyncio.wait(pending | ({watcher} if watcher else set()),
                                         return_when=asyncio.FIRST_COMPLETED)
            if watcher in done:
                return None, None, None
            for t in done:
                pending.discard(t)
                r = t.result()
                if r and (not want or r[2] == want):
                    return r
                other = other or r
        return other or (None, None, None)
    finally:
        for t in tasks + ([watcher] if watcher else []):
            t.cancel()


def refind(fp, saved, check_fn=check, scan_fn=None):
    """쓰던 중 끊긴 폰(인증서 fp)을 다시 찾는다: 지난 주소 먼저, 없으면 훑기. 같은 인증서의 폰만 → 주소 | None"""
    if saved:
        state, f = check_fn(saved)
        if state == "ready" and f == fp:
            return saved
    host, state, f = (scan_fn or scan)(fp)
    return host if state == "ready" and f == fp else None


def scan(want=None, stop=None):
    hosts = candidate_hosts()
    if not hosts:
        return None, None, None
    return asyncio.run(_scan(hosts, want, stop))


# ───── 창 ─────
STATUS_HTML = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0d0c0b;color:#f4efe8;font-family:"Pretendard","Malgun Gothic",system-ui,sans-serif}
body{display:flex;align-items:center;justify-content:center;text-align:center}
.box{max-width:420px;padding:24px}
h1{font-size:22px;margin:0 0 18px;letter-spacing:-.02em}
.reel{width:44px;height:44px;margin:0 auto 22px;border-radius:50%;border:3px solid #2c2824;border-top-color:#e8b25a;animation:spin 1.1s linear infinite}
.reel.stop{animation:none;border-top-color:#2c2824}
p{margin:0;color:#b3aba1;line-height:1.6;font-size:14px}
small{display:block;margin-top:10px;color:#7d756c;font-size:12px}
.manual{margin-top:28px;padding-top:18px;border-top:1px solid #2c2824}
.manual summary{cursor:pointer;color:#b3aba1;font-size:13px;list-style:none}
.manual summary::-webkit-details-marker{display:none}
.manual summary:hover{color:#f4efe8}
.manual form{display:flex;gap:8px;margin-top:12px}
.manual input{flex:1;min-width:0;padding:10px 12px;border:1px solid #3a352f;border-radius:8px;background:#171513;color:#f4efe8;font:inherit;font-size:14px;outline:none}
.manual input:focus{border-color:#e8b25a}
.manual form button{margin-top:0}
.manual small.err{color:#e88a6a}
button{margin-top:20px;padding:10px 18px;border:0;border-radius:8px;background:#e8b25a;color:#1a1206;font:inherit;font-weight:700;cursor:pointer}
@keyframes spin{to{transform:rotate(360deg)}}
</style></head><body><div class="box"><div class="reel" id="reel"></div><h1>테이프 박스</h1>
<p id="msg">폰을 찾고 있어요…</p><small id="sub"></small><button id="act" hidden onclick="this.hidden=true;pywebview.api.trust_phone()"></button>
<details class="manual" id="manual"><summary>폰 주소를 직접 넣기</summary>
<form onsubmit="manualConnect(event)"><input id="addr" placeholder="예: 192.168.0.5" autocomplete="off" spellcheck="false"><button>연결</button></form>
<small id="addrMsg">폰 앱의 라이브러리 → 설정 · 연결에 나온 「주소」를 넣어 주세요</small></details></div>
<script>
var ADDR_HINT=document.getElementById('addrMsg').textContent;
function addrMsg(t,err){var m=document.getElementById('addrMsg');m.textContent=t||ADDR_HINT;m.className=err?'err':'';}
function manualConnect(e){e.preventDefault();var v=document.getElementById('addr').value;
pywebview.api.connect_manual(v).then(function(r){addrMsg(r.ok?'':r.error,!r.ok);});}
function openManual(){document.getElementById('manual').open=true;}
function manualFailed(addr,err){openManual();document.getElementById('addr').value=addr;addrMsg(err,true);}
function setStatus(msg, sub, busy, act){document.getElementById('msg').textContent=msg;document.getElementById('sub').textContent=sub||'';document.getElementById('reel').className='reel'+(busy?'':' stop');var b=document.getElementById('act');b.textContent=act||'';b.hidden=!act;}
</script></body></html>"""


class Finder:
    def __init__(self, window, relay, on_page=None):
        self.window = window
        self.relay = relay
        self.on_page = on_page  # 폰 화면을 띄울 때 (미니 창도 같은 화면을 열어 둔다)
        self.trust = threading.Event()  # 인증서가 바뀐 폰을 믿겠다고 눌렀다
        self.wake = threading.Event()   # 주소를 직접 넣었다 → 훑기·기다리기를 멈추고 그 주소부터
        self.manual = None

    def connect_manual(self, host):
        self.manual = host
        self.wake.set()

    def _take_manual(self):
        self.wake.clear()  # 먼저 끈다: 그사이 또 넣으면 wake가 다시 켜져 다음 바퀴에 읽힌다
        host, self.manual = self.manual, None
        return host

    def _js(self, code):
        try:
            self.window.evaluate_js(code)
        except Exception:
            pass

    def _wait_either(self, ev, timeout):
        """ev가 켜지거나 주소를 직접 넣을 때까지 기다린다"""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if ev.wait(0.2) or self.wake.is_set():
                return

    def status(self, msg, sub="", busy=True, act=""):
        try:
            self.window.evaluate_js(f"setStatus({json.dumps(msg)}, {json.dumps(sub)}, {json.dumps(busy)}, {json.dumps(act)})")
        except Exception:
            pass

    def run(self):
        cfg = load_config()
        while True:
            host, state, fp = None, None, None
            pinned = cfg.get(FP_KEY)
            saved = cfg.get(HOST_KEY)
            manual = self._take_manual()
            if manual:
                self.status("입력한 주소로 연결하고 있어요…", manual)
                state, fp = check(manual)
                if not state:
                    self._js(f"manualFailed({json.dumps(manual)}, "
                             f"{json.dumps(manual + '에서 폰 앱이 응답하지 않아요. 주소와 Wi-Fi, 폰 앱의 「PC에서 접속」을 확인해 주세요')})")
                    self.status("입력한 주소에서 폰을 찾지 못했어요", "다른 주소를 넣어 보세요 · 잠시 뒤 자동으로 다시 찾아요", busy=False)
                    self.wake.wait(5)
                    continue
                host = manual
            elif saved:
                self.status("폰에 연결하고 있어요…", saved)
                state, fp = check(saved)
                if state and (not pinned or fp == pinned):
                    host = saved
            if not host:
                self.status("같은 Wi-Fi에서 폰을 찾고 있어요…", "처음에는 몇 초 걸릴 수 있어요")
                host, state, fp = scan(pinned, self.wake)
                if self.wake.is_set():
                    continue

            if state and pinned and fp != pinned:
                # 지난번 폰과 인증서가 다르다: 폰 앱을 새로 깔았거나, 같은 네트워크의 다른 기기가 폰인 척하는 것
                self.trust.clear()
                self.status("폰의 보안 인증서가 바뀌었어요",
                            f"폰 앱을 다시 설치했다면 폰의 설정 · 연결에 나온 인증서가 {phonelink.short_fp(fp)} 인지 확인하고 눌러 주세요. "
                            "아니라면 누르지 마세요 (공용 Wi-Fi라면 다른 기기가 폰인 척하는 것일 수 있어요)",
                            busy=False, act="이 폰을 믿기")
                self._wait_either(self.trust, 20)
                if self.trust.is_set():
                    cfg[FP_KEY] = fp
                    save_config(cfg)
                continue

            if state == "off":
                self.status("폰 앱에서 「PC에서 접속」을 켜 주세요",
                            "라이브러리 → 설정 · 연결 · 켜지면 자동으로 연결돼요", busy=False)
                while state == "off":
                    if self.wake.wait(2):
                        break
                    state, fp2 = check(host)
                    if state and fp2 != fp:
                        state = None  # 그새 다른 기기로 바뀌었다 → 처음부터
                        break
                if self.wake.is_set():
                    continue

            if state == "ready":
                cfg[HOST_KEY] = host
                cfg[FP_KEY] = fp  # 처음 붙은 폰이면 지금 기억한다
                save_config(cfg)
                self.relay.set_target(host, PORT, fp)
                self.window.load_url(self.relay.url)
                if self.on_page:
                    self.on_page(self.relay.url)
                return self._keep(cfg)

            if state is None and host:
                continue
            self.status("폰을 찾지 못했어요",
                        "폰과 PC가 같은 Wi-Fi에 있는지, 폰 앱이 켜져 있는지 확인해 주세요 · 다시 찾는 중 · "
                        "아래에 폰 주소를 직접 넣을 수도 있어요", busy=False)
            self._js("openManual()")
            self.wake.wait(3)


    def _keep(self, cfg):
        """화면을 띄운 뒤: 폰에 닿지 않으면 같은 폰을 뒤에서 다시 찾아 중계만 옮긴다 (F-14.4).
        창은 그대로 두므로 PIN을 다시 넣지 않고, 화면은 끊김을 알렸다가 닿으면 이어서 재생한다"""
        while True:
            self.relay.lost.wait()
            host = refind(cfg[FP_KEY], cfg.get(HOST_KEY))
            if not host:
                time.sleep(REFIND_GAP)  # 폰이 아직 Wi-Fi에 없다 (화면이 1초마다 묻는 연결 확인이 실패하는 동안 계속 찾는다)
                continue
            if host != cfg.get(HOST_KEY):
                cfg[HOST_KEY] = host
                save_config(cfg)
            self.relay.set_target(host, PORT, cfg[FP_KEY])


# ───── 미니 재생바 (F-20, ADR-0008) ─────
MINI_SIZE = (400, 164)  # 가로 막대. 96dpi 기준 (화면 배율만큼 키운다)
MINI_MARGIN = 16        # 작업 영역 오른쪽 아래에서 띄우는 거리
SNAP_DIST = 28          # 가장자리에서 이만큼 안으로 오면 달라붙는다 (F-20.6)
HANDLE_SIZE = (26, 84)  # 접어 둘 때 가장자리의 손잡이: 두께, 길이 (F-20.7)


def mini_fit(need, base=MINI_SIZE[1]):
    """내용 높이(need, CSS px)가 미니 창(base)보다 크면 → (창을 키우는 배수, 내용을 줄이는 배수).
    한쪽만 바꾸면 창이 너무 커지거나 글자가 너무 작아지므로 넘친 만큼을 반씩 나눈다 (창 √r배, 내용 1/√r배)"""
    if not isinstance(need, (int, float)) or need <= base:
        return 1.0, 1.0
    r = min(need / base, 2.0)  # 잘못 잰 값으로 창이 화면을 덮지 않게
    g = r ** 0.5
    return g, g / r


def mini_pos(work, size, margin):
    """작업 영역(x, y, 폭, 높이)의 오른쪽 아래 자리"""
    x, y, w, h = work
    return x + w - size[0] - margin, y + h - size[1] - margin


def clamp_pos(pos, work, size):
    """창이 작업 영역 밖으로 나가지 않게 (F-20.2)"""
    x, y, w, h = work
    return (min(max(pos[0], x), x + w - size[0]), min(max(pos[1], y), y + h - size[1]))


def snap_pos(pos, size, work, margin=MINI_MARGIN, dist=SNAP_DIST):
    """가장자리 가까이 오면 가장자리에서 margin만큼 떨어진 자리에 붙인다. 구석이면 두 변 모두 (F-20.6)"""
    x, y = clamp_pos(pos, work, size)
    wx, wy, ww, wh = work
    left, right = wx + margin, wx + ww - margin - size[0]
    top, bottom = wy + margin, wy + wh - margin - size[1]
    if abs(x - left) <= dist:
        x = left
    elif abs(x - right) <= dist:
        x = right
    if abs(y - top) <= dist:
        y = top
    elif abs(y - bottom) <= dist:
        y = bottom
    return x, y


def nearest_edge(rect, work):
    """창(x, y, 폭, 높이)에서 가까운 왼쪽·오른쪽 가장자리 (F-20.7: 위아래에는 접지 않는다)"""
    x, y, w, h = rect
    wx, wy, ww, wh = work
    return "left" if x - wx < wx + ww - (x + w) else "right"


def handle_rect(edge, rect, work, size):
    """손잡이 자리: 그 가장자리에 붙이고, 미니가 있던 높이(또는 가로 위치)에 맞춘다 (F-20.7)"""
    x, y, w, h = rect
    wx, wy, ww, wh = work
    thick, long = size
    hy = min(max(y + h // 2 - long // 2, wy), wy + wh - long)
    return (wx if edge == "left" else wx + ww - thick, hy, thick, long)


def _round_corners(hwnd, size, small=False):
    """창 모서리를 둥글게. Windows 11은 DWM에 맡기고, 안 되면(Windows 10) 창 모양을 둥근 사각형으로 자른다"""
    import ctypes
    pref = ctypes.c_int(3 if small else 2)  # DWMWCP_ROUNDSMALL / DWMWCP_ROUND
    r = ctypes.windll.dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), 33, ctypes.byref(pref), 4)  # DWMWA_WINDOW_CORNER_PREFERENCE
    # Windows 11은 둥근 창에 1px 밝은 테두리를 그린다 → 그리지 않게 (DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE)
    none = ctypes.c_uint(0xFFFFFFFE)
    ctypes.windll.dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), 34, ctypes.byref(none), 4)
    if r != 0:
        rad = 10 if small else 16
        rgn = ctypes.windll.gdi32.CreateRoundRectRgn(0, 0, size[0] + 1, size[1] + 1, rad, rad)
        ctypes.windll.user32.SetWindowRgn(ctypes.c_void_p(hwnd), rgn, True)


def _tool_window(hwnd):
    """작업 표시줄에 올리지 않는다 (본 창이 이미 있다). 창을 띄우기 전에 창 속성만 바꾼다.
    WinForms의 ShowInTaskbar는 창 핸들을 새로 만들어, 그 안의 WebView2 화면이 떨어져 나가 아무것도 그려지지 않는다"""
    import ctypes
    u = ctypes.windll.user32
    u.GetWindowLongW.restype = ctypes.c_long
    ex = u.GetWindowLongW(ctypes.c_void_p(hwnd), -20)  # GWL_EXSTYLE
    u.SetWindowLongW(ctypes.c_void_p(hwnd), -20, (ex | 0x80) & ~0x40000)  # WS_EX_TOOLWINDOW 켜고 WS_EX_APPWINDOW 끄기


def _work_area():
    """작업 표시줄을 뺀 주 화면 (실제 픽셀). Windows가 아니면 첫 화면 전체"""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            r = wintypes.RECT()
            if ctypes.windll.user32.SystemParametersInfoW(0x30, 0, ctypes.byref(r), 0):  # SPI_GETWORKAREA
                return r.left, r.top, r.right - r.left, r.bottom - r.top
        except Exception as e:
            print("작업 영역을 읽지 못함:", e, file=sys.stderr)
    s = webview.screens[0]
    return 0, 0, s.width, s.height


def _form_scale(form):
    """창이 있는 화면의 배율 (96dpi = 1). WinForms의 DeviceDpi는 화면 배율이 125%·150%여도 96으로 남는 경우가 있어
    pywebview가 창 크기를 정할 때 쓰는 GetDpiForWindow를 먼저 쓴다"""
    try:
        import ctypes
        dpi = ctypes.windll.user32.GetDpiForWindow(ctypes.c_void_p(int(form.Handle.ToInt64())))
        if dpi:
            return dpi / 96.0
    except Exception as e:
        print("화면 배율을 읽지 못함:", e, file=sys.stderr)
    return form.DeviceDpi / 96.0


class _WinForm:
    """작은 창(미니·손잡이)의 크기·자리를 Windows 창 객체(WinForms)로 실제 픽셀 단위로 다룬다.
    pywebview는 테두리 없는 창을 테두리 몫만큼 작게 만들고, move·x·y의 단위가 화면 배율에 따라 섞여 작업 영역(실제 픽셀)에 맞추기 어렵다"""

    def __init__(self, form):
        from System import Func, Type
        from System.Drawing import Point, Rectangle, Size
        from System.Windows.Forms import Screen
        self.form, self.Func, self.Type = form, Func, Type
        self.Point, self.Rectangle, self.Size, self.Screen = Point, Rectangle, Size, Screen
        self._styled = False

    def _ui(self, f):
        out = []
        self.form.Invoke(self.Func[self.Type](lambda: out.append(f())))
        return out[0] if out else None

    def k(self):
        return self._ui(lambda: _form_scale(self.form))

    def rect(self):
        b = self._ui(lambda: self.form.Bounds)
        return b.X, b.Y, b.Width, b.Height

    def set_rect(self, x, y, w, h):
        def f():
            self.form.MinimumSize = self.Size(0, 0)
            self.form.Bounds = self.Rectangle(int(x), int(y), int(w), int(h))
        self._ui(f)

    def _area(self, a):
        return a.X, a.Y, a.Width, a.Height

    def work_at(self, x, y):
        return self._area(self._ui(lambda: self.Screen.FromPoint(self.Point(int(x), int(y))).WorkingArea))

    def primary_work(self):
        return self._area(self._ui(lambda: self.Screen.PrimaryScreen.WorkingArea))

    def style(self, size, small=False):
        """처음 한 번 (창을 띄우기 전): 작업 표시줄에서 빼고 모서리를 둥글게"""
        if self._styled:
            return
        self._styled = True
        try:
            hwnd = self._ui(lambda: int(self.form.Handle.ToInt64()))
            _tool_window(hwnd)
            _round_corners(hwnd, size, small)
        except Exception as e:
            print("미니 창 꾸미기 실패:", e, file=sys.stderr)


class _Generic:
    """WinForms가 없을 때 (시험의 가짜 창 등): pywebview 기능만으로"""

    def __init__(self, window, work_area, size):
        self.w, self.work_area, self.size = window, work_area, size

    def k(self):
        return 1.0

    def rect(self):
        return self.w.x, self.w.y, self.size[0], self.size[1]

    def set_rect(self, x, y, w, h):
        self.size = (w, h)
        self.w.resize(w, h)
        self.w.move(x, y)

    def work_at(self, x, y):
        return self.work_area()

    def primary_work(self):
        return self.work_area()

    def style(self, size, small=False):
        pass


class _WebHandle:
    """손잡이를 pywebview 창(HANDLE_HTML)으로 — WinForms가 없을 때와 시험에서. 반투명은 하지 않는다"""

    def __init__(self, window, shape):
        self.w, self.shape = window, shape

    def place(self, rect, edge):
        self.shape.style(rect[2:], small=True)
        self.shape.set_rect(*rect)
        try:
            self.w.evaluate_js(f"setEdge({json.dumps(edge)})")
        except Exception as e:
            print("손잡이 화살표:", e, file=sys.stderr)

    def show(self):
        self.w.show()

    def hide(self):
        self.w.hide()

    def destroy(self):
        self.w.destroy()


class _NativeHandle:
    """접어 둘 때 가장자리의 손잡이 (F-20.7)를 WinForms 창으로 직접 그린다.
    WebView2는 반투명(layered) 창에서 그려지지 않으므로 웹 화면 없이 반투명한 바탕에 화살표만 그린다"""

    OPACITY, HOVER = 0.78, 0.95

    def __init__(self, owner, on_click):
        from System import Func, Type
        from System.Drawing import Color, Pen, Point, Rectangle, Size
        from System.Drawing.Drawing2D import LineCap, SmoothingMode
        from System.Windows.Forms import Cursors, Form, FormBorderStyle, FormStartPosition
        self.owner, self.Func, self.Type = owner, Func, Type
        self.Rectangle, self.Size, self.Point = Rectangle, Size, Point
        self.edge = "right"
        self._rect = None

        def make():
            f = Form()
            f.FormBorderStyle = getattr(FormBorderStyle, "None")
            f.ShowInTaskbar = False  # 웹 화면이 없어 핸들이 새로 만들어져도 괜찮다
            f.TopMost = True
            f.StartPosition = FormStartPosition.Manual
            f.BackColor = Color.FromArgb(58, 53, 47)  # 어두운 바탕 위에서도 보이게 조금 밝은 회갈색
            f.Opacity = self.OPACITY
            f.Cursor = Cursors.Hand
            f.Text = APP_TITLE + " 손잡이"

            def paint(sender, e):
                # 화살표는 화면 안쪽(미니가 다시 나올 쪽)을 가리킨다
                g, w, h = e.Graphics, f.ClientSize.Width, f.ClientSize.Height
                g.SmoothingMode = SmoothingMode.AntiAlias
                k = _form_scale(f)
                pen = Pen(Color.FromArgb(244, 239, 232), 3.2 * k)
                pen.StartCap = pen.EndCap = LineCap.Round
                cx, cy, a = w / 2, h / 2, 5 * k
                pts = {"right": [(cx + a / 2, cy - a), (cx - a / 2, cy), (cx + a / 2, cy + a)],
                       "left": [(cx - a / 2, cy - a), (cx + a / 2, cy), (cx - a / 2, cy + a)]}[self.edge]
                for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
                    g.DrawLine(pen, float(x1), float(y1), float(x2), float(y2))
                pen.Dispose()

            def click(sender, e):
                threading.Thread(target=on_click, daemon=True).start()  # 창 스레드를 붙잡지 않게

            def enter(sender, e):
                f.Opacity = self.HOVER

            def leave(sender, e):
                f.Opacity = self.OPACITY
            f.Paint += paint
            f.Click += click
            f.MouseEnter += enter
            f.MouseLeave += leave
            f.Handle  # 창 핸들을 지금 만들어 둔다 (이후 이 창으로 Invoke하려면 핸들이 있어야 한다)
            return f
        self.form = self._ui(make)

    def _ui(self, f):
        # 만든 뒤에는 손잡이 자신의 창으로 (본 창이 먼저 닫혀도 닫을 수 있게)
        out = []
        (getattr(self, "form", None) or self.owner).Invoke(self.Func[self.Type](lambda: out.append(f())))
        return out[0] if out else None

    def place(self, rect, edge):
        self.edge, self._rect = edge, rect

        def f():
            fm = self.form
            fm.MinimumSize = self.Size(0, 0)
            fm.Invalidate()
            return int(fm.Handle.ToInt64())
        hwnd = self._ui(f)
        # WinForms는 창 폭을 Windows의 최소 폭(약 136px)보다 작게 두지 않는다 → 크기·자리는 Windows 함수로 직접
        import ctypes
        ctypes.windll.user32.SetWindowPos(ctypes.c_void_p(hwnd), None, int(rect[0]), int(rect[1]), int(rect[2]), int(rect[3]), 0x0010 | 0x0004)  # NOACTIVATE | NOZORDER
        try:
            _round_corners(hwnd, rect[2:], small=True)
        except Exception as e:
            print("손잡이 모서리:", e, file=sys.stderr)

    def show(self):
        def f():
            self.form.Show()
            self.form.TopMost = True
        self._ui(f)
        if self._rect:  # 처음 보일 때 WinForms가 크기를 다시 맞추므로 한 번 더
            self.place(self._rect, self.edge)

    def hide(self):
        self._ui(lambda: self.form.Hide())

    def destroy(self):
        if self.form.IsDisposed or not self.form.IsHandleCreated:
            return
        try:
            self.form.BeginInvoke(self.Func[self.Type](lambda: self.form.Close()))
        except Exception:
            pass  # 프로그램이 끝나는 중이라 창 스레드가 이미 없다 → 손잡이 창도 함께 사라진다


class Mini:
    """본 창(main)·미니 창(view)·손잡이 창(handle) 중 하나만 보이게 한다 (F-20).
    본 창을 내리면 (지금 곡이 있을 때) 미니를 오른쪽 아래에 띄우고, 카세트를 누르거나 본 창을 다시 열면 숨긴다.
    미니를 접으면 가장 가까운 가장자리에 손잡이만 남는다. 재생기는 본 창에만 있으므로
    미니가 보이는 동안 본 창의 모습·상태를 미니로, 미니에서 누른 것을 본 창으로 넘긴다"""

    def __init__(self, main, view, handle=None, work_area=None, make_handle=None):
        self.main, self.view, self.handle = main, view, handle
        self._make_handle = make_handle  # Windows: 손잡이를 처음 접을 때 WinForms 창으로 만든다
        self._h = None
        self.shown = False    # 본 창이 내려가 있고 미니(또는 손잡이)가 나와 있다
        self.tucked = False   # 미니를 접어 손잡이만 보인다
        self._lock = threading.RLock()
        self._work_area = work_area or _work_area
        self._shapes = {}
        self._raw = None      # 끄는 동안 달라붙기 전의 자리 (붙었다가도 계속 끌면 떨어지게)
        self._side = None     # 미니 접기 단추가 가리키는 쪽 (접으면 숨을 가장자리)
        self._k = None        # 미니 화면의 배율 (띄울 때 잰다)

    def _shape(self, w, size):
        # 창 객체(window.native)는 창이 뜬 뒤에 생기므로 처음 쓸 때 고른다
        if id(w) not in self._shapes:
            shape = None
            native = getattr(w, "native", None) if os.name == "nt" else None
            if native is not None and hasattr(native, "ShowInTaskbar"):
                try:
                    shape = _WinForm(native)
                except Exception as e:
                    print("WinForms를 쓰지 못해 pywebview 기능만 쓴다:", e, file=sys.stderr)
            self._shapes[id(w)] = shape or _Generic(w, self._work_area, size)
        return self._shapes[id(w)]

    @property
    def vshape(self):
        return self._shape(self.view, MINI_SIZE)

    def _handle(self):
        if self._h is None:
            if self.handle is not None:
                self._h = _WebHandle(self.handle, self._shape(self.handle, HANDLE_SIZE))
            elif self._make_handle:
                try:
                    self._h = self._make_handle(self.untuck)
                except Exception as e:
                    print("손잡이를 만들지 못함:", e, file=sys.stderr)
        return self._h

    def load(self, url):
        """본 창이 폰 화면을 띄울 때 미니 창도 같은 화면을 미니 모드로 열어 둔다 (쿠키를 함께 써 PIN이 필요 없다)"""
        self.view.load_url(url + ("&" if "?" in url else "?") + "mini=1")

    def _scale(self, s):
        """미니 화면이 실제로 그려지는 배율 (CSS 1px = 화면 몇 px). 창 크기·끄는 거리를 이 값으로 맞춘다.
        Windows 배율을 읽는 값이 화면과 어긋나면 창보다 화면이 커져 위아래가 잘리므로 화면 쪽 값을 먼저 쓴다"""
        r = self._js(self.view, "window.devicePixelRatio")
        if isinstance(r, (int, float)) and 0.5 <= r <= 5:
            return float(r)
        return s.k()

    def _js(self, w, code):
        try:
            return w.evaluate_js(code)
        except Exception as e:  # 연결 화면(폰 찾는 중)이나 아직 읽는 중에는 Mini가 없다
            print("미니 재생바:", code[:40], e, file=sys.stderr)
            return None

    def on_minimized(self):
        with self._lock:
            if self.shown or not self._js(self.main, "Mini.can()"):
                return  # 곡이 없으면 보통 창처럼 내려 둔다
            snap = self._js(self.main, "Mini.snapshot()")
            if not snap or self._js(self.view, f"Mini.apply({snap}), true") is not True:
                return  # 미니 창이 아직 준비되지 않았다
            s = self.vshape
            k = self._k = self._scale(s)
            g, z = mini_fit(self._js(self.view, "Mini.need()"))  # 내용이 넘치면 창은 조금 키우고 내용은 조금 줄인다
            self._js(self.view, f"Mini.fit({z})")
            size = (int(MINI_SIZE[0] * g * k), int(MINI_SIZE[1] * g * k))
            s.style(size)
            s.set_rect(*mini_pos(s.primary_work(), size, int(MINI_MARGIN * k)), *size)  # 늘 오른쪽 아래에서 시작
            self.view.show()
            self.shown, self.tucked = True, False
            self._side = None
            self._tell_side()
            self._js(self.main, "Mini.host(true)")

    def on_restored(self):
        """본 창이 다시 보인다 (작업 표시줄에서 열었거나 카세트를 눌렀다) → 미니·손잡이는 숨긴다"""
        with self._lock:
            if not self.shown:
                return
            self.shown = self.tucked = False
            self._js(self.main, "Mini.host(false)")
            self.view.hide()
            if self._h:
                self._h.hide()

    def exit(self):
        self.on_restored()
        self.main.restore()

    def _tell_side(self):
        """접기 단추의 화살표가 접으면 숨을 쪽(가까운 왼쪽·오른쪽 가장자리)을 가리키게 한다 (F-20.7)"""
        s = self.vshape
        r = s.rect()
        side = nearest_edge(r, s.work_at(r[0] + r[2] // 2, r[1] + r[3] // 2))
        if side != self._side:
            self._side = side
            self._js(self.view, f"Mini.setSide({json.dumps(side)})")

    def tuck(self):
        """미니를 접고 가장 가까운 가장자리에 손잡이만 남긴다 (F-20.7)"""
        with self._lock:
            h = self._handle() if self.shown and not self.tucked else None
            if not h:
                return
            vs = self.vshape
            r = vs.rect()
            work = vs.work_at(r[0] + r[2] // 2, r[1] + r[3] // 2)
            k = self._k or vs.k()
            edge = nearest_edge(r, work)
            h.place(handle_rect(edge, r, work, (int(HANDLE_SIZE[0] * k), int(HANDLE_SIZE[1] * k))), edge)
            h.show()
            self.view.hide()
            self.tucked = True

    def untuck(self):
        """손잡이를 눌렀다 → 미니를 접기 전 자리에 다시 (F-20.8)"""
        with self._lock:
            if not self.tucked:
                return
            self.tucked = False
            self._h.hide()
            self.view.show()
            self._js(self.main, "Mini.host(true)")  # 접힌 동안 못 받은 모습·상태를 다시 받는다

    def hide(self):
        """X: 미니 재생바만 닫는다 (F-20.9). 본 창은 내려간 채로 두고 소리도 그대로, 작업 표시줄에서 다시 연다"""
        with self._lock:
            if not self.shown:
                return
            self.shown = self.tucked = False
            self._js(self.main, "Mini.host(false)")
            self.view.hide()
            if self._h:
                self._h.hide()

    def push(self, payload):
        """본 창의 바뀐 모습·상태 (JSON 글자) → 미니"""
        if self.shown and not self.tucked:
            self._js(self.view, f"Mini.apply({payload})")

    def cmd(self, c):
        """미니에서 누른 것 → 본 창"""
        act = c.get("act")
        if act == "exit":
            return self.exit()
        if act == "tuck":
            return self.tuck()
        if act in ("close", "quit"):  # quit: 예전 화면이 보내는 이름
            return self.hide()
        if act == "link":  # 가수 이름 등: 본 창으로 돌아가 그 화면 (F-20.5)
            self.exit()
        self._js(self.main, f"Mini.cmd({json.dumps(c, ensure_ascii=False)})")

    def move(self, dx, dy, first=False):
        """끌기 (F-20.2). 가장자리 가까이 오면 달라붙는다 (F-20.6)"""
        if not self.shown or self.tucked:
            return
        s = self.vshape
        k = self._k or s.k()  # 끄는 동안 매번 화면에 묻지 않게 띄울 때 잰 값
        x, y, w, h = s.rect()
        if first or self._raw is None:
            self._raw = [x, y]
        self._raw[0] += dx * k
        self._raw[1] += dy * k
        work = s.work_at(self._raw[0] + w / 2, self._raw[1] + h / 2)  # 미니가 있는 모니터 기준
        self._raw = list(clamp_pos((int(self._raw[0]), int(self._raw[1])), work, (w, h)))
        nx, ny = snap_pos(tuple(self._raw), (w, h), work, int(MINI_MARGIN * k), int(SNAP_DIST * k))
        if (nx, ny) != (x, y):
            s.set_rect(nx, ny, w, h)
            self._tell_side()

    def close(self):
        for w in (self.view, self._h or self.handle):
            if w is None:
                continue
            try:
                w.destroy()
            except Exception as e:
                print("미니 창 닫기:", e, file=sys.stderr)


HANDLE_HTML = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:#1b1916;color:#f4efe8;cursor:pointer;user-select:none}
body{display:flex;align-items:center;justify-content:center}
body:hover{background:#2c2824}
svg{width:18px;height:18px}
</style></head><body title="미니 재생바 펴기" onclick="pywebview.api.mini_untuck()">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path id="a" d="M15 5l-7 7 7 7"/></svg>
<script>
// 화살표는 화면 안쪽(미니가 다시 나올 쪽)을 가리킨다
function setEdge(e){document.getElementById('a').setAttribute('d',{right:'M15 5l-7 7 7 7',left:'M9 5l7 7-7 7'}[e]);}
</script></body></html>"""


class Api:
    """폰 화면(설정 · 연결)이 window.pywebview.api로 부르는 PC 쪽 기능. 재생목록 추가하기와 싱크 가사 생성기"""

    def __init__(self):
        self._window = None
        self._finder = None
        self._mini = None
        self._ls = LyricSync(load_config, save_config)

    def mini_cmd(self, payload):
        """미니 창에서 누른 것 (F-20.3·20.4·20.5). JS에서 부르므로 다른 스레드에서 처리한다 (JS 호출 안에서 다시 JS를 부르지 않게)"""
        if self._mini:
            c = json.loads(payload) if isinstance(payload, str) else payload
            threading.Thread(target=self._mini.cmd, args=(c,), daemon=True).start()

    def mini_push(self, payload):
        """본 창의 바뀐 재생 상태 → 미니 창"""
        if self._mini:
            threading.Thread(target=self._mini.push, args=(payload,), daemon=True).start()

    def mini_move(self, dx, dy, first=False):
        """미니 재생바를 끌었다 (F-20.2·20.6). dx·dy는 화면(CSS) 픽셀, first는 끌기를 막 시작했을 때"""
        if self._mini:
            self._mini.move(float(dx), float(dy), bool(first))

    def mini_untuck(self):
        """가장자리의 손잡이를 눌렀다 (F-20.8)"""
        if self._mini:
            threading.Thread(target=self._mini.untuck, daemon=True).start()

    def app_version(self):
        """PC 프로그램 버전 (설정 화면). 소스로 돌리면 None"""
        return VERSION

    def connect_manual(self, text):
        """연결 화면에서 넣은 폰 주소로 붙어 본다 (결과는 연결 화면에 나온다)"""
        host, err = parse_addr(text)
        if err:
            return {"ok": False, "error": err}
        if not self._finder:
            return {"ok": False, "error": "아직 준비 중이에요. 잠시 뒤 다시 눌러 주세요"}
        self._finder.connect_manual(host)
        return {"ok": True}

    def trust_phone(self):
        """인증서가 바뀐 폰을 믿는다 (연결 화면의 버튼)"""
        if self._finder:
            self._finder.trust.set()

    # ── 재생목록 추가하기: 고른 파일을 PENDING에 들고 있다가, 폰 화면이 하나씩 받아 폰에 보내고 끝난 것만 지운다 ──
    def _pending(self):
        try:
            with open(PENDING, encoding="utf-8") as f:
                items = json.load(f)
            return items if isinstance(items, list) else []
        except Exception:
            return []

    def _save_pending(self, items):
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = PENDING + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False)
        os.replace(tmp, PENDING)

    def pl_pick(self):
        """파일 탐색기에서 재생목록 파일을 여러 개 고른다 → 보낼 목록에 더한다"""
        kind = getattr(getattr(webview, "FileDialog", None), "OPEN", None) or webview.OPEN_DIALOG
        r = self._window.create_file_dialog(kind, allow_multiple=True,
                                            file_types=("재생목록 (*.m3u;*.m3u8)", "모든 파일 (*.*)"))
        if not r:
            return {"ok": False, "cancel": True}
        paths = [r] if isinstance(r, str) else list(r)
        items = self._pending()
        errors = []
        for p in paths:
            try:
                if os.path.getsize(p) > PENDING_MAX:
                    errors.append(f"{os.path.basename(p)}: 파일이 너무 커요")
                    continue
                with open(p, "rb") as f:
                    data = base64.b64encode(f.read()).decode("ascii")
            except OSError as e:
                errors.append(f"{os.path.basename(p)}: {e.strerror or e}")
                continue
            key = os.path.normcase(p)
            items = [x for x in items if os.path.normcase(x.get("src", "")) != key]  # 같은 파일을 또 고르면 새 내용으로
            items.append({"src": p, "name": os.path.basename(p), "data": data})
        self._save_pending(items)
        return {"ok": True, "added": len(paths) - len(errors), "errors": errors, "pending": len(items)}

    def pl_pending(self):
        """보낼 차례인 파일들 (내용 포함)"""
        return self._pending()

    def pl_done(self, srcs):
        """폰이 받은(또는 받을 수 없는) 파일을 목록에서 뺀다"""
        drop = {os.path.normcase(s) for s in (srcs or [])}
        items = [x for x in self._pending() if os.path.normcase(x.get("src", "")) not in drop]
        self._save_pending(items)
        return {"ok": True, "pending": len(items)}

    def ls_state(self):
        return self._ls.state()

    def _pick_folder(self):
        kind = getattr(getattr(webview, "FileDialog", None), "FOLDER", None) or webview.FOLDER_DIALOG
        r = self._window.create_file_dialog(kind)
        if not r:
            return None
        return r[0] if isinstance(r, (list, tuple)) else r

    def ls_pick_dir(self):
        p = self._pick_folder()
        return self._ls.set_parent(p) if p else {"ok": False, "cancel": True}

    def ls_pick_music(self):
        p = self._pick_folder()
        return self._ls.set_music_dir(p) if p else {"ok": False, "cancel": True}

    def ls_set_source(self, source):
        return self._ls.set_source(source)

    def ls_send(self, server, token):
        return self._ls.start_send(server, token)

    def ls_reset(self, server, token):
        return self._ls.reset(server, token)

    def ls_install(self):
        return self._ls.install()

    def ls_remove(self):
        return self._ls.remove()

    def ls_start(self, server, token):
        return self._ls.start(server, token)

    def ls_review(self, server, token, ids, action):
        return self._ls.review(server, token, ids, action)

    def ls_sync(self, server, token):
        return self._ls.sync_rejected(server, token)

    def ls_results(self, kind):
        return self._ls.results(kind)

    def ls_stop(self):
        return self._ls.stop()


def icon_path():
    """창·작업 표시줄 아이콘 (exe로 묶으면 _MEIPASS/assets, 소스로 돌리면 pc/assets)"""
    base = getattr(sys, "_MEIPASS", None) or os.path.dirname(os.path.abspath(__file__))
    p = os.path.join(base, "assets", "tape-box.ico")
    return p if os.path.isfile(p) else None


_single = None  # 한 번만 실행 표시(뮤텍스). 프로그램이 끝날 때까지 쥐고 있어야 다른 실행이 알아챈다


def claim_single(name=None):
    """이 프로그램(원래·디버그 따로)이 이미 켜져 있지 않으면 표시를 쥐고 True. 이미 켜져 있으면 False.
    두 번 켜면 폰 연결·미니 재생바가 두 벌이 되어 소리가 겹치고 서로 소리를 맡으려 다툰다. Windows가 아니면 늘 True"""
    global _single
    if os.name != "nt":
        return True
    import ctypes
    k = ctypes.windll.kernel32
    k.CreateMutexW.restype = ctypes.c_void_p
    h = k.CreateMutexW(None, False, name or (r"Local\TapeBox.PC" +(".Debug" if DEBUG else "")))
    if not h:
        return True  # 표시를 못 만들면 막지 않는다 (켜지지 않는 것보다 낫다)
    if k.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
        k.CloseHandle(ctypes.c_void_p(h))
        return False
    _single = h
    return True


def focus_existing():
    """이미 켜져 있는 본 창을 앞으로 (내려 둔 창이면 펼친다)"""
    if os.name != "nt":
        return
    import ctypes
    u = ctypes.windll.user32
    u.FindWindowW.restype = ctypes.c_void_p
    hwnd = u.FindWindowW(None, APP_TITLE)
    if not hwnd:
        return
    if u.IsIconic(ctypes.c_void_p(hwnd)):
        u.ShowWindow(ctypes.c_void_p(hwnd), 9)  # SW_RESTORE
    u.SetForegroundWindow(ctypes.c_void_p(hwnd))


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    if not claim_single():  # 이미 켜져 있으면 그 창을 앞으로 가져오고 끝낸다
        focus_existing()
        return
    if os.name == "nt":
        # 작업 표시줄이 python(w).exe 아이콘으로 묶지 않고 이 프로그램 아이콘을 쓰게 따로 이름을 붙인다
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("TapeBox.PC" + (".Debug" if DEBUG else ""))
        except Exception:
            pass
    api = Api()
    window = webview.create_window(APP_TITLE, html=STATUS_HTML, width=1280, height=820,
                                   min_size=(720, 520), background_color="#0d0c0b", js_api=api)
    api._window = window
    # 미니 재생바 (F-20): 따로 된 테두리 없는 작은 창. 처음엔 숨겨 두고 본 창을 내릴 때 띄운다
    view = webview.create_window(APP_TITLE + " 미니", html="<!doctype html><body style='background:#0d0c0b'>", width=MINI_SIZE[0], height=MINI_SIZE[1],
                                 frameless=True, on_top=True, resizable=False, hidden=True, background_color="#0d0c0b", js_api=api)
    if os.name == "nt":  # 손잡이는 반투명하게 WinForms 창으로 직접 그린다 (처음 접을 때 만든다)
        mini = Mini(window, view, make_handle=lambda on_click: _NativeHandle(window.native, on_click))
    else:
        handle = webview.create_window(APP_TITLE + " 손잡이", html=HANDLE_HTML, width=HANDLE_SIZE[0], height=HANDLE_SIZE[1],
                                       frameless=True, on_top=True, resizable=False, hidden=True, background_color="#1b1916", js_api=api)
        mini = Mini(window, view, handle)
    window.events.minimized += mini.on_minimized
    window.events.restored += mini.on_restored
    window.events.maximized += mini.on_restored  # 최대화한 채 내렸던 창을 작업 표시줄에서 열면 restored가 아니라 maximized만 온다
    window.events.closed += mini.close  # 숨긴 미니 창이 남아 프로그램이 끝나지 않는 일이 없게
    api._mini = mini
    relay = phonelink.Relay(RELAY_PORT)
    finder = Finder(window, relay, on_page=mini.load)
    api._finder = finder
    # 쿠키(짝 맺은 기록)를 남기려면 private_mode를 꺼야 한다
    webview.start(lambda: threading.Thread(target=finder.run, daemon=True).start(),
                  private_mode=False, storage_path=os.path.join(DATA_DIR, "webview-debug" if DEBUG else "webview"),
                  icon=icon_path())


if __name__ == "__main__":
    main()
