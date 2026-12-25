// 부팅과 입력. 규칙은 src/logic/, 그리기는 src/ui/에 둔다.
import { createPuzzle, move, undo, WAYS } from './logic/puzzle.js';
import { draw, hitWall, reset } from './ui/draw.js';

const game = { puzzle: createPuzzle() };
window.__game = game;

const KEYS = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' };
const open = (number) => { game.puzzle = createPuzzle(number); reset(); };
addEventListener('keydown', (event) => {
  const { puzzle } = game;
  if (KEYS[event.code]) { event.preventDefault(); if (!move(puzzle, KEYS[event.code]) && !puzzle.solved) hitWall(WAYS[KEYS[event.code]]); }
  if (event.code === 'KeyZ') undo(puzzle);
  if (event.code === 'KeyR') open(puzzle.number);
  if (event.code === 'Space' && puzzle.solved) open((puzzle.number + 1) % puzzle.total);
});

let last = performance.now();
function frame(now) {
  draw(game.puzzle, Math.min(0.05, Math.max(0, (now - last) / 1000)));
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
