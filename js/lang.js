// 곡 언어 (한국어·일본어·영어): 추천 컬렉션(한국어 곡·일본어 곡·영어 곡), 검색어 「jpop」·「일본」 등, 장르로 둘러보기에 쓴다
// 판별 순서: 직접 고른 값(t.lang) → 가사 글자(t.lyrLang, 폰이 가사를 볼 때 알아 둔다) → 제목·앨범·가수 글자
//   → 글자가 라틴 문자뿐이면(케이팝 영어 제목 등) 같은 앨범, 그다음 같은 가수의 다른 곡 대부분을 따른다 → 그래도 없으면 영어
// 한자만 있는 제목은 일본어로 본다(중국어는 가사로만 「기타」가 된다). 곡 수천 개도 한 번 훑는 데 1ms 남짓
"use strict";
const Lang = (() => {
  const DEFS = [
    ["ko", "한국어 곡", "한국어", ["가요", "kpop", "k-pop", "케이팝", "한국", "한국어", "한국어곡", "한국노래", "korean", "korea"]],
    ["ja", "일본어 곡", "일본어", ["jpop", "j-pop", "제이팝", "일본", "일본어", "일본어곡", "일본노래", "japanese", "japan"]],
    ["en", "영어 곡", "영어", ["팝송", "팝", "영어", "영어곡", "영어노래", "미국", "미국노래", "english", "외국", "외국노래"]],
  ];
  const INFO = {}; DEFS.forEach(([k, name, label]) => (INFO[k] = { key: k, name, label }));
  const CODES = DEFS.map((d) => d[0]);
  const PICK = [["", "자동"], ["ko", "한국어"], ["ja", "일본어"], ["en", "영어"], ["etc", "기타"]]; // 곡 화면에서 직접 고르는 값
  const norm = (s) => String(s || "").toLowerCase().replace(/[\s_.\-]+/g, "");
  const WORDS = new Map(); DEFS.forEach(([k, , , ws]) => ws.forEach((w) => WORDS.set(norm(w), k)));

  // 글자 종류 세기: 한글·가나·한자·라틴
  function count(s) {
    const c = { h: 0, k: 0, c: 0, l: 0 };
    for (const ch of String(s || "")) {
      const u = ch.codePointAt(0);
      if ((u >= 0xac00 && u <= 0xd7a3) || (u >= 0x3131 && u <= 0x318e)) c.h++;
      else if ((u >= 0x3041 && u <= 0x30ff) || (u >= 0x31f0 && u <= 0x31ff) || (u >= 0xff66 && u <= 0xff9d)) c.k++;
      else if ((u >= 0x4e00 && u <= 0x9fff) || (u >= 0x3400 && u <= 0x4dbf)) c.c++;
      else if ((u >= 0x41 && u <= 0x5a) || (u >= 0x61 && u <= 0x7a) || (u >= 0xc0 && u <= 0x24f)) c.l++;
    }
    return c;
  }
  // 짧은 글(제목·가수·앨범): 한글이나 가나가 하나라도 있으면 그 말. 라틴 문자뿐이면 "en?"(약한 추정)
  function ofText(s) {
    const c = count(s);
    if (c.h) return "ko";
    if (c.k || c.c) return "ja";
    return c.l ? "en?" : null;
  }
  // 긴 글(가사): 비율로 본다. 폰(LangDetect.java)도 같은 규칙
  function ofLyrics(s) {
    const c = count(s), n = c.h + c.k + c.c + c.l;
    if (n < 20) return null;
    if (c.k >= 10 && c.k >= n * 0.05) return "ja";
    if (c.h >= n * 0.1) return "ko";
    if (c.c >= n * 0.3) return "etc";
    return c.l >= n * 0.5 ? "en" : null;
  }

  // 모든 곡의 t.lg를 매긴다 ("ko"·"ja"·"en"·"etc"·null)
  function assign(tracks, albums, artists) {
    const weak = [];
    for (const t of tracks) {
      const sure = t.lang || t.lyrLang;
      if (sure) { t.lg = sure; t._lgSure = true; continue; }
      const g = ofText(t.title + " " + t.album + " " + t.artist);
      t._lgSure = g === "ko" || g === "ja";
      t.lg = t._lgSure ? g : null;
      if (!t._lgSure) weak.push(t);
    }
    const vote = (list) => {
      const cnt = {}; let best = null, total = 0;
      for (const x of list) if (x._lgSure && x.lg !== "etc") { cnt[x.lg] = (cnt[x.lg] || 0) + 1; total++; }
      for (const k in cnt) if (!best || cnt[k] > cnt[best]) best = k;
      return best && cnt[best] * 2 > total ? best : null; // 확실한 곡 중 과반일 때만
    };
    const cache = new Map();
    const voteOf = (key, list) => { if (!cache.has(key)) cache.set(key, vote(list)); return cache.get(key); };
    for (const t of weak) {
      const a = albums && albums.get(t.albumKey || "none:" + t.album);
      let g = a && a.tracks.length > 1 ? voteOf("a:" + a.key, a.tracks) : null;
      if (!g && artists) {
        const list = [];
        for (const name of t._artists || [t.artist]) { const r = artists.get(name); if (r) list.push(...r.tracks); }
        g = voteOf("r:" + (t._artists || [t.artist]).join(","), list);
      }
      t.lg = g || (ofText(t.title + " " + t.album + " " + t.artist) ? "en" : null);
    }
  }

  // 검색어가 언어 이름이면 그 언어 ("jpop", "일본", "팝송" …)
  const fromQuery = (q) => WORDS.get(norm(q)) || null;

  return { INFO, CODES, PICK, ofText, ofLyrics, assign, fromQuery };
})();
if (typeof window !== "undefined") window.Lang = Lang;
