import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLevel } from '../src/logic/level.js';
import { createWorld, step } from '../src/logic/world.js';

const none = { x: 0, jump: false, pressed: false };
const run = (world, input, seconds) => { for (let time = 0; time < seconds; time += 1 / 120) step(world, input, 1 / 120); return world; };
const flat = () => run(createWorld(readLevel(['.S......', '........', '########'])), none, 0.5);

test('땅에 서고, 뛰면 올라갔다가 다시 내려온다', () => {
  const world = flat();
  const { y } = world.player;
  assert.equal(world.player.ground, true);
  step(world, { x: 0, jump: true, pressed: true }, 1 / 120);
  run(world, { ...none, jump: true }, 0.2);
  assert.ok(world.player.y < y - 60);
  run(world, none, 1);
  assert.equal(world.player.y, y);
});

test('발판에서 막 떨어진 뒤에도 뛸 수 있다', () => {
  const world = flat();
  Object.assign(world.player, { ground: false, air: 0.05 });
  step(world, { x: 0, jump: true, pressed: true }, 1 / 120);
  assert.ok(world.player.vy < 0);
});

test('떨어지면 시작한 곳으로 돌아온다', () => {
  const world = createWorld(readLevel(['.S......', '........']));
  run(world, none, 1);
  assert.ok(world.deaths >= 1);
});

test('동전을 먹고 깃발에 닿으면 끝난다', () => {
  const world = createWorld(readLevel(['........', '.S.o..F.', '########']));
  run(world, { x: 1, jump: false, pressed: false }, 2);
  assert.equal(world.got, 1);
  assert.equal(world.won, true);
});
