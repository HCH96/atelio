import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('첫 화면이 게임 코드를 불러온다', () => {
  assert.match(readFileSync('index.html', 'utf8'), /src\/main\.js/);
});
