// OST: 앨범 제목으로 드라마·영화 OST 앨범을 가려내고, 같은 작품의 여러 앨범(Part 1, 2, 3…·시즌별)을 작품 하나로 묶는다
//  - OST 앨범: 제목에 작품에 딸린 음악이라는 표시가 있음
//      「OST」 낱말(Ghost처럼 다른 낱말 속의 ost는 아님) · original·sound·track이 모두 들어 있음 · 「Soundtrack」 낱말
//      · 「Original … Score」 · 「from the … Series/Film/Movie/Motion Picture/Drama」 (Bridgerton (Covers from the Netflix Original Series) 등)
//    커버 앨범은 뺀다: 제목에 「커버」가 있거나, 「Cover」 낱말이 있는데 작품에 딸렸다는 표시(from the … Series 등)가 없으면
//    (Discover처럼 다른 낱말 속의 cover는 커버가 아님)
//  - 작품 이름: 제목에서 OST 표시(괄호째)와 그 뒤(Part·Vol 번호 등)를 떼어 낸 앞부분. 화면에는 『작품 이름』으로
//    묶는 열쇠는 괄호 속 글·시즌 표시·띄어쓰기·기호를 빼고 만든다 → 「호텔 델루나 (Hotel Del Luna) OST Part.2」와 「호텔 델루나 OST Part 1」,
//    「Bridgerton Season Two (Covers …)」와 「Bridgerton (Covers …)」가 각각 한 작품이 된다
//  - 대표 앨범(앨범아트·이름): 가장 앞 시즌의 Part 1, 없으면 번호가 가장 작은 Part, 그것도 없으면 번호 없는 앨범
//  - 표시가 없는 앨범도 작품 이름이 이미 OST로 잡힌 작품과 같으면 그 작품에 넣는다
//    (「Guardians of the Galaxy: Awesome Mix, Vol. 1」이 「Guardians of the Galaxy (Original Score)」와 한 작품)
//  - 직접 지정(force: { 앨범 열쇠: true | false })이 규칙보다 앞선다 (앨범 메뉴의 「OST에 넣기 · OST에서 빼기」)
//  - 작품에 직접 붙인 앨범(join: { 앨범 열쇠: { w: 작품 열쇠 } })은 규칙·직접 지정보다 앞서 그 작품에 들어간다.
//    원래 앨범들 뒤에 놓고(붙인 앨범끼리는 같은 정렬 규칙), 대표 앨범으로는 고르지 않는다 (작품 화면 메뉴의 「앨범 추가」)
//  - 직접 등록한 작품·이름을 바꾼 작품(made: { 작품 열쇠: { name, made } })은 그 이름으로 보인다. 앨범은 join으로 붙인다 (OST 목록의 「작품 등록」)
//  - 직접 넣은 앨범(OST 표시 없음) 여럿이 제목의 숫자 하나만 다르면 그 숫자를 Part 번호로 보고 한 작품으로 묶는다
//    (「사랑의 노래 1」·「사랑의 노래 2」 → 『사랑의 노래』 Part 1·2). 숫자가 여러 군데여도 바뀌는 곳이 한 군데일 때만.
//    하나뿐이면 속편 번호일 수 있어 그대로 둔다
"use strict";
const Ost = (() => {
  const OST_WORD = /(^|[^a-z0-9])o\.?s\.?t\.?(?=$|[^a-z0-9])/i;
  const SOUNDTRACK = /(^|[^a-z0-9])sound\s*-?\s*tracks?(?=$|[^a-z0-9])/i;
  const SCORE = /original\s+(?:[a-z]+\s+){0,3}score(?=$|[^a-z0-9])/i;
  // 작품에 딸렸다는 표시: from (the) … Series / Film / Movie / Motion Picture / Drama / TV Show
  const FROM_WORK = /(^|[^a-z0-9])from\s+(?:the\s+)?(?:[^()\[\]]{0,40}?\s)?(?:series|film|movie|motion\s+picture|drama|tv\s+show)(?=$|[^a-z0-9])/i;
  const KO_COVER = /커버/;
  const EN_COVER = /(^|[^a-z0-9])covers?(?=$|[^a-z0-9])/i;

  // 작품 음악이라는 표시가 있는지 (커버 여부는 따로)
  const marked = (s) => {
    if (/^\s*sound\s*-?\s*tracks?\s*$/i.test(s)) return false; // 제목이 「Soundtrack」 한 낱말뿐이면 앨범 이름일 뿐
    if (OST_WORD.test(s) || SOUNDTRACK.test(s) || SCORE.test(s) || FROM_WORK.test(s)) return true;
    const l = s.toLowerCase();
    return l.includes("original") && l.includes("sound") && l.includes("track");
  };
  const isCover = (title) => {
    const s = String(title || "");
    return KO_COVER.test(s) || (EN_COVER.test(s) && !FROM_WORK.test(s));
  };
  const isOst = (title) => {
    const s = String(title || "");
    return marked(s) && !isCover(s);
  };
  // 장르 태그가 OST인 곡도 「OST」 장르에 넣는다 (Soundtrack·사운드트랙 등)
  const isOstGenre = (g) => /^(o\.?s\.?t\.?|(original\s*)?(motion\s*picture\s*)?sound\s*tracks?|사운드\s*트랙|영화\s*음악|드라마\s*음악)$/i.test(String(g || "").trim());

  // 제목의 Part·Vol 번호 (없으면 null)
  function partOf(title) {
    const m = String(title || "").match(/(?:part|pt|vol(?:ume)?|파트)\s*\.?\s*(\d+)/i) || String(title || "").match(/o\.?s\.?t\.?\s*(\d+)\s*$/i);
    return m ? +m[1] : null;
  }
  // 시즌 번호 (없으면 null): Season 2 · Season Two · 시즌2 · S2
  const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const SEASON_SRC = "(^|[^a-z0-9])season\\s*(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)(?=$|[^a-z0-9])|시즌\\s*(\\d+)|(^|[^a-z0-9])s(\\d{1,2})(?=$|[^a-z0-9])";
  function seasonOf(title) {
    const m = new RegExp(SEASON_SRC, "i").exec(String(title || ""));
    if (!m) return null;
    const v = (m[2] || m[3] || m[5] || "").toLowerCase();
    return NUM_WORDS[v] || +v || null;
  }
  const noSeason = (s) => String(s || "").replace(new RegExp(SEASON_SRC, "gi"), (m, a, b, c, d) => (a || d || "") + " ");

  // 괄호 한 쌍 (여러 모양)
  const BRACKET = /[\(\[\{（［【〈<]([^\)\]\}）］】〉>]*)[\)\]\}）］】〉>]/g;

  // 작품 이름 (화면에 보일 글). 못 뽑으면 빈 글
  // 번호의 뜻은 자리로 가린다
  //  - OST 표시 앞의 Vol·Part 번호는 작품 이름의 일부(속편 번호): 「Guardians of the Galaxy Vol. 2 (Original Score)」 → 「… Vol. 2」
  //  - OST 표시 뒤의 번호는 그 작품의 몇 번째 앨범(Part): 「100일의 거짓말 OST Part.1」·「Frozen (… Soundtrack) Vol.2」 → 떼어 낸다
  //  - 편집 음반 부제의 번호(「: Awesome Mix Vol. 2」)는 몇 편 것인지: 작품 이름에 번호가 없으면 Vol. 2를 붙인다(1편은 붙이지 않음)
  const HAS_NO = /(?:part|pt|vol(?:ume)?|파트)\s*\.?\s*\d+|(^|\s)\d+\s*$/i;
  const MARK = "\u0001"; // 빼낸 OST 표시 괄호가 있던 자리
  const CUT = /\u0001|(^|[^a-z0-9])(o\.?s\.?t\.?(?=$|[^a-z0-9])|original\b|sound\s*-?\s*tracks?\b|(?:music|songs|covers?)\s+from\b|from\s+the\b)/i;
  const LEAD = /^\s*(\u0001|o\.?s\.?t\.?|original(\s+(motion\s+picture\s+)?sound\s*-?\s*tracks?)?|sound\s*-?\s*tracks?|(?:music|songs|covers?)\s+from(\s+the)?|from\s+the)/i;
  // 괄호 속에 「작품 이름 + OST」가 든 싱글: 「그리운 날 (오늘도 매진했습니다 OST Part 3)」 → 괄호 밖은 곡 제목, 작품은 괄호 속.
  // 괄호 밖에 OST 표시가 없고, 괄호 속 OST·Soundtrack 낱말 앞에 글자(작품 이름)가 있을 때만
  function innerWork(title) {
    const s = String(title || "");
    if (marked(s.replace(BRACKET, " "))) return ""; // 괄호 밖에 이미 OST 표시가 있으면 괄호 밖이 작품
    let found = "";
    s.replace(BRACKET, (m, inner) => {
      if (found || !(OST_WORD.test(inner) || SOUNDTRACK.test(inner))) return m;
      const c = CUT.exec(inner); if (!c) return m;
      const head = inner.slice(0, c.index + (c[1] ? c[1].length : 0)).replace(/^\s*from\s+/i, "");
      if (/\p{L}/u.test(head)) found = workName(inner.replace(/^\s*from\s+/i, "")).replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, "").trim(); // 「From "작품" OST」의 따옴표도 뗀다
      return m;
    });
    return found;
  }
  function workName(title) {
    const inner = innerWork(title); if (inner) return inner;
    let s = String(title || "");
    // OST 표시가 든 괄호는 자리 표시만 남기고 뺀다: (Original Motion Picture Soundtrack), (Covers from the Netflix Original Series), [OST] 등
    s = s.replace(BRACKET, (m, inner) => (marked(inner) || /^\s*(original\s+)?(motion\s+picture\s+)?(sound\s*track|o\.?s\.?t\.?)/i.test(inner) ? " " + MARK + " " : m));
    // OST 표시 앞까지만 (그 뒤의 Part 번호 등은 함께 떨어진다).
    // 표시가 맨 앞이면(「[OST] 그 해 우리는」·「Original Sound Track 1」) 그 표시만 떼고 뒤를 본다
    for (let n = 0; n < 4; n++) {
      const m = CUT.exec(s); if (!m) break;
      const at = m.index + (m[1] ? m[1].length : 0);
      if (/\p{L}/u.test(s.slice(0, at).split(MARK).join(""))) { s = s.slice(0, at); break; }
      s = s.slice(at).replace(LEAD, "");
    }
    s = s.split(MARK).join(" ");
    // 편집 음반 부제(「: Awesome Mix Vol. 2」·「Cosmic Mix」)는 작품 이름이 아니다. 부제의 번호는 몇 편 것인지로 본다
    let mixNo = 0;
    s = s.replace(/(\s*[:\-–—]\s*|\s+)[^\s:]+\s+mix(?:[,\s]*(?:vol(?:ume)?|part|pt)\s*\.?\s*(\d+))?\s*$/i, (m, sep, no) => { mixNo = +no || 0; return ""; });
    s = s.replace(/\s+/g, " ").replace(/[\s\-–—:·,~|/]+$/g, "").replace(/^[\s\-–—:·,~|/]+/g, "");
    if (mixNo > 1 && !HAS_NO.test(s)) s += " Vol. " + mixNo;
    // 닫히지 않은 여는 괄호가 끝에 남았으면 뗀다: 「작품 (」
    s = s.replace(/\s*[\(\[\{（［【〈<]\s*$/, "").trim();
    return /\p{L}/u.test(s) ? s : ""; // 숫자·기호만 남았으면(「Original Sound Track 1」) 작품 이름이 없는 것
  }
  // 묶는 열쇠: 괄호 속 글(영문 병기·방송사 표기 등)·시즌 표시·띄어쓰기·기호를 빼고 소문자로
  function keyOf(name) {
    const base = noSeason(String(name || "").replace(BRACKET, " "));
    const k = base.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    return k || String(name || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  }
  // 화면 이름: 괄호 속 글·시즌 표시는 빼고 (다 빼서 비면 그대로)
  const displayName = (name) => noSeason(String(name || "").replace(BRACKET, " ")).replace(/[\s\-–—:·,~|/]+$/g, "").replace(/\s+/g, " ").trim() || String(name || "").trim();

  // albums: [{ key, title, ... }] → 작품 목록 [{ key, name, albums(시즌·Part 순), rep(대표 앨범) }]
  // 작품 이름을 못 뽑은 앨범(제목이 「OST」뿐 등)은 앨범 하나가 작품 하나
  // 제목에서 idx번째 숫자(와 그 앞의 Part·Vol 같은 말)를 떼어 낸 이름
  function dropNumber(title, idx) {
    const re = /\d+/g; let m, n = 0;
    while ((m = re.exec(title)) && n < idx) n++;
    if (!m) return title;
    const head = title.slice(0, m.index).replace(/(?:part|pt|vol(?:ume)?|파트|no|#)\s*\.?\s*$/i, "");
    return (head + " " + title.slice(m.index + m[0].length))
      .replace(/[\(\[\{（［【〈<]\s*[\)\]\}）］】〉>]/g, " ") // 숫자만 들었던 괄호
      .replace(/\s+/g, " ").replace(/[\s\-–—:·,~|/.]+$/g, "").replace(/^[\s\-–—:·,~|/.]+/g, "").trim();
  }
  // 직접 넣은 앨범 중 숫자 하나만 다른 것끼리: Map(앨범 → { name, no })
  function numberedSiblings(manual) {
    const out = new Map(), buckets = new Map();
    for (const a of manual) {
      const t = String(a.title || ""), runs = t.match(/\d+/g) || [];
      if (!runs.length) continue;
      const sk = keyOf(t.replace(/\d+/g, " ")) + "#" + runs.length; // 숫자를 뺀 나머지가 같고 숫자 개수도 같아야
      if (!buckets.has(sk)) buckets.set(sk, []);
      buckets.get(sk).push({ a, t, runs });
    }
    for (const B of buckets.values()) {
      if (B.length < 2) continue;
      // 앨범마다 값이 다른 숫자 자리가 딱 한 군데여야 한다 (숫자가 여러 군데 있어도 바뀌는 곳이 하나면 된다)
      const diff = B[0].runs.map((v, i) => i).filter((i) => B.some((x) => +x.runs[i] !== +B[0].runs[i]));
      if (diff.length !== 1) continue;
      const idx = diff[0];
      const name = dropNumber(B[0].t, idx);
      if (!/\p{L}/u.test(name)) continue;
      for (const x of B) out.set(x.a, { name, no: +x.runs[idx] });
    }
    return out;
  }

  function group(albums, force, join, made) {
    const F = force || {}, J = join || {}, by = new Map(), rest = [], manual = [];
    const add = (k, a) => { let w = by.get(k); if (!w) by.set(k, (w = { key: k, albums: [] })); w.albums.push(a); };
    const pinned = new Set(); // 작품에 직접 붙인 앨범
    for (const a of albums) {
      const j = J[a.key];
      if (j && j.w) { add(j.w, a); pinned.add(a); continue; }
      if (F[a.key] === false) continue; // 직접 뺀 앨범
      if (F[a.key] !== true && !isOst(a.title)) { if (!isCover(a.title)) rest.push(a); continue; }
      if (!isOst(a.title)) { manual.push(a); continue; } // 표시 없이 직접 넣은 앨범은 아래에서
      const wn = workName(a.title);
      add(wn ? "w:" + keyOf(wn) : "a:" + a.key, a);
    }
    const sib = numberedSiblings(manual);
    for (const a of manual) {
      const s = sib.get(a), wn = s ? s.name : workName(a.title);
      add(wn ? "w:" + keyOf(wn) : "a:" + a.key, a);
    }
    // 표시는 없지만 작품 이름이 이미 OST로 잡힌 작품과 같은 앨범 (대표 앨범으로는 고르지 않는다)
    const joined = new Set();
    for (const a of rest) {
      const wn = workName(a.title), k = wn && "w:" + keyOf(wn);
      if (k && by.has(k)) { add(k, a); joined.add(a); }
    }
    const out = [];
    for (const w of by.values()) {
      const parts = w.albums.map((a) => ({ a, s: seasonOf(a.title) || 1, p: sib.has(a) ? sib.get(a).no : partOf(a.title) }));
      parts.sort((x, y) => x.s - y.s || (x.p == null ? 0 : x.p) - (y.p == null ? 0 : y.p) || String(x.a.title).localeCompare(String(y.a.title), "ko", { numeric: true }));
      // 직접 붙인 앨범은 원래 앨범들 뒤에 (붙인 앨범끼리는 위와 같은 순서)
      if (pinned.size) parts.splice(0, parts.length, ...parts.filter((x) => !pinned.has(x.a)), ...parts.filter((x) => pinned.has(x.a)));
      const base0 = parts.filter((x) => !pinned.has(x.a)), own = base0.filter((x) => !joined.has(x.a));
      const pool = own.length ? own : base0.length ? base0 : parts;
      const first = pool.filter((x) => x.s === pool[0].s); // 가장 앞 시즌
      const numbered = first.filter((x) => x.p != null).sort((x, y) => x.p - y.p);
      const rep = (first.find((x) => x.p === 1) || numbered[0] || first[0]).a;
      const base = sib.has(rep) ? sib.get(rep).name : workName(rep.title);
      w.albums = parts.map((x) => x.a);
      w.rep = rep;
      w.name = base ? `『${displayName(base)}』` : rep.title; // 작품 이름은 겹낫표로 (안쪽 공백 없이). 작품 이름을 못 뽑았으면 앨범 제목 그대로
      const mk = made && made[w.key]; if (mk && mk.name) { w.name = `『${mk.name}』`; if (mk.made) w.made = true; } // 직접 등록했거나 이름을 바꾼 작품
      out.push(w);
    }
    return out;
  }

  return { isOst, isCover, isOstGenre, partOf, seasonOf, workName, keyOf, displayName, group };
})();
if (typeof window !== "undefined") window.Ost = Ost;
