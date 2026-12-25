# 지금 상태 (12월 25일 16시 25분)

exe를 켜면 모든 화면이 돌고, "끝났을 때 있어야 할 것" 2~7번과 11번은 진짜 Claude로 확인해 [docs/records/](docs/records/README.md)에 남겼다.

- 등불지기에 수정 5개와 새 기능 "등불 끄고 숨기"(작업 7개, 무거움 하나)가 들어갔다.
- 시험 상자에서 새 기능 "얼음 칸"이 만들어지는 중이다.
- 화면은 두 번 새로 디자인하고 한 번 더 다듬었다. 전후와 점수는 [docs/redesign/평가.md](docs/redesign/평가.md).
- 내 아이디어는 [IDEAS.md](IDEAS.md). 하나마다 커밋이 따로 있다.

## 하는 중

- 처음 쓰는 서브에이전트가 앱을 직접 눌러 게임을 만드는 시험. 나온 불편부터 고친다.
- 아이디어: 멈춘 뒤 방금 전 4초를 되감아 그 순간을 고르기

## 다음

1. exe를 다시 만들어 알림을 눌렀을 때 그 게임이 열리는지 확인
2. 반복: 새 서브에이전트로 써 보기 → 큰 불편부터 고치기 → 새 아이디어 하나
3. 12월 26일 0시가 지나면 1~11번을 처음부터 다시 확인

## 이어서 할 때

- 확인: `cd kit && npm test`, `npm test`, `npm run typecheck`, `node app/tests/screens.mjs <폴더>`
- `app/web`은 새로고침, `app/server`와 `kit`은 앱을 다시 켜기, `app/desktop`은 `npm run build:app`
