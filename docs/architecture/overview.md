# 아키텍처 개요: 테이프 박스 (tape-box)

| 항목 | 내용 |
|---|---|
| 작성자 | 템플릿 도입 시 코드에서 역방향 작성 |
| 상태 | Implemented |
| 관련 spec | [SPEC](../SPEC.md) |
| 최종 수정 | 2026-11-25 |

## 1. 개요

폰에 저장된 mp3를 "수집한 작품"처럼 듣는 플레이어다. **폰이 원본**이다. 폰 앱이 음원을 스캔하고 기록·테이프(재생목록)를 SQLite에 두며, 내장 서버로 화면(HTML/JS)과 API를 내준다. 폰 화면은 WebView로, PC는 같은 Wi-Fi에서 PC 프로그램(pywebview 창) 또는 브라우저로 같은 화면에 접속한다.

## 2. 목표와 비목표

- 목표: 인터넷·계정 없이 폰과 같은 Wi-Fi의 PC만으로 동작한다. 화면 코드는 한 벌이다.
- 비목표: 클라우드 동기화, 스트리밍 서비스 연동, PC를 원본으로 쓰는 것.

## 3. 시스템 컨텍스트

```mermaid
flowchart LR
  User([사용자]) --> Phone[폰 앱 WebView]
  User --> PC[PC 프로그램 / 브라우저]
  Phone -->|http 127.0.0.1:8642| Server[폰 내장 서버 WebServer]
  PC -->|중계 127.0.0.1:8662| Relay[pc/phonelink.py]
  Relay -->|https 8644 + 지문 고정 + PIN| Server
  Server --> Db[(SQLite Db)]
  Server --> MS[(MediaStore mp3)]
  PC --> LS[싱크 가사 생성기 TapeBox-LyricSync]
  LS -->|만든 LRC 보내기| Server
```

## 4. 구성 요소

| 구성 요소 | 위치 | 책임 | 의존 |
|---|---|---|---|
| 화면 | `index.html`, `css/`, `js/` | 홈·컬렉션·앨범·테이프·검색·설정 화면 | 폰 API (`js/api.js`) |
| 화면 규칙 | `js/tapes.js`, `js/ost.js`, `js/prefs.js`, `js/daypart.js`, `js/lang.js` | 테이프·상자, OST 판별·묶기, 화면 상태 합치기 | `js/util.js` |
| 재생(화면 쪽) | `js/player.js` | 대기열·셔플. 폰은 Media3(NativeEngine), PC는 `<audio>`(WebEngine) | 폰 API |
| 폰 스캔 | `Library`, `FolderFilter`, `LangDetect` | MediaStore 스캔, 폴더 필터, 고정 곡 id | MediaStore |
| 폰 저장 | `Db` | 수집 번호·재생 기록·테이프·상자·가사·화면 상태(kv) | SQLite |
| 재생목록 연동 | `PlaylistImport`, `PlaylistExport` | 다른 플레이어 재생목록 가져오기, 테이프를 .m3u8로 쓰기 | 파일 시스템 |
| 재생 | `PlaybackService`, `TapeWidget` | Media3 재생, 기록, 홈 화면 위젯 | Media3 |
| 서버 | `WebServer`, `NowSync`, `TlsCert`, `ServerService` | http(폰 화면)·https(PC) 서버, 재생·데이터 동기화 버전, 자체 서명 인증서 | Db, Library |
| PC 프로그램 | `pc/tape_player.py`, `pc/phonelink.py` | 폰 찾기, 지문 고정 https 중계, 창 띄우기 | pywebview |
| 싱크 가사 | `pc/lyricsync.py`, `pc/lyricsync_worker.py` | 별도 Python 환경 설치, demucs+Whisper로 LRC 생성 | uv, PyTorch |
| 개발 서버 | `pc/devserver.py`, `dev.bat`, `android/debug.ps1` | 화면 파일은 저장소에서, API는 adb forward로 폰에서 | adb |

## 5. 데이터 모델

- 원본은 폰 SQLite(`Db`). 테이블: `meta`(곡별 수집 번호·기록·메모), `playlists`, `boxes`, `month_plays`·`hour_plays`(기간별 재생 기록), `lyrics`·`lyrics_rejected`(PC가 만든 시간 가사), `kv`(화면 상태·설정)
- 곡 id는 제목·아티스트·앨범·길이로 만든 고정 키다. 파일이 옮겨지거나 다시 스캔돼도 기록이 유지된다. 컬렉션에서 빠진 곡의 기록도 남는다
- PC는 `%APPDATA%\tape-player`에 연결 설정(폰 지문·지난 주소), WebView 쿠키, 보낼 재생목록만 둔다

## 6. 주요 흐름

```mermaid
sequenceDiagram
  participant P as PC 창
  participant R as 중계(phonelink)
  participant S as 폰 서버
  P->>R: 화면·API 요청 (127.0.0.1:8662)
  R->>S: https 8644 (인증서 지문 확인)
  S-->>R: 응답 (PIN 짝 맺은 쿠키 확인)
  R-->>P: 응답
  loop 재생 동기화
    P->>S: /api/now
    S-->>P: 재생 상태 + dataVer·libVer
    Note over P: 남이 올린 dataVer/libVer면 다시 읽기
  end
```

## 7. 인터페이스 / API

- 폰 서버 HTTP API (`js/api.js`가 감쌈): `/api/library`, `/api/stream/`, `/api/art/`, `/api/lyrics/`, `/api/track/`, `/api/playlists`, `/api/boxes`, `/api/history`, `/api/plays`, `/api/hours`, `/api/years`, `/api/prefs`, `/api/folders`, `/api/rescan`, `/api/now`(+`/claim`, `/cmd`), `/api/import-playlist`, `/api/sync-files`, `/api/pair`, `/api/token`, `/api/status`, `/api/reset-records`
- 요청 헤더 `X-Client`: 창마다 하나. 누가 데이터를 바꿨는지 구분한다
- 파일 형식: 내보내는 `.m3u8`에는 `#TAPEBOX:` 표시가 붙는다(다시 가져오지 않음). 시간 가사는 LRC

## 8. 검토한 대안

사후 기록이라 비교 기록은 없다. 주요 결정은 사후 ADR로 남겼다: [0002 폰 원본](../adr/0002-phone-is-source-of-truth.md), [0003 화면 한 벌](../adr/0003-single-web-ui.md), [0004 https 지문 고정](../adr/0004-pc-link-https-pinning.md), [0005 고정 곡 id](../adr/0005-stable-track-id.md)

## 9. 횡단 관심사

- 보안: 폰 화면용 http는 127.0.0.1에만 연다. PC용은 https(EC P-256 자체 서명)와 처음 붙은 기기의 지문 고정, PIN 6자리 짝 맺기를 쓴다
- 동기화: `NowSync`의 `dataVer`·`libVer`로 다른 화면에 변경을 알린다
- 오프라인: 글꼴을 앱 안에 넣어 인터넷 없이 동작한다
- 테스트 전략: 규칙은 `tests/model_test.js`(node vm), 화면은 `tests/ui_smoke.py`(가짜 API + playwright), 동기화는 `sync_test.py`, 연결은 `phonelink_test.py`, PC 기동은 `pc_smoke.py`, 폰 DB는 Robolectric

## 10. 배포와 마이그레이션

- `vX.Y.Z` 태그를 push하면 `.github/workflows/release.yml`이 돈다. 시험 → 서명 APK → PyInstaller + Inno Setup 설치 파일 → GitHub 릴리즈
- 폰 DB 스키마는 `Db`에서 버전별로 올린다. PC 새 버전은 설치 파일이 기존 설치를 덮어쓴다

## 11. 열린 질문

- [ ] push·PR 때 도는 CI가 없다 (시험은 릴리즈 태그 때만 돈다)
