# 계획: F-19 태그를 고친 곡의 기록 잇기

| 항목 | 내용 |
|---|---|
| 이슈 | — (GitHub 이슈 없이 진행, main 직접 커밋) |
| 기능 | F-19 ([SPEC](../SPEC.md)) |
| 관련 문서 | ADR-0005 (곡 id), ADR-0002 (폰이 원본), ADR-0006 (이번에 추가) |
| 상태 | Dropped (2026-11-26) |

동작은 SPEC.md에만 있다 — 이 문서에 수용 기준을 다시 쓰지 않는다. 구현 중 시나리오·범위가 바뀌면 이 문서가 아니라 SPEC.md를 같은 커밋에서 고치고 변경 이력에 남긴다. 완료하면 이 문서 상태를 Done으로, 기능의 시나리오가 모두 끝났으면 SPEC.md 기능 상태도 Done으로 바꾼다.

## 목표

태그를 고쳐 곡 키가 바뀌어도 같은 파일이면 스캔 때 기록이 저절로 이어지고, 경로까지 바뀐 곡은 곡 메뉴에서 빠진 곡을 골라 기록을 가져올 수 있다.

## 구현할 시나리오

- [x] F-19.1 같은 파일의 태그를 고치면 자동으로 잇기
- [x] F-19.2 둘 다 기록이 있으면 합치기
- [x] F-19.3 경로가 다르면 자동으로 잇지 않음
- [ ] F-19.4 빠진 곡의 기록을 직접 가져오기
- [x] F-19.5 고를 곡 찾기
- 사람 확인으로 보낼 `(수동)` 시나리오: 없음. 다만 실제 폰에서 태그 편집 앱으로 고친 뒤 다시 스캔하는 확인은 사람 확인에 둔다

## 현재 상태 (Explore 결과)

- 관련 파일: `Library.java`(스캔, `keyOf`, 수집 번호 붙이기 직전), `Db.java`(스키마 v9, `meta`·`month_plays`·`hour_plays`·`lyrics`·`lyrics_rejected`·`playlists.items`), `WebServer.java`(API), `js/modals.js`(`trackMenu`), `js/api.js`, `tests/fake/mock.js`, `android/app/src/test/.../DbTest.java`, `tests/ui_smoke.py`
- 현재 동작: 스캔 때 `meta`에 없는 키는 새 곡으로 보고 `assignNumbers`로 새 번호를 준다. 빠진 곡의 `meta` 행은 남지만 **키 말고는 아무것도 남지 않는다**(제목·경로 없음).
- 제약·주의점:
  - 키가 바뀐 걸 알아채려면 "키마다 마지막으로 본 경로"가 필요하다 → 새 테이블 `seen`(key, path, title, artist, album, duration, seen_at). DB v10.
  - 빠진 곡 목록에 이름을 보여 주는 것도 `seen`에 기대므로, **업그레이드 전에 이미 빠져 있던 곡은 이름을 모른다** → 목록에 「이름 모름 · 수집 번호 · 재생 n회」로 보인다. 업그레이드 뒤 첫 스캔부터 `seen`이 쌓이므로 그 이후에 고친 곡은 자동으로 잇는다.
  - 자동 잇기는 `assignNumbers`보다 먼저 해야 새 번호가 생기지 않는다.
  - 옛 키가 이번 스캔에도 있으면(같은 경로를 다른 파일이 차지한 경우 등) 잇지 않는다.
  - 테이프 이어 듣기 자리(`kv`의 화면 상태)는 하루만 유효해서 옮기지 않는다.
  - 데이터를 바꾸므로 `NowSync`의 `dataVer`를 올린다. 테이프 곡이 바뀌면 내보낸 `.m3u8`도 다시 쓴다(`PlaylistExport` 기존 경로 사용).

## 구현 단계

1. [x] ADR-0006 「태그가 바뀐 곡은 파일 경로 기록으로 찾아 기록을 옮긴다」 작성 (키 방식은 그대로, `seen` 테이블 추가, 합치는 규칙은 SPEC F-19 참조)
2. [x] `Db`: v10에 `seen` 테이블, `mergeRecords(oldKey, newKey)` 한 트랜잭션 — `meta` 합치기(SPEC 규칙), `month_plays`·`hour_plays` 더하기, `lyrics`·`lyrics_rejected` 예전 우선, `playlists.items` 키 바꾸기(한 테이프에 둘 다 있으면 예전 자리만), 옛 키 행 지우기. 시험: DbTest `f19_2_*` (F-19.2)
3. [x] `Library`: 스캔 결과로 `seen` 갱신, 자동 잇기 짝을 고르는 순수 함수 `relinkPairs(현재 곡, seen, meta)` → `assignNumbers` 전에 `mergeRecords`. 시험: `f19_1_*`(같은 경로 → 이어짐, 번호 유지), `f19_3_*`(다른 경로 → 새 번호, 옛 기록 남음), 옛 키가 아직 있으면 잇지 않음 (F-19.1, F-19.3)
4. [x] 빠진 곡 목록과 비슷한 순서: `Library.missingFor(id)` — 길이 차이·제목/아티스트 비슷함으로 점수, 이름 모르는 곡은 뒤로. API `GET /api/track/<id>/missing`, `POST /api/track/<id>/adopt {from}` (dataVer 올림). 시험: 순서 규칙 단위 시험 (F-19.5)
5. [ ] 화면: `js/api.js`에 두 요청, `trackMenu`에 「예전 곡의 기록 가져오기」, 고르는 창(목록·검색·빈 목록 안내·확인 후 합치기). `tests/fake/mock.js`에 두 요청. 시험: ui_smoke 「F-19.4 예전 곡의 기록 가져오기」, 「F-19.5 빠진 곡 없음 안내」
6. [ ] 문서: README 「구조」, overview 데이터 모델(`seen`), CHANGELOG `[Unreleased]`, SPEC F-19 Done

## 검증 방법

- 자동: AGENTS.md 「테스트 전체」 + `cd android && ANDROID_HOME="$LOCALAPPDATA/Android/Sdk" ./gradlew testDebugUnitTest --tests "*DbTest"`
- Claude 실행 확인: 가짜 API로 화면을 띄워 곡 메뉴 → 기록 가져오기 창 → 고르기 → 재생 횟수·수집 번호가 바뀐 화면 확인 (ui_smoke)
- 사람 확인: 실제 폰에서 기록이 있는 곡의 태그를 고친 뒤 다시 스캔 → 수집 번호·재생 횟수가 그대로인지. 파일을 다른 폴더에 새로 받아 직접 가져오기

## 범위 밖

- 곡 키 만드는 방식 바꾸기 (ADR-0005 유지)
- 업그레이드 전에 이미 빠져 있던 곡의 이름 되살리기
- 한 번 합친 기록 되돌리기
- 여러 곡을 한꺼번에 잇는 창 (곡마다 하나씩)

## 진행 기록

### 2026-11-26
- 사람 판단으로 F-19 전체 취소. 직접 가져오기가 쓰일 상황이 드물다는 이유. 1~4단계 커밋(1e25dc4·dd6c425·5d11077·4a0cfcb)의 코드를 revert로 되돌리고 문서는 취소 표시로 남김
- 참고: 되돌린 코드는 DB 버전을 10으로 올렸었다. 그 빌드를 설치한 기기는 없지만, 혹시 있다면 디버그 빌드는 `onDowngrade`로 그대로 열리고 남은 `seen` 테이블은 쓰지 않는다

### 2026-11-25
- 완료: SPEC F-19 확정, 계획 작성
- 발견한 문제: 빠진 곡은 키만 남아 이름을 모름 → `seen` 테이블로 해결, 업그레이드 전 빠진 곡은 이름 모름으로 표시
- 다음 할 일: 1단계 ADR-0006부터 구현
- 완료: 1단계 ADR-0006 채택, 2단계 `Db` v10(`seen`)·`mergeRecords` + DbTest `f19_2_*` 9개
- 결정: 받아 둔 가사와 되돌린 가사는 한 묶음으로 본다 — 예전 곡에 어느 하나라도 있으면 예전 곡 쪽을 쓴다. `lyr_lang`(가사로 짐작한 언어)도 가사를 따라 예전 우선
- 완료: 3단계 `Library.relink`(스캔 때 자동 잇기)·`Db.seen`/`updateSeen` + `RelinkTest` 7개 (F-19.1, F-19.3)
- 결정(내부 구현): 자동 잇기는 경로 비교를 `PlaylistImport.normPath`로 하고, 길이 차이가 2초 넘으면 잇지 않는다 — 지운 파일과 같은 이름으로 다른 곡을 받은 경우를 거르기 위해. 걸러진 곡은 F-19.4로 직접 이을 수 있다
- 완료: 4단계 `Library.missingFor`·`adopt`, API `GET /api/track/<id>/missing`·`POST /api/track/<id>/adopt` + `RelinkTest` f19_5·f19_4 (DB 쪽) 5개
- 결정(내부 구현): 순서 점수는 길이(2초 안 3점, 10초 안 1.5점, 30초 안 0.5점) + 제목 3 · 아티스트 2 · 앨범 1 × 비슷한 정도(같음 1, 품음 0.8, 그 외 두 글자 묶음 겹침). 태그만 고치면 길이는 그대로라 길이가 같은 곡이 제목만 비슷한 곡보다 위에 온다. 검색은 화면에서 거른다
- 다음 할 일: 5단계 화면(`api.js`, `trackMenu`, 고르는 창, mock, ui_smoke) (F-19.4)
