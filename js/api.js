// 폰의 내장 서버와 이야기하는 층.
(function () {
  "use strict";

  class Unauthorized extends Error {}

  // 이 화면(창)의 이름표. 바꾸는 요청에 붙여 보내면, 폰이 「누가 바꿨는지」를 재생 동기화에 실어 다른 화면만 다시 읽게 한다
  const CLIENT = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  // signal: 끊김을 알아챈 화면이 기다리던 요청을 거둘 때 (F-14.4)
  async function req(method, path, body, signal) {
    const opt = { method, headers: { "X-Client": CLIENT }, credentials: "same-origin" };
    if (signal) opt.signal = signal;
    if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    const res = await fetch(path, opt);
    if (res.status === 401) throw new Unauthorized("PIN이 필요해요");
    if (!res.ok) {
      let msg = res.status + "";
      try { msg = (await res.json()).error || msg; } catch (e) {}
      throw new Error(msg);
    }
    const ct = res.headers.get("Content-Type") || "";
    return ct.includes("json") ? res.json() : res.text();
  }

  const real = {
    status: (signal) => req("GET", "/api/status", undefined, signal),
    pair: (pin) => req("POST", "/api/pair", { pin }),
    library: () => req("GET", "/api/library"),
    lyrics: (id) => req("GET", "/api/lyrics/" + encodeURIComponent(id)),
    revertLyrics: (id) => req("DELETE", "/api/lyrics/" + encodeURIComponent(id) + "?reject=1"),
    setTrack: (id, patch) => req("POST", "/api/track/" + encodeURIComponent(id), patch),
    recentPlays: () => req("GET", "/api/recent-plays"), // 홈 「가장 많이 들은 곡」: 최근 90일 { 곡 id: 횟수 } (F-02.5)
    history: () => req("GET", "/api/history"), // 히스토리 상자: [{ month: "2026-11", items: [곡 id…] }]
    years: () => req("GET", "/api/years"), // 연말 결산: [{ year: "2026", items: [곡 id…], plays: [[곡 id, 횟수]…], months: { "01": 횟수 } }]
    // 라디오 편성표 (F-23): { end, items: [[시작, 곡 id, 길이]], now(폰 시각) }. 이어 붙이기는 저장된 끝이 after와 같을 때만
    radio: (ch, from, to) => req("GET", `/api/radio?ch=${encodeURIComponent(ch)}&from=${from}&to=${to}`),
    radioExtend: (ch, after, items) => req("POST", "/api/radio/extend", { ch, after, items }),
    radioCut: (ch, from) => req("POST", "/api/radio/cut", { ch, from }),
    // 신청곡 (F-25): since(YYYY-MM-DD) 이후 방송 날의 신청들, 신청하기, 발표 맡기(claim)·결과
    radioReqs: (since) => req("GET", `/api/radio/req?since=${encodeURIComponent(since)}`),
    radioReq: (b) => req("POST", "/api/radio/req", b),
    radioReqClaim: (rid) => req("POST", "/api/radioreq/claim", { rid }),
    radioReqDone: (b) => req("POST", "/api/radioreq/done", b),
    radioEdited: (ch) => req("POST", "/api/radio/edited", { ch }), // 채널 설정을 고쳐 지금 곡 뒤 편성을 다시 짰다 (재생 서비스가 다음 곡부터 갈아 넣음)
    hours: () => req("GET", "/api/hours"), // 시간대 컬렉션: { 곡 id: [0시…23시에 들은 횟수] }
    syncFiles: () => req("POST", "/api/sync-files"), // 테이프 저장 폴더에서 밖에서 고친 파일을 반영 → { changed }
    importPlaylist: (name, data) => req("POST", "/api/import-playlist", { name, data }), // PC에서 고른 재생목록 파일(base64) → { ok, id, name, count, saved } | { ok:false, error }
    prefs: () => req("GET", "/api/prefs"), // 기기를 가리지 않는 화면 상태 (js/prefs.js)
    setPrefs: (patch) => req("PUT", "/api/prefs", patch), // 바뀐 부분만. 폰이 합쳐서 전체를 돌려준다
    resetRecords: (what) => req("POST", "/api/reset-records", what), // { plays, favs, history }
    // PC·폰 재생 동기화: 지금 재생 상태 (wait면 바뀔 때까지 최대 20초 기다림), 상태 알리기, 소리 가져오기, 조작 보내기
    now: (ver, wait, signal) => req("GET", "/api/now?ver=" + (ver == null ? -1 : ver) + (wait ? "&wait=1" : ""), undefined, signal),
    nowPublish: (b) => req("POST", "/api/now", b),
    nowClaim: (b) => req("POST", "/api/now/claim", b),
    nowCmd: (b) => req("POST", "/api/now/cmd", b),
    nowSleep: (b) => req("POST", "/api/now/sleep", b), // 수면 타이머 (F-24)
    reportPlay: (id, listenedMs, counted) => req("POST", "/api/plays", { id, listenedMs: Math.round(listenedMs), counted: !!counted }),
    playlists: () => req("GET", "/api/playlists"),
    createPlaylist: (name, items, rule) => req("POST", "/api/playlists", rule ? { name, items: items || [], rule } : { name, items: items || [] }), // rule: 조건 테이프
    updatePlaylist: (id, patch) => req("PUT", "/api/playlists/" + encodeURIComponent(id), patch),
    deletePlaylist: (id) => req("DELETE", "/api/playlists/" + encodeURIComponent(id)),
    boxes: () => req("GET", "/api/boxes"),
    createBox: (name, items) => req("POST", "/api/boxes", { name, items: items || [] }),
    updateBox: (id, patch) => req("PUT", "/api/boxes/" + encodeURIComponent(id), patch),
    deleteBox: (id) => req("DELETE", "/api/boxes/" + encodeURIComponent(id)),
    devImport: () => req("POST", "/api/dev-import"),
    rescan: () => req("POST", "/api/rescan"),
    folders: () => req("GET", "/api/folders"),
    token: () => req("POST", "/api/token"),
    setFolders: (off, autoNew) => req("PUT", "/api/folders", { off, autoNew }),
    artUrl: (albumKey, size) => albumKey ? "/api/art/" + encodeURIComponent(albumKey) + "?s=" + (size || 300) : "",
    streamUrl: (id) => "/api/stream/" + encodeURIComponent(id),
  };

  window.API = Object.assign({}, real);
  window.API.Unauthorized = Unauthorized;
  window.API.clientId = CLIENT;
})();
