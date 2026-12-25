# 지금 상태

웹, 유니티 6000.6.8f1, 언리얼 5.4와 5.1에서 새 프로젝트부터 고쳐서 합치고 다시 해 보기까지 진짜로 된다. 모든 화면을 검은 바탕으로 다시 만들었다. 기록은 [docs/records/](docs/records/README.md), 화면은 [docs/redesign/dark/](docs/redesign/dark/README.md).

- BRIEF.md의 밖에서 보낸 말 1~4를 모두 반영했다. 말 4(검은 화면)는 화면만 본 새 서브에이전트의 평가와 고치기를 반복한다.
- 내 아이디어와 써 본 결과는 [IDEAS.md](IDEAS.md), 화면 기준은 [docs/DESIGN.md](docs/DESIGN.md).

## 다음

1. 사용자가 참고할 디자인을 주면 `app/web/theme.css`부터 갈아입힌다
2. 유니티와 언리얼에서 방금 전으로 되감기를 4초에서 8초로
3. 새 사람에게 써 보게 하고, 나온 불편부터 고치기

## 이어서 할 때

- 확인: `cd kit && npm test`(4분), `npm test`, `npm run typecheck`, `node app/tests/screens.mjs <폴더>`, `node engines/check.ts <unity|unreal> [버전]`
- `app/web`과 `engines/*seat.js`는 새로고침, `app/server`와 `kit`과 `engines/*.ts`는 앱을 다시 켜기, `app/desktop`은 `npm run build:app`
- 언리얼을 플러그인만 따로 빌드하지 않는다. 엔진 폴더에 파일이 생긴다.
- BRIEF.md는 밖에서 바뀔 수 있다. 가끔 `git diff BRIEF.md`로 본다.
