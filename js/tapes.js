// 테이프·상자 규칙: 어떤 테이프가 있고, 어느 상자에 들어 있고, 무엇을 고칠 수 있는지.
//  - 내가 만든 테이프·상자 (폰 DB: L.playlists, L.boxes)
//  - 아끼는 곡과 시스템 상자의 테이프 (곡 기록으로 그때그때 만든다)
//  - 히스토리 상자의 테이프 (폰 DB에 쌓인 달별 기록: L.history)
// 특별한 테이프를 늘리거나 규칙을 바꿀 때는 이 파일만 고치면 되도록 한곳에 모았다. 화면 코드는 여기서 받아 쓴다.
(function () {
  "use strict";
  window.TapeModel = function (L, U, hooks) {
    const H = hooks || {}; // H.isOst(): 「OST만」 조건에 쓸 판별 함수를 돌려준다 (OST 앨범 목록은 화면 쪽이 안다)
    // H.genre(): { of(t) 화면에 보이는 장르, has(t, g) 장르 g에 드는가 } — 연주곡·OST 모드처럼 태그와 다르게 보이는 장르는 화면 쪽이 안다. 없으면 태그 그대로
    const likedPl = () => ({ id: "liked", name: "아끼는 곡", items: L.tracks.filter((t) => t.fav).sort((a, b) => (b.favAt || b.n) - (a.favAt || a.n)).map((t) => t.id) });

    // ── 시스템 상자: 사용자가 만들지 않아도 늘 있는 상자. 기록으로 저절로 채워지는 테이프들이 들어 있다 ──
    //  - 이름 바꾸기·삭제·테이프 넣고 빼기는 안 되고, 숨기기만 된다 (숨기면 설정에서 다시 켠다. 폰 DB에 저장해 폰·PC가 같이 본다)
    //  - 안의 테이프는 곡을 직접 고칠 수 없고 다른 상자로도 못 옮긴다. 파일로 저장하는 대상도 아니다 (폰 DB에 없는 화면 속 테이프)
    const SYS_BOX = "sys";
    const SYS_TAPES = [
      ["liked", "아끼는 곡", "하트를 누른 곡, 최근에 누른 순"],
      ["top", "단골 곡", "가장 많이 들은 50곡"],
      ["fresh", "새로 들인 곡", "최근 30일 안에 컬렉션에 들어온 곡"],
      ["longago", "오랜만이에요", "예전에 자주 들었지만 90일 넘게 못 들은 곡"],
      ["unheard", "아직 못 들은 곡", "한 번도 듣지 않은 곡"],
      ["onthisday", "그해 오늘", "몇 년 전 이맘때(앞뒤 2주) 컬렉션에 들인 곡"],
      ["dailymix", "오늘의 믹스", "아끼는 곡·단골 곡, 오랜만인 곡, 못 들은 곡을 고루 섞은 30곡. 최근 일주일 안에 들은 곡과 설정에서 뺀 곡은 빼고, 하루 동안 그대로"],
      ["random", "랜덤 테이프", "컬렉션에서 아무렇게나 고른 30곡, 꽂을 때마다 바뀐다"],
    ];
    const SYS_IDS = SYS_TAPES.map((x) => x[0]);
    const isHistTape = (id) => String(id).startsWith("hist-");
    const isSysTape = (id) => SYS_IDS.includes(id) || isHistTape(id); // 시스템·히스토리 상자의 테이프 (편집·옮기기 안 됨)
    // 숨긴 상자는 폰 DB에 (폰에서 숨기면 PC에서도 숨는다)
    const boxHidden = (id) => !!Prefs.get("boxHidden", {})[id];
    const setBoxHidden = (id, on) => Prefs.set({ boxHidden: { [id]: on ? true : null } });
    const sysHidden = () => boxHidden("sys"), histHidden = () => boxHidden("hist");
    // 히스토리 상자: 달마다 그 달에 가장 많이 들은 30곡. 이번 달은 듣는 대로 바뀌고, 다음 달 1일이 되면 그대로 굳는다
    const thisMonth = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
    // 연말 결산은 그해 12월부터 보인다. 12월 동안은 듣는 대로 바뀌고, 해가 넘어가면 그대로 굳는다 (지난해 것은 늘 보인다)
    const yearOpen = (year) => { const m = thisMonth(), cur = m.slice(0, 4); return String(year) < cur || (String(year) === cur && m.slice(5) === "12"); };
    function histTape(id) {
      if (isYearTape(id)) {
        const year = String(id).slice(6), y = (L.years || []).find((x) => x.year === year); if (!y || !y.items.length || !yearOpen(year)) return null;
        const now = year === thisMonth().slice(0, 4);
        return { id, name: `${year}년 연말결산`, desc: `${year}년에 가장 많이 들은 ${y.items.length}곡${now ? " · 12월 동안은 듣는 대로 바뀌고, 해가 넘어가면 확정돼요" : ""}`, items: y.items, system: true, history: true, year };
      }
      const month = String(id).slice(5), h = (L.history || []).find((x) => x.month === month); if (!h) return null;
      const [y, m] = month.split("-"), now = month === thisMonth();
      return { id, name: `${y}.${+m}.`, desc: `${y}년 ${+m}월에 가장 많이 들은 ${h.items.length}곡${now ? " · 이번 달은 듣는 대로 바뀌어요" : ""}`, items: h.items, system: true, history: true, month };
    }
    // 연말 결산 카드: 그해 들은 기록을 모아 본다. 들은 시간은 들은 횟수 × 곡 길이로 어림한다
    function yearRecap(year) {
      const y = (L.years || []).find((x) => x.year === String(year)); if (!y) return null;
      const byId = new Map(L.tracks.map((t) => [t.id, t]));
      const from = new Date(+year, 0, 1).getTime(), to = new Date(+year + 1, 0, 1).getTime();
      let plays = 0, ms = 0; const songs = [], artists = new Map(), albums = new Map();
      for (const [id, n] of y.plays || []) {
        plays += n;
        const t = byId.get(id); if (!t) continue; // 컬렉션에서 빠진 곡은 횟수만 센다
        ms += n * (t.duration || 0);
        songs.push({ t, n });
        for (const a of String(t.artist || "").split(/\s*,\s*/).filter(Boolean)) artists.set(a, (artists.get(a) || 0) + n);
        const ak = t.albumKey || "none:" + t.album;
        const al = albums.get(ak) || { key: ak, title: t.album || "앨범 정보 없음", artist: t.albumArtist || t.artist, t, n: 0 };
        al.n += n; albums.set(ak, al);
      }
      const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => ({ name, n }));
      const months = Array.from({ length: 12 }, (_, i) => +((y.months || {})[String(i + 1).padStart(2, "0")] || 0));
      const best = Math.max(...months), topMonth = best > 0 ? months.indexOf(best) + 1 : 0;
      const met = L.tracks.filter((t) => t.firstPlayed >= from && t.firstPlayed < to); // 그해 처음 들은 곡
      const added = L.tracks.filter((t) => t.addedAt >= from && t.addedAt < to); // 그해 컬렉션에 들인 곡
      return {
        year: String(year), now: String(year) === thisMonth().slice(0, 4), plays, ms, songCount: (y.plays || []).length,
        songs: songs.slice(0, 5), artists: top(artists), albums: [...albums.values()].sort((a, b) => b.n - a.n).slice(0, 5),
        months, topMonth, met: met.length, metTop: met.sort((a, b) => b.plays - a.plays).slice(0, 3), added: added.length, items: y.items,
      };
    }
    // 히스토리 상자: 맨 앞에 연말 결산(해마다 가장 많이 들은 30곡), 그 뒤에 달별 테이프. 둘 다 최근부터
    const isYearTape = (id) => /^hist-y\d{4}$/.test(String(id));
    const histBox = () => ({ id: "hist", name: "히스토리 상자", items: (L.years || []).filter((y) => y.items.length && yearOpen(y.year)).map((y) => "hist-y" + y.year).concat((L.history || []).filter((h) => h.items.length).map((h) => "hist-" + h.month)), system: true, history: true, created: 0, updated: 0 });
    const DAY_MS = 86400000;
    let sysCache = { at: 0, map: new Map() }; // 곡 3천 개를 매번 훑지 않게 잠깐(2초) 기억해 둔다
    // 랜덤 테이프: 씨앗이 같으면 같은 30곡 (상세 화면에서 본 목록 그대로 재생되게). 꽂거나 새로 틀 때 씨앗을 바꾼다
    let randomSeed = (Date.now() % 4294967295) >>> 0;
    const reshuffleTape = (id) => { if (id !== "random") return; randomSeed = (Math.imul(randomSeed, 2654435761) + Date.now()) >>> 0; sysCache.map.delete("random"); };
    // 오늘의 믹스: 최근 7일 안에 들은 곡은 빼고 세 묶음에서 10곡씩 (아끼는 곡+단골 곡 / 오랜만인 곡 / 못 들은 곡, 없으면 가장 적게 들은 50곡).
    //  모자란 몫은 다른 묶음의 남은 곡 → 최근 곡을 뺀 컬렉션에서 무작위로 채운다 (그래도 모자라면 30곡이 안 되더라도 최근 곡은 넣지 않는다).
    //  그날 처음 만든 목록을 폰 DB에 두어 하루 동안 그대로 (듣는 동안 바뀌지 않고, 폰·PC가 같은 목록). 날짜는 이 기기 시간대 기준
    //  설정의 「믹스에서 뺄 곡」 조건(폰 DB mixExclude: 조건 테이프와 같은 꼴의 조건 목록) 중 하나라도 맞는 곡은 처음부터 후보에 넣지 않는다
    const MIX_EACH = 10, MIX_SIZE = 30, MIX_RECENT = 7 * DAY_MS;
    function dailyMix(now) {
      const day = U.dayKey(now), T = L.tracks, out = mixExcluded();
      const has = new Set(T.filter((t) => !out(t)).map((t) => t.id));
      const saved = Prefs.get("dailyMix", null);
      if (saved && saved.day === day && Array.isArray(saved.items)) { const keep = saved.items.filter((x) => has.has(x)); if (keep.length || !T.length) return keep; }
      const rnd = U.seeded(day);
      const fresh = (t) => !(t.lastPlayed && now - t.lastPlayed <= MIX_RECENT); // 최근 7일 안에 듣지 않은 곡
      const old = T.filter((t) => fresh(t) && !out(t)), ids = (arr) => arr.map((t) => t.id);
      const top = old.filter((t) => t.plays).sort((a, b) => b.plays - a.plays || a.n - b.n).slice(0, 50);
      const unheard = old.filter((t) => !t.plays);
      const groups = [
        [...new Set(ids(old.filter((t) => t.fav).concat(top)))],
        ids(old.filter((t) => t.plays >= 3 && t.lastPlayed && now - t.lastPlayed > 90 * DAY_MS).sort((a, b) => b.plays - a.plays).slice(0, 50)),
        unheard.length ? ids(unheard) : ids(old.filter((t) => t.plays).sort((a, b) => a.plays - b.plays || a.n - b.n).slice(0, 50)),
      ];
      const pick = [], seen = new Set();
      const take = (arr, n) => { for (const x of U.pick(arr.filter((x) => !seen.has(x)), n, rnd)) { seen.add(x); pick.push(x); } };
      for (const g of groups) take(g, MIX_EACH);
      if (pick.length < MIX_SIZE) take([].concat(...groups), MIX_SIZE - pick.length);
      if (pick.length < MIX_SIZE) take(ids(old), MIX_SIZE - pick.length); // 그래도 모자라면 최근 곡을 뺀 컬렉션에서 무작위로 (최근 곡은 끝까지 안 넣는다)
      const items = U.pick(pick, pick.length, rnd); // 묶음끼리 섞이게 순서를 흔든다
      if (T.length) { try { Prefs.set({ dailyMix: { day, items } }); } catch (e) {} }
      return items;
    }
    function systemTape(id) {
      if (id === "liked") return Object.assign(likedPl(), { system: true, desc: SYS_TAPES[0][2] });
      const def = SYS_TAPES.find((x) => x[0] === id); if (!def) return null;
      const now = Date.now();
      if (now - sysCache.at > 2000) sysCache = { at: now, map: new Map() };
      if (!sysCache.map.has(id)) {
        const T = L.tracks, ids = (arr) => arr.map((t) => t.id);
        let items = [];
        if (id === "top") items = ids(T.filter((t) => t.plays).sort((a, b) => b.plays - a.plays || (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 50));
        else if (id === "fresh") { const r = T.filter((t) => t.addedAt >= now - 30 * DAY_MS).sort((a, b) => b.n - a.n); items = ids(r.length ? r : T.slice().sort((a, b) => b.n - a.n).slice(0, 30)); }
        else if (id === "longago") items = ids(T.filter((t) => t.plays >= 3 && t.lastPlayed && now - t.lastPlayed > 90 * DAY_MS).sort((a, b) => b.plays - a.plays).slice(0, 50));
        else if (id === "unheard") items = ids(T.filter((t) => !t.plays).sort((a, b) => b.n - a.n).slice(0, 200));
        else if (id === "onthisday") {
          const d = new Date(now), y = d.getFullYear();
          const doy = (x) => Math.floor((Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) - Date.UTC(x.getFullYear(), 0, 0)) / DAY_MS);
          const today = doy(d);
          items = ids(T.filter((t) => { if (!t.addedAt) return false; const a = new Date(t.addedAt); if (a.getFullYear() >= y) return false; const diff = Math.abs(doy(a) - today); return Math.min(diff, 365 - diff) <= 14; }).sort((a, b) => b.addedAt - a.addedAt));
        } else if (id === "random") items = U.pick(T.map((t) => t.id), Math.min(30, T.length), U.seeded(randomSeed));
        else if (id === "dailymix") items = dailyMix(now);
        sysCache.map.set(id, items);
      }
      return { id, name: def[1], desc: def[2], items: sysCache.map.get(id), system: true };
    }
    // 시스템 상자 속 테이프 순서: 사용자가 상자 편집에서 끌어 바꾼 순서(폰 DB). 저장된 순서에 없는 테이프(새로 생긴 것)는 뒤에
    const sysOrder = () => { const saved = Prefs.get("sysOrder", []); const s = Array.isArray(saved) ? saved.filter((id) => SYS_IDS.includes(id)) : []; return s.concat(SYS_IDS.filter((id) => !s.includes(id))); };
    const setSysOrder = (ids) => Prefs.set({ sysOrder: ids.filter((id) => SYS_IDS.includes(id)) });
    const sysBox = () => ({ id: SYS_BOX, name: "시스템 상자", items: sysOrder(), system: true, created: 0, updated: 0 });
    // 화면에 보이는 상자들: 시스템 상자(숨기지 않았으면) + 내가 만든 상자
    const allBoxes = () => (sysHidden() ? [] : [sysBox()]).concat(histHidden() ? [] : [histBox()], L.boxes);
    const tapeById = (id) => isHistTape(id) ? histTape(id) : isSysTape(id) ? systemTape(id) : L.playlists.find((p) => p.id === id);
    const boxOf = (plId) => isHistTape(plId) ? (histHidden() ? null : histBox()) : isSysTape(plId) ? (sysHidden() ? null : sysBox()) : L.boxes.find((b) => b.items.includes(plId));
    const boxTapes = (b) => b.items.filter((id) => b.system || !isSysTape(id)).map(tapeById).filter(Boolean); // 내 상자에 예전에 넣어 둔 아끼는 곡 등은 무시

    // 상자 목록: 시스템 상자 → 히스토리 상자를 늘 맨 앞에, 나머지는 받은 순서 그대로
    const pinSystemBoxes = (list) => list.filter((b) => b.id === "sys").concat(list.filter((b) => b.id === "hist"), list.filter((b) => !b.system));

    // ── 조건 테이프: 조건(rule)을 걸어 두면 곡이 저절로 채워지는 내 테이프. 걸어 둔 조건은 모두 만족해야 한다 ──
    //  rule: { lang, genre, genres, decades, keywords, ost, artists, yearFrom, yearTo, playsMin, playsMax, fav, addedDays, idleDays, sort, limit }
    //  곡 목록은 화면이 조건으로 계산해 폰 DB의 items에 써 넣는다 (파일 저장·상자·재생은 보통 테이프와 똑같이)
    const RULE_SORTS = [["plays", "많이 들은 순"], ["recent", "최근 들은 순"], ["added", "최근 들인 순"], ["title", "제목순"], ["no", "수집 번호순"]];
    const num = (v) => (v === "" || v == null || isNaN(+v) ? null : +v);
    // 아티스트·키워드는 여러 개 (F-05.5). 예전에 하나만 적어 둔 글자 조건(artist·keyword)도 그 하나로 읽는다
    const ruleList = (r, many, one) => (Array.isArray(r[many]) ? r[many] : []).concat(r[one] ? [r[one]] : []).map((x) => String(x).trim()).filter(Boolean);
    // 곡이 조건을 모두 만족하는가 (조건 테이프와 오늘의 믹스 제외 조건이 같이 쓴다)
    function ruleMatch(rule, isOst) {
      const r = rule || {}, now = Date.now();
      const genre = U.norm(r.genre || ""), artists = ruleList(r, "artists", "artist").map(U.norm).filter(Boolean);
      const genres = Array.isArray(r.genres) ? r.genres.filter(Boolean) : [];
      const G = (genre || genres.length) && H.genre ? H.genre() : null;
      const gOf = G ? G.of : (t) => t.genre, gHas = G ? G.has : (t, g) => t.genre === g;
      const yFrom = num(r.yearFrom), yTo = num(r.yearTo), pMin = num(r.playsMin), pMax = num(r.playsMax), added = num(r.addedDays), idle = num(r.idleDays);
      const decades = Array.isArray(r.decades) ? r.decades.map(Number).filter((x) => x > 0) : [];
      // 키워드 (F-05.4): 제목·아티스트·앨범에 든 글자. 초성만 적으면 초성으로. 여러 개면 그중 하나라도 (F-05.5)
      const kws = ruleList(r, "keywords", "keyword").map((k) => ({ q: U.norm(k), cho: U.isChoQuery(k) })).filter((k) => k.q);
      const kwHit = (t) => { const n = U.norm(`${t.title || ""} ${t.artist || ""} ${t.album || ""}`); let c = null; return kws.some((k) => (k.cho ? (c = c || U.chosung(n)) : n).includes(k.q)); };
      return (t) => {
        if (r.lang && t.lg !== r.lang) return false;
        if (genre && !U.norm(gOf(t) || "").includes(genre)) return false; // 예전 글자 조건 (고치면 칩으로 바뀐다)
        if (genres.length && !genres.some((g) => gHas(t, g))) return false; // 고른 장르 중 하나라도
        if (r.ost && !(isOst && isOst(t))) return false;
        if (artists.length) { const a = U.norm(t.artist || ""); if (!artists.some((x) => a.includes(x))) return false; } // 적은 아티스트 중 하나라도 (F-05.5)
        if (decades.length && !(t.year && decades.includes(Math.floor(t.year / 10) * 10))) return false; // 고른 시대 중 하나라도 (F-05.4)
        if (kws.length && !kwHit(t)) return false;
        if ((yFrom != null || yTo != null) && (!t.year || (yFrom != null && t.year < yFrom) || (yTo != null && t.year > yTo))) return false;
        if (pMin != null && (t.plays || 0) < pMin) return false;
        if (pMax != null && (t.plays || 0) > pMax) return false;
        if (r.fav && !t.fav) return false;
        if (added != null && !(t.addedAt >= now - added * DAY_MS)) return false;
        if (idle != null && t.lastPlayed && now - t.lastPlayed <= idle * DAY_MS) return false; // 한 번도 안 들은 곡도 넣는다
        return true;
      };
    }
    function ruleItems(rule, isOst) {
      const r = rule || {};
      const out = L.tracks.filter(ruleMatch(r, isOst));
      const by = {
        plays: (a, b) => (b.plays || 0) - (a.plays || 0) || (b.lastPlayed || 0) - (a.lastPlayed || 0) || a.n - b.n,
        recent: (a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || a.n - b.n,
        added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0) || b.n - a.n,
        title: (a, b) => String(a.title).localeCompare(String(b.title), "ko", { numeric: true }) || a.n - b.n,
        no: (a, b) => a.n - b.n,
      };
      out.sort(by[r.sort] || by.plays);
      const lim = num(r.limit);
      return (lim > 0 ? out.slice(0, lim) : out).map((t) => t.id);
    }
    // 걸어 둔 조건을 짧은 글로 (테이프 화면에 붙인다). noSort면 순서·곡 수는 빼고 조건만
    function ruleSummary(rule, noSort) {
      const r = rule || {}, out = [], has = (v) => num(v) != null;
      const langs = { ko: "한국어", ja: "일본어", en: "영어", etc: "기타 언어" };
      if (r.lang) out.push(langs[r.lang] || r.lang);
      if (r.ost) out.push("OST");
      if (r.genre) out.push(`장르 「${r.genre}」`);
      if (Array.isArray(r.genres) && r.genres.length) out.push(`장르 「${r.genres.join("·")}」`);
      if (Array.isArray(r.decades) && r.decades.length) out.push(r.decades.slice().sort().map((d) => `${d}년대`).join("·"));
      const kws = ruleList(r, "keywords", "keyword"), ars = ruleList(r, "artists", "artist");
      if (kws.length) out.push(`키워드 「${kws.join("·")}」`);
      if (ars.length) out.push(`아티스트 「${ars.join("·")}」`);
      if (has(r.yearFrom) || has(r.yearTo)) out.push(has(r.yearFrom) && has(r.yearTo) ? (+r.yearFrom === +r.yearTo ? `${r.yearFrom}년 발매` : `${r.yearFrom}~${r.yearTo}년 발매`) : has(r.yearFrom) ? `${r.yearFrom}년 이후 발매` : `${r.yearTo}년 이전 발매`);
      if (has(r.playsMin) && has(r.playsMax)) out.push(`${r.playsMin}~${r.playsMax}번 들은 곡`); else if (has(r.playsMin)) out.push(`${r.playsMin}번 이상 들은 곡`); else if (has(r.playsMax)) out.push(`${r.playsMax}번 이하 들은 곡`);
      if (r.fav) out.push("아끼는 곡");
      if (has(r.addedDays)) out.push(`최근 ${r.addedDays}일 안에 들인 곡`);
      if (has(r.idleDays)) out.push(`${r.idleDays}일 넘게 안 들은 곡`);
      if (!out.length) out.push("모든 곡");
      if (noSort) return out;
      const sort = (RULE_SORTS.find((x) => x[0] === r.sort) || RULE_SORTS[0])[1];
      return out.concat(sort + (num(r.limit) > 0 ? ` ${r.limit}곡까지` : ""));
    }
    // 곡을 거르는 조건 칸 (순서·곡 수는 거르지 않는다). 하나도 안 걸린 조건은 모든 곡에 맞으므로 제외 조건으로 두지 않는다
    const RULE_KEYS = ["lang", "genre", "genres", "decades", "keyword", "keywords", "ost", "artist", "artists", "yearFrom", "yearTo", "playsMin", "playsMax", "fav", "addedDays", "idleDays"];
    const ruleHasCond = (r) => !!r && RULE_KEYS.some((k) => r[k] != null && r[k] !== "" && r[k] !== false && !(Array.isArray(r[k]) && !r[k].length));
    // 오늘의 믹스에서 뺄 곡 조건 목록 (폰 DB에 두어 폰·PC가 같이 본다). 조건 하나 안의 칸은 모두 만족해야 맞고, 조건끼리는 하나라도 맞으면 빠진다
    const mixExclude = () => { const v = Prefs.get("mixExclude", []); return Array.isArray(v) ? v.filter(ruleHasCond) : []; };
    function mixExcluded() {
      const list = mixExclude(); if (!list.length) return () => false;
      const isOst = list.some((r) => r.ost) && H.isOst ? H.isOst() : null;
      const fs = list.map((r) => ruleMatch(r, isOst));
      return (t) => fs.some((f) => f(t));
    }
    // 바꾸면 오늘 목록을 새로 뽑는다 (저장해 둔 오늘 목록을 지우고, 다른 기기도 같은 새 목록을 받게)
    function setMixExclude(list) {
      Prefs.set({ mixExclude: list.filter(ruleHasCond), dailyMix: null });
      sysCache.map.delete("dailymix");
    }
    const isRuleTape = (id) => { const p = L.playlists.find((x) => x.id === id); return !!(p && p.rule); };

    // 규칙 (화면 코드는 문자열을 직접 비교하지 말고 이것들을 쓴다)
    const isTempTape = (id) => String(id).startsWith("tmp-"); // 재생 화면에서만 있던 임의 테이프 (메모리에만)
    const isSystemBox = (id) => id === SYS_BOX || id === "hist";
    const canBox = (id) => !isSysTape(id) && !isTempTape(id); // 내 상자에 넣을 수 있는 테이프인가 (= 폰 DB의 테이프)
    const canBoxInto = (boxId) => !isSystemBox(boxId); // 테이프를 넣을 수 있는 상자인가
    const canEditTape = (id) => canBox(id) && !isRuleTape(id); // 곡을 직접 넣고 뺄 수 있는 테이프인가 (조건 테이프는 조건이 채운다)
    const tapeHref = (pl) => (pl.id === "liked" ? "#/liked" : "#/playlist/" + encodeURIComponent(pl.id));

    return { RULE_SORTS, ruleMatch, ruleList, ruleHasCond, mixExclude, setMixExclude, ruleItems, ruleSummary, isRuleTape, isYearTape, yearRecap, setSysOrder, reshuffleTape, isTempTape, isSystemBox, canBox, canBoxInto, canEditTape, tapeHref, likedPl, SYS_BOX, SYS_TAPES, SYS_IDS, isHistTape, isSysTape, boxHidden, setBoxHidden, sysHidden, histHidden, thisMonth, histTape, histBox, systemTape, sysBox, allBoxes, tapeById, boxOf, boxTapes, pinSystemBoxes };
  };
})();
