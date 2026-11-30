// 라디오 채널 (F-23, ADR-0009): 채널마다 편성표가 시계를 따라 24시간 흐르고, 틀면 지금 방송 중인 곡의 그 지점부터 듣는다.
// 채널 설정은 Prefs radioCh = { 채널 id: { name, rule, at } }, 편성표는 폰 DB(/api/radio)에 [시작, 곡 id, 길이]로 저장한다.
// 편성을 짜는 일은 조건 규칙(tapes.js)이 있는 여기서 하고, 폰은 「내가 본 끝」에서만 이어 붙여 편성이 하나로 남게 한다.
// 위쪽(plan·at)은 시험(model_test)에서도 쓰는 순수 함수, 아래쪽은 화면에서만 쓴다 (API·Prefs·라이브러리).
"use strict";
const Radio = (() => {
  const HOUR = 3600e3, DAY = 24 * HOUR;
  const AHEAD = 48 * HOUR; // 지금부터 이만큼은 늘 짜여 있게 한다

  // 편성 짜기: from부터 until을 넘을 때까지 곡을 잇는다. 순서는 규칙 없이 랜덤 (아래 두 규칙을 지키는 곡 중 아무거나)
  //  candsAt(t): t에 편성할 수 있는 곡 [{ id, d(길이 ms), a: [대표 아티스트, 앨범 아티스트] }] (시간대마다 조건이 다를 수 있다)
  //  past: 이미 짜인 편성 [[시작, id, 길이]] (24시간 규칙·바로 앞 곡을 따지려고), artistsOf(id): 편성된 곡의 아티스트들, rnd: () => 0~1
  // 1) 같은 곡은 24시간 안에 다시 넣지 않는다. 맞는 곡이 모두 24시간 안에 나왔을 때만 가장 오래전에 나온 곡부터 (F-23)
  // 2) 바로 앞 곡과 대표·앨범 아티스트 중 하나라도 같으면 바로 잇지 않는다. 1)을 지킬 곡이 이것뿐이면 1)이 먼저
  //  nextOn(t): 방송 시간이면 t, 아니면 다음 방송 시작 시각 (없으면 24시간). 끝 시각 전에 시작한 곡은 끝까지 둔다 (F-23.12)
  function plan(candsAt, past, from, until, rnd, artistsOf, nextOn) {
    if (until <= from) return [];
    const last = new Map();
    let prev = [];
    for (const [s, id] of past || []) { last.set(id, s); prev = artistsOf(id) || []; }
    const seen = (c) => (last.has(c.id) ? last.get(c.id) : -Infinity);
    const out = [];
    for (let t = from; ;) {
      if (nextOn) t = nextOn(t);
      if (t >= until) break;
      const C = candsAt(t).filter((c) => c.d > 0);
      if (!C.length) break; // 이 시각에 맞는 곡이 없다 (F-23.11)
      const clash = (c) => c.a.some((x) => x && prev.includes(x));
      const fresh = (c) => seen(c) <= t - DAY;
      let pool = C.filter((c) => fresh(c) && !clash(c));
      if (!pool.length) pool = C.filter(fresh);
      let pick;
      if (pool.length) pick = pool[Math.floor(rnd() * pool.length) % pool.length];
      else { // 맞는 곡이 모두 24시간 안에 나왔다: 가장 오래전에 나온 곡 (가능하면 앞 곡과 다른 아티스트)
        const ok = C.filter((c) => !clash(c)), P = ok.length ? ok : C;
        pick = P.reduce((b, c) => (seen(c) < seen(b) ? c : b));
      }
      out.push([t, pick.id, pick.d]);
      last.set(pick.id, t); prev = pick.a;
      t += pick.d;
    }
    return out;
  }

  // 방송 시간 { from: 시, to: 시 } (이 기기 시각 기준, to가 from보다 작으면 자정을 넘김, 같거나 없으면 24시간)
  // → t가 방송 시간이면 t, 아니면 다음 방송 시작 시각
  function onAirFrom(hours) {
    const f = hours ? +hours.from : 0, e = hours ? +hours.to : 0;
    if (!hours || !(f >= 0 && f < 24 && e >= 0 && e < 24) || f === e) return (t) => t;
    return (t) => {
      const d = new Date(t), h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
      if (f < e ? h >= f && h < e : h >= f || h < e) return t;
      const s = new Date(t); s.setHours(f, 0, 0, 0);
      if (s.getTime() <= t) s.setDate(s.getDate() + 1);
      return s.getTime();
    };
  }

  // t에 방송 중인 편성의 자리 (없으면 -1). items는 시작 순
  function at(items, t) {
    let lo = 0, hi = items.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1, [s, , d] = items[m];
      if (t < s) hi = m - 1; else if (t >= s + d) lo = m + 1; else return m;
    }
    return -1;
  }

  // ───── 화면에서만 ─────
  let skew = 0; // 폰 시계 - 이 기기 시계. 폰·PC가 같은 지점을 듣게 폰 시계를 따른다 (F-23.8)
  const now = () => Date.now() + skew;
  const channels = () => {
    const all = (typeof Prefs !== "undefined" && Prefs.get("radioCh", {})) || {};
    return Object.entries(all).filter(([, c]) => c && c.name).map(([id, c]) => Object.assign({ id }, c)).sort((a, b) => (a.at || 0) - (b.at || 0));
  };
  const channel = (id) => channels().find((c) => c.id === id) || null;

  // 대표 아티스트(첫 아티스트)와 앨범 아티스트 (바로 앞 곡과 겹치면 잇지 않는다)
  const artistsOf = (id) => {
    const t = L.byId.get(id); if (!t) return null;
    const al = L.albums.get(t.albumKey);
    return [(t._artists || splitArtists(t.artist))[0], al ? splitArtists(al.artist)[0] : null];
  };
  // 채널의 조건에 맞는 곡. 시각마다 묻지만 같은 조건이면 한 번만 거른다
  function candsAt(ch) {
    const c = channel(ch); if (!c) return () => [];
    let memo = null;
    return () => {
      if (!memo) {
        const r = c.rule || {}, pass = ruleMatch(r, r.ost ? ruleOst() : null);
        memo = L.tracks.filter(pass).map((t) => ({ id: t.id, d: t.duration || 0, a: artistsOf(t.id) }));
      }
      return memo;
    };
  }

  async function fetchAir(ch, from, to) {
    const t0 = Date.now(), r = await API.radio(ch, Math.round(from), Math.round(to)), t1 = Date.now();
    if (r && r.now) skew = r.now - (t0 + t1) / 2;
    return r;
  }

  // 지금부터 AHEAD만큼 짜여 있게 한다. 하루 전부터의 편성을 돌려준다 (같은 곡 간격·지금 곡 찾기에 쓴다)
  async function ensure(ch) {
    let t = now(), r = await fetchAir(ch, t - DAY, t + AHEAD);
    for (let tries = 0; r.end < now() + AHEAD && tries < 3; tries++) {
      t = now();
      const c = channel(ch), start = Math.max(r.end, t);
      const items = plan(candsAt(ch), r.items, start, t + AHEAD, Math.random, artistsOf, onAirFrom(c && c.hours));
      if (!items.length) break; // 조건에 맞는 곡이 없다 (F-23.11)
      await API.radioExtend(ch, r.end, items); // 다른 화면이 먼저 붙였으면 붙지 않는다 → 다시 읽어 그것을 쓴다
      r = await fetchAir(ch, t - DAY, t + AHEAD);
    }
    return r.items;
  }

  // 지금 방송 중인 곡과 그 지점: { items(지금 곡부터), pos }. 편성이 없으면 null
  async function live(ch) {
    const items = await ensure(ch), t = now(), i = at(items, t);
    if (i < 0) return null;
    return { items: items.slice(i), pos: Math.max(0, t - items[i][0]) };
  }

  // 라디오 탭: 채널마다 지금 나오는 곡 id
  async function onAir(ch) {
    const items = await ensure(ch), i = at(items, now());
    return i < 0 ? null : items[i][1];
  }

  // hours: { from, to } 방송 시간 (없으면 24시간, F-23.12)
  function create(name, rule, hours) {
    const id = "r" + Date.now().toString(36);
    Prefs.set({ radioCh: { [id]: Object.assign({ name, rule, at: Date.now() }, hours ? { hours } : {}) } });
    return id;
  }

  return { HOUR, DAY, AHEAD, plan, onAirFrom, at, now, channels, channel, ensure, live, onAir, create };
})();
