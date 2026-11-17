// 시간대 컬렉션: 지금 시간대(새벽·아침·낮·저녁·밤)에 자주 듣는 곡. 홈의 추천 컬렉션에 지금 시간대 하나가 나온다
// 폰 DB가 곡별로 몇 시에 들었는지 센 값(L.hours: {곡 id: [0시…23시 횟수]})을 시간대로 묶어 많이 들은 순으로 줄 세운다
"use strict";
const Daypart = (() => {
  // [열쇠, 이름, 시작 시, 끝 시(포함)]
  const DEFS = [
    ["dawn", "새벽", 0, 4],
    ["morning", "아침", 5, 10],
    ["day", "낮", 11, 16],
    ["evening", "저녁", 17, 20],
    ["night", "밤", 21, 23],
  ];
  const INFO = {}; DEFS.forEach(([k, label, from, to]) => (INFO[k] = { key: k, label, name: label + "에 자주 듣는 곡", from, to }));
  const CODES = DEFS.map((d) => d[0]);
  const of = (hour) => (DEFS.find(([, , a, b]) => hour >= a && hour <= b) || DEFS[0])[0];
  const now = (d) => of((d || new Date()).getHours());
  const range = (k) => { const x = INFO[k]; return x ? `${x.from}시~${x.to + 1}시` : ""; };

  // 그 시간대에 들은 곡: 시간대 안 횟수가 많은 순 → 같으면 그 곡을 들은 때 중 이 시간대가 차지하는 비율이 높은 순 → 최근에 들은 순
  function tracks(list, hours, k) {
    const x = INFO[k]; if (!x || !hours) return [];
    const out = [];
    for (const t of list) {
      const h = hours[t.id]; if (!Array.isArray(h)) continue;
      let n = 0, all = 0;
      for (let i = 0; i < 24; i++) { const v = +h[i] || 0; all += v; if (i >= x.from && i <= x.to) n += v; }
      if (n > 0) out.push({ t, n, share: n / all });
    }
    return out.sort((a, b) => b.n - a.n || b.share - a.share || (b.t.lastPlayed || 0) - (a.t.lastPlayed || 0)).map((o) => o.t);
  }
  return { INFO, CODES, of, now, range, tracks };
})();
if (typeof window !== "undefined") window.Daypart = Daypart;
