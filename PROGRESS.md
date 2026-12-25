# 지금 상태 (12월 25일 21시 50분)

웹, 유니티 6000.6.8f1, 언리얼 5.4와 5.1에서 새 프로젝트부터 고쳐서 합치고 다시 해 보기까지 진짜로 된다. 기록은 [docs/records/](docs/records/README.md).

- 키트 시험 148개, `npm test` 14개 통과. 웹 기능은 엔진을 나눈 뒤 다시 확인했다.
- 처음 쓰는 사람 역할의 서브에이전트가 네 번 써 봤고, 거기서 나온 불편을 고쳤다.
- 내 아이디어와 써 본 결과는 [IDEAS.md](IDEAS.md).

## 하는 중

- `node engines/check.ts unreal 5.4`와 `5.1`을 끝까지 돌려 보는 중

## 다음

1. 화면 검사(`app/tests/screens.mjs`)를 엔진 고르기까지 넣어 다시
2. 새 서브에이전트에게 유니티나 언리얼 게임을 써 보게 하고, 나온 불편부터 고치기
3. 화면만 본 새 서브에이전트가 뭘 하면 되는지 맞히는지 다시 확인
4. 12월 26일 0시가 지나면 1~12번을 처음부터 다시 확인

## 이어서 할 때

- 확인: `cd kit && npm test`, `npm test`, `npm run typecheck`, `node app/tests/screens.mjs <폴더>`, `node engines/check.ts <unity|unreal> [버전]`
- `app/web`과 `engines/*seat.js`는 새로고침, `app/server`와 `kit`과 `engines/*.ts`는 앱을 다시 켜기, `app/desktop`은 `npm run build:app`
- 언리얼을 플러그인만 따로 빌드하지 않는다. 엔진 폴더에 파일이 생긴다.
