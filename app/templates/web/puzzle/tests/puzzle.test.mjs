import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPuzzle, LEVELS, move, undo } from '../src/logic/puzzle.js';

test('상자를 밀어 놓을 곳에 두면 풀린다', () => {
  const puzzle = createPuzzle(0);
  assert.equal(move(puzzle, 'right'), 'push');
  assert.equal(puzzle.solved, true);
});

test('벽 쪽 상자와 겹친 상자는 밀리지 않는다', () => {
  const wall = createPuzzle(0, [['#####', '#@$##', '#####']]);
  assert.equal(move(wall, 'right'), undefined);
  const two = createPuzzle(0, [['######', '#@$$ #', '######']]);
  assert.equal(move(two, 'right'), undefined);
  assert.equal(two.moves, 0);
});

test('무르면 상자와 움직인 수가 돌아온다', () => {
  const puzzle = createPuzzle(1);
  const before = JSON.stringify(puzzle.boxes);
  move(puzzle, 'left');
  move(puzzle, 'up');
  undo(puzzle);
  undo(puzzle);
  assert.equal(JSON.stringify(puzzle.boxes), before);
  assert.equal(puzzle.moves, 0);
});

/** 모든 판을 끝까지 찾아, 풀 수 없는 판이 들어가지 않게 한다. */
test('모든 판을 풀 수 있다', () => {
  LEVELS.forEach((_, number) => {
    const seen = new Set();
    let list = [[]];
    const key = ({ me, boxes }) => `${me.x},${me.y};${boxes.map(({ x, y }) => `${x},${y}`).sort().join(';')}`;
    let solved = false;
    while (list.length > 0 && !solved) {
      const next = [];
      for (const path of list) {
        for (const way of ['left', 'right', 'up', 'down']) {
          const puzzle = createPuzzle(number);
          for (const done of path) move(puzzle, done);
          if (!move(puzzle, way) || seen.has(key(puzzle))) continue;
          seen.add(key(puzzle));
          if (puzzle.solved) solved = true;
          next.push([...path, way]);
        }
      }
      list = next;
    }
    assert.ok(solved, `${number + 1}번째 판`);
  });
});
