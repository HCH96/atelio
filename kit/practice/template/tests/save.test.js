import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, save } from '../src/save/save.js';

const memory = () => {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
};

test('저장한 상태를 그대로 불러온다', () => {
  const storage = memory();
  save(storage, { coins: 7 });
  assert.deepEqual(load(storage), { coins: 7 });
});

test('저장이 없으면 새 게임으로 시작한다', () => {
  assert.deepEqual(load(memory()), { coins: 0 });
});
