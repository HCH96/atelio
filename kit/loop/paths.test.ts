import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesAny } from './paths.ts';

test('경로 규칙에 맞는 파일을 찾는다', () => {
  const cases: [string, string, boolean][] = [
    ['src/**', 'src/a.js', true],
    ['src/**', 'src/a/b/c.js', true],
    ['src/**', 'src/.hidden/x', true],
    ['src/**', 'src\\a\\b.js', true],
    ['src/**', 'SRC/a.js', true],
    ['src/**', 'src2/a.js', false],
    ['src/*.js', 'src/a.js', true],
    ['src/*.js', 'src/a/b.js', false],
    ['**/*.test.js', 'a.test.js', true],
    ['**/*.test.js', 'x/y/a.test.js', true],
    ['index.html', 'index.html', true],
    ['index.html', 'indexxhtml', false],
    ['src/[id]/(a)+.js', 'src/[id]/(a)+.js', true],
  ];
  for (const [pattern, file, expected] of cases) assert.equal(matchesAny(file, [pattern]), expected, `${pattern} ${file}`);
});
