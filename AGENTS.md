# AGENTS.md

코딩 에이전트(Claude Code, Codex, Copilot 등)가 공통으로 읽는 프로젝트 지침.
사람용 소개는 README.md, 에이전트용 작업 규칙은 이 파일에 둔다. **짧고 구체적으로 유지한다** — 린터·훅·CI가 강제하는 것은 여기 반복하지 않는다.

## 프로젝트 개요

- 목적: 폰에 저장된 mp3를 '수집한 작품'처럼 듣는 플레이어. 폰이 원본이고, 같은 Wi-Fi의 PC는 폰 내장 서버에 접속해 듣고 편집한다
- 주요 스택: 화면은 바닐라 JS·HTML·CSS(빌드 도구 없음) / 폰 앱은 Java·Media3·SQLite(Gradle) / PC 앱은 Python·pywebview(pip, PyInstaller + Inno Setup)
- 진행 절차: .claude/process/PROCESS.md (사람과 에이전트의 역할 분담, 단계, 협업 규칙)
- 현재 상태: docs/STATUS.md — **작업 전 반드시 먼저 읽는다**
- 무엇을 만드는가: docs/SPEC.md — **유일한 기준.** 사람의 판단이 `[확정]`/`[제안]`/`[미정]`으로 기록돼 있다. `[미정]`·`[제안]`인 것은 혼자 정하지 말고 묻는다

## 저장소 구조

- `index.html`, `css/`, `js/` — 화면 한 벌. 폰 앱(WebView)과 PC 창·브라우저가 같은 파일을 쓴다. 폰 빌드 때 `assets/www`로 복사된다.
- `android/` — 폰 앱. 음원 스캔, DB, 재생, 내장 서버(폰 화면용 http·PC용 https).
- `pc/` — PC 프로그램(폰을 찾아 화면을 창으로 띄움, 싱크 가사 생성기 관리)과 개발 서버.
- `tests/` — 시험. `tests/fake/`는 브라우저 시험용 가짜 폰 API.
- `installer/` — Windows 설치 파일(Inno Setup). `tools/icon/` — 아이콘 생성.
- `docs/` — 문서. 구조는 docs/README.md 참고.
- 템플릿의 `apps/`·`packages/` 구조는 쓰지 않는다 (도입 시 코드를 옮기지 않음).

## 명령어

| 목적 | 명령 |
|---|---|
| 의존성 설치 | `pip install -r pc/requirements.txt` (시험용: `pip install pyflakes playwright && python -m playwright install chromium`) |
| 실행 | `dev.bat` (폰 USB 연결, 폰·PC 함께 디버깅) / `python pc/tape_player.py` (PC 프로그램) |
| 테스트 전체 | `node --test tests/model_test.js && python tests/sync_test.py && python tests/phonelink_test.py && python tests/pc_smoke.py && python tests/ui_smoke.py` + `cd android && ./gradlew testDebugUnitTest` |
| 테스트 단일 | `node --test --test-name-pattern "<이름>" tests/model_test.js` / `cd android && ./gradlew testDebugUnitTest --tests "*DbTest"` |
| 린트/포맷 | `python -m pyflakes pc/*.py tests/*.py` / `node --check <파일>` (포매터 없음) |
| 타입 체크 | 없음 |
| 빌드 | `cd android && ./gradlew assembleDebug` (폰 앱) / 릴리즈는 `vX.Y.Z` 태그 push → `.github/workflows/release.yml` |

자동 검증 훅(`.claude/hooks/checks.env`)과 CI(release.yml의 test 단계)는 이 표와 같은 명령을 쓴다. 하나를 바꾸면 셋을 함께 바꾼다.

## 작업 규칙

0. .claude/process/PROCESS.md의 협업 규칙을 따른다: 다음 행동을 먼저 제안하고, 게이트에서는 사람 승인을 받고, 상태 변화는 docs/STATUS.md에 기록한다.
1. 작업 전 관련 문서를 먼저 읽는다: docs/SPEC.md의 해당 기능 소절(시나리오), 해당 작업의 `docs/plans/*.md`, 관련 ADR. 동작이 spec과 달라지면 코드보다 spec을 먼저 고치고 사람에게 확인받는다.
2. 규모가 있는 작업은 코드 작성 전에 `.claude/templates/plan.md` 형식으로 계획을 세우고 승인받는다.
3. 변경 후 반드시 테스트·린트·타입 체크를 실행하고 결과를 보고한다. 실패를 숨기지 않는다.
4. 커밋은 작업 끝에 한 번, push는 `/wrap` 때(`main` 직접, 규칙 9). 관련 없는 변경을 섞지 않는다.
5. 구조나 기술 선택을 바꾸는 결정은 `docs/adr/`에 ADR을 추가한다.
6. 사용자에게 보이는 변경은 `CHANGELOG.md`의 `[Unreleased]`에 기록한다.
7. 비밀 값(.env, 키스토어, 토큰)은 커밋하지 않는다.
8. 훅·CI가 실패를 알리면 원인을 고친다. 훅을 끄거나, 테스트를 건너뛰거나 지우거나, `--no-verify`·무시 주석으로 우회하지 않는다. 고칠 수 없으면 이유를 보고하고 [질문]한다.
9. Git 흐름: 이 프로젝트는 `.claude/process/git-flow.md`의 브랜치+PR 대신 **`main`에 바로 커밋하고 push**한다 (혼자 하는 프로젝트이고 PR CI가 없음). 릴리즈는 `main`에서 태그. 기록용 커밋을 따로 만들지 않는 규칙은 git-flow.md 「main 직접 커밋을 쓰는 경우」를 따른다.

## 아키텍처 제약

2단계 설계(docs/architecture/overview.md, ADR)에서 정한 것 중 **코드를 쓸 때 어기기 쉬운 것**만 한 줄씩 적는다. 근거 ADR을 함께 단다.

- 폰이 원본이다. 곡·기록·테이프는 폰 DB(`Db`)에만 저장하고, PC는 폰 API로 읽고 쓴다. PC 쪽에 별도 사본 DB를 두지 않는다 (ADR-0002).
- 화면 코드는 폰 서버와 `js/api.js`를 통해서만 통신한다 (개발 서버 새로고침 신호 `js/boot.js`만 예외).
- 화면 파일은 폰·PC 공용 한 벌이다. 폰 전용·PC 전용 화면 파일을 따로 만들지 않고 같은 파일 안에서 분기한다 (ADR-0003).
- 테이프·상자 규칙은 `js/tapes.js`, OST 판별·묶기는 `js/ost.js`에 모은다. 화면 코드(app/pages/modals 등)에 규칙을 흩뿌리지 않는다.
- PC↔폰 연결은 https + 인증서 지문 고정(`pc/phonelink.py`)으로만 한다. 폰 화면용 http 서버는 127.0.0.1에만 연다 (ADR-0004).
- 곡 id(`Library.keyOf`) 만드는 방식을 바꾸지 않는다. 바꾸면 모든 기록이 끊긴다 (ADR-0005).
- 데이터를 바꾸는 서버 요청은 `NowSync`의 `dataVer`를 올려 다른 화면이 다시 읽게 한다.

## 코딩 컨벤션

기본은 언어의 표준 스타일 가이드(Python PEP 8, TypeScript 표준 + 프로젝트 ESLint 설정, Kotlin 공식 코딩 컨벤션)와 린터 설정을 따른다. 여기에는 **린터가 강제하지 못하는 것만** 적는다.

- JS: 빌드·모듈 없이 `index.html`의 `<script>` 순서대로 읽는 IIFE + `"use strict"`. 새 파일은 `index.html`과 (규칙 파일이면) `tests/model_test.js`의 읽기 목록에 함께 넣는다.
- 화면 문구·주석·시험 이름은 한국어, 쉬운 말로 쓴다.
- 오류 처리: 폰에 닿지 않는 경우(연결 끊김)를 정상 경로로 다룬다. 예외를 조용히 삼키지 않는다.
- 테스트: 화면 규칙은 `tests/model_test.js`(node vm), 화면 동작은 `tests/ui_smoke.py`(가짜 API + playwright), 폰 DB 규칙은 `android/app/src/test`(Robolectric). 시나리오를 확인하는 시험은 이름 앞에 시나리오 ID를 붙인다 — `test('F-03.2 …')`(node), `test_f03_2_…`(Python), `fun f03_2_…()`(Kotlin). 이름에 넣기 어려우면 주석 `// F-03.2`. spec-coverage가 이 ID로 시험 없는 시나리오를 찾는다.
- 문서: 기능·구조가 바뀌면 README.md의 「구조」 설명도 함께 고친다.
- 주석: 무엇을 하는지가 아니라 왜 그렇게 하는지를 적는다.

## 자주 하는 실수 (Gotchas)

에이전트가 같은 실수를 두 번 하거나, 비직관적인 환경 문제를 발견하면 즉시 한 줄로 추가한다. 형식: `틀린 방법 → 올바른 방법 (이유)`

- 이 PC에서 `./gradlew` 실행 시 "SDK location not found" → `ANDROID_HOME="$LOCALAPPDATA/Android/Sdk"`를 붙이거나 `android/local.properties`에 `sdk.dir` 지정 (local.properties는 커밋하지 않음). 노트북은 SDK가 `C:/DevTools/Android/Sdk`
- 노트북에서 `./gradlew`가 "What went wrong: 25.0.5"로 실패 → 기본 `JAVA_HOME`이 JDK 25라 Gradle 8.11이 못 읽는다. `JAVA_HOME=/c/DevTools/Java/zulu17.70.111-ca-jdk17.0.21-win_x64`를 붙인다
- 빌드 도중 끊긴 뒤 "Unexpected lock protocol found in lock file" → `./gradlew --stop` 후 `android/.gradle` 안의 0으로 채워진 `.lock`(또는 그 폴더)을 지운다 (캐시라 다시 만들어짐)
- 다른 PC에서 빌드한 디버그 앱 위에 `adb install -r` → `INSTALL_FAILED_UPDATE_INCOMPATIBLE` (PC마다 디버그 서명 키가 다름). 지우고 깔면 디버그 앱 데이터가 사라지니 사람에게 먼저 묻는다
- 화면(`js/`·`css/`)을 고친 뒤 `python pc/tape_player.py`로 PC 창에서 확인 → PC 창 화면은 폰 앱이 내려주는 파일이라 예전 화면이 뜬다. 폰을 USB로 잇고 `dev.bat`(개발 서버) + `python pc/tape_player.py --debug`(디버그 앱에 붙음)로 보거나, 폰 앱을 새로 빌드해 설치한다
- pywebview 창을 작업 표시줄에서 빼려고 WinForms `ShowInTaskbar`를 바꿈 → 창 핸들이 새로 만들어져 WebView2 화면이 그려지지 않는다. 띄우기 전에 창 속성 `WS_EX_TOOLWINDOW`만 바꾼다 (`pc/tape_player.py` `_tool_window`)
- playwright `pg.evaluate("A; B = () => …")`처럼 문자열의 마지막 값이 함수 → playwright가 그 함수를 바로 실행한다. 여러 문장은 `"() => { …; }"`로 감싼다
- 시험(ui_smoke·sync_test)의 가짜 음원은 blob 주소라 다시 열 때(`?r=` 붙임) 소리가 나지 않는다 → 끊김·재연결 시험은 소리(`audio.paused`)만 보지 말고 `P.local._want`처럼 재생할 생각인지도 본다. 고치기 전 코드로 시험이 실패하는지 꼭 확인한다
- 에이전트가 `pc/devserver.py`(dev.bat)를 바로 띄움 → 폰의 디버그 앱이 다른 PC에서 빌드한 것이면 서명이 달라 묻지 않고 지우고 다시 깔아 디버그 앱 데이터가 사라진다. 띄우기 전에 `adb shell dumpsys package <PKG>`의 서명·설치 PC를 확인하거나 사람에게 먼저 묻는다
- 무선 디버깅 폰이 `adb devices`에 두 줄(IP:포트, adb-…_tcp)로 잡혀 "more than one device" → `adb -s <IP:포트> install …`
- 무선 디버깅 폰을 `IP:포트` 모양으로만 찾음 → 이름(`adb-…_adb-tls-connect._tcp`) 한 줄로만 잡힐 때도 있다. `adb devices`에서 상태가 `device`인 첫 칸을 그대로 `-s`에 넘긴다
- 연결·동기화 기능의 spec·계획을 정상 경로만 씀 → 끊김·다시 연결 동안 무엇을 보여 주고 막는지도 시나리오로 함께 정한다 (F-14.4·F-15.4가 하루에 세 번 바뀜)
- 소리·느낌이 중요한 기능을 바로 다 만듦 → 작은 시험판으로 먼저 들어 보게 하고 사람 판단을 받는다 (F-21은 다 만든 뒤 취소)
- Bash 도구에서 `python - <<'EOF'`로 백틱·따옴표가 많은 JS 문자열을 고치는 스크립트를 넘김 → "unexpected EOF"로 통째로 실패한다. 스크립트를 스크래치 폴더에 파일로 써서 `python 파일`로 실행한다
- 이력 정리로 옮긴 릴리즈 태그를 그냥 force push → 태그 push마다 release.yml이 다시 돌아 릴리즈를 새로 빌드한다. `gh workflow disable release.yml` → 태그 push → `gh workflow enable release.yml`
- SQLite `rawQuery`에 숫자를 문자열 인자로 넘겨 `start + dur > ?`처럼 계산식과 비교 → 늘 거짓(숫자 < 글자)이라 빈 결과. `CAST(? AS INTEGER)`로 감싼다 (`Db.radioRange`)
- 화면 시험의 실패는 끝에 모아 찍힌다 → 중간에 다른 시험이 터지면 앞의 실패가 안 보인다. 터진 경우 그 앞 check도 의심한다
- 모달의 `input`에 `U.debounce`로 거는 계산이 모달 요소를 고침 → 적자마자 저장(시험의 `requestSubmit`)하면 닫힌 뒤에 돌아 null 오류. 계산 첫 줄에서 `form.isConnected`를 본다 (`radioModal` count)
- 화면 표시를 `setInterval`(1초마다 다시 그리기)에만 맡기고 시험은 몇백 ms 뒤에 읽음 → 이 PC에선 통과하고 느린 CI에서만 실패해 릴리즈가 막힌다. 상태가 바뀌면 이벤트(`P.emit`)로 바로 다시 그린다 (수면 타이머 「곡 끝」, v1.11.0)
- Windows에서 Python `open(p, "w")`로 저장소 파일을 고쳐 씀 → 줄바꿈이 모두 CRLF로 바뀌어 diff가 파일 전체가 된다. `open(p, "w", encoding="utf-8", newline="")`로 읽고 쓴다
- PC 화면 기능을 PC 미니 창에도 넣고 시험(새로 띄운 미니)만 봄 → 실제 미니 창은 PC 프로그램을 켤 때 한 번 열려 폰 앱을 업데이트해도 예전 화면 코드로 남을 수 있었다 (`js/mini.js` 버전 비교로 고침). 미니에 새 모습을 넣으면 오래 켜 둔 미니에서도 보이는지 생각한다
- Python 스크립트의 문자열로 Java·JS 정규식(`\\s` 등)을 끼워 넣음 → 역슬래시가 한 번 풀려 Java가 "illegal escape character"로 컴파일 실패. 역슬래시가 든 줄은 Edit 도구로 고치고 빌드로 확인한다
- 모달 안에 새 `<label>`(칩 등)을 넣음 → `.modal-box label`의 블록·위아래 여백이 그대로 먹어 줄 간격이 벌어진다. 그 요소에 display·margin을 직접 정해 준다 (`.rf-chips .rf-chip`)
- 화면이 많은 기능의 spec을 동작만 정하고 바로 만듦 → 초안 때 화면 그림(목업) 2~3개를 보여 주고 고르게 한다 (F-23은 화면 모양 변경 약 40건이 사흘에 몰려 릴리즈가 잘게 쪼개짐)
- 새 기능 spec에 「X와 같은 조건·규칙」처럼 다른 기능의 규칙을 빌려 씀 → 빌려 온 규칙의 결합 방식(모두 만족/하나라도)·예외가 새 기능의 목적에도 맞는지 예시 시나리오(「테이프 A와 장르 B를 고르면 어떤 곡이 나오나」)로 사람에게 묻는다. 새 종류의 조건을 더할 때도 다시 묻는다 (F-23.5는 조건 테이프의 「모두 만족」을 그대로 따라 라디오가 테이프∩장르로 좁아짐)
