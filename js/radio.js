// 라디오 채널 (F-23, ADR-0009): 채널마다 편성표가 시계를 따라 24시간 흐르고, 틀면 지금 방송 중인 곡의 그 지점부터 듣는다.
// 채널 설정은 Prefs radioCh = { 채널 id: { no(채널 번호), name, rule(기본 조건), slots({ 시간대: 조건 }), hours, at } }, 편성표는 폰 DB(/api/radio)에 [시작, 곡 id, 길이]로 저장한다.
// 편성을 짜는 일은 조건 규칙(tapes.js)이 있는 여기서 하고, 폰은 「내가 본 끝」에서만 이어 붙여 편성이 하나로 남게 한다.
// 위쪽(plan·at)은 시험(model_test)에서도 쓰는 순수 함수, 아래쪽은 화면에서만 쓴다 (API·Prefs·라이브러리).
"use strict";
const Radio = (() => {
  const HOUR = 3600e3, DAY = 24 * HOUR;
  const REPEAT = HOUR; // 같은 곡은 이만큼 안에 다시 넣지 않는다 (F-23)
  const GAP = 2000; // 안내 없이 곡과 곡 사이 쉼 (F-23). 편성에 시각으로 들어가 폰·PC가 같은 때 쉰다
  // 안내 자리 (F-23.13·14): 곡 -PAD- 시각 알림(CHIME) -MID- 곡 소개 -PAD- 곡. 안내를 켠 채널은 곡 뒤 쉼이 그만큼 길다 (restParts).
  // 소개 자리는 소개 문장을 읽는 데 걸릴 시간(speakMs, INTRO_MIN~INTRO_MAX)만큼이라 곡마다 다르다.
  // 무엇을 읽을지는 쉼 길이(ms)의 끝자리에 적어 둔다: 0 없음(2초) / 1 소개 / 4 시각(9.504초) / 5 둘 다 (partsOf) — 폰 재생 서비스(PlaybackService)도 같은 규칙
  //  (시각 문장이 길어져 자리를 늘리며 표시를 2·3에서 4·5로 바꿨다: 예전 자리로 짠 편성은 지금 규칙이 아니라서 한 번 다시 짜인다)
  const CHIME = 5500, PAD = 2000, MID = 1000, SLACK = 500, INTRO_MIN = 1500, INTRO_MAX = 12000;
  const CHIME_REST = PAD + CHIME + PAD + 4; // 시각 알림만 있는 쉼
  const REST_MAX = PAD + CHIME + MID + INTRO_MAX + PAD + 10; // 가장 긴 쉼: 알림 + 가장 긴 소개
  // 신청곡 안내 (F-25): 사연이 길어 곡 소개보다 길 수 있다. 쉼 끝자리 7(안내만)·9(시각 알림과 함께)로 표시하고 REQ_MAX까지 (2·3은 예전 규칙의 표시라 쓰지 않는다)
  const REQ_MAX = 40000, REQ_REST_MAX = PAD + CHIME + MID + REQ_MAX + PAD + 10;
  const STORY_MAX = 100; // 사연 글자 수 (F-25)
  const NAME_MAX = 10; // 채널 이름 글자 수 (라디오 그림 안 이름 상자·목록에서 잘리지 않게, F-23.5)
  const AHEAD = 48 * HOUR; // 지금부터 이만큼은 늘 짜여 있게 한다
  const LOAD = 6 * HOUR; // 폰 재생 서비스가 편성에서 한 번에 넣어 두는 길이 (PlaybackService RADIO_LOAD와 같음)
  const PAUSE = 200; // 소개 문장 안 「|」 자리에서 쉬는 길이 — 폰도 같은 값
  const TAIL = 15000; // 방송 끝 시각까지 이만큼도 안 남았으면 다음 곡을 시작하지 않는다 (F-23.12)

  // 곡의 pos 지점에서 낼 음량 비율 0~1 (길이 dur): 곡 안은 원래 음량, 곡 뒤 쉼은 0. 앞뒤 페이드는 하지 않는다 (F-23.20). 폰(PlaybackService.fadeGain)도 같은 규칙
  function fadeGain(pos, dur) {
    if (!(dur > 0)) return 1;
    return pos < dur ? 1 : 0;
  }

  // 조용한 채널의 잡음 (F-23.22): 설정 Prefs radioNoise — 없으면 기본 「지지직 끊김」(c), "off"면 끔. 폰(PlaybackService)도 같은 값·파일·크기
  const NOISES = [["c", "지지직 끊김"], ["a", "거친 치지직"], ["b", "부드러운 쉬익"]];
  const NOISE_VOL = 0.4; // 음악 크기에 견준 잡음 크기
  const NOISE_HOP = 400; // 채널을 바꿀 때 잡음이 끊기는 시간. 그 뒤 다른 지점부터 (폰 PlaybackService.RADIO_NOISE_HOP과 같음)
  const noiseOf = (v) => (v === "off" ? "off" : NOISES.some((n) => n[0] === v) ? v : "c");
  const noiseUrl = (k) => `sfx/radio-noise-${k}.wav`; // 만드는 법: tools/sfx/radio_noise.py

  // 편성 짜기: from부터 until을 넘을 때까지 곡을 잇는다. 순서는 규칙 없이 랜덤 (아래 두 규칙을 지키는 곡 중 아무거나)
  //  candsAt(t): t에 편성할 수 있는 곡 [{ id, d(길이 ms), a: [대표 아티스트, 앨범 아티스트] }] (시간대마다 조건이 다를 수 있다)
  //  past: 이미 짜인 편성 [[시작, id, 길이]] (반복 금지·바로 앞 곡을 따지려고), artistsOf(id): 편성된 곡의 아티스트들, rnd: () => 0~1
  // 1) 같은 곡은 1시간(REPEAT) 안에 다시 넣지 않는다. 맞는 곡이 모두 1시간 안에 나왔을 때만 가장 오래전에 나온 곡부터 (F-23)
  // 2) 바로 앞 곡과 대표·앨범 아티스트 중 하나라도 같으면 바로 잇지 않는다. 1)을 지킬 곡이 이것뿐이면 1)이 먼저
  //  nextOn(t): 방송 시간이면 t, 아니면 다음 방송 시작 시각 (없으면 24시간). 끝 시각 전에 시작한 곡은 끝까지 둔다 (F-23.12)
  //   곡은 끝 시각 TAIL(15초) 전까지만 시작한다 (startOn)
  //  voice: 채널의 안내 { chime, intro } — 곡 뒤 쉼에 안내 자리를 더한다 (restParts)
  //  sayOf(id, at): 앞 곡이 at에 끝나고 곡 id를 소개할 때 읽을 문장 (소개 자리 길이를 정한다. 없으면 가장 짧게)
  // 곡 사이 쉼은 다음 곡의 소개 길이에 따라 다르므로, 다음 곡을 고른 뒤 그 시작 시각을 정한다 (고를 때의 시각은 가장 짧은 쉼으로 어림)
  // t에 곡을 시작해도 되면 t, 아니면 그다음 시작할 수 있는 때: 방송 시간이고 끝 시각까지 TAIL 넘게 남아야 한다 (F-23.12)
  const startOn = (nextOn, t) => { const a = nextOn(t); return a === t && nextOn(t + TAIL) !== t + TAIL ? nextOn(t + TAIL) : a; };
  function plan(candsAt, past, from, until, rnd, artistsOf, nextOn, voice, sayOf) {
    if (until <= from) return [];
    const last = new Map(), P = past || [];
    let prev = [], pItem = null, pSince = null;
    for (const [s, id] of P) { last.set(id, s); prev = artistsOf(id) || []; }
    if (P.length) { pItem = P[P.length - 1]; pSince = sinceOf(P, P.length - 1); }
    const seen = (c) => (last.has(c.id) ? last.get(c.id) : -Infinity);
    const LINK = REST_MAX + SLACK; // 앞 곡 끝에서 이보다 멀면 쉼이 아니다 (gapAfter)
    const out = [];
    for (;;) {
      const pe = pItem ? pItem[0] + pItem[2] : null;
      let t = from, linked = false;
      if (pItem) { const t0 = pe + restParts(pItem[0], pItem[2], voice, pSince, null).rest; if (t0 >= from) { t = t0; linked = true; } }
      if (nextOn) { const t2 = startOn(nextOn, t); if (t2 !== t) { t = t2; linked = false; } }
      if (pItem && !linked && t - pe <= LINK) t = pe + LINK + 1; // 쉼으로 잘못 읽히지 않게 (안내 표시가 없는 틈)
      if (t >= until) break;
      const C = candsAt(t).filter((c) => c.d > 0);
      if (!C.length) break; // 이 시각에 맞는 곡이 없다 (F-23.11)
      const clash = (c) => c.a.some((x) => x && prev.includes(x));
      const fresh = (c) => seen(c) <= t - REPEAT;
      let pool = C.filter((c) => fresh(c) && !clash(c));
      if (!pool.length) pool = C.filter(fresh);
      let pick;
      if (pool.length) pick = pool[Math.floor(rnd() * pool.length) % pool.length];
      else { // 맞는 곡이 모두 1시간 안에 나왔다: 가장 오래전에 나온 곡 (가능하면 앞 곡과 다른 아티스트)
        const ok = C.filter((c) => !clash(c)), Q = ok.length ? ok : C;
        pick = Q.reduce((b, c) => (seen(c) < seen(b) ? c : b));
      }
      if (linked) t = pe + restParts(pItem[0], pItem[2], voice, pSince, sayOf ? sayOf(pick.id, pe) : null).rest;
      const item = [Math.round(t), pick.id, Math.round(pick.d)]; // 정수 ms: 쉼 길이 끝자리에 안내 표시를 적으므로
      out.push(item);
      last.set(pick.id, item[0]); prev = pick.a;
      pSince = pItem ? sinceAfter(pe, item[0]) : item[0]; pItem = item;
    }
    return out;
  }
  // t에 시작해 d 동안 도는 곡 뒤의 쉼과 안내 때 → { rest, chimeAt, introAt (곡 끝에서 몇 ms 뒤, 없으면 0) }
  //  안내 없음: 곡 -2초- 곡 / 소개: 곡 -2초- 소개 -2초- 곡 / 알림: 곡 -2초- 시각 -2초- 곡 / 둘 다: 곡 -2초- 시각 -1초- 소개 -2초- 곡
  //  소개 자리는 say(읽을 문장)를 읽는 데 걸릴 시간 (speakMs). 쉼 길이 끝자리에 안내 표시(partsOf)
  //  정시 알림은 알림 자리(곡 끝 + PAD)가 since 뒤에 새 시간(00분)에 들어섰을 때만 넣는다 (F-23.13).
  //  59분이면 이번엔 없고 정각을 넘긴 다음 차례에, 그때가 1분이면 「3시 1분」이라고 읽는다 (hourText)
  //  since: 앞 곡 뒤 알림 자리 (그 앞은 앞 차례가 맡는다, sinceAfter). 없으면 이 곡 시작
  const hourOf = (t) => { const h = new Date(t); h.setMinutes(0, 0, 0); return +h; }; // t가 든 시간의 00분
  const sinceAfter = (prevEnd, t) => (prevEnd != null && t >= prevEnd && (t === prevEnd || restLike(t - prevEnd)) ? prevEnd + PAD : t);
  const sinceOf = (items, k) => { const p = items[k - 1]; return sinceAfter(p ? p[0] + p[2] : null, items[k][0]); };
  //  req: 다음 곡이 신청곡이면 곡 소개를 꺼 둔 채널이어도 신청곡 안내(say)를 넣는다 (F-25.10)
  function restParts(t, d, voice, since, say, req) {
    const v = voice || {}, end = t + d;
    const chime = !!v.chime && hourOf(end + PAD) > (since == null ? t : since), intro = !!v.intro;
    if (req) {
      const pre = PAD + (chime ? CHIME + MID : 0);
      return { rest: Math.ceil((pre + speakMs(say || "", REQ_MAX) + PAD) / 10) * 10 + (chime ? 9 : 7), chimeAt: chime ? PAD : 0, introAt: pre };
    }
    if (!intro) return chime ? { rest: CHIME_REST, chimeAt: PAD, introAt: 0 } : { rest: GAP, chimeAt: 0, introAt: 0 };
    const pre = PAD + (chime ? CHIME + MID : 0);
    return { rest: Math.ceil((pre + speakMs(say || "") + PAD) / 10) * 10 + (chime ? 5 : 1), chimeAt: chime ? PAD : 0, introAt: pre };
  }
  // 쉼 길이 g(ms)에서 안내 때를 읽는다 (끝자리 표시). 지금 규칙의 쉼이 아니면(예전 편성) null
  function partsOf(g) {
    g = Math.round(g);
    const f = g % 10;
    if (f === 0) return g === GAP ? { chimeAt: 0, introAt: 0 } : null;
    if (f === 4) return g === CHIME_REST ? { chimeAt: PAD, introAt: 0 } : null;
    if (f === 7 || f === 9) { // 신청곡 안내 (F-25)
      const pre = PAD + (f === 9 ? CHIME + MID : 0), ms = g - f - pre - PAD;
      return ms >= INTRO_MIN && ms <= REQ_MAX + 10 ? { chimeAt: f === 9 ? PAD : 0, introAt: pre, req: true } : null;
    }
    if (f !== 1 && f !== 5) return null;
    const pre = PAD + (f === 5 ? CHIME + MID : 0), ms = g - f - pre - PAD;
    return ms >= INTRO_MIN && ms <= INTRO_MAX + 10 ? { chimeAt: f === 5 ? PAD : 0, introAt: pre } : null;
  }
  // 곡 사이 쉼으로 볼 수 있는 길이인지 (방송 시간이 끝나 길게 빈 것은 아님). 신청곡 안내 쉼은 더 길 수 있다
  const restLike = (g) => g > 0 && (g <= REST_MAX + SLACK || (g <= REQ_REST_MAX + SLACK && !!(partsOf(g) || {}).req));
  // 소개 문장을 읽는 데 걸릴 시간 어림 (읽는 빠르기 RATE 기준): 한글 한 글자 SYL, 숫자 한 자 NUM, 영문 한 자 LAT, 「|」 쉼 PAUSE, 처음 LEAD
  //  목소리마다 조금 다르다. 어림보다 늦게 끝나면 다음 곡 첫머리(서서히 커지는 동안)에 조금 겹친다
  const SPEAK = { SYL: 250, NUM: 300, LAT: 90, SP: 60, PUNCT: 150, LEAD: 300 };
  function speakMs(text, max) {
    const s = String(text || "");
    let ms = SPEAK.LEAD + (s.split("|").length - 1) * PAUSE;
    for (const ch of s.replace(/\|/g, "")) {
      ms += /[가-힣]/.test(ch) ? SPEAK.SYL : /[0-9]/.test(ch) ? SPEAK.NUM : /[A-Za-z]/.test(ch) ? SPEAK.LAT : /\s/.test(ch) ? SPEAK.SP : /[,.!?~·\-'"]/.test(ch) ? SPEAK.PUNCT : SPEAK.SYL;
    }
    return Math.min(max || INTRO_MAX, Math.max(INTRO_MIN, Math.ceil(ms / 10) * 10));
  }

  // 방송 시간 (이 기기 시각 기준). 없으면 24시간
  //  { from: 시, to: 시 }: to가 from보다 작으면 자정을 넘김, 같으면 24시간
  //  { parts: [시간대 …] }: 고른 시간대에만 (떨어져도 됨, F-23.21)
  // → 방송하는 시(0~23)마다 true인 24칸. 24시간이면 null
  function airHours(hours) {
    if (!hours) return null;
    const on = new Array(24).fill(false);
    if (Array.isArray(hours.parts)) {
      hours.parts.forEach((k) => { const x = Daypart.INFO[k]; if (x) for (let h = x.from; h <= x.to; h++) on[h] = true; });
    } else {
      const f = +hours.from, e = +hours.to;
      if (!(f >= 0 && f < 24 && e >= 0 && e < 24) || f === e) return null;
      for (let h = f; h !== e; h = (h + 1) % 24) on[h] = true;
    }
    return on.every(Boolean) || !on.some(Boolean) ? null : on;
  }
  // 방송 시간 순 정렬의 열쇠 (F-23.4): 하루 중 방송이 처음 시작하는 시 (하루 종일이면 -1로 맨 앞). 자정을 넘는 방송(21~2시)은 21
  function startHour(hours) {
    const on = airHours(hours);
    if (!on) return -1;
    for (let h = 0; h < 24; h++) if (on[h] && !on[(h + 23) % 24]) return h;
    return -1;
  }
  // → t가 방송 시간이면 t, 아니면 다음 방송 시작 시각 (정시)
  function onAirFrom(hours) {
    const on = airHours(hours);
    if (!on) return (t) => t;
    return (t) => {
      const d = new Date(t);
      if (on[d.getHours()]) return t;
      const s = new Date(t); s.setMinutes(0, 0, 0);
      for (let k = 0; k < 25; k++) { s.setHours(s.getHours() + 1); if (on[s.getHours()]) return s.getTime(); }
      return t;
    };
  }

  // 시간대별 조건 (F-23.6): 그 시각의 시간대에 따로 정한 조건(c.slots[시간대])이 있으면 그것, 없으면 기본 조건(c.rule).
  // 따로 정한 조건에 맞는 곡이 없으면 기본 조건으로 (F-23.11). 곡 목록은 시간대마다 한 번만 만든다
  //  listOf(조건, 시간대): 그 조건에 맞는 곡 [{ id, d, a }] (「그 시간대에 자주 듣는 곡」 조건은 시간대에 따라 다르다), partAt(t): t의 시간대
  // → candsAt(t). 시간대가 바뀌는 순간 나오던 곡은 plan이 시작 시각으로만 고르므로 끝까지 나온다
  function slotCands(c, listOf, partAt) {
    const memo = {};
    return (t) => {
      const p = partAt(t);
      if (!memo[p]) {
        const own = c && c.slots && c.slots[p];
        let C = own ? listOf(own, p) : [];
        if (!C.length) C = listOf((c && c.rule) || {}, p);
        memo[p] = C;
      }
      return memo[p];
    };
  }

  // 편성 조건 줄 (F-23.23): rule = { rows: [{ join: "and"|"or", type, not, v }] }.
  // 위에서부터 차례로 계산하고(괄호 없이 앞까지의 결과에 잇는다), 「아니다」 줄은 자리와 상관없이 맨 마지막에 뺀다.
  // 「또는」 뒤의 「아니다」가 「아닌 곡 전부」를 끌어들이는 일을 막으려는 것 (사람 판단, 2026-12-21)
  const ROW_TYPES = ["genres", "tapes", "works", "decades", "keywords", "artists", "lang", "fav", "often", "years", "added"];
  const NO_VALUE = new Set(["fav", "often", "ost"]); // 값 칸이 없는 종류 (ost는 예전 조건에만 있을 수 있음)
  const filled = (v) => v != null && v !== "" && v !== false;
  // 값이 있는 줄만 따진다 (값을 아직 안 고른 줄은 없는 셈)
  function rowOn(row) {
    if (!row || !row.type) return false;
    if (NO_VALUE.has(row.type)) return true;
    const v = row.v;
    if (row.type === "years") return !!v && (filled(v.from) || filled(v.to));
    if (row.type === "added") return filled(v);
    return (Array.isArray(v) && v.length > 0) || (row.type === "genres" && !!row.g);
  }
  // 예전 꼴(종류별 칸, F-23.5 「종류끼리 하나라도」)은 같은 곡이 나오는 줄로 읽는다: 걸어 둔 종류마다 「또는」, 제외 장르·연주곡 제외는 「아니다」.
  // 저장된 설정은 고치지 않는다 — 고치면 planKey가 달라져 편성이 다시 짜인다 (F-23.23 마지막 줄). 창에서 저장할 때만 새 꼴로 쓴다
  function rowsOf(rule) {
    const r = rule || {};
    if (Array.isArray(r.rows)) return r.rows;
    const list = (many, one) => (Array.isArray(r[many]) ? r[many] : []).concat(r[one] ? [r[one]] : []).map((x) => String(x).trim()).filter(Boolean);
    const rows = [], add = (type, v, extra) => rows.push(Object.assign({ join: "or", type }, v === undefined ? {} : { v }, extra || {}));
    if (Array.isArray(r.tapes) && r.tapes.length) add("tapes", r.tapes.slice());
    if (Array.isArray(r.works) && r.works.length) add("works", r.works.slice());
    const gs = Array.isArray(r.genres) ? r.genres.filter(Boolean) : [];
    if (gs.length || r.genre) add("genres", gs, r.genre ? { g: String(r.genre) } : null); // 예전 글자 장르는 칩과 함께 (둘 다 만족, 예전과 같게)
    if (Array.isArray(r.decades) && r.decades.length) add("decades", r.decades.map(Number));
    const kw = list("keywords", "keyword"); if (kw.length) add("keywords", kw);
    const ar = list("artists", "artist"); if (ar.length) add("artists", ar);
    if (r.lang) add("lang", [r.lang]);
    if (r.fav) add("fav");
    if (r.often) add("often");
    if (r.ost) add("ost");
    if (filled(r.yearFrom) || filled(r.yearTo)) add("years", { from: filled(r.yearFrom) ? r.yearFrom : null, to: filled(r.yearTo) ? r.yearTo : null });
    if (filled(r.addedDays)) add("added", r.addedDays);
    const ex = (Array.isArray(r.exGenres) ? r.exGenres : []).concat(r.noInst ? ["연주곡"] : []); // 연주곡 제외도 장르 「연주곡」 (예전과 같은 규칙)
    if (ex.length) add("genres", Array.from(new Set(ex)), { join: "and", not: true });
    return rows;
  }
  // 줄을 곡 판단 하나로. predOf(줄) → (곡) => 맞는지 (null이면 그 줄은 없는 셈: 지워진 테이프만 고른 줄 등)
  function combine(rows, predOf) {
    let acc = null; const nots = [];
    (rows || []).forEach((row) => {
      if (!rowOn(row)) return;
      const p = predOf(row); if (!p) return;
      if (row.not) { nots.push(p); return; }
      if (!acc) { acc = p; return; } // 앞에 「아니다」 줄만 있었으면 이 줄이 처음 (잇는 말은 따지지 않음)
      const a = acc; acc = row.join === "and" ? (t) => a(t) && p(t) : (t) => a(t) || p(t);
    });
    return (t) => (!acc || acc(t)) && !nots.some((n) => n(t));
  }
  // 조건의 뜻을 문장으로 (F-23.23). nameOf(줄) → 값 글 (없으면 그 줄은 없는 셈)
  //  예: 재즈 / 또는 출근길 / 그리고 1990년대 / 그리고 연주곡 아니다 → 「재즈 또는 테이프 출근길 중 1990년대 곡, 연주곡은 빼고」
  const gok = (s) => (/곡\)?$/.test(s) ? s : s + " 곡");
  const josaEun = (s) => { const c = String(s).charCodeAt(String(s).length - 1) - 0xac00; return c >= 0 && c < 11172 ? (c % 28 ? "은" : "는") : "은(는)"; };
  function rowsText(rows, nameOf) {
    let s = "", hasAnd = false, hasOr = false, last = null; const nots = [];
    (rows || []).forEach((row) => {
      if (!rowOn(row)) return;
      const n = nameOf(row); if (!n) return;
      if (row.not) { nots.push(n); return; }
      if (!s) { s = n; return; }
      if (row.join === "and") {
        if (hasAnd && hasOr && last === "or") s = `(${gok(s)})`; // 「A 중 B 곡, 또는 C」 전체를 다시 좁힘
        s = `${s} 중 ${n}`; hasAnd = true; last = "and";
      } else {
        if (last === "and") s = gok(s) + ","; // 「A 중 B 곡, 또는 C」 — 앞의 좁힌 결과에 C를 더한다
        s = `${s} 또는 ${n}`; hasOr = true; last = "or";
      }
    });
    const head = s ? gok(s) : "모든 곡";
    if (!nots.length) return head;
    const ex = nots.join("·");
    return `${head}, ${ex}${josaEun(ex)} 빼고`;
  }

  // 방송 시간 { from, to }에 걸치는 시간대 (Daypart.CODES 순서). 24시간이면 모두. 채널 창의 시간대 탭에 쓴다 (F-23.6)
  function partsOnAir(hours) {
    const on = airHours(hours);
    if (!on) return Daypart.CODES.slice();
    const P = new Set();
    on.forEach((x, h) => { if (x) P.add(Daypart.of(h)); });
    return Daypart.CODES.filter((k) => P.has(k));
  }

  // 채널 번호 (F-23): 적어 둔 번호는 그대로, 없는 채널(번호가 생기기 전에 만든 것)은 만든 순서로 가장 큰 번호 다음부터.
  // 폰 재생 서비스(PlaybackService.radioOrder)도 같은 규칙으로 잠금 화면의 채널 넘기기 순서를 정한다
  // all: { id: { no, at, … } } → [{ id, no, … }] 번호 순
  function numbered(all) {
    const L = Object.entries(all || {}).filter(([, c]) => c && c.name).map(([id, c]) => Object.assign({ id }, c));
    let top = Math.floor(L.reduce((m, c) => (c.no > 0 ? Math.max(m, c.no) : m), 0));
    L.filter((c) => !(c.no > 0)).sort((a, b) => (a.at || 0) - (b.at || 0)).forEach((c) => (c.no = ++top));
    return L.sort((a, b) => a.no - b.no || (a.at || 0) - (b.at || 0));
  }
  // 번호 순서에서 cur 다음(dir 1)·이전(dir -1) 채널들. 끝에서는 처음으로 돈다 (F-23.15). 넘어갈 수 있는지는 부른 쪽이 본다
  function around(list, cur, dir) {
    const n = list.length, i = list.findIndex((c) => c.id === cur);
    if (!n) return [];
    const out = [];
    for (let k = 1; k <= n; k++) { const c = list[(((i < 0 ? (dir > 0 ? -1 : 0) : i) + dir * k) % n + n) % n]; if (c.id !== cur && !out.includes(c)) out.push(c); }
    return out;
  }

  // k번째 곡 뒤의 쉼: 다음 곡 시작까지 비는 시간이 쉼(안내 자리 포함) 길이쯤이면 그만큼 (방송 시간이 끝나 길게 비는 것은 쉼이 아님, 쉼 없이 짠 예전 편성은 0)
  function gapAfter(items, k) {
    const a = items[k], n = items[k + 1]; if (!a || !n) return 0;
    const g = n[0] - (a[0] + a[2]);
    return restLike(g) ? g : 0;
  }
  // t에 방송 중인 편성의 자리 (없으면 -1). 곡 뒤 쉬는 동안도 그 곡 자리다. items는 시작 순
  function at(items, t) {
    let lo = 0, hi = items.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1, [s, , d] = items[m];
      if (t < s) hi = m - 1; else if (t >= s + d + gapAfter(items, m)) lo = m + 1; else return m;
    }
    return -1;
  }

  // 정시 알림·곡 소개 (F-23.13·14): k번째 곡 뒤 쉼에서 읽을 말과 때. 편성의 쉼 길이에서 읽어 내므로(설정이 아니라) 폰·PC가 늘 같다
  //  now: 시각 알림 (nowAt: 그 시각) / intro: 곡 소개 (introAt: 그 시각)
  //  info(id): { title, artist } (모르면 null). 문장은 앞 곡이 끝난 시각으로 고른다 (편성을 짤 때 소개 길이를 미리 알도록)
  // m: 알리는 때의 분 (0이면 「3시입니다」, 아니면 「3시 1분입니다」)
  //  「지금 시각 오전 7시 30분 지나고 있습니다」 / 「지금 시각 저녁 6시 10분입니다」를 at(앞 곡이 끝난 시각)으로 번갈아 고른다. 정각이면 「… 3시입니다」
  //  때를 부르는 말: 0~5시 새벽, 6~11시 오전, 12~17시 오후, 18~20시 저녁, 21~23시 밤 (0시는 「밤 12시」, 12시는 「낮 12시」)
  function hourText(h, m, at) {
    const p = h === 0 ? "밤" : h === 12 ? "낮" : h < 6 ? "새벽" : h < 12 ? "오전" : h < 18 ? "오후" : h < 21 ? "저녁" : "밤";
    const hm = `${p} ${h % 12 || 12}시`;
    if (!m) return `지금 시각 ${hm}입니다`;
    return Math.floor((at || 0) / 4000) % 2 ? `지금 시각 ${hm} ${m}분 지나고 있습니다` : `지금 시각 ${hm} ${m}분입니다`;
  }
  // 이름 뒤 주격 조사 이·가: 한글은 끝 글자 받침으로, 숫자·영문은 읽는 소리를 어림 (영문은 l·m·n·ng로 끝나거나 L·M·N·R로 끝나는 약자면 받침)
  function josaIga(name) {
    const s = String(name || "").replace(/[\s)\]}'"’.!?~]+$/, "");
    const c = s.slice(-1), k = c.charCodeAt(0);
    if (k >= 0xac00 && k <= 0xd7a3) return (k - 0xac00) % 28 ? "이" : "가";
    if (/[0-9]/.test(c)) return "013678".includes(c) ? "이" : "가";
    if (/[A-Z]/.test(c) && /[A-Z]{2}$/.test(s)) return "LMNR".includes(c) ? "이" : "가";
    if (/[a-z]/i.test(c)) return /(ng|[lmn])$/i.test(s) ? "이" : "가";
    return "가";
  }
  // 「|」 자리에서 잠깐(PAUSE) 쉬고 읽는다: 「이어서 들으실 곡은 ‧ 이소라의 ‧ 널입니다」 (F-23.14). {g}: 가수 이름 뒤 이·가
  const INTROS = ["이어서 들으실 곡은|{a}의|{t}입니다", "지금 바로 만나보실 노래,|{a}{g} 부릅니다.|{t}", "{a}의|{t} 띄워드립니다", "{a}의|{t}"];
  // 가수 이름·제목의 괄호와 그 안(「(Feat. …)」「[Live]」「아이유 (IU)」 등)은 읽지 않는다. 다 빼면 비는 이름은 그대로 (F-23.14) — 폰(PlaybackService.speakTitle)도 같은 규칙
  const BRACKETS = /\([^)]*\)|\[[^\]]*\]|\{[^}]*\}|<[^>]*>|（[^）]*）|【[^】]*】|〈[^〉]*〉|《[^》]*》|［[^］]*］/g;
  function speakTitle(t) {
    const s = String(t || "").replace(BRACKETS, " ").replace(/\s+/g, " ").trim();
    return s || String(t || "").trim();
  }
  function introText(start, x) {
    if (!x || !x.title) return "";
    const s = x.artist ? INTROS[Math.floor(start / 1000) % INTROS.length] : "이어서 들으실 곡은|{t}입니다";
    const a = x.artist ? speakTitle(x.artist) : "";
    return s.replace("{a}", a).replace("{g}", josaIga(a)).replace("{t}", speakTitle(x.title));
  }
  // 신청곡 안내 (F-25.10): 「청취자 분께서 신청하신 곡입니다.」 → 사연(적은 글 그대로) → 「아이유의 ‧ 스물셋」 또는 「아이유가 부릅니다. ‧ 스물셋」(앞 곡이 끝난 시각으로 고름)
  //  사연의 「|」는 쉼 표시와 겹치니 빈칸으로. 폰(PlaybackService.reqText)도 같은 규칙
  const REQ_LEAD = "청취자 분께서 신청하신 곡입니다.";
  function reqText(start, x, story) {
    const st = String(story || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
    let song = "";
    if (x && x.title) {
      const a = x.artist ? speakTitle(x.artist) : "";
      song = (!a ? "{t}" : Math.floor(start / 1000) % 2 ? "{a}{g} 부릅니다.|{t}" : "{a}의|{t}").replace("{a}", a).replace("{g}", josaIga(a)).replace("{t}", speakTitle(x.title));
    }
    return [REQ_LEAD, st, song].filter(Boolean).join("|");
  }
  // items의 네 번째 칸: 신청곡이면 사연 (폰 DB가 편성과 함께 준다, 비었으면 "")
  function cues(items, k, info) {
    const a = items[k], n = items[k + 1], out = { now: [], nowAt: 0, intro: [], introAt: 0 };
    const g = gapAfter(items, k); if (!a || !g) return out;
    const p = partsOf(g); if (!p) return out;
    const end = a[0] + a[2];
    if (p.chimeAt) { const c = new Date(end + p.chimeAt); out.now.push(hourText(c.getHours(), c.getMinutes(), end)); out.nowAt = end + p.chimeAt; }
    const s = !p.introAt ? "" : p.req ? reqText(end, info(n[1]), n[3]) : introText(end, info(n[1]));
    if (s) { out.intro.push(s); out.introAt = end + p.introAt; }
    return out;
  }

  // ───── 화면에서만 ─────
  // 소리 내어 읽기 (브라우저 speechSynthesis). 한국어 목소리가 없으면 읽지 않고 false. 다 읽으면(또는 멈추면) 끝난다
  const synth = typeof speechSynthesis !== "undefined" ? speechSynthesis : null;
  if (synth) synth.getVoices(); // 목소리 목록은 처음 부를 때 늦게 채워진다 → 미리 불러 둔다
  const voice = () => (synth && synth.getVoices().find((v) => /^ko/i.test(v.lang))) || null;
  // 목소리 목록이 아직 비었으면 채워질 때까지 잠깐(1.5초까지) 기다린다
  const voiceReady = () => new Promise((res) => {
    if (!synth || voice()) return res(voice());
    const t0 = Date.now(), poll = setInterval(() => { if (voice() || Date.now() - t0 > 1500) { clearInterval(poll); res(voice()); } }, 100);
  });
  const RATE = 0.8; // 읽는 빠르기 (1이 보통). 라디오 안내는 느긋하게 — 폰(PlaybackService)도 같은 값
  let hushAt = 0, speaking = [], sayGen = 0; // 읽는 중인 문장: 붙잡아 두지 않으면 브라우저가 치워 끝 신호가 안 오기도 한다
  async function say(texts) {
    const v = await voiceReady();
    if (!v || !texts || !texts.length) return false;
    const w = 120 - (Date.now() - hushAt); // 멈춘(cancel) 바로 뒤에 읽으면 그 문장을 버리는 브라우저가 있다 → 조금 띄운다
    if (w > 0) await new Promise((r) => setTimeout(r, w));
    if (synth.paused) synth.resume(); // 멈춤 상태에 걸려 있으면 아무것도 읽지 않는다
    // 조각을 차례로 읽고, 「|」로 나뉜 조각 사이는 PAUSE만큼 쉰다 (브라우저는 쉼을 넣는 방법이 없어 직접 띄운다)
    const parts = [];
    texts.forEach((x) => String(x).split("|").forEach((p, i) => { p = p.trim(); if (p) parts.push([i ? PAUSE : 0, p]); }));
    const my = sayGen;
    return new Promise((res) => {
      const t = setTimeout(() => res(true), 20000); // 끝 신호가 안 오는 엔진도 있다 → 라디오가 멈춰 서지 않게
      const fin = () => { clearTimeout(t); res(true); };
      const next = (k) => {
        if (my !== sayGen || k >= parts.length) return fin(); // 멈췄거나(hush) 다 읽었다
        const go = () => {
          if (my !== sayGen) return fin();
          const u = new SpeechSynthesisUtterance(parts[k][1]); u.voice = v; u.lang = v.lang; u.rate = RATE;
          u.onend = u.onerror = () => { speaking = speaking.filter((x) => x !== u); next(k + 1); };
          speaking.push(u); synth.speak(u);
        };
        if (parts[k][0]) setTimeout(go, parts[k][0]); else go();
      };
      next(0);
    });
  }
  const hush = () => { if (synth) { sayGen++; synth.cancel(); hushAt = Date.now(); speaking = []; } };
  // 곡 소개에 쓸 제목·대표 아티스트. 태그가 비어 화면이 채운 「알 수 없는 아티스트」는 읽지 않는다 (제목만 소개)
  const info = (id) => {
    const t = L.byId.get(id); if (!t) return null;
    const a = (t._artists || splitArtists(t.artist))[0] || "";
    return { title: t.title, artist: a === UNKNOWN_ARTIST ? "" : a };
  };
  let skew = 0; // 폰 시계 - 이 기기 시계. 폰·PC가 같은 지점을 듣게 폰 시계를 따른다 (F-23.8)
  const now = () => Date.now() + skew;
  const channels = () => numbered((typeof Prefs !== "undefined" && Prefs.get("radioCh", {})) || {});
  const channel = (id) => channels().find((c) => c.id === id) || null;

  // 대표 아티스트(첫 아티스트)와 앨범 아티스트 (바로 앞 곡과 겹치면 잇지 않는다)
  const artistsOf = (id) => {
    const t = L.byId.get(id); if (!t) return null;
    const al = L.albums.get(t.albumKey);
    return [(t._artists || splitArtists(t.artist))[0], al ? splitArtists(al.artist)[0] : null];
  };
  const partAt = (t) => Daypart.of(new Date(t).getHours());
  // 줄 하나의 곡 판단 (F-23.23). 장르는 화면에 보이는 장르로 (조건 테이프의 장르 칩과 같은 규칙), null이면 그 줄은 없는 셈
  function rowPred(row, part, ost) {
    const v = row.v;
    switch (row.type) {
      case "often": { const s = new Set(partTracks(part || partAt(now())).map((t) => t.id)); return (t) => s.has(t.id); } // part 시간대(없으면 지금)의 시간대 컬렉션(홈)
      case "tapes": { // 고른 내 테이프 중 하나에라도 든 곡. 지워진 테이프는 없는 셈
        const tps = v.map((id) => L.playlists.find((p) => p.id === id)).filter(Boolean);
        if (!tps.length) return null;
        const s = new Set([].concat(...tps.map((p) => p.items || []))); return (t) => s.has(t.id);
      }
      case "works": { // 고른 OST 작품 중 하나에라도 든 곡. OST 모드에서만 (끄면 줄은 남겨 두고 없는 셈), 없어진 작품은 없는 셈
        const ws = typeof ostWork === "function" && ostMode() ? v.map(ostWork).filter(Boolean) : [];
        if (!ws.length) return null;
        const s = new Set([].concat(...ws.map((w) => workTracks(w).map((t) => t.id)))); return (t) => s.has(t.id);
      }
      case "genres": return ruleMatch({ genres: v, genre: row.g }, ost);
      case "decades": return ruleMatch({ decades: v }, ost);
      case "keywords": return ruleMatch({ keywords: v }, ost);
      case "artists": return ruleMatch({ artists: v }, ost);
      case "lang": return (t) => v.includes(t.lg);
      case "fav": return ruleMatch({ fav: true }, ost);
      case "ost": return ruleMatch({ ost: true }, ost);
      case "years": return ruleMatch({ yearFrom: v.from, yearTo: v.to }, ost);
      case "added": return ruleMatch({ addedDays: v }, ost);
    }
    return null;
  }
  // 채널 조건에 맞는 곡인지 (F-23.23): 줄을 위에서부터 차례로, 「아니다」 줄은 마지막에 뺀다. 예전 꼴 조건도 같은 뜻의 줄로 읽는다
  function matcher(rule, part) {
    const ost = ruleOst();
    return combine(rowsOf(rule), (row) => rowPred(row, part, ost));
  }
  // 줄의 값을 글로 (조건 문장·설정 채널 줄에 쓴다). 없어진 테이프·작품은 빼고, 다 없어졌으면 null
  const LANG_NAME = { ko: "한국어", ja: "일본어", en: "영어", etc: "기타 언어" };
  function rowName(row) {
    const v = row.v, dot = (xs) => (xs.length ? xs.join("·") : null);
    switch (row.type) {
      case "genres": return dot((v || []).concat(row.g ? [`「${row.g}」 든 장르`] : []));
      case "tapes": { const n = dot(v.map((id) => (L.playlists.find((p) => p.id === id) || {}).name).filter(Boolean)); return n && `테이프 ${n}`; }
      case "works": { const n = typeof ostWork === "function" && ostMode() ? dot(v.map((k) => (ostWork(k) || {}).name).filter(Boolean)) : null; return n && `작품 ${n}`; }
      case "decades": return dot(v.map((d) => `${d}년대`));
      case "keywords": return `「${v.join("·")}」 든`;
      case "artists": return `아티스트 ${v.join("·")}`;
      case "lang": return dot(v.map((k) => LANG_NAME[k] || k));
      case "fav": return "아끼는 곡";
      case "often": return "그 시간대에 자주 듣는 곡";
      case "ost": return "OST";
      case "years": return `${filled(v.from) ? v.from : ""}~${filled(v.to) ? v.to : ""}년 발매`;
      case "added": return `최근 ${v}일 안에 들인 곡`;
    }
    return null;
  }
  const ruleText = (rule) => rowsText(rowsOf(rule), rowName);
  // 채널의 조건에 맞는 곡 (시각의 시간대에 따라, F-23.6)
  function candsAt(ch) {
    const c = channel(ch); if (!c) return () => [];
    const listOf = (rule, part) => L.tracks.filter(matcher(rule, part)).map((t) => ({ id: t.id, d: t.duration || 0, a: artistsOf(t.id) }));
    return slotCands(c, listOf, partAt);
  }

  async function fetchAir(ch, from, to) {
    const t0 = Date.now(), r = await API.radio(ch, Math.round(from), Math.round(to)), t1 = Date.now();
    if (r && r.now) skew = r.now - (t0 + t1) / 2;
    return r;
  }

  // 지금부터 AHEAD만큼 짜여 있게 한다. 하루 전부터의 편성을 돌려준다 (같은 곡 간격·지금 곡 찾기에 쓴다)
  const gapFixed = new Set(); // 예전 쉼 규칙으로 짠 편성을 한 번 다시 짠 채널
  // got이 있으면 got.near = 폰 재생 서비스가 넣어 두는 앞부분(LOAD)의 편성을 지우거나 새로 붙였는지 (그러면 서비스가 다시 읽어야 한다)
  async function ensure(ch, got) {
    let t = now(), r = await fetchAir(ch, t - DAY, t + AHEAD);
    const t0 = t, near = () => { if (got) got.near = true; };
    if (!gapFixed.has(ch)) { // 쉼이 없거나 예전 쉼 길이로 짠 편성, 끝 시각 15초 안에 시작하는 곡(예전 규칙): 그 자리부터 지우고 지금 규칙으로 다시 짠다 (방송 시간이 끝나 길게 빈 것은 그대로)
      gapFixed.add(ch);
      const I = r.items, i = Math.max(0, at(I, t)), c = channel(ch), on = onAirFrom(c && c.hours);
      for (let k = i; k + 1 < I.length; k++) {
        const g = I[k + 1][0] - (I[k][0] + I[k][2]);
        if ((g >= 0 && g <= REST_MAX + SLACK && !partsOf(g)) || startOn(on, I[k + 1][0]) !== I[k + 1][0]) { await API.radioCut(ch, I[k + 1][0]); r = await fetchAir(ch, t - DAY, t + AHEAD); near(); break; }
      }
    }
    const p = await prune(ch, r, t); if (p) { r = p; near(); }
    const s = await stale(ch, r, t); if (s) { r = s; near(); }
    for (let tries = 0; r.end < now() + AHEAD && tries < 3; tries++) {
      t = now();
      const c = channel(ch), voice = c && { chime: !!c.chime, intro: !!c.intro };
      // 이어 붙일 첫 곡도 앞 곡 뒤 쉼(안내 자리)을 두고 시작한다 — plan이 마지막 곡(r.items) 뒤에 쉼을 둔다 (r.end는 앞 곡이 끝나는 시각)
      const items = plan(candsAt(ch), r.items, Math.max(r.end, t), t + AHEAD, Math.random, artistsOf, onAirFrom(c && c.hours), voice, (id, at) => introText(at, info(id)));
      if (!items.length) break; // 조건에 맞는 곡이 없다 (F-23.11)
      if (items[0][0] < t0 + LOAD) near();
      await API.radioExtend(ch, r.end, items); // 다른 화면이 먼저 붙였으면 붙지 않는다 → 다시 읽어 그것을 쓴다
      r = await fetchAir(ch, t - DAY, t + AHEAD);
    }
    return r.items;
  }

  // 라이브러리에서 빠진 곡(파일이 없어짐)이 지금 곡이나 그 뒤 편성에 있으면, 그 곡부터 뒤를 지운다 → 이어 짜기가 남은 곡으로 다시 짠다.
  // 지금 곡이 빠졌으면 지금 시각부터 다음 곡이 나온다 (F-23.10). 지웠으면 다시 읽은 편성, 아니면 null
  // r: 이미 읽은 편성 (없으면 읽는다). 라이브러리를 아직 읽지 않았으면 모든 곡이 빠진 것처럼 보이므로 하지 않는다
  async function prune(ch, r, t) {
    if (!L.loaded) return null;
    t = t || now();
    if (!r) r = await fetchAir(ch, t - DAY, t + AHEAD);
    const I = r.items, i = at(I, t), k0 = i >= 0 ? i : I.findIndex((x) => x[0] > t);
    const k = k0 < 0 ? -1 : I.findIndex((x, j) => j >= k0 && !L.byId.has(x[1]));
    if (k < 0) return null;
    await API.radioCut(ch, I[k][0]);
    return fetchAir(ch, t - DAY, t + AHEAD);
  }

  // 앞으로 나올 곡이 지금 조건(그 시각의 시간대 조건)에 맞지 않으면 그 곡부터 지운다 → 이어 짜기가 지금 조건으로 다시 짠다 (F-23.10).
  // 예전 규칙(조건 종류끼리 「모두 만족」이던 때)이나 다른 화면이 예전 설정으로 짠 편성이 남지 않게
  // 라이브러리·테이프를 아직 읽지 않았으면 맞는 곡이 없는 것처럼 보이므로 하지 않는다. 지웠으면 다시 읽은 편성, 아니면 null
  async function stale(ch, r, t) {
    if (!L.loaded) return null;
    const I = r.items, k0 = I.findIndex((x) => x[0] > t); // 지금 곡(또는 쉬는 중이면 끝난 곡)은 그대로
    if (k0 < 0) return null;
    let from = null;
    const C = candsAt(ch), ok = {};
    for (let k = k0; k < I.length; k++) {
      const p = partAt(I[k][0]);
      if (!ok[p]) ok[p] = new Set(C(I[k][0]).map((c) => c.id));
      if (!ok[p].has(I[k][1])) { from = I[k][0]; break; }
    }
    if (from == null) return null;
    await API.radioCut(ch, from);
    return fetchAir(ch, t - DAY, t + AHEAD);
  }

  // ───── 신청곡 (F-25) ─────
  // 매일 23시(CUTOFF)에 다음 날 편성이 닫힌다: 23시 전 신청은 다음 날, 23시부터는 모레 방송 (F-25.5·7)
  const CUTOFF = 23;
  const p2 = (n) => String(n).padStart(2, "0");
  const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const dayStart = (key, plus) => { const [y, m, d] = key.split("-").map(Number); return +new Date(y, m - 1, d + (plus || 0)); };
  const reqDay = (t) => { const d = new Date(t); return dayKey(+new Date(d.getFullYear(), d.getMonth(), d.getDate() + (d.getHours() >= CUTOFF ? 2 : 1))); };
  // 그 방송 날 편성을 발표하는 때: 전날 23시
  const announceAt = (key) => { const [y, m, d] = key.split("-").map(Number); return +new Date(y, m - 1, d - 1, CUTOFF); };
  const REQ_REASON = { cond: "채널 성격과 맞지 않는 곡이에요", gone: "곡이 라이브러리에 없어요", ch: "채널이 없어졌어요", late: "편성할 시간이 지났어요" };
  // 신청곡을 놓을 자리 (from~to: 그 방송 날): 그날 편성에 이미 있으면 그 자리(F-25.8), 없으면 그날 그 곡이 조건에 맞는 시각의 곡 중 무작위 한 자리.
  //  앞 곡 뒤 쉼에 안내를 넣어야 하므로 방송이 막 시작하는 첫 곡 자리는 고르지 않는다. C: candsAt
  //  → { k, keep } 또는 { reason: "cond"(조건에 맞지 않음, F-25.9) | "late"(그날 편성할 자리가 없음) }
  function placeReq(items, id, C, from, to, rnd) {
    const inDay = (x) => x[0] >= from && x[0] < to;
    const k0 = items.findIndex((x) => inDay(x) && x[1] === id);
    if (k0 >= 0) return { k: k0, keep: true };
    const day = [], ks = [];
    items.forEach((x, k) => { if (!inDay(x)) return; day.push(k); if (k > 0 && restLike(x[0] - (items[k - 1][0] + items[k - 1][2])) && C(x[0]).some((c) => c.id === id)) ks.push(k); });
    if (!ks.length) return { reason: day.length ? "cond" : "late" };
    return { k: ks[Math.floor(rnd() * ks.length) % ks.length] };
  }
  // 신청 하나를 그 방송 날 편성에 넣는다 → { state: "ok", start } | { state: "fail", reason } | { state: "wait" }(다른 화면과 겹침, 다음에 다시)
  //  고른 자리부터 뒤를 지우고, 신청곡(앞 곡 뒤 쉼에 신청곡 안내) + 그 뒤를 다시 짠다. 그날 남은 편성에는 같은 곡을 다시 넣지 않는다
  async function placeOne(q) {
    const c = channel(q.ch); if (!c) return { state: "fail", reason: REQ_REASON.ch };
    const tr = L.byId.get(q.song); if (!tr) return { state: "fail", reason: REQ_REASON.gone };
    await ensure(q.ch);
    const t0 = now(), r = await fetchAir(q.ch, t0 - DAY, t0 + AHEAD), I = r.items;
    const to = dayStart(q.day, 1), from = Math.max(dayStart(q.day), t0 + 5 * 60000); // 곧 나올 곡은 건드리지 않는다
    const C = candsAt(q.ch), p = placeReq(I, q.song, C, from, to, Math.random);
    if (p.reason) return { state: "fail", reason: REQ_REASON[p.reason] };
    const k = p.k, prev = I[k - 1];
    if (!prev || !restLike(I[k][0] - (prev[0] + prev[2]))) return { state: "ok", start: I[k][0] }; // 방송 첫 곡으로 이미 있던 곡: 자리 그대로 (안내 자리가 없다)
    const voice = { chime: !!c.chime, intro: !!c.intro }, pe = prev[0] + prev[2];
    const say = reqText(pe, info(q.song), q.story);
    const head = [pe + restParts(prev[0], prev[2], voice, sinceOf(I, k - 1), say, true).rest, q.song, Math.round(p.keep ? I[k][2] : tr.duration || I[k][2])];
    const Cx = (t) => (t < to ? C(t).filter((x) => x.id !== q.song) : C(t));
    const more = plan(Cx, I.slice(0, k).concat([head]), head[0] + head[2], now() + AHEAD, Math.random, artistsOf, onAirFrom(c.hours), voice, (id, at) => introText(at, info(id)));
    await API.radioCut(q.ch, I[k][0]);
    const res = await API.radioExtend(q.ch, pe, [head].concat(more));
    return res && res.ok ? { state: "ok", start: head[0] } : { state: "wait" };
  }
  // 23시가 지난 방송 날(놓친 날 포함)의 대기 중인 신청을 편성에 넣는다. 화면이 몇 개 떠 있어도 폰이 신청마다 한 화면에만 맡긴다 (claim)
  let annBusy = false;
  async function announce() {
    if (annBusy || !L.loaded || !API.radioReqs) return 0;
    annBusy = true;
    let n = 0;
    try {
      const t = now(), upto = dayKey(new Date(t).getHours() >= CUTOFF ? t + DAY : t);
      const Q = (await API.radioReqs(dayKey(t - 2 * DAY))) || [];
      for (const q of Q.filter((x) => x.state === "wait" && x.day <= upto)) {
        const cl = await API.radioReqClaim(q.rid);
        if (!cl || !cl.ok) continue;
        let res;
        try { res = await placeOne(q); } catch (e) { console.warn("신청곡 편성", e); res = { state: "wait" }; }
        await API.radioReqDone(Object.assign({ rid: q.rid }, res));
        if (res.state === "ok") { n++; API.radioEdited(q.ch).catch(() => {}); }
      }
    } finally { annBusy = false; }
    return n;
  }
  // 신청하기 (F-25.2·3): t에 신청하면 그 방송 날로. 같은 채널·같은 방송 날에 이미 있으면 폰이 받지 않는다 (F-25.4)
  const request = (ch, song, story) => API.radioReq({ ch, song, day: reqDay(now()), story: String(story || "").trim().slice(0, STORY_MAX) });

  // 지금 방송 중인 곡과 그 지점: { items(지금 곡부터), pos }. 편성이 없으면 null
  // 곡 뒤 쉬는 중이면 다음 곡부터, 몇 ms 뒤에 시작하는지(wait)와 함께
  async function live(ch) {
    const items = await ensure(ch), t = now(), i = at(items, t);
    if (i < 0) return null;
    const pos = Math.max(0, t - items[i][0]);
    if (pos >= items[i][2]) return items[i + 1] ? { items: items.slice(i + 1), pos: 0, wait: Math.max(0, items[i + 1][0] - t) } : null;
    return { items: items.slice(i), pos };
  }

  // 라디오 탭: 채널마다 지금 나오는 곡 id
  async function onAir(ch) {
    const items = await ensure(ch), i = at(items, now());
    return i < 0 ? null : items[i][1];
  }

  // 채널을 한눈에: 방송 시간 「18:00 ~ 02:00」·「00:00 ~ 24:00」(하루 종일), 장르 조건 「록/메탈 · 재즈」 (장르를 걸지 않았으면 「모든 장르」)
  const hh = (n) => String(n).padStart(2, "0") + ":00";
  // 시간대로 정한 것도 시각으로 (붙은 시간대는 한 덩어리, 밤·새벽처럼 자정을 넘는 것도 이어서): 「06:00 ~ 09:00 · 21:00 ~ 24:00」
  const hoursText = (h) => {
    const on = airHours(h);
    if (!on) return "00:00 ~ 24:00";
    if (!Array.isArray(h.parts)) return `${hh(+h.from)} ~ ${hh(+h.to)}`;
    const out = [];
    for (let s = 0; s < 24; s++) {
      if (!on[s] || on[(s + 23) % 24]) continue; // 덩어리의 첫 시각만
      let e = s; while (on[(e + 1) % 24]) e++;
      out.push(`${hh(s)} ~ ${hh(e + 1 > 24 ? (e + 1) % 24 : e + 1)}`);
    }
    return out.join(" · ");
  };
  // 채널의 대표 장르: 「이다」 장르 줄의 장르 (F-23.23, 예전 꼴도 같은 뜻의 줄로)
  const genreText = (c) => {
    const R = rowsOf(c.rule).filter((r) => !r.not && rowOn(r)), g = [].concat(...R.filter((r) => r.type === "genres").map((r) => r.v || []));
    return g.length ? Array.from(new Set(g)).join(" · ") : R.some((r) => r.type === "ost") ? "OST" : "모든 장르";
  };
  // 번호판 색(색상환 각도 0~359): 채널을 만들 때 무작위로 정해 두고, 그 전에 만든 채널은 id로 늘 같은 색
  const hue = (c) => { if (c && c.hue >= 0) return c.hue; let h = 0; for (const ch of String((c && c.id) || "")) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const plate = (c, cls, noView) => `<span class="ch-plate${cls ? " " + cls : ""}" style="--h:${hue(c)}"><small>CH</small><b${noView ? ` id="${noView}"` : ""} data-n="${String(c.no).length}">${c.no}</b></span>`; // data-n: 글자 수 (89.1처럼 길면 숫자를 줄인다)
  // 그 번호를 이미 쓰는 채널 (except 채널은 빼고). 없으면 null
  const taken = (no, except) => channels().find((c) => c.no === no && c.id !== except) || null;
  // 번호는 소수점 아래 첫째 자리까지 (CH 89.1). 비우면 가장 큰 번호의 정수 부분 다음 (F-23)
  const nextNo = () => Math.floor(channels().reduce((m, c) => Math.max(m, c.no), 0)) + 1;
  // 적은 번호 글자 → 번호 (0.1~999.9, 소수 첫째 자리까지). 맞지 않으면 NaN
  const parseNo = (txt) => { const s = String(txt || "").trim(); if (!/^\d{1,3}(\.\d)?$/.test(s)) return NaN; const n = Math.round(+s * 10) / 10; return n >= 0.1 && n <= 999.9 ? n : NaN; };

  // hours: { from, to } 방송 시간 (없으면 24시간, F-23.12), no: 채널 번호 (없으면 가장 큰 번호 다음, F-23.5)
  // slots: { 시간대: 조건 } 시간대별 조건 (없으면 하루 종일 기본 조건, F-23.6)
  // more: 그 밖의 설정 { chime(정시 알림), intro(곡 소개) } (F-23.13·14)
  function create(name, rule, hours, no, h, slots, more) {
    const id = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); // 같은 때 만들어도 겹치지 않게
    Prefs.set({ radioCh: { [id]: Object.assign({ no: no || nextNo(), name, rule, at: Date.now(), hue: h >= 0 ? h : Math.floor(Math.random() * 360) }, hours ? { hours } : {}, slots ? { slots } : {}, more || {}) } });
    return id;
  }

  // 편성에 영향을 주는 채널 설정 (조건·방송 시간·시간대별 조건·안내). 안내를 켜고 끄면 쉼 길이가 바뀌므로 함께 본다
  const planKey = (x) => (x ? JSON.stringify([x.rule, x.hours || null, x.slots || null, !!x.chime, !!x.intro]) : "");

  // 채널 고치기 (F-23.5). 조건·방송 시간·안내가 바뀌면 지금 곡은 끝까지 두고 그다음 편성을 지워 바로 새 설정으로 다시 짠다 (지금 곡 뒤 쉼·안내도 새로).
  // 듣는 기기는 지금 곡을 그대로 두고 다음 곡부터 새 편성을 쓴다: 폰 재생 서비스는 알림(radioEdited)을 받아 곡이 끝난 무음에서 갈아 넣고,
  // PC는 설정이 바뀐 것을 보고(Player._radioCheck) 지금 곡 뒤 순서만 바꾼다 (F-23.5)
  async function update(id, patch) {
    const c = channel(id); if (!c) return false;
    const next = Object.assign({}, c, patch); delete next.id;
    if ("hours" in patch && !patch.hours) delete next.hours; // 24시간 방송으로 바꿈
    if ("slots" in patch && !patch.slots) delete next.slots; // 시간대별 조건을 모두 없앰
    const replan = planKey(c) !== planKey(next);
    Prefs.set({ radioCh: { [id]: next } });
    if (replan) {
      const t = now(), r = await fetchAir(id, t - DAY, t + AHEAD), i = at(r.items, t);
      await API.radioCut(id, i < 0 ? t : r.items[i][0] + r.items[i][2]);
      await ensure(id); // 듣는 기기가 갈아 넣을 때 새 편성이 있게 바로 짠다
      await API.radioEdited(id).catch(() => {}); // 예전 폰 앱엔 없다 → 그 폰은 대기열이 바닥날 때 새 편성으로
    }
    return replan;
  }

  // 채널 지우기: 설정과 편성표를 함께 지운다
  async function remove(id) {
    Prefs.set({ radioCh: { [id]: null } });
    await API.radioCut(id, 0);
  }

  // 지금 틀 수 있는 채널 중 cur 다음·이전 (방송 시간이 아니거나 틀 곡이 없는 채널은 건너뜀, F-23.15). 없으면 null
  // 방송 시간이 아니거나 곡이 없는 채널도 건너뛰지 않는다 (들어가면 조용할 뿐, F-23.15·F-23.19)
  async function step(cur, dir) {
    const c = around(channels(), cur, dir)[0];
    return c ? c.id : null;
  }

  const noise = () => noiseOf(typeof Prefs !== "undefined" ? Prefs.get("radioNoise", null) : null);

  return { TAIL, ROW_TYPES, NO_VALUE, rowOn, rowsOf, combine, rowsText, rowName, ruleText, startHour, NOISES, NOISE_VOL, NOISE_HOP, noiseOf, noiseUrl, noise, HOUR, DAY, REPEAT, GAP, NAME_MAX, AHEAD, plan, onAirFrom, partsOnAir, at, gapAfter, CHIME, CHIME_REST, PAD, MID, INTRO_MIN, INTRO_MAX, REST_MAX, REQ_MAX, STORY_MAX, CUTOFF, fadeGain, restParts, partsOf, restLike, speakMs, cues, introText, reqText, dayKey, dayStart, reqDay, announceAt, placeReq, placeOne, announce, request, REQ_REASON, speakTitle, hourText, josaIga, say, hush, voice, voiceReady, info, slotCands, partAt, numbered, around, now, channels, channel, ensure, prune, live, onAir, hoursText, genreText, matcher, hue, plate, taken, nextNo, parseNo, airHours, create, update, remove, step, planKey };
})();
