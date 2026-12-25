import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followed, patchKnob, usable, type Knob } from '../server/tune.ts';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = (code: string): unknown => new Function(code)();
const values = (list?: number[]): void => { (globalThis as Record<string, unknown>).__atelioKnobs = list; };

test('이름이 붙은 값은 게임이 읽을 때마다 새 값이 나온다', () => {
  const code = `const rules = { width: 9, ${patchKnob('speed: 320', 320, 0)}, light: 14 }; return rules;`;
  values(undefined);
  const rules = run(code) as { speed: number };
  assert.equal(Number(rules.speed), 320);
  values([410]);
  assert.equal(Number(rules.speed), 410);
  assert.deepEqual({ ...rules }, { width: 9, speed: 410, light: 14 });
  rules.speed *= 2; // 게임이 값을 고쳐 써도 오류가 나지 않는다.
  assert.equal(rules.speed, 820);
});

test('다른 자리의 숫자는 그 자리에서만 바꾼다', () => {
  values([5]);
  assert.equal(run(`const jump = 3; ${patchKnob('return jump * 2;', 2, 0)}`), 15);
  assert.equal(run(patchKnob('return false ? 1 : 3', 3, 0)), 5);
  values([-7]);
  assert.equal(run(patchKnob('return -12.5', -12.5, 0)), -7);
});

test('파일에 없거나 두 번 나오거나 폴더 밖이면 쓰지 않는다', () => {
  const root = mkdtempSync(join(tmpdir(), 'atelio-tune-'));
  writeFileSync(join(root, 'a.js'), 'const A = { speed: 320, slow: 1, slow2: 1 }; f(7); f(7);');
  const knob: Knob = { name: '빠르기', unit: '', file: 'a.js', code: 'speed: 320', now: 320, next: 360, min: 100, max: 600, step: 10 };
  const ok = (part: Partial<Knob>): number => usable({ root } as Parameters<typeof usable>[0], [{ ...knob, ...part }]).length;
  assert.equal(ok({}), 1);
  assert.equal(ok({ code: 'f(7)', now: 7, next: 8, min: 1, max: 9, step: 1 }), 0);
  assert.equal(ok({ code: 'speed: 330', now: 330 }), 0);
  assert.equal(ok({ now: 32, min: 1 }), 0);
  assert.equal(ok({ next: 900 }), 0);
  assert.equal(ok({ file: '../a.js' }), 0);
});

test('숫자 판에 적어 둔 숫자는 값이 바뀐 뒤에도 다시 찾는다', () => {
  const knob: Knob = { name: '빠르기', unit: '', file: 'a.js', code: '{ speed: 32, slow', now: 32, next: 32, min: 10, max: 60, step: 1 };
  const now = (text: string, part: Partial<Knob> = {}): number[] => followed(text, { ...knob, ...part }).map((item) => item.now);
  assert.deepEqual(now('const A = { speed: 32, slow: 1 };'), [32]);
  assert.deepEqual(followed('const A = { speed: 80.5, slow: 1 };', knob), [{ ...knob, code: '{ speed: 80.5, slow', now: 80.5, next: 80.5, max: 80.5 }]);
  assert.deepEqual(now('const A = { speed: 320 };', { code: 'speed: 32' }), [320]); // 뒤에 숫자가 더 붙은 것도 바뀐 값이다.
  assert.deepEqual(now('const A = { speed: 32.5 };', { code: 'speed: 32' }), [32.5]);
  assert.deepEqual(now('const A = { speed: base };', { code: 'speed: 32' }), []);
  assert.deepEqual(now('a({ speed: 40 }); b({ speed: 50 });', { code: 'speed: 32' }), []);
});
