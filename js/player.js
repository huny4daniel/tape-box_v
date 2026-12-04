// 재생기. 대기열·셔플은 여기서 관리하고, 실제 소리는 엔진이 낸다.
//  - WebEngine: PC 브라우저 (폰에서 파일을 실시간으로 받아 <audio>로 재생)
//  - NativeEngine: 폰 앱 안 (Media3 재생 서비스, 화면이 꺼져도 다음 곡으로 넘어감)
//  - RemoteEngine: 다른 기기에서 소리가 날 때 그 상태를 비춰 보고, 조작을 그쪽으로 보낸다 (PC·폰 재생 동기화)
(function () {
  "use strict";

  // 폰에 닿는지 짧게 물어 본다 (F-14.4): LINK_WAIT 안에 답이 없으면 닿지 않는 것으로 본다. PIN을 묻는 답도 닿은 것이다
  const LINK_EVERY = 1000, LINK_WAIT = 2000;
  async function linkProbe() {
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    let t = 0;
    try {
      await Promise.race([API.status(ac && ac.signal), new Promise((_, no) => { t = setTimeout(() => { if (ac) ac.abort(); no(new Error("늦음")); }, LINK_WAIT); })]);
      return true;
    } catch (e) { return !!(API.Unauthorized && e instanceof API.Unauthorized); }
    finally { clearTimeout(t); }
  }

  // 한 번 들은 것으로 치는 기준: 30초 또는 곡 길이의 절반 중 짧은 쪽
  const countThreshold = (dur) => Math.min(30000, Math.max(5000, (dur || 0) * 0.5));
  // 조용한 채널(F-23.19)에서 지금 곡 대신 쓰는 빈 곡: 제목·아티스트 칸이 비고, 기록·하트 등은 id가 없어 아무 일도 하지 않는다
  const SILENT = Object.freeze({ id: "", title: "", artist: "", album: "", albumKey: "", duration: 0, _artists: [], silent: true });

  class Emitter {
    constructor() { this._h = {}; }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return () => this.off(ev, fn); }
    off(ev, fn) { this._h[ev] = (this._h[ev] || []).filter((f) => f !== fn); }
    emit(ev, a) { (this._h[ev] || []).forEach((f) => { try { f(a); } catch (e) { console.error(e); } }); }
  }

  // ───── 브라우저 쪽 엔진의 공통 부분 (대기열 진행, 들은 시간 기록) ─────
  class QueueEngine extends Emitter {
    constructor(getTrack) {
      super();
      this.getTrack = getTrack;
      this.queue = []; this.index = -1; this.repeat = "off";
      this.playing = false; this.pos = 0; this.dur = 0;
      this._lis = null;
      this.radio = false; // 라디오 채널을 듣는 중 (F-23): 기록·크로스페이드를 하지 않는다
    }
    get currentId() { return this.queue[this.index]; }
    load(queue, index, pos, autoplay) {
      this._finishListen();
      this._silent = false;
      this.queue = queue.slice(); this.index = index;
      this._open(pos || 0, autoplay !== false);
    }
    sync(queue, index) { this.queue = queue.slice(); this.index = index; }
    jump(i) { if (i < 0 || i >= this.queue.length) return; this._finishListen(); this.index = i; this._open(0, true); }
    next(auto) {
      if (!this.queue.length) return;
      if (auto && this.repeat === "one") { this._finishListen(); this._open(0, true); return; }
      let i = this.index + 1;
      if (i >= this.queue.length) {
        if (this.repeat === "all") i = 0;
        // 테이프를 끝까지 들었다: 멈추고 첫 곡 처음으로 감아 둔다 (다시 재생하면 첫 곡부터)
        else { this._finishListen(); this.pause(); this.index = 0; this._open(0, false); return; }
      }
      this.jump(i);
    }
    prev() {
      if (this.pos > 3000 || this.index <= 0) { this.seek(0); return; }
      this.jump(this.index - 1);
    }
    setRepeat(m) { this.repeat = m; }
    _state() { this.emit("state", { index: this.index, playing: this.playing, pos: this.pos, dur: this.dur }); }
    // 재생 중에 흐른 실제 시간만 센다 (탐색은 들은 시간에 넣지 않음)
    _tickListen() {
      const id = this.currentId; if (!id || this.radio) return; // 라디오로 들은 곡은 기록에 넣지 않는다 (F-23.7)
      const now = performance.now();
      if (!this._lis || this._lis.id !== id) this._lis = { id, ms: 0, counted: false, last: now };
      const L = this._lis;
      if (this.playing) L.ms += Math.min(1500, Math.max(0, now - L.last));
      L.last = now;
      if (!L.counted && L.ms >= countThreshold(this.dur)) {
        L.counted = true;
        API.reportPlay(id, L.ms, true).catch(() => {});
        L.ms = 0;
        this.emit("played", { id });
      }
    }
    _finishListen() {
      const L = this._lis; this._lis = null;
      if (this.radio) return;
      if (L && L.ms > 1500) API.reportPlay(L.id, L.ms, false).catch(() => {});
      if (L) this.emit("listened", { id: L.id, ms: L.ms });
    }
  }

  // 크로스페이드: 설정(폰 DB의 화면 상태)에서 켜면 곡 끝 몇 초를 다음 곡과 겹친다. 꺼져 있으면 0
  const xfadeMs = () => {
    const Pf = typeof window !== "undefined" && window.Prefs; if (!Pf || !Pf.get("xfadeOn", false)) return 0;
    return Math.max(1, Math.min(12, +Pf.get("xfadeSec", 6) || 6)) * 1000;
  };
  // 같은 앨범에서 바로 이어지는 곡(라이브·연결된 트랙)은 겹치지 않는다
  const albumFlow = (a, b) => !!(a && b && a.albumKey && a.albumKey === b.albumKey && (b.disc || 1) === (a.disc || 1) && b.track === (a.track || 0) + 1);

  class WebEngine extends QueueEngine {
    constructor(getTrack) {
      super(getTrack);
      this._vol = 1;
      try { this._vol = parseFloat(localStorage.getItem("mc.vol") || "1"); } catch (e) {}
      if (!(this._vol >= 0 && this._vol <= 1)) this._vol = 1;
      this.sleepK = 1; // 수면 타이머 끝 10초 동안 줄이는 비율 (F-24)
      this.audio = this._make();
      this.audio.volume = this._vol;
      // 라디오 곡 뒤 쉼 동안은 소리를 0으로 (앞뒤 페이드는 하지 않는다, F-23.20). 겹치기(크로스페이드) 중엔 그쪽이 음량을 맡는다
      setInterval(() => { if (!this._tail) { const v = this._vol * this._gain() * this.sleepK; if (Math.abs(this.audio.volume - v) > 0.001) this.audio.volume = v; } }, 100);
      // 폰 화면이 꺼져 와이파이가 잠들면 오류 없이 멈춰 버릴 때가 있다. 재생 중인데 시간이 안 흐르면 다시 잇는다
      this._want = false; this._fails = 0; this._lastT = -1; this._still = 0;
      setInterval(() => {
        const a = this.audio;
        if (!this._want || a.paused || a.ended || !a.src) { this._still = 0; return; }
        if (a.currentTime !== this._lastT) { this._lastT = a.currentTime; this._still = 0; return; }
        if (++this._still >= 8) { this._still = 0; this._recover(); }
      }, 1000);
      this._mediaSession();
    }
    // 지금 곡 pos 지점(없으면 지금 위치)의 라디오 음량 비율. 라디오가 아니면 1
    _gain(pos) {
      if (!this.radio || typeof Radio === "undefined") return 1;
      const a = this.audio, d = isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : this.dur;
      return Radio.fadeGain(pos != null ? pos : a.currentTime * 1000, d);
    }
    // <audio> 하나. 크로스페이드 동안에는 둘이 함께 소리를 내므로, 이벤트는 지금 곡(this.audio)의 것만 받는다
    _make() {
      const a = new Audio();
      a.preload = "auto";
      const on = (ev, f) => a.addEventListener(ev, (e) => { if (a === this.audio) f(e); });
      on("play", () => { this.playing = true; this._lisReset(); this._state(); });
      on("pause", () => { if (this.radio && a.ended) return; /* 라디오는 곡이 끝나도 쉬는 동안 듣는 중 */ this._tickListen(); this.playing = false; this._state(); });
      // 지점을 정해 여는 중(_seekTo)에 브라우저가 먼저 알리는 0초는 위치가 아니다: 0으로 적으면 라디오 어긋남 맞추기가 다시 열고, 또 0 … 으로 되풀이된다 (F-23.9)
      on("seeked", () => { this._seekTo = null; });
      on("timeupdate", () => { if (!a.src || this._seekTo != null) return; /* suspend()로 비울 때 0으로 돌아가는 것은 위치가 아니다 */ this.pos = a.currentTime * 1000; this._tickListen(); this.emit("time", { pos: this.pos, dur: this.dur }); this._maybeXfade(); });
      on("durationchange", () => { if (isFinite(a.duration)) this.dur = a.duration * 1000; this._state(); });
      on("ended", () => {
        this._tickListen();
        if (this._stopAtEnd) { this._stopAtEnd = false; this.pause(); this.emit("sleepdone"); return; } // 수면 타이머 「곡 끝까지」 (F-24.5): 다음 곡·라디오 안내 없이 멈춤
        if (!this.radio) return this.next(true);
        // 정시 알림은 곡이 끝나자마자, 곡 소개는 다음 곡 시작 조금 전에 (F-23.13·14). 다음 곡은 편성 시각 그대로
        const q = this.radioCue ? this.radioCue() : null, t = Radio.now(), says = [];
        if (q && q.now.length) says.push([q.nowAt - t, q.now]);
        if (q && q.intro.length) says.push([q.introAt - t, q.intro]);
        this.radioWait(this.radioGap ? this.radioGap() : Radio.GAP, true, says);
      });
      on("error", () => this._recover());
      on("playing", () => { this._fails = 0; });
      return a;
    }
    // 곡 끝이 가까우면 다음 곡을 새 <audio>로 틀고, 지금 곡은 그대로 두었다가 다음 곡이 소리를 내기 시작하면 서로 엇갈려 줄이고 키운다
    _maybeXfade() {
      const ms = this.radio || this._stopAtEnd ? 0 : xfadeMs(); if (!ms || this._tail || !this.playing || !this._want) return; // 수면 타이머로 곡 끝에 멈출 때는 다음 곡을 겹쳐 틀지 않는다
      const left = this.dur - this.pos;
      if (!(this.dur > ms * 2) || left > ms || left < 400 || this.repeat === "one") return;
      let i = this.index + 1;
      if (i >= this.queue.length) { if (this.repeat !== "all" || this.queue.length < 2) return; i = 0; }
      if (albumFlow(this.getTrack(this.currentId), this.getTrack(this.queue[i]))) return;
      const old = this.audio;
      this._tickListen();
      this._tail = { a: old, from: this._vol };
      this.audio = this._make();
      this.audio.volume = 0;
      this.audio.addEventListener("playing", () => this._fade(Math.min(ms, Math.max(300, (old.duration - old.currentTime) * 1000 || ms))), { once: true });
      this.jump(i);
    }
    _fade(ms) {
      const t = this._tail; if (!t || t.timer) return;
      const start = performance.now();
      t.timer = setInterval(() => {
        const k = Math.min(1, (performance.now() - start) / ms);
        try { t.a.volume = this._vol * Math.cos(k * Math.PI / 2); } catch (e) {}
        try { this.audio.volume = this._vol * Math.sin(k * Math.PI / 2); } catch (e) {}
        if (k >= 1) this._endFade();
      }, 50);
    }
    // 겹치기를 끝낸다 (다 줄였거나, 멈춤·다른 곡으로 넘김): 앞 곡은 멈추고 지금 곡은 원래 음량으로
    _endFade() {
      const t = this._tail; if (!t) return;
      this._tail = null;
      if (t.timer) clearInterval(t.timer);
      try { t.a.pause(); t.a.removeAttribute("src"); t.a.load(); } catch (e) {}
      this.audio.volume = this._vol * this._gain();
    }
    // 끊긴 곡은 건너뛰지 않고 폰이 다시 응답할 때까지 기다렸다가 끊긴 자리부터 잇는다.
    // 폰은 응답하는데 이 곡만 계속 실패하면 그때 다음 곡으로 넘어간다
    async _recover() {
      const id = this.currentId; if (!id || this._recovering) return;
      this._recovering = true;
      const pos = this.pos;
      try {
        for (let tries = 0; this.currentId === id; tries++) {
          let up = false;
          try { await Promise.race([API.status(), new Promise((_, no) => setTimeout(no, 5000))]); up = true; } catch (e) {}
          if (this.currentId !== id) return;
          if (up) {
            // 끊긴 사이 다른 기기(폰)가 소리를 맡았을 수 있다: 그 소식을 먼저 받아 보고, 그래도 재생할 생각일 때만 다시 튼다 (F-15.4).
            // 멈췄으면 여기서 다시 열지 않는다 (나중에 재생을 누르면 play()가 오류를 보고 다시 연다)
            if (this.beforeResume) await this.beforeResume();
            if (this.currentId !== id || !this._want) return;
            if (++this._fails > 3) { this._fails = 0; this.emit("error", { id }); this.next(true); return; }
            this._reopen(pos, true);
            return;
          }
          await new Promise((r) => setTimeout(r, Math.min(10000, 2000 + tries * 1000)));
        }
      } finally { this._recovering = false; }
    }
    _reopen(pos, autoplay) {
      if (this.blocked) return;
      const a = this.audio;
      a.src = API.streamUrl(this.currentId) + "?r=" + Date.now();
      this._seekTo = pos || null;
      if (pos) a.addEventListener("loadedmetadata", () => { a.currentTime = pos / 1000; }, { once: true });
      if (autoplay) a.play().catch(() => {});
    }
    _lisReset() { if (this._lis) this._lis.last = performance.now(); }
    _open(pos, autoplay) {
      const id = this.currentId; const t = id && this.getTrack(id);
      if (!t) return;
      if (this._gapT) { clearTimeout(this._gapT); this._gapT = 0; Radio.hush(); } // 다른 곡을 열면 쉼(과 안내)은 끝
      this._clearSays(); this._hushOver();
      this._silent = false; this._noiseSync();
      if (this._tail && this._tail.timer) this._endFade(); // 겹치는 중에 다른 곡으로 넘기면 앞 곡은 바로 멈춘다
      if (this.blocked) autoplay = false; // 폰과 끊긴 동안은 틀지 않는다 (F-14.4)
      this.dur = t.duration || 0; this.pos = pos; this._want = !!autoplay; this._fails = 0;
      this.audio.src = API.streamUrl(id);
      this.audio.volume = this._vol * this._gain(pos || 0); // 라디오 곡 처음은 소리 0부터 (틀자마자 크게 나지 않게)
      this._seekTo = pos || null;
      if (pos) this.audio.addEventListener("loadedmetadata", () => { this.audio.currentTime = pos / 1000; }, { once: true });
      if (autoplay) this.audio.play().catch(() => { this.playing = false; this._state(); });
      this._meta(t);
      this._state();
    }
    play() {
      if (this.blocked) return; // 폰과 끊긴 동안 (미디어 키 등 화면 밖에서 눌러도)
      if (!this.audio.src && this.currentId) return this._open(this.pos, true);
      this._want = true;
      if (this.audio.error) return this._recover();
      this.audio.play().catch(() => {});
    }
    // 조용한 채널 (F-23.19): 방송 시간이 아니거나 곡이 없는 채널을 틀었다. 곡은 없지만 라디오는 켜진 채(듣는 중)로 둔다
    radioSilent() {
      this._finishListen();
      clearTimeout(this._gapT); this._gapT = 0; this._endFade(); this.audio.pause();
      try { this.audio.removeAttribute("src"); this.audio.load(); } catch (e) {}
      this.queue = []; this.index = -1; this.pos = 0; this.dur = 0;
      this._silent = true; this.playing = true; this._want = true; this._state();
      this._nzJump = true; // 채널을 바꿀 때마다 잡음이 잠깐 끊겼다가 다른 지점부터 (같은 잡음이 그대로 이어지면 채널이 안 바뀐 것 같다)
      this._noiseSync();
    }
    // 조용한 채널을 켜 둔 동안만 잡음을 되풀이한다 (F-23.22). 설정을 끄거나 곡이 나오거나 멈추면 바로 그친다
    _noiseSync() {
      const k = this._silent && this.playing && typeof Radio !== "undefined" ? Radio.noise() : "off";
      if (k === "off") { clearTimeout(this._nzHold); this._nzHold = 0; this._nzJump = false; if (this._nz && !this._nz.paused) this._nz.pause(); return; }
      if (!this._nz) { this._nz = new Audio(); this._nz.loop = true; }
      if (this._nzK !== k) { this._nz.src = Radio.noiseUrl(k); this._nzK = k; }
      this._nz.volume = Math.max(0, Math.min(1, this._vol * Radio.NOISE_VOL));
      if (this._nzJump) { // 채널을 바꿨다: 잠깐(NOISE_HOP) 멈췄다가 잡음 파일의 아무 지점부터 (F-23.22)
        this._nzJump = false; clearTimeout(this._nzHold); this._nz.pause();
        this._nzHold = setTimeout(() => {
          this._nzHold = 0; const a = this._nz;
          try { if (a.duration > 1) a.currentTime = Math.random() * (a.duration - 0.5); } catch (e) {}
          this._noiseSync();
        }, Radio.NOISE_HOP);
        return;
      }
      if (this._nzHold) return; // 끊긴 사이
      if (this._nz.paused) this._nz.play().catch(() => {});
    }
    pause() {
      if (this._silent) { this._silent = false; this.playing = false; this._state(); this._noiseSync(); } // 조용한 채널을 끔
      if (this._gapT) { clearTimeout(this._gapT); this._gapT = 0; Radio.hush(); this.playing = false; this._state(); } // 쉬는 중에 멈춤
      this._clearSays(); this._hushOver();
      const wasPaused = this.audio.paused;
      this._want = false; this._endFade(); this.audio.pause();
      // 곡을 받는 중(아직 소리 전)에 멈추면 브라우저가 pause 신호를 보내지 않는다 → 직접 멈춤으로 (듣는 중으로 남지 않게)
      if (wasPaused && this.playing) { this.playing = false; this._state(); }
    }
    // 라디오 쉼 (F-23): ms 뒤에 다음 곡(next) 또는 지금 곡(load해 둔 첫 곡)을 튼다. 그동안 소리는 없지만 듣는 중이다
    // says: [[몇 ms 뒤, 읽을 말]] (정시 알림·곡 소개, 편성의 안내 자리). 곡은 ms 뒤 편성 시각 그대로 틀고,
    // 소개 자리는 읽는 시간을 어림한 것이라 조금 넘칠 수 있다 → 읽던 말은 곡 첫머리(서서히 커지는 동안)까지 이어 읽는다 (폰 RADIO_SAY_OVER)
    radioWait(ms, next, says) {
      clearTimeout(this._gapT); this._clearSays();
      this.playing = true; this._want = true; this._state();
      ms = Math.max(0, Math.min(Radio.REST_MAX + 1000, ms));
      this._sayTs = (says || []).filter(([at]) => at < ms).map(([at, texts]) => setTimeout(() => Radio.say(texts), Math.max(0, at)));
      this._gapT = setTimeout(() => {
        this._gapT = 0; this._clearSays();
        if (next) this.next(true); else this.play();
        this._overT = setTimeout(() => { this._overT = 0; Radio.hush(); }, 3000); // 그사이 다른 곡을 틀거나 멈추면 바로 끊는다 (_hushOver)
      }, ms);
    }
    _clearSays() { (this._sayTs || []).forEach(clearTimeout); this._sayTs = []; }
    _hushOver() { if (this._overT) { clearTimeout(this._overT); this._overT = 0; Radio.hush(); } } // 곡 첫머리까지 이어 읽던 안내
    // 폰과 끊겼다 (F-14.4): 받아 둔 데이터가 남아 있어도 멈추고, 곡을 받던 연결도 놓는다.
    // 브라우저는 한 곳에 동시에 여는 연결 수가 정해져 있어, 끊긴 연결을 붙잡고 있으면 다시 닿아도 요청이 밀린다.
    // 위치는 그대로 두므로 다시 틀면(play → _open) 끊긴 자리부터 받는다. 재생할 생각이었는지 돌려준다
    suspend() {
      const was = this.playing || this._want;
      this._tickListen();
      this.pause();
      try { const a = this.audio; a.removeAttribute("src"); a.load(); } catch (e) {}
      return was;
    }
    toggle() { this.audio.paused && !this._gapT && !this._silent ? this.play() : this.pause(); }
    seek(ms) { this.pos = ms; if (this.audio.src) this.audio.currentTime = ms / 1000; this.emit("time", { pos: ms, dur: this.dur }); }
    get volume() { return this._vol; }
    set volume(v) { this._vol = v; if (!this._tail) this.audio.volume = v * this._gain(); if (this._silent) this._noiseSync(); try { localStorage.setItem("mc.vol", String(v)); } catch (e) {} }
    _meta(t) {
      if (!("mediaSession" in navigator)) return;
      const art = API.artUrl(t.albumKey, 512);
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: art ? [{ src: art, sizes: "512x512", type: "image/jpeg" }] : [] });
    }
    _mediaSession() {
      if (!("mediaSession" in navigator)) return;
      const ms = navigator.mediaSession;
      ms.setActionHandler("play", () => this.play());
      ms.setActionHandler("pause", () => this.pause());
      ms.setActionHandler("nexttrack", () => this.next());
      ms.setActionHandler("previoustrack", () => this.prev());
      try { ms.setActionHandler("seekto", (e) => this.seek(e.seekTime * 1000)); } catch (e) {}
    }
  }

  // ───── 폰 앱 엔진: 실제 재생은 안드로이드 쪽 Media3가 한다 ─────
  class NativeEngine extends Emitter {
    constructor() {
      super();
      this.N = window.NativeBridge;
      this.queue = []; this.index = -1; this.playing = false; this.pos = 0; this.dur = 0; this.repeat = "off";
      this._at = performance.now();
      window.__native = (msg) => this._onNative(typeof msg === "string" ? JSON.parse(msg) : msg);
      // 앱 안에서는 브라우저처럼 시간을 보간해 진행 막대를 부드럽게
      setInterval(() => { if (this.playing) this.emit("time", { pos: this.posNow, dur: this.dur }); }, 250);
    }
    get currentId() { return this.queue[this.index]; }
    get posNow() { return this.playing ? Math.min(this.dur || Infinity, this.pos + (performance.now() - this._at)) : this.pos; }
    restore() {
      try {
        const s = JSON.parse(this.N.getState());
        if (s && s.ids && s.ids.length) { this.queue = s.ids; this._apply(s); return s; }
      } catch (e) { console.warn(e); }
      return null;
    }
    _apply(s) {
      if (s.index != null) this.index = s.index;
      if (s.playing != null) this.playing = s.playing;
      if (s.pos != null) { this.pos = s.pos; this._at = performance.now(); }
      if (s.dur != null && s.dur > 0) this.dur = s.dur;
      if (s.repeat) this.repeat = s.repeat;
      if (s.shuffle != null) this.nShuffle = s.shuffle; // 위젯에서 바꾼 셔플도 따라간다
      if (s.orig) this.nOrig = s.orig;
    }
    _onNative(m) {
      if (m.type === "state") { if (m.ids) this.queue = m.ids; if (m.radio != null && performance.now() - (this._radioAt || 0) > 2000) this.radioCh = m.radio; this._apply(m); this.emit("state", { index: this.index, playing: this.playing, pos: this.pos, dur: this.dur }); this.emit("time", { pos: this.pos, dur: this.dur }); }
      else if (m.type === "played") this.emit("played", { id: m.id });
      else if (m.type === "listened") this.emit("listened", { id: m.id, ms: m.ms });
      else if (m.type === "error") this.emit("error", m);
      else this.emit("native", m);
    }
    load(queue, index, pos, autoplay) { this.queue = queue.slice(); this.index = index; this.pos = pos || 0; this._at = performance.now(); this.N.setQueue(JSON.stringify(queue), index, Math.round(pos || 0), autoplay !== false); }
    sync(queue, index) { this.queue = queue.slice(); this.index = index; this.N.syncQueue(JSON.stringify(queue), index); }
    jump(i) { this.index = i; this.N.jump(i); }
    // 이 화면이 튼 채널. 그 전에 만들어져 늦게 온 상태 소식이 예전 채널로 되돌리지 않게 잠시 소식의 채널을 듣지 않는다
    radioPlay(ch) { this.radioCh = ch; this._radioAt = performance.now(); if (this.N.radioPlay) this.N.radioPlay(ch); } // 지금 방송 지점은 재생 서비스가 폰 DB의 편성에서 찾는다
    play() { this.N.play(); }
    pause() { this.N.pause(); }
    toggle() { this.playing ? this.pause() : this.play(); }
    next() { this.N.next(); }
    prev() { this.N.prev(); }
    seek(ms) { this.pos = ms; this._at = performance.now(); this.N.seek(Math.round(ms)); this.emit("time", { pos: ms, dur: this.dur }); }
    setRepeat(m) { this.repeat = m; this.N.setRepeat(m); }
    get volume() { return 1; }
    set volume(v) {}
  }

  // ───── 다른 기기가 소리를 낼 때: 그 기기의 상태를 비추고 조작은 그쪽으로 보낸다 ─────
  // 재생(▶)을 누르면 이 기기가 소리를 넘겨받는다. 멈춤·탐색·이전·다음은 소리 내는 기기를 조종한다
  class RemoteEngine extends Emitter {
    constructor(owner) {
      super();
      this.P = owner;
      this.queue = []; this.index = -1; this.playing = false; this.pos = 0; this.dur = 0; this.repeat = "off";
      this._at = performance.now();
      setInterval(() => { if (this.playing && this.P.eng === this) this.emit("time", { pos: this.posNow, dur: this.dur }); }, 250);
    }
    get currentId() { return this.queue[this.index]; }
    get posNow() { return this.playing ? Math.min(this.dur || Infinity, this.pos + (performance.now() - this._at)) : this.pos; }
    // 서버 상태 반영. 대기열이 바뀌었으면 true
    apply(s) {
      const ids = s.ids || [], changed = ids.length !== this.queue.length || ids.some((id, k) => id !== this.queue[k]) || s.index !== this.index;
      this.queue = ids.slice(); this.index = s.index != null ? s.index : -1;
      this.pos = s.pos || 0; this._at = performance.now();
      this.playing = !!s.playing; this.dur = s.dur || 0; this.repeat = s.repeat || "off";
      return changed;
    }
    _state() { this.emit("state", { index: this.index, playing: this.playing, pos: this.pos, dur: this.dur }); this.emit("time", { pos: this.posNow, dur: this.dur }); }
    _cmd(c) { API.nowCmd(Object.assign({ dev: this.P.dev }, c)).catch(() => {}); }
    play() { if (this.currentId) this.P._takeover(this.queue, this.index, this.posNow); }
    pause() { this.pos = this.posNow; this._at = performance.now(); this.playing = false; this._cmd({ cmd: "pause" }); this._state(); }
    toggle() { this.playing ? this.pause() : this.play(); }
    next() { this._cmd({ cmd: "next" }); }
    prev() { this._cmd({ cmd: "prev" }); }
    // 곡을 골라 누르기: 저쪽이 재생 중이면 저쪽에서 그 곡으로, 멈춰 있으면 이쪽에서 재생
    jump(i) { if (!this.playing) { this.P._takeover(this.queue, i, 0); return; } this.index = i; this._cmd({ cmd: "jump", i }); }
    seek(ms) { this.pos = ms; this._at = performance.now(); this._cmd({ cmd: "seek", ms: Math.round(ms) }); this.emit("time", { pos: ms, dur: this.dur }); }
    setRepeat(m) { this.repeat = m; this._cmd({ cmd: "repeat", m }); }
    // 새 목록 재생은 이 기기에서. 멈춘 채 바꾸기(꺼내기 등)는 저쪽 대기열을 바꾼다
    load(q, i, pos, autoplay) {
      if (autoplay !== false) { this.P._takeover(q, i, pos || 0); return; }
      this.queue = q.slice(); this.index = i; this.pos = pos || 0; this._at = performance.now(); this.playing = false;
      this._cmd({ cmd: "load", ids: q, index: i, pos: Math.round(pos || 0), autoplay: false, meta: this.P._meta() });
      this._state();
    }
    sync(q, i) { this.queue = q.slice(); this.index = i; this._cmd({ cmd: "sync", ids: q, index: i, meta: this.P._meta() }); }
    get volume() { return this.P.local.volume; }
    set volume(v) { this.P.local.volume = v; }
  }

  // ───── 화면이 쓰는 재생기 ─────
  class Player extends Emitter {
    constructor(getTrack) {
      super();
      this.getTrack = getTrack;
      this.native = !!window.NativeBridge;
      // 이 기기의 이름 (재생 동기화). 폰 앱은 "phone", PC 창은 처음 만든 임의 이름을 계속 쓴다
      this.dev = this.native ? "phone" : (() => {
        try { let d = localStorage.getItem("mc.dev"); if (!d) { d = "pc-" + Math.random().toString(36).slice(2, 10); localStorage.setItem("mc.dev", d); } return d; }
        catch (e) { return "pc-" + Math.random().toString(36).slice(2, 10); }
      })();
      this.owner = ""; // 소리를 내는 기기 ("" = 아직 모름·아무도 없음 → 이 기기 것을 보여 준다)
      const E = this.native ? NativeEngine : WebEngine;
      this.local = new E(getTrack);
      this.remote = new RemoteEngine(this);
      if (!this.native) this.local.beforeResume = () => API.now(this._ver, false).then((s) => this._onNow(s)).catch(() => {});
      this._claimLost = false; // 소리를 맡겠다는 알림이 폰에 닿지 못했다 (끊긴 동안 재생을 누름)
      this.shuffle = false; this.original = null; this.context = null;
      this._ver = -1; this._cmdSeq = 0; this._seenMeta = 0; this._lastMeta = null; this._syncOn = false;
      // 지금 보여 주는 엔진의 소식만 화면에 넘긴다
      this.local.on("state", (s) => {
        if (this.eng !== this.local) return;
        if (this.native && this.radio && this.local.radioCh) this._radioFromNative(this.local.radioCh); // 잠금 화면에서 넘긴 채널 (F-23.15)
        if (this.radio) setTimeout(() => this._radioCheck(), 0);
        this._adoptShuffle();
        if (s && s.playing && this._syncOn && this.owner !== this.dev) this._claim(); // 이 기기에서 소리가 나기 시작했다
        this.emit("state", s); this._save(); this._pub();
      });
      this.remote.on("state", (s) => { if (this.eng === this.remote) { this.emit("state", s); this._save(); } });
      this.local.on("time", (t) => { if (this.eng === this.local) this.emit("time", t); });
      this.remote.on("time", (t) => { if (this.eng === this.remote) this.emit("time", t); });
      this.local.on("played", (p) => this.emit("played", p));
      this.local.on("listened", (p) => this.emit("listened", p));
      this.local.on("error", (p) => this.emit("error", p));
      this.linkOk = true; // 폰에 닿는지 (F-14.4). 폰 화면은 늘 true
      this.local.on("native", (p) => this.emit("native", p));
      this.local.on("sleepdone", () => this._sleepOff());
      this.on("queue", () => this._pub());
      // PC가 소리를 낼 때: 재생 중이면 가끔 위치를 다시 알린다 (창을 닫으면 폰이 멈춘 것으로 본다)
      setInterval(() => { if (!this.native && this.owner === this.dev && this.local.playing) this._pub(true); }, 5000);
      setInterval(() => this._radioCheck(), 5000);
      // 수면 타이머 (F-24): 끝나는 때는 폰이 갖고, 소리를 내는 기기가 멈춘다. 폰 소리는 폰 재생 서비스가 멈추고, PC 소리는 여기서
      this.sleepEnd = 0; // 이 기기 시계로 끝나는 때 (0이면 꺼짐)
      this.sleepMode = "time"; // "time" 시간 맞춰 끊기 | "song" 듣던 곡은 끝까지
      setInterval(() => this._sleepTick(), 200);
      this._restore();
    }
    // ───── 수면 타이머 (F-24) ─────
    get sleepLeft() { return this.sleepEnd ? Math.max(0, this.sleepEnd - Date.now()) : 0; }
    // 시간이 지나 곡 끝을 기다리는 중인지 (「곡 끝까지」)
    get sleepWaitSong() { return !!this.sleepEnd && this.sleepMode === "song" && this.sleepEnd <= Date.now(); }
    // min분 뒤에 멈춘다 (0이면 끈다). mode: "time" | "song". 폰이 끝나는 때를 갖고 모든 화면에 알린다
    setSleep(min, mode) {
      const ms = Math.max(0, Math.round(min * 60000));
      this.sleepMode = mode === "song" ? "song" : "time";
      this._sleepFrom(ms > 0 ? ms : -1);
      return API.nowSleep({ dev: this.dev, ms, mode: this.sleepMode }).then((s) => this._onNow(s));
    }
    // 폰이 알려 준 남은 시간 (-1이면 꺼짐). 기기마다 시계가 달라 남은 시간으로 받아 이 기기 시계로 바꾼다
    _sleepFrom(left) {
      const end = left >= 0 ? Date.now() + left : 0;
      if (!end && !this.sleepEnd) return;
      if (end && this.sleepEnd && Math.abs(end - this.sleepEnd) < 1500) return; // 요청이 오가는 동안의 차이는 무시 (남은 시간이 튀지 않게)
      this.sleepEnd = end;
      if (!end && this.local.sleepK != null) this.local.sleepK = 1;
      if (!end) this.local._stopAtEnd = false;
      this.emit("sleep");
    }
    // PC가 소리를 낼 때: 「시간 맞춰」는 끝 10초 동안 줄이다가 멈추고, 「곡 끝까지」는 듣던 곡이 끝나면 멈춘다(local _stopAtEnd). 멈추면 타이머를 끈다
    _sleepTick() {
      if (this.native || !this.sleepEnd) return;
      const left = this.sleepEnd - Date.now(), mine = this.eng === this.local, song = this.sleepMode === "song";
      this.local.sleepK = mine && !song && left < 10000 ? Math.max(0, left / 10000) : 1;
      if (left > 0) return;
      if (mine) {
        if (song && this.local._want && this.current) { if (!this.local._stopAtEnd) { this.local._stopAtEnd = true; this.emit("sleep"); } return; } // 곡 끝을 기다린다 (「곡 끝」으로 바로 바꾸게 알림)
        if (this.local.playing || this.local._want) this.local.pause();
        this._sleepOff();
        return;
      }
      if (!song && left < -5000) { this.sleepEnd = 0; this.emit("sleep"); } // 폰이 멈추고 끈다. 소식이 늦으면 화면만 먼저 끈다
    }
    _sleepOff() {
      this.local.sleepK = 1; this.local._stopAtEnd = false;
      this.sleepEnd = 0; this.emit("sleep");
      API.nowSleep({ dev: this.dev, ms: 0 }).then((s) => this._onNow(s)).catch(() => {});
    }
    // 소리를 내는 기기면 이 기기의 엔진, 다른 기기면 그 상태를 비추는 엔진
    get eng() { return this.owner && this.owner !== this.dev ? this.remote : this.local; }
    // 다른 기기가 소리를 내고 있으면 그 기기 이름 ("폰" / "PC"), 아니면 null
    get remoteName() { return this.owner && this.owner !== this.dev ? (this.owner === "phone" ? "폰" : "PC") : null; }

    // ───── PC·폰 재생 동기화 ─────
    _meta() { return { ctx: this.context || null, shuffle: !!this.shuffle, orig: this.original || null }; }
    _adoptMeta(m) {
      this.context = m.ctx || null; this.shuffle = !!m.shuffle; this.original = m.orig && m.orig.length ? m.orig.slice() : null;
      this._lastMeta = JSON.stringify(this._meta());
    }
    _fullState() {
      const L = this.local;
      return { ids: L.queue.slice(), index: L.index, pos: Math.round(L.posNow != null ? L.posNow : L.pos), playing: !!L.playing, dur: Math.round(L.dur || 0), repeat: L.repeat };
    }
    // 소리를 내는 기기가 상태를 알린다. 폰은 재생 서비스가 직접 알리므로 화면 쪽 정보(어디서 틀었는지·셔플)만
    _pub(now) {
      if (!this._syncOn || this.owner !== this.dev) return;
      clearTimeout(this._pubT);
      this._pubT = setTimeout(() => {
        if (this.owner !== this.dev) return;
        const b = { dev: this.dev }, m = JSON.stringify(this._meta());
        if (m !== this._lastMeta) { b.meta = this._meta(); this._lastMeta = m; }
        if (!this.native) Object.assign(b, this._fullState());
        else if (!b.meta) return;
        API.nowPublish(b).catch(() => {});
      }, now ? 0 : 120);
    }
    _claim() {
      this.owner = this.dev;
      const b = Object.assign({ dev: this.dev, meta: this._meta() }, this.native ? {} : this._fullState());
      this._lastMeta = JSON.stringify(b.meta);
      API.nowClaim(b).then((s) => { this._claimLost = false; this._onNow(s); }).catch(() => { this._claimLost = true; });
    }
    // 다른 기기에서 나던 소리를 이 기기로 가져온다 (이 기기에서 재생을 눌렀을 때)
    _takeover(q, i, pos) {
      const rep = this.remote.repeat;
      this.owner = this.dev;
      this._tellShuffle();
      this.local.setRepeat(rep);
      this.local.load(q, i, pos || 0, true);
      this._claim();
      this.emit("queue"); this.emit("state", {});
    }
    _onNow(s) {
      if (!s || s.ver == null || s.ver < this._ver) return;
      const first = this._ver < 0;
      this._ver = s.ver;
      if (s.sleepMode) this.sleepMode = s.sleepMode;
      if (s.sleepLeft != null) this._sleepFrom(s.sleepLeft);
      // 폰에 곡이 새로 들어오거나 빠졌다: PC 화면도 라이브러리를 다시 읽는다 (폰 화면은 폰 앱이 직접 알려 준다)
      if (!this.native && s.libVer != null) {
        if (this._libVer != null && s.libVer !== this._libVer) this.emit("native", { type: "library" });
        this._libVer = s.libVer;
      }
      // 다른 화면(PC·폰)이 상자·테이프·기록 등을 바꿨다: 이 화면도 다시 읽는다 (자기가 바꾼 것은 이미 반영돼 있다)
      if (s.dataVer != null) {
        const seen = this._dataVer, me = API.clientId || "";
        if (seen != null && s.dataVer > seen) {
          const log = Array.isArray(s.dataLog) ? s.dataLog.filter((x) => x[0] > seen) : [];
          // 기록이 밀려 사이가 비었거나(오래 끊겼던 경우) 남이 바꾼 것이 있으면
          const gap = !log.length || log[0][0] > seen + 1;
          // 폰 재생 서비스가 센 재생(by "phone")은 폰 화면이 이미 「played」 알림으로 반영한다
          const mine = (x) => x[1] === me || (this.native && x[1] === "phone");
          if (gap || log.some((x) => !mine(x))) this.emit("native", { type: "data" });
        }
        this._dataVer = s.dataVer;
      }
      const wasRemote = this.eng === this.remote;
      this.owner = s.owner || "";
      // 끊긴 동안 맡겠다고 한 것이 폰에 닿지 못했다. 다시 닿았을 때 다른 기기(폰)가 재생 중이면 그쪽을 따르고 (폰이 기준),
      // 아무도 재생하고 있지 않으면 이 기기가 맡았다고 다시 알린다 (F-15.4)
      if (this._claimLost) {
        this._claimLost = false;
        if (!this.owner || this.owner === this.dev || !s.playing) { this._claim(); return; }
      }
      if (this.owner && this.owner !== this.dev) {
        // 다른 기기가 소리를 맡았다: 이쪽 소리는 멈추고 저쪽 상태를 비춘다.
        // 끊긴 곡을 다시 이으려고 기다리는 중(소리는 안 나도 재생할 생각)이어도 멈춘다
        if (!wasRemote && (this.local.playing || this.local._want)) this.local.pause();
        const qc = this.remote.apply(s);
        const mc = JSON.stringify({ ctx: s.ctx || null, shuffle: !!s.shuffle, orig: s.orig || null }) !== JSON.stringify(this._meta());
        this._adoptMeta({ ctx: s.ctx, shuffle: s.shuffle, orig: s.orig });
        this._seenMeta = s.metaVer || 0;
        this._cmdSeq = s.cmdSeq || 0;
        if (qc || mc || !wasRemote) this.emit("queue");
        this.emit("state", {}); this.emit("time", { pos: this.pos, dur: this.dur });
        return;
      }
      if (wasRemote) { this.emit("queue"); this.emit("state", {}); } // 소리가 이쪽으로 넘어왔다 (폰 알림의 재생 등)
      if (this.owner === this.dev) {
        // 창을 새로 열었는데 이 기기가 맡고 있던 상태가 있으면 그대로 이어 받는다 (멈춘 채)
        if (first && !this.native && s.ids && s.ids.length) {
          this._adoptMeta({ ctx: s.ctx, shuffle: s.shuffle, orig: s.orig });
          this.local.setRepeat(s.repeat || "off");
          this.local.load(s.ids, s.index, s.pos || 0, false);
          this.emit("queue"); this.emit("state", {}); this._pub(true);
        }
        // 다른 기기가 셔플·대기열을 바꿨다
        if ((s.metaVer || 0) > this._seenMeta && s.metaBy && s.metaBy !== this.dev) {
          this._adoptMeta({ ctx: s.ctx, shuffle: s.shuffle, orig: s.orig });
          this._tellShuffle();
          this.emit("queue"); this.emit("state", {});
        }
        if (!this.native && !first) for (const c of s.cmds || []) if (c.seq > this._cmdSeq) { this._cmdSeq = c.seq; this._runCmd(c); }
      }
      this._seenMeta = Math.max(this._seenMeta, s.metaVer || 0);
      this._cmdSeq = Math.max(this._cmdSeq, s.cmdSeq || 0);
    }
    // PC가 소리를 낼 때 다른 기기에서 온 조작 (폰이 소리를 낼 때는 폰의 재생 서비스가 직접 처리한다)
    _runCmd(c) {
      const L = this.local, was = L.playing;
      switch (c.cmd) {
        case "pause": L.pause(); break;
        case "play": L.play(); break;
        case "seek": L.seek(c.ms || 0); break;
        case "next": L.next(); if (!was) L.pause(); break;
        case "prev": L.prev(); if (!was) L.pause(); break;
        case "jump": L.jump(c.i); if (!was) L.pause(); break;
        case "repeat": L.setRepeat(c.m); break;
        case "sync": if (c.meta) this._adoptMeta(c.meta); L.sync(c.ids || [], c.index); this.emit("queue"); break;
        case "load": if (c.meta) this._adoptMeta(c.meta); L.load(c.ids || [], c.index || 0, c.pos || 0, !!c.autoplay); this.emit("queue"); break;
      }
      this.emit("state", {}); this._pub(true);
    }
    // 라이브러리를 불러온 뒤 한 번: 지금 재생 상태를 받아 오고, 바뀔 때마다 따라간다
    startSync() {
      if (this._syncOn || !API.now) return;
      this._syncOn = true;
      (async () => {
        let fails = 0;
        for (;;) {
          try {
            const ac = typeof AbortController === "function" ? new AbortController() : null;
            this._syncAbort = ac; // 끊기면 기다리던 요청을 거둔다 (_linkDown)
            // 끊겼다가 다시 묻는 첫 요청은 기다리지 않는다: 그 사이 바뀐 것이 없어도 바로 맞춰 봐야 한다 (F-15.4)
            this._onNow(await API.now(this._ver, this._ver >= 0 && !fails, ac && ac.signal));
            if (fails) this.emit("relink"); // 폰과 끊겼다가 다시 닿았다 (폰 앱을 다시 켜거나 업데이트한 경우 등)
            fails = 0;
          }
          catch (e) {
            if (API.Unauthorized && e instanceof API.Unauthorized) return;
            fails++;
            // 끊긴 동안만 점점 뜸하게 묻는다. 다시 닿으면 _linkUp이 기다림을 끝내 바로 묻는다 (F-14.5)
            await new Promise((r) => { this._syncWake = r; setTimeout(r, this.linkOk ? 1000 : Math.min(10000, 1000 * fails)); });
            this._syncWake = null;
          }
        }
      })();
      if (!this.native) this._watchLink();
    }
    // ───── 폰과의 연결 (F-14.4·F-14.5). PC 화면만: 폰 화면은 같은 폰 안의 서버라 끊길 일이 없다 ─────
    // 재생 동기화의 기다림이나 곡 받기는 끊겨도 한참 뒤에야 실패하므로, 짧은 확인을 따로 자주 보낸다
    _watchLink() {
      let miss = 0;
      const tick = async () => {
        if (await linkProbe()) { miss = 0; if (!this.linkOk) this._linkUp(); }
        else if (++miss < 2) { tick(); return; } // 한 번 늦은 것은 바로 다시 물어 본다 (잠깐 늦었는지 끊겼는지)
        else if (this.linkOk) this._linkDown();
        setTimeout(tick, LINK_EVERY);
      };
      tick();
    }
    _linkDown() {
      this.linkOk = false;
      const L = this.local;
      this._resume = this.eng === L && L.suspend ? L.suspend() : false;
      L.blocked = true;
      if (this._syncAbort) this._syncAbort.abort();
      this.emit("link", { ok: false });
      this.emit("state", {});
    }
    async _linkUp() {
      this.linkOk = true;
      this.local.blocked = false;
      const resume = this._resume; this._resume = false;
      if (this._syncWake) this._syncWake();
      this.emit("link", { ok: true });
      this.emit("state", {});
      if (!resume) return;
      // 끊긴 동안 폰이 소리를 맡았을 수 있다: 폰 상태를 먼저 받아 보고, 아무도 맡지 않았으면 끊긴 자리부터 잇는다 (F-15.4)
      try { this._onNow(await API.now(this._ver, false)); } catch (e) { return; } // 또 끊겼다 → 다음 _linkUp에서
      if (!this.linkOk) { this._resume = true; return; }
      // 라디오는 끊긴 자리가 아니라 지금 방송 지점부터 (끊긴 동안 흐른 만큼 건너뜀, F-23.9)
      if (this.radio && this.eng === this.local) { this.playRadio(this.radio).catch(() => {}); return; }
      if (this.eng === this.local && this.local.currentId) this.local.play();
    }
    // 폰: 셔플 상태는 앱(위젯과 공유)이 기억한다. 화면에서 바꿀 땐 대기열을 바꾸기 전에 먼저 알린다
    _tellShuffle() {
      if (!this.native || !this.local.N.setShuffleState || this.eng !== this.local) return;
      try { this.local.N.setShuffleState(!!this.shuffle, JSON.stringify(this.original || [])); } catch (e) {}
      this.local.nShuffle = !!this.shuffle; this.local.nOrig = this.original || [];
    }
    _adoptShuffle() {
      if (!this.native || this.local.nShuffle == null || this.local.nShuffle === this.shuffle) return;
      this.shuffle = this.local.nShuffle;
      this.original = this.shuffle && this.local.nOrig && this.local.nOrig.length ? this.local.nOrig.slice() : null;
    }
    get queue() { return this.eng.queue; }
    get index() { return this.eng.index; }
    // 라디오를 켰는데 지금 곡이 없으면(조용한 채널, F-23.19) 빈 곡을 돌려준다: 재생바·재생 화면은 채널을 보이고 곡 칸은 비운다
    get current() { const t = this.getTrack(this.eng.currentId); return t || (this.radio ? SILENT : t); }
    get currentId() { return this.eng.currentId; }
    get playing() { return this.eng.playing; }
    get pos() { return this.eng.posNow != null ? this.eng.posNow : this.eng.pos; }
    get dur() { return this.eng.dur || (this.current && this.current.duration) || 0; }
    get repeat() { return this.eng.repeat; }
    get volume() { return this.eng.volume; }
    set volume(v) { this.eng.volume = v; }
    // 음소거: 켜기 전 음량을 기억했다가 끌 때 되돌린다 (기억이 없으면 절반).
    // 화면이 부르는 이 재생기에 둔다 — 엔진(LocalEngine)에만 두면 화면에서 누를 때 없는 함수라 아무 일도 안 일어났다
    toggleMute() {
      if (this.volume > 0) { try { localStorage.setItem("mc.unmute", String(this.volume)); } catch (e) {} this.volume = 0; return; }
      let v = 0.5; try { v = parseFloat(localStorage.getItem("mc.unmute")) || 0.5; } catch (e) {}
      this.volume = Math.max(0.01, Math.min(1, v));
    }

    // ───── 라디오 (F-23, js/radio.js) ─────
    // 듣는 채널 id (라디오가 아니면 null). 어디서 재생 중(context)으로 다른 기기에도 알려진다
    get radio() { return this.context && this.context.type === "radio" ? this.context.id : null; }
    // 채널을 튼다: 흐르고 있는 편성의 지금 곡을 그 지점부터. 멈췄다 다시 틀 때도 이것으로 (그동안 흐른 만큼 건너뜀, F-23.2)
    // auto: 듣는 중 저절로 다시 맞추는 것(_radioCheck). 편성을 읽는 사이 사람이 멈췄으면 다시 켜지 않는다
    async playRadio(ch, auto) {
      const c = Radio.channel(ch); if (!c) return false;
      const tok = this._radioTok = (this._radioTok || 0) + 1;
      // 폰: 재생 서비스가 폰 DB의 편성(늘 이틀치 앞까지 짜여 있음)으로 바로 튼다 — 잠금 화면에서 넘길 때와 같다 (F-23.15, #2).
      // 편성 읽기·보충을 기다렸다 틀면, 그게 오래 걸릴 때 누른 채널이 넘어가지 않는 것처럼 보였다(다시 누르면 두 칸).
      // 보충은 뒤에서 하고, 서비스가 넣어 둔 앞부분을 바꿨을 때만 다시 읽게 알린다 (조용한 항목이면 바로, 곡이면 그 곡이 끝난 뒤)
      if (this.native) {
        this._radioTo = null; this._radioWait = 0;
        this.context = { type: "radio", id: ch, name: c.name };
        this.shuffle = false; this.original = null; this._tellShuffle();
        this.local.radioPlay(ch); this.emit("queue"); this.emit("state", {}); // 조용한 채널도 재생 서비스가 소리 없이 켜 둔다
        const info = {};
        Radio.ensure(ch, info).then(() => { if (info.near && this._radioTok === tok && this.radio === ch) return API.radioEdited(ch); }).catch((e) => console.warn("라디오 편성 보충", e));
        return true;
      }
      this._radioTo = ch; // 편성을 기다리는 동안 다음·이전을 또 누르면 이 채널에서부터 넘긴다 (radioStep)
      this._radioWait = tok; // 편성을 기다리는 동안은 어긋남 맞추기(_radioCheck)가 예전 채널을 다시 틀지 않게
      const lv = await Radio.live(ch).finally(() => { if (this._radioWait === tok) this._radioWait = 0; if (this._radioTok === tok) this._radioTo = null; }); // 편성이 비어 있으면 여기서 이어 짠다
      if (tok !== this._radioTok) return false; // 기다리는 사이 다른 곡·테이프·채널을 틀었다 → 늦게 온 편성으로 라디오를 다시 켜지 않는다
      if (auto && !this.playing) return true; // 맞추려던 사이 멈췄다
      this.context = { type: "radio", id: ch, name: c.name };
      this.shuffle = false; this.original = null; this._tellShuffle();
      if (!lv) { // 방송 시간이 아니거나 맞는 곡이 없다 → 막지 않고 소리 없이 켜 둔다 (F-23.19). 방송이 시작되면 _radioCheck가 튼다
        this._radioAir = []; this.local.radio = true; this.owner = this.dev;
        this.local.radioSilent();
        this._claim();
        this.emit("queue"); this.emit("state", {});
        return true;
      }
      this._radioAir = lv.items; this._radioKey = Radio.planKey(c);
      this.local.radio = true;
      // 곡이 끝나면 다음 곡 편성 시각까지 쉰다 (편성의 쉼 그대로)
      this.local.radioGap = () => { const A = this._radioAir, n = A && A[this.local.index + 1]; return n ? n[0] - Radio.now() : Radio.GAP; };
      // 곡이 끝났을 때 읽을 말과 때 (편성의 쉼 길이로 정해진다, F-23.13·14)
      this.local.radioCue = () => { const A = this._radioAir; return A ? Radio.cues(A, this.local.index, Radio.info) : null; };
      this.owner = this.dev;
      this.local.setRepeat("off");
      this.local.load(lv.items.map((x) => x[1]), 0, lv.pos, !lv.wait);
      if (lv.wait) this.local.radioWait(lv.wait, false); // 곡 사이 쉬는 중에 틀었다 → 다음 곡 시작까지 기다린다
      this._claim();
      this.emit("queue"); this.emit("state", {});
      return true;
    }
    // PC에서 듣는 동안: 곡이 바뀔 때·가끔, 편성과 1.5초 넘게 어긋났거나 대기열이 바닥나 가면 지금 방송 지점으로 다시 맞춘다
    // (곡 길이 정보가 실제와 조금 달라 쌓이는 어긋남, 끊김·느린 받기로 밀린 것). 폰은 재생 서비스가 같은 일을 한다
    _radioCheck() {
      const ch = this.radio, L = this.local, A = this._radioAir;
      if (!ch || this.native || this.eng !== L || !L.playing || !A || this._radioBusy || this._radioWait) return;
      // 다른 화면(또는 이 화면)에서 채널 설정을 고쳤다: 지금 곡은 그대로, 다음 곡부터 새 편성 (F-23.5)
      if (this._radioKey != null && Radio.planKey(Radio.channel(ch)) !== this._radioKey) { this.radioSoft(ch); return; }
      if (L._gapT) return;
      if (L._silent) { // 조용한 채널: 방송이 시작됐거나 맞는 곡이 생겼으면 그때부터 들린다 (F-23.19)
        L._noiseSync(); // 다른 화면에서 잡음 설정을 바꿨을 수 있다
        this._radioBusy = true;
        Radio.live(ch).then((lv) => { if (lv && this.radio === ch && L._silent) return this.playRadio(ch, true); }).catch(() => {}).finally(() => { this._radioBusy = false; });
        return;
      }
      const i = L.index, a = A[i], t = Radio.now();
      if (a && a[1] === L.currentId && A.length - i > 2 && t - a[0] >= 0 && t - a[0] < a[2] && Math.abs(L.pos - (t - a[0])) <= 1500) return;
      this._radioBusy = true;
      this.playRadio(ch, true).then((ok) => { if (!ok) L.pause(); }).catch(() => {}).finally(() => { this._radioBusy = false; });
    }
    // 채널 설정을 고친 뒤 (F-23.5): 듣던 곡은 다시 열지 않고(끊김·페이드 없이) 그 뒤 순서만 새 편성으로 바꾼다.
    // 곡 뒤 쉬는 중이면 새 편성의 다음 곡 시각으로 다시 기다린다. 지금 곡이 편성에 없으면(지워짐 등) 지금 방송 지점으로 다시 맞춘다
    async radioSoft(ch) {
      const L = this.local;
      if (this.radio !== ch || this.native || this.eng !== L || this._radioBusy) return false;
      this._radioBusy = true;
      try {
        const c = Radio.channel(ch), key = Radio.planKey(c);
        const items = await Radio.ensure(ch), t = Radio.now(), i = Radio.at(items, t);
        if (this.radio !== ch || this.eng !== L) return false;
        this._radioKey = key;
        if (i < 0 || items[i][1] !== L.currentId) { this._radioBusy = false; return this.playRadio(ch, true); }
        const A = items.slice(i);
        this._radioAir = A; L.queue = A.map((x) => x[1]); L.index = 0;
        if (L._gapT && A[1]) { // 쉬는 중: 새 쉼(안내)과 다음 곡 시각으로
          const q = Radio.cues(A, 0, Radio.info), says = [];
          if (q.now.length && q.nowAt >= t) says.push([q.nowAt - t, q.now]);
          if (q.intro.length && q.introAt >= t) says.push([q.introAt - t, q.intro]);
          Radio.hush(); L.radioWait(A[1][0] - t, true, says);
        }
        this.emit("queue");
        return true;
      } finally { this._radioBusy = false; }
    }
    // 번호 순서의 다음(1)·이전(-1) 채널로 (방송 시간이 아닌 채널도 건너뛰지 않는다, F-23.15). 다른 채널이 없으면 false
    // 앞서 누른 채널의 편성을 기다리는 중(방송 시간이 아닌 채널은 이어 짜느라 오래 걸리기도 함)에 또 누르면, 아직 화면에 안 바뀐 채널이 아니라
    // 그 기다리는 채널에서부터 넘긴다. 아니면 누를 때마다 같은 채널을 다시 틀어 앞의 것을 취소해 넘어가지 않는 것처럼 보였다
    async radioStep(dir) {
      const cur = this._radioTo || this.radio; if (!cur || !this.radio) return false;
      const id = await Radio.step(cur, dir);
      if (!id || (this._radioTo || this.radio) !== cur) return false; // 찾는 사이 라디오를 끄거나 다른 채널을 틀었다
      return this.playRadio(id);
    }
    // 폰 잠금 화면·알림에서 채널을 넘겼다 (재생 서비스가 알려 줌) → 화면도 그 채널로
    _radioFromNative(ch) {
      if (!ch || ch === this.radio) return;
      const c = Radio.channel(ch); if (!c) return;
      this.context = { type: "radio", id: ch, name: c.name };
      this.emit("queue"); this.emit("state", {});
    }
    _radioOff() { this.local.radio = false; this._radioAir = null; this._radioTo = null; this._radioTok = (this._radioTok || 0) + 1; }

    // ids를 처음부터 재생. ctx는 "어디서 재생 중" 표시용 {type, id, name}
    playList(ids, start, ctx, opts) {
      this._radioOff();
      ids = ids.filter((id) => this.getTrack(id));
      if (!ids.length) return;
      start = Math.max(0, Math.min(ids.length - 1, start || 0));
      this.context = ctx || null;
      // 테이프 통째 재생: 오늘 멈춘 자리가 있으면 그 곡·위치(섞었으면 섞인 순서 그대로)에서 잇는다
      const r = opts && opts.resume && this.resumeOf ? this.resumeOf(ctx, ids) : null;
      if (r) {
        this.shuffle = !!r.shuffle; this.original = r.shuffle ? ids.slice() : null;
        this._tellShuffle();
        this.eng.load(r.q, r.i, r.pos, opts.autoplay !== false);
        this.emit("queue");
        return;
      }
      const wantShuffle = opts && opts.shuffle != null ? opts.shuffle : this.shuffle;
      this.shuffle = wantShuffle;
      if (wantShuffle) {
        this.original = ids.slice();
        const fi = opts && opts.randomStart ? Math.floor(Math.random() * ids.length) : start;
        ids = [ids[fi]].concat(U.shuffle(ids.filter((_, k) => k !== fi)));
        start = 0;
      } else this.original = null;
      this._tellShuffle();
      this.eng.load(ids, start, 0, !(opts && opts.autoplay === false));
      this.emit("queue");
    }
    playOne(id, ctxIds, ctx) {
      if (ctxIds && ctxIds.length) return this.playList(ctxIds, Math.max(0, ctxIds.indexOf(id)), ctx);
      this.playList([id], 0, ctx);
    }
    // 테이프 꺼내기: 멈추고 대기열을 비운다 (재생 화면에서 테이프를 위로 끌어 올렸을 때)
    eject() {
      this.pause();
      this._radioOff();
      this.context = null; this.shuffle = false; this.original = null;
      this._tellShuffle();
      this.eng.load([], 0, 0, false);
      this.emit("queue"); this.emit("state", {});
    }
    // 라디오: 멈춘 뒤 다시 틀면 지금 방송 지점부터 (폰은 재생 서비스가 직접 맞춘다). 이전·다음은 채널 넘기기 (F-23.15), 탐색·셔플·반복은 없다 (F-23.3)
    toggle() { if (this.index < 0 && !this.radio) return; if (this.radio && !this.playing) return this.play(); this.eng.toggle(); }
    play() { if (this.radio && !this.native) { this.playRadio(this.radio); return; } if (this.radio && this.eng !== this.local) { this.playRadio(this.radio); return; } this.eng.play(); }
    pause() { this.eng.pause(); }
    next() { if (this.radio) return this._radioOn() && this.radioStep(1); this.eng.next(); }
    prev() { if (this.radio) return this._radioOn() && this.radioStep(-1); this.eng.prev(); }
    // 라디오가 꺼진 동안은 채널을 넘기지 않는다 (전원만, F-23.15). 넘긴 채널의 편성을 기다리는 중(잠깐 소리가 멎음)은 켜진 것으로 본다
    _radioOn() { return this.playing || !!this._radioTo; }
    seek(ms) { if (!this.radio) this.eng.seek(ms); }
    jump(i) { if (!this.radio) this.eng.jump(i); }
    cycleRepeat() {
      if (this.radio) return this.repeat;
      const m = { off: "all", all: "one", one: "off" }[this.repeat] || "off";
      this.eng.setRepeat(m); this.emit("state", {}); this._save();
      return m;
    }
    toggleShuffle() {
      if (this.radio) return false;
      const q = this.queue, i = this.index, cur = q[i];
      if (!cur) { this.shuffle = !this.shuffle; this._tellShuffle(); this.emit("state", {}); return this.shuffle; }
      if (!this.shuffle) {
        // 이미 들은 곡부터 지금 곡까지는 자리 그대로, 다음 곡부터만 섞는다
        this.original = q.slice();
        this.shuffle = true; this._tellShuffle();
        this.eng.sync(q.slice(0, i + 1).concat(U.shuffle(q.slice(i + 1))), i);
      } else {
        const orig = this.original && this.original.includes(cur) ? this.original : q;
        this.shuffle = false; this.original = null; this._tellShuffle();
        this.eng.sync(orig, orig.indexOf(cur));
      }
      this.emit("queue"); this.emit("state", {}); this._save();
      return this.shuffle;
    }
    playNext(ids) {
      if (this.index < 0) return this.playList(ids, 0, null);
      const q = this.queue.slice(); q.splice(this.index + 1, 0, ...ids);
      if (this.original) { this.original.push(...ids); this._tellShuffle(); }
      this.eng.sync(q, this.index); this.emit("queue"); this._save();
    }
    addToQueue(ids) {
      if (this.index < 0) return this.playList(ids, 0, null);
      const q = this.queue.concat(ids);
      if (this.original) { this.original.push(...ids); this._tellShuffle(); }
      this.eng.sync(q, this.index); this.emit("queue"); this._save();
    }
    removeAt(k) {
      if (k === this.index || k < 0 || k >= this.queue.length) return;
      const q = this.queue.slice(); const [id] = q.splice(k, 1);
      if (this.original) { const j = this.original.indexOf(id); if (j >= 0) this.original.splice(j, 1); this._tellShuffle(); }
      this.eng.sync(q, k < this.index ? this.index - 1 : this.index); this.emit("queue"); this._save();
    }
    move(from, to) {
      if (from === to) return;
      const q = this.queue.slice(); const cur = q[this.index];
      const [x] = q.splice(from, 1); q.splice(to, 0, x);
      this.eng.sync(q, q.indexOf(cur)); this.emit("queue"); this._save();
    }

    // 새로 고침해도 이어 들을 수 있게 (브라우저 쪽만. 폰은 앱이 기억함)
    _save() {
      if (this.native) return;
      try {
        localStorage.setItem("mc.queue", JSON.stringify({ q: this.queue, i: this.index, p: Math.round(this.pos), s: this.shuffle, o: this.original, r: this.repeat, c: this.context }));
      } catch (e) {}
    }
    _restore() {
      if (this.native) {
        const s = this.local.restore();
        try {
          const extra = JSON.parse(localStorage.getItem("mc.native.ctx") || "null");
          // 재생 서비스가 라디오를 맡고 있지 않으면(앱을 끄고 새로 켬) 지난번 라디오를 골라 두지 않는다
          if (extra && !(extra.c && extra.c.type === "radio" && !(s && s.radio))) { this.context = extra.c; this.shuffle = !!extra.s; this.original = extra.o; }
        } catch (e) {}
        this._adoptShuffle(); // 앱이 기억하는 셔플(위젯에서 바꿨을 수도 있음)이 우선
        this.on("queue", () => { try { localStorage.setItem("mc.native.ctx", JSON.stringify({ c: this.context, s: this.shuffle, o: this.original })); } catch (e) {} });
        this.on("state", () => { try { localStorage.setItem("mc.native.ctx", JSON.stringify({ c: this.context, s: this.shuffle, o: this.original })); } catch (e) {} });
        return s;
      }
      this._pending = (() => { try { return JSON.parse(localStorage.getItem("mc.queue") || "null"); } catch (e) { return null; } })();
    }
    // 라이브러리를 불러온 뒤에 호출: 이전 대기열을 멈춘 상태로 되살린다
    resume() {
      const s = this._pending; this._pending = null;
      if (!s || !s.q || !s.q.length) return;
      if (s.c && s.c.type === "radio") return; // 라디오는 되살리지 않는다: 새로 열면 라디오가 골라져 있지 않다 (지금 방송은 틀 때 다시 찾음)
      const q = s.q.filter((id) => this.getTrack(id)); if (!q.length) return;
      const cur = s.q[s.i]; const i = Math.max(0, q.indexOf(cur));
      this.shuffle = !!s.s; this.original = s.o; this.context = s.c;
      if (s.r) this.local.setRepeat(s.r);
      this.local.load(q, i, s.p || 0, false);
      this.emit("queue");
    }
  }

  window.Player = Player;
})();
