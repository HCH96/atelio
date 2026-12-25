import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorld, RULES, step } from '../src/logic/world.js';

const still = { x: 0, y: 0 };

test('빛에 닿으면 점수가 1 오르고 새 빛이 나온다', () => {
  const world = createWorld(() => 0.1);
  Object.assign(world.lights[0], { x: world.player.x, y: world.player.y });
  step(world, still, 0.01);
  assert.equal(world.score, 1);
  assert.equal(world.lights.length, 3);
});

test('그림자에 닿으면 목숨이 줄고 잠깐 무적이 된다', () => {
  const world = createWorld(() => 0.1);
  world.safe = 0;
  world.shadows.push({ x: world.player.x, y: world.player.y, speed: 0 }, { x: world.player.x, y: world.player.y, speed: 0 });
  step(world, still, 0.01);
  assert.equal(world.lives, RULES.lives - 1);
  step(world, still, 0.01);
  assert.equal(world.lives, RULES.lives - 1);
});

test('화면 밖으로 나가지 않는다', () => {
  const world = createWorld(() => 0.9);
  for (let count = 0; count < 200; count += 1) step(world, { x: -1, y: 0 }, 0.05);
  assert.equal(world.player.x, RULES.player);
});
