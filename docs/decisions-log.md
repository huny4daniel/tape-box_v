# 결정 기록 (보관)

STATUS.md 결정 기록에서 옮긴 오래된 항목. 최근 것이 위.

| 날짜 | 결정 | spec 반영 | 근거 / 문서 |
|---|---|---|---|
| 2026-11-28 | spec 커버리지 검사 켬(SPEC_TEST_GLOB): 기존 시험에 시나리오 ID를 붙이고 F-02.1·F-12.1·F-14.1 시험 추가 | 해당 없음 | .claude/hooks/checks.env |
| 2026-11-28 | 5단계 검증 통과, 6단계 릴리즈 준비로 (음량 휠 5% 확인) | 해당 없음 | [06-release.md](../.claude/process/06-release.md) |
| 2026-11-28 | PC가 폰과 끊기면 멈추고 덮개로 막기, 다시 연결은 5초 안에 이어 재생 (사람 확인 중 찾음) | ✓ | [SPEC F-14.4·F-14.5](SPEC.md), [계획](plans/F-14-link-status.md) |
| 2026-11-28 | 끊겼다가 다시 만나면 폰 기준 (사람 확인 중 찾은 버그, 폰이 연결의 기준) | ✓ | [SPEC F-15.4](SPEC.md) |
| 2026-11-28 | 5단계 검증 시작. 커버리지 자동 검사(SPEC_TEST_GLOB)는 비워 두고 이번 마일스톤 시나리오는 직접 대조 | 해당 없음 | [05-verify.md](../.claude/process/05-verify.md) |
| 2026-11-27 | F-21 카세트 소리 취소, 구현 되돌림 (들어 보니 부자연스러움) | ✓ | [SPEC F-21](SPEC.md), [계획](plans/F-21-cassette-sounds.md) |
| 2026-11-27 | F-20 미니 재생바 Done: 본 창과 따로 된 창(ADR-0008), 달라붙기·접기·끄기, 음량 휠(F-11.4) | ✓ | [SPEC F-20](SPEC.md), [계획](plans/F-20-mini-player.md) |
| 2026-11-27 | 개발 모드로 전환, 마일스톤 F-20 미니 재생바·F-21 카세트 소리 | ✓ | [SPEC F-20·F-21](SPEC.md) |
| 2026-11-27 | 쓰던 중 끊기면 PC가 폰을 다시 찾아 이어 쓰기 (버그 수정) | ✓ | [SPEC F-14.4](SPEC.md) |
| 2026-11-27 | 템플릿 업데이트 1af2a4f(내용 기준 5d6327f)→e2fb9cf. main 직접 커밋(규칙 9)과 빈 SPEC_TEST_GLOB는 유지 | 해당 없음 | [template-update.md](../.claude/process/template-update.md) |
| 2026-11-26 | SPEC 시나리오·비기능·지표 모두 [확정] (코드와 대조, F-11.2는 그날 안에서만 이어 듣기) | ✓ | [SPEC](SPEC.md) |
| 2026-11-26 | 유지보수 모드로 전환 (새 기능·고칠 점 없음) | 해당 없음 | [maintenance.md](../.claude/process/maintenance.md) |
| 2026-11-26 | F-19 태그를 고친 곡의 기록 잇기 취소, 구현 되돌림 (쓰일 상황이 드묾) | ✓ | [SPEC F-19](SPEC.md), [계획](plans/F-19-relink-records.md) |
| 2026-11-25 | 다음 기능은 태그를 고친 곡의 기록 잇기 (같은 경로 자동, 그 외 직접, 겹치면 예전 기록 우선) | ✓ | [SPEC F-19](SPEC.md) |
| 2026-11-25 | Git 흐름은 템플릿의 브랜치+PR 대신 기존처럼 `main`에 바로 커밋·push | 해당 없음 | AGENTS.md 작업 규칙 9 |
| 2026-11-25 | 템플릿 도입: 개발 모드 4단계로 시작, SPEC 시나리오 `[제안]`은 기능을 건드릴 때 확인 | ✓ | [SPEC](SPEC.md), [ADR 0002~0005](adr/) |
