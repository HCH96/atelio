import { onSpot } from '../logic/puzzle.js';

const canvas = document.getElementById('game');
const pen = canvas.getContext('2d');
const shown = new Map(); // 칸에서 칸으로 미끄러지듯 움직여 보인다.
let bump;

export const reset = () => shown.clear();
export const hitWall = ([x, y]) => { bump = { x, y, left: 0.12 }; };

function slide(key, { x, y }, seconds) {
  const old = shown.get(key) ?? { x, y };
  const rate = 1 - Math.exp(-seconds * 24);
  const next = { x: old.x + (x - old.x) * rate, y: old.y + (y - old.y) * rate };
  shown.set(key, next);
  return next;
}

export function draw(puzzle, seconds) {
  const ratio = devicePixelRatio || 1;
  canvas.width = innerWidth * ratio;
  canvas.height = innerHeight * ratio;
  pen.fillStyle = '#efe6d5';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const wide = puzzle.rows[0].length;
  const high = puzzle.rows.length + 2;
  const size = Math.floor(Math.min(canvas.width / (wide + 1), canvas.height / (high + 0.5)));
  pen.setTransform(size, 0, 0, size, (canvas.width - wide * size) / 2, (canvas.height - high * size) / 2 + size);
  puzzle.rows.forEach((row, y) => [...row].forEach((mark, x) => {
    pen.fillStyle = mark === '#' ? '#6d5f4b' : (x + y) % 2 ? '#e2d5bd' : '#e8dcc7';
    pen.fillRect(x, y, 1.01, 1.01);
    if (mark === '.') { pen.strokeStyle = '#b3472f'; pen.lineWidth = 0.06; pen.strokeRect(x + 0.22, y + 0.22, 0.56, 0.56); }
  }));
  puzzle.boxes.forEach((box, index) => {
    const { x, y } = slide(index, box, seconds);
    pen.fillStyle = onSpot(puzzle, box) ? '#3e8e6b' : '#c98a3a';
    pen.beginPath(); pen.roundRect(x + 0.1, y + 0.1, 0.8, 0.8, 0.08); pen.fill();
    pen.fillStyle = '#ffffff40';
    pen.fillRect(x + 0.18, y + 0.18, 0.64, 0.12);
  });
  const { x, y } = slide('me', puzzle.me, seconds);
  if (bump && (bump.left -= seconds) <= 0) bump = undefined;
  const push = bump ? Math.sin((bump.left / 0.12) * Math.PI) * 0.12 : 0;
  pen.fillStyle = '#2f4a6d';
  pen.beginPath(); pen.arc(x + 0.5 + (bump?.x ?? 0) * push, y + 0.5 + (bump?.y ?? 0) * push, 0.34, 0, 7); pen.fill();
  pen.fillStyle = '#fff';
  for (const side of [-0.12, 0.12]) { pen.beginPath(); pen.arc(x + 0.5 + side, y + 0.45, 0.05, 0, 7); pen.fill(); }
  pen.fillStyle = '#3a3226';
  pen.textAlign = 'center';
  pen.font = '700 .42px "Malgun Gothic", sans-serif';
  pen.fillText(puzzle.solved ? (puzzle.number + 1 < puzzle.total ? '다 맞췄어요! 스페이스로 다음 판' : '모두 풀었어요! 스페이스로 처음부터') : `${puzzle.number + 1}번째 판 · ${puzzle.moves}번 움직임`, wide / 2, -0.35);
  pen.font = '.3px "Malgun Gothic", sans-serif';
  pen.fillText('방향키로 밀기 · Z 무르기 · R 다시', wide / 2, puzzle.rows.length + 0.6);
}
