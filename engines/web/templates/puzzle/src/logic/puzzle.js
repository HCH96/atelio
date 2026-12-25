// 규칙만 있다. # 벽, . 놓을 곳, $ 상자, * 놓인 상자, @ 나, + 놓을 곳에 선 나
export const LEVELS = [
  ['######', '#    #', '# @$.#', '#    #', '######'],
  ['#######', '#  .  #', '# $$  #', '#  @. #', '#     #', '#######'],
  ['########', '#   #  #', '# $  . #', '#  # $ #', '# .@   #', '########'],
  ['#########', '#   #   #', '# $   $ #', '## .#. ##', '#   @   #', '#   $.  #', '#########'],
];
export const WAYS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function createPuzzle(number = 0, levels = LEVELS) {
  const rows = levels[number];
  const puzzle = { number, total: levels.length, rows: rows.map((row) => row.replace(/[$*@+]/g, (mark) => ('*+'.includes(mark) ? '.' : ' '))), boxes: [], me: { x: 0, y: 0 }, moves: 0, past: [], solved: false };
  rows.forEach((row, y) => [...row].forEach((mark, x) => {
    if ('$*'.includes(mark)) puzzle.boxes.push({ x, y });
    if ('@+'.includes(mark)) puzzle.me = { x, y };
  }));
  return puzzle;
}

const at = ({ rows }, x, y) => rows[y]?.[x] ?? '#';
const boxAt = ({ boxes }, x, y) => boxes.find((box) => box.x === x && box.y === y);
export const onSpot = (puzzle, { x, y }) => at(puzzle, x, y) === '.';

/** 움직였으면 'walk'나 'push', 막혔으면 undefined */
export function move(puzzle, way) {
  if (puzzle.solved) return undefined;
  const [dx, dy] = WAYS[way];
  const [x, y] = [puzzle.me.x + dx, puzzle.me.y + dy];
  if (at(puzzle, x, y) === '#') return undefined;
  const box = boxAt(puzzle, x, y);
  if (box && (at(puzzle, x + dx, y + dy) === '#' || boxAt(puzzle, x + dx, y + dy))) return undefined;
  puzzle.past.push({ me: { ...puzzle.me }, boxes: puzzle.boxes.map((item) => ({ ...item })) });
  if (box) { box.x += dx; box.y += dy; }
  puzzle.me = { x, y };
  puzzle.moves += 1;
  puzzle.solved = puzzle.boxes.every((item) => onSpot(puzzle, item));
  return box ? 'push' : 'walk';
}

export function undo(puzzle) {
  const before = puzzle.past.pop();
  if (!before || puzzle.solved) return;
  Object.assign(puzzle, before, { moves: puzzle.moves - 1 });
}
