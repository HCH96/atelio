import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const web = join(import.meta.dirname, '../web');
const read = (file: string): string => readFileSync(join(web, file), 'utf8');

test('색은 theme.css에만 있다', () => {
  for (const file of readdirSync(web).filter((name) => /\.(js|css)$/.test(name) && name !== 'theme.css')) {
    const found = read(file).match(/(?<![\w/&-])#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b(?!\/)|\brgba?\(|\bhsla?\(/gi) ?? [];
    assert.deepEqual(found, [], `${file}에 색을 직접 적음`);
  }
});

test('쓰는 값은 모두 theme.css에 있고, 안 쓰는 값은 없다', () => {
  const theme = read('theme.css');
  const known = new Set([...theme.matchAll(/^\s*(--[\w-]+):/gm)].map(([, name]) => name));
  const all = readdirSync(web).filter((name) => /\.(js|css)$/.test(name)).map(read).join('\n');
  const used = new Set([...all.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name));
  for (const name of all.matchAll(/getPropertyValue\('(--[\w-]+)'\)/g)) used.add(name[1]);
  const own = new Set(['--side', '--at', '--r', '--w', '--rest', '--tools']); // 화면 안에서 정하는 크기
  assert.deepEqual([...used].filter((name) => !known.has(name) && !own.has(name)), []);
  assert.deepEqual([...known].filter((name) => !used.has(name)), []);
});

test('스타일에 적은 이름은 화면에서 쓴다', () => {
  const code = [...readdirSync(web).filter((name) => name.endsWith('.js')).map(read), ...['window-seat.js', 'web/seat.js'].map((file) => readFileSync(join(web, '../../engines', file), 'utf8'))].join('\n');
  const names = new Set([...read('style.css').replace(/url\([^)]*\)|\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name));
  assert.deepEqual([...names].filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(code)), []);
});
