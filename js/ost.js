// OST: 앨범 제목으로 OST 앨범을 가려내고, 같은 작품의 여러 앨범(Part 1, 2, 3…)을 작품 하나로 묶는다
//  - OST 앨범: 제목에 「OST」라는 낱말이 있거나(Ghost처럼 다른 낱말 속의 ost는 아님), original·sound·track이 모두 들어 있음
//    단, 제목에 「커버」(Cover 낱말)가 있으면 OST를 다시 부른 커버 앨범으로 보고 뺀다 (Discover처럼 다른 낱말 속의 cover는 아님)
//  - 작품 이름: 제목에서 OST·Original Soundtrack 표시와 그 뒤(Part·Vol 번호 등)를 떼어 낸 앞부분
//    「호텔 델루나 (Hotel Del Luna) OST Part.2」와 「호텔 델루나 OST Part 1」이 한 작품이 되도록, 묶는 열쇠는 괄호 속 글과 띄어쓰기·기호를 빼고 만든다
//  - 대표 앨범(앨범아트·이름): Part 1, 없으면 번호가 가장 작은 Part, 그것도 없으면 번호 없는 앨범
"use strict";
const Ost = (() => {
  const OST_WORD = /(^|[^a-z0-9])o\.?s\.?t\.?(?=$|[^a-z0-9])/i;
  const COVER = /커버|(^|[^a-z0-9])covers?(?=$|[^a-z0-9])/i;
  const isOst = (title) => {
    const s = String(title || "");
    if (COVER.test(s)) return false;
    if (OST_WORD.test(s)) return true;
    const l = s.toLowerCase();
    return l.includes("original") && l.includes("sound") && l.includes("track");
  };
  // 장르 태그가 OST인 곡도 「OST」 장르에 넣는다 (Soundtrack·사운드트랙 등)
  const isOstGenre = (g) => /^(o\.?s\.?t\.?|(original\s*)?(motion\s*picture\s*)?sound\s*tracks?|사운드\s*트랙|영화\s*음악|드라마\s*음악)$/i.test(String(g || "").trim());

  // 제목의 Part·Vol 번호 (없으면 null)
  function partOf(title) {
    const m = String(title || "").match(/(?:part|pt|vol(?:ume)?|파트)\s*\.?\s*(\d+)/i) || String(title || "").match(/o\.?s\.?t\.?\s*(\d+)\s*$/i);
    return m ? +m[1] : null;
  }

  // 작품 이름 (화면에 보일 글). 못 뽑으면 빈 글
  function workName(title) {
    let s = String(title || "");
    // OST 표시만 든 괄호는 통째로 뺀다: (Original Motion Picture Soundtrack), [OST] 등
    s = s.replace(/[\(\[\{（［【〈<]([^\)\]\}）］】〉>]*)[\)\]\}）］】〉>]/g, (m, inner) => (isOst(inner) || /^\s*(original\s+)?(motion\s+picture\s+)?(sound\s*track|o\.?s\.?t\.?)/i.test(inner) ? " " : m));
    // OST·Original 앞까지만
    const cut = s.search(/(^|[^a-z0-9])(o\.?s\.?t\.?(?=$|[^a-z0-9])|original\b|soundtrack\b)/i);
    if (cut > 0) s = s.slice(0, cut + (/[^a-z0-9]/i.test(s[cut]) ? 1 : 0));
    else if (cut === 0) s = s.replace(/^\s*(o\.?s\.?t\.?|original\s+(motion\s+picture\s+)?sound\s*track)\s*/i, "");
    // 남은 Part 번호·이음표 정리
    s = s.replace(/(?:part|pt|vol(?:ume)?|파트)\s*\.?\s*\d+.*$/i, "");
    s = s.replace(/[\s\-–—:·,~|/]+$/g, "").replace(/^[\s\-–—:·,~|/]+/g, "");
    // 닫히지 않은 여는 괄호가 끝에 남았으면 뗀다: 「작품 (」
    s = s.replace(/\s*[\(\[\{（［【〈<]\s*$/, "").trim();
    return /\p{L}/u.test(s) ? s : ""; // 숫자·기호만 남았으면(「Original Sound Track 1」) 작품 이름이 없는 것
  }
  // 묶는 열쇠: 괄호 속 글(영문 병기·방송사 표기 등)과 띄어쓰기·기호를 빼고 소문자로
  function keyOf(name) {
    const noParen = String(name || "").replace(/[\(\[\{（［【〈<][^\)\]\}）］】〉>]*[\)\]\}）］】〉>]/g, " ");
    const k = noParen.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    return k || String(name || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  }
  // 화면 이름: 괄호 속 글은 빼고 (다 빼면 비면 그대로)
  const displayName = (name) => String(name || "").replace(/\s*[\(\[\{（［【〈<][^\)\]\}）］】〉>]*[\)\]\}）］】〉>]\s*/g, " ").replace(/\s+/g, " ").trim() || String(name || "").trim();

  // albums: [{ key, title, ... }] → 작품 목록 [{ key, name, albums(Part 순), rep(대표 앨범) }]
  // 작품 이름을 못 뽑은 앨범(제목이 「OST」뿐 등)은 앨범 하나가 작품 하나
  function group(albums) {
    const by = new Map();
    for (const a of albums) {
      if (!isOst(a.title)) continue;
      const wn = workName(a.title);
      const k = wn ? "w:" + keyOf(wn) : "a:" + a.key;
      let w = by.get(k);
      if (!w) by.set(k, (w = { key: k, albums: [] }));
      w.albums.push(a);
    }
    const out = [];
    for (const w of by.values()) {
      const parts = w.albums.map((a) => ({ a, p: partOf(a.title) }));
      parts.sort((x, y) => (x.p == null ? 0 : x.p) - (y.p == null ? 0 : y.p) || String(x.a.title).localeCompare(String(y.a.title)));
      const numbered = parts.filter((x) => x.p != null).sort((x, y) => x.p - y.p);
      const rep = (parts.find((x) => x.p === 1) || numbered[0] || parts[0]).a;
      const base = workName(rep.title);
      w.albums = parts.map((x) => x.a);
      w.rep = rep;
      w.name = (base ? displayName(base) : rep.title) + (base ? " OST" : "");
      out.push(w);
    }
    return out;
  }

  const isCover = (title) => COVER.test(String(title || ""));
  return { isOst, isCover, isOstGenre, partOf, workName, keyOf, displayName, group };
})();
if (typeof window !== "undefined") window.Ost = Ost;
