// 부팅과 게임 루프. 규칙은 src/logic/, 그리기와 입력은 src/ui/에 둔다.
import { createWorld, step } from './logic/world.js';
import { draw, react } from './ui/draw.js';
import { readInput } from './ui/input.js';

const game = { world: createWorld() };
window.__game = game;

const STEP = 1 / 120; // 화면 주사율과 상관없이 같은 높이로 뛰게 규칙은 늘 같은 간격으로 돌린다.
let last = performance.now();
let rest = 0;
function frame(now) {
  const seconds = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  rest += seconds;
  const input = readInput();
  if (game.world.won && input.pressed) game.world = createWorld();
  while (rest >= STEP) {
    step(game.world, input, STEP);
    react(game.world.events);
    input.pressed = false;
    rest -= STEP;
  }
  // 이번에 규칙이 한 번도 돌지 않았으면 누른 것을 다음으로 넘긴다.
  if (input.pressed) game.world.player.wish = 0.1;
  draw(game.world, seconds);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
