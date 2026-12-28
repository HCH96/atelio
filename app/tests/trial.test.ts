// 자동 검사 작동 시험: 사본에 틀린 코드를 넣어 검사가 잡는지 본다. 게임 폴더는 그대로여야 한다. AI는 부르지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Game } from '../server/games.ts';
import { ranAt, runTrial, spotsOf, startTrial, trialsOf } from '../server/trial.ts';

const LOGIC = "import { readFileSync } from 'node:fs';\nif (/document/.test(readFileSync('js/a.js', 'utf8'))) { console.error('화면을 직접 씀'); process.exitCode = 1; }\n";
const CODE = 'export function hit(power, armor) {\n  if (power > armor) return power - armor;\n  return 0;\n}\nexport function heal(hp) {\n  if (hp < 10) return hp + 1;\n  return hp;\n}\nexport function never(a) {\n  if (a === 1) return 2;\n  return 3;\n}\n';
const TESTS = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { heal, hit } from '../js/a.js';\ntest('맞기', () => { assert.equal(hit(5, 2), 3); assert.equal(hit(1, 2), 0); heal(5); });\n";

function game(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'atelio-tried-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args: string[]): string => { const { status, stdout, stderr } = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(status, 0, stderr); return stdout.trim(); };
  const put = (file: string, text: string): void => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'bench'); git('config', 'user.email', 'bench@localhost'); git('config', 'core.autocrlf', 'false');
  const role = { provider: 'claude', model: 'sonnet' };
  const stops = (...list: string[]) => list.map((text) => ({ text, rule: '구조' }));
  put('workflow.config.json', JSON.stringify({ version: 1, mainBranch: 'main', docs: { design: 'docs/design', specs: 'docs/specs', tasks: 'docs/tasks' }, paths: { editable: ['js/**'], protected: [], tests: ['tests/**'], heavy: [] }, commands: { checks: [
    { name: '화면 분리', run: 'node checks/logic.mjs', stops: stops('로직 코드의 화면 직접 접근', '난수 직접 사용', '이름이 너무 긴 함수') }, { name: '테스트', run: 'node --test tests/a.test.mjs', stops: stops('기존 기능의 동작 오류') }, { name: '빌드', run: 'npm run build' },
  ] }, roles: { implement: role, writeTests: role, checkTests: role, review: role }, slots: 1, maxAttempts: 3, notify: { type: 'none' } }));
  put('.gitignore', '.workflow/\nnode_modules/\n'); put('AGENTS.md', '# 규칙\n'); put('package.json', '{"type":"module"}'); put('checks/logic.mjs', LOGIC); put('js/a.js', CODE); put('tests/a.test.mjs', TESTS); put('index.html', '<body></body>');
  for (const folder of ['design', 'specs', 'tasks']) put(`docs/${folder}/.gitkeep`, '');
  git('add', '-A'); git('commit', '-qm', '처음');
  put('node_modules/keep/index.js', '// 게임의 것\n');
  const one: Game = { id: root.split(/[\\/]/).at(-1)!, root, name: '시험' };
  return { one, git, put };
}
const left = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith('atelio-trial-'));

test('실행된 자리는 가장 안쪽 구간으로 정한다', () => {
  const ranges = [{ startOffset: 0, endOffset: 100, count: 1 }, { startOffset: 20, endOffset: 40, count: 0 }, { startOffset: 25, endOffset: 30, count: 3 }];
  assert.deepEqual([10, 22, 27, 35, 40, 200].map((at) => ranAt(ranges, at)), [true, false, true, false, true, false]);
});

test('바꿀 곳은 실행된 코드에서만 고르고, 글자와 주석은 건드리지 않는다', () => {
  const text = "const a = 'x < y'; // a === b\nif (a === 1) go();\nif (b > 2) no();\n";
  const spots = spotsOf([{ file: 'js/a.js', text, ran: (at) => at < text.indexOf('if (b') }]);
  assert.deepEqual(spots.map(({ line, before, after }) => [line, before, after]), [[2, 'if (a === 1) go();', 'if (a !== 1) go();']]);
  assert.equal(spots[0].text, text.replace('a === 1', 'a !== 1'));
  const long = Array.from({ length: 30 }, (_, index) => `if (a < ${index}) go();`).join('\n');
  assert.equal(spotsOf([{ file: 'a.js', text: long, ran: () => true }, { file: 'b.js', text: 'if (a < 1) go();', ran: () => true }], 4).filter(({ file }) => file === 'b.js').length, 1);
});

test('코드만 읽는 검사: 잡는 것, 못 잡는 것, 넣을 코드가 없는 것을 나눈다', async (t) => {
  const { one, git } = game(t);
  const before = left();
  assert.deepEqual((await runTrial(one, '화면 분리')).items.map(({ result }) => result), ['caught', 'missed', 'none']);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(readFileSync(join(one.root, 'js/a.js'), 'utf8'), CODE);
  assert.ok(existsSync(join(one.root, 'node_modules/keep/index.js')), '이어 둔 폴더의 파일이 남아 있음');
  assert.deepEqual(left().filter((name) => !before.includes(name)), []);
});

test('테스트: 확인하는 코드를 뒤집으면 잡고, 실행만 하는 코드는 못 잡고, 실행하지 않은 코드는 고르지 않는다', async (t) => {
  const { one } = game(t);
  const { items, shaky } = await runTrial(one, '테스트');
  assert.deepEqual(items.map(({ line, result }) => [line, result]), [[2, 'caught'], [6, 'missed']]);
  assert.equal(shaky, undefined);
});

test('난수로 흔들리는 테스트: 바꾼 코드의 결과는 늘 같고, 흔들리는 테스트의 이름을 알려 준다', async (t) => {
  const { one, git, put } = game(t);
  put('tests/a.test.mjs', `${TESTS}test('운에 맡긴 것', () => { assert.ok(Math.random() < .5); });\n`);
  git('add', '-A'); git('commit', '-qm', '흔들리는 테스트');
  const [first, second] = await Promise.all([runTrial(one, '테스트'), runTrial(one, '테스트')]);
  assert.deepEqual(first.items.map(({ result }) => result), ['caught', 'missed']);
  assert.deepEqual(second.items, first.items);
  // 여덟 번이 모두 통과하거나 모두 실패할 확률은 1%가 안 된다. 두 번 가운데 한 번은 찾는다.
  assert.deepEqual((first.shaky ?? second.shaky)?.tests, ['운에 맡긴 것']);
});

test('결과를 적어 두고, 검사가 바뀌면 다시 시험하게 한다', async (t) => {
  const { one, put } = game(t);
  assert.deepEqual(trialsOf(one).map(({ name, able, trial }) => [name, able, trial]), [['화면 분리', true, undefined], ['테스트', true, undefined], ['빌드', false, undefined]]);
  assert.throws(() => startTrial(one, '빌드'), /할 수 없는/);
  startTrial(one, '화면 분리');
  assert.equal(trialsOf(one)[0].trial?.running, true);
  while (trialsOf(one)[0].trial?.running) await new Promise((done) => setTimeout(done, 50));
  assert.equal(trialsOf(one)[0].trial?.items.length, 3);
  put('checks/logic.mjs', `${LOGIC}process.exitCode = 1;\n`);
  assert.equal(trialsOf(one)[0].trial, undefined);
  startTrial(one, '화면 분리');
  while (trialsOf(one)[0].trial?.running) await new Promise((done) => setTimeout(done, 50));
  assert.match(trialsOf(one)[0].trial?.problem ?? '', /통과하지 못함/);
});
