// 부팅과 게임 루프. 규칙은 src/logic/, 그리기와 입력은 src/ui/에 둔다.
import { createWorld, step } from './logic/world.js';
import { readBest, writeBest } from './save/best.js';
import { draw, react } from './ui/draw.js';
import { readInput } from './ui/input.js';

const game = { world: createWorld(), best: readBest() };
window.__game = game;

addEventListener('keydown', (event) => { if (event.code === 'Space' && game.world.over) game.world = createWorld(); });

let last = performance.now();
function frame(now) {
  // 탭이 멈췄다 돌아와도 벽을 뚫지 않게 한 번에 최대 0.05초만 움직인다.
  const seconds = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  step(game.world, readInput(), seconds);
  react(game.world.events);
  if (game.world.events.some(({ kind }) => kind === 'over') && game.world.score > game.best) writeBest(game.best = game.world.score);
  draw(game.world, game.best, seconds);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
