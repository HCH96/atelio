import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitSpecs } from '../server/docs.ts';
import { patchKnob } from '../../engines/web/tune.ts';
import { followed, usable, type Knob, respec } from '../server/tune.ts';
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
  const ok = (part: Partial<Knob>): number => usable({ root } as Parameters<typeof usable>[0], [{ ...knob, ...part }], /\.js$/).length;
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

test('이름이 없는 숫자는 따라가지 않는다. 다른 숫자에 이어질 수 있다', () => {
  const knob: Knob = { name: '한도', unit: '', file: 'a.js', code: 'min(70, ', now: 70, next: 70, min: 0, max: 200, step: 5 };
  assert.deepEqual(followed('const speed = base + min(0.5, score);', knob), []);
});

test('한꺼번에 적은 명세는 기능마다 제 문서로 나뉜다', () => {
  const both = '# F01 움직이기\n\n걷는다.\n\n## 규칙\n\n- R1 330\n\n# F02 빛\n\n줍는다.';
  assert.deepEqual([...splitSpecs(both, 'F02', ['F01', 'F02'])], [['F01', '# F01 움직이기\n\n걷는다.\n\n## 규칙\n\n- R1 330'], ['F02', '# F02 빛\n\n줍는다.']]);
  assert.deepEqual([...splitSpecs('# 폭발\n\n터진다.', 'F03', ['F01'])], [['F03', '# F03 폭발\n\n터진다.']]);
  assert.deepEqual([...splitSpecs('# F09 폭발\n\n터진다.', 'F03', ['F01'])], [['F03', '# F03 폭발\n\n터진다.']]);
  assert.deepEqual([...splitSpecs('', 'F03', ['F01'])], []);
});

test('맞춘 값이 명세에 적혀 있으면 그 숫자만 바꾸고, 확실하지 않으면 손대지 않는다', () => {
  const spec = '# F01 걷기\n\n- R1 걷는 속도는 초당 6.25칸이다.\n- R2 떨어진 뒤 90ms 안에 뛰는 여유가 있다.\n- R3 문은 3개다.\n';
  const go = (...moved: Parameters<typeof respec>[1]): string | undefined => { const done = respec(new Map([['a.md', spec]]), moved); return done && (done.get('a.md') ?? '그대로'); };
  assert.equal(go({ name: '걷는 속도', now: 6.25, value: 7 }), spec.replace('6.25', '7'));
  assert.equal(go({ name: '뛰는 여유', now: 0.09, value: 0.12 }), spec.replace('90ms', '120ms'));
  assert.equal(go({ name: '뛰는 힘', now: 18, value: 22 }), '그대로');
  assert.equal(go({ name: '뛰는 힘', now: 3, value: 4 }), undefined); // 문의 개수일 수 있다.
  assert.equal(go({ name: '걷는 속도', now: 1, value: 2 }), '그대로'); // R1은 규칙의 번호다.
});
