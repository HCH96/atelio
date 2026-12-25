import assert from 'node:assert/strict';
import { test } from 'node:test';
import { command, newGame } from '../src/logic/game.js';

test('주우면 동전이 1개 늘어난다', () => {
  assert.equal(command(newGame(), 'collect').coins, 1);
});

test('모르는 명령은 거절한다', () => {
  assert.throws(() => command(newGame(), 'fly'));
});
