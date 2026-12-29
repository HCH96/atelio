// 새 프로젝트의 규칙 검사, 린터, 화면 분리. 엔진을 켜지 않고 템플릿의 파일만 본다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test, type TestContext } from 'node:test';

const base = mkdtempSync(join(tmpdir(), 'atelio-guards-'));
process.env.ATELIO_HOME = join(base, 'home');
process.env.ATELIO_GAMES = join(base, 'games');
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'guards';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'guards@localhost';
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const { createProject, setupOf } = await import('../server/projects.ts');
const { rulesView, standardOf } = await import('../server/rules.ts');
const { ENGINES, loadEngines } = await import('../../engines/index.ts');
const engines = await loadEngines();

const run = (root: string, file: string) => { const { status, stderr } = spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8', windowsHide: true }); return { ok: status === 0, text: stderr }; };
const put = (root: string, file: string, text: string): void => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
/** 엔진이 깔려 있지 않아도 볼 수 있게 템플릿만 합친다. */
function copy(t: TestContext, engine: string, template: string): string {
  const root = mkdtempSync(join(base, 'copy-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const name of ['_common', template]) cpSync(join(ENGINES, engine, 'templates', name), root, { recursive: true });
  return root;
}
const settled = async (game: Parameters<typeof setupOf>[0]): Promise<void> => { for (let count = 0; !setupOf(game)?.done; count += 1) { assert.ok(count < 600, '점검이 끝나지 않음'); await new Promise((done) => { setTimeout(done, 100); }); } };

test('웹: 세 검사가 들어가고, 화면 분리를 빼면 검사와 규칙 글이 함께 빠진다', async () => {
  const on = createProject({ name: '분리 씀', template: 'topdown' });
  const off = createProject({ name: '분리 안 씀', template: 'topdown', split: false });
  const names = (game: typeof on) => rulesView(game).checks.filter(({ type }) => type === 'static').map(({ name }) => name);
  assert.deepEqual(names(on), ['규칙', '린터', '화면 분리']);
  assert.deepEqual(rulesView(on).standard, []);
  assert.ok(rulesView(on).checks[1].stops.some(({ rule }) => rule));
  assert.deepEqual(names(off), ['규칙', '린터']);
  assert.deepEqual(rulesView(off).standard.map(({ name, by }) => [name, by]), [['화면 분리', 'none']]);
  assert.equal(existsSync(join(off.root, 'checks/split.mjs')), false);
  const rules = (root: string): string => readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.match(rules(on.root), /게임 규칙 코드는 화면, 입력, 저장소를 직접 쓰지 않/);
  assert.doesNotMatch(rules(off.root), /게임 규칙 코드는 화면/);
  assert.doesNotMatch(rules(on.root) + rules(off.root), /\{\{/);
  // 검사에 적은 규칙은 규칙 문서의 글과 같아야 화면에서 이어진다.
  for (const { rule } of rulesView(on).checks.flatMap(({ stops }) => stops)) if (rule) assert.ok(rules(on.root).includes(rule), rule);
  await settled(on); await settled(off);
});

test('웹: 모든 템플릿이 세 검사를 통과하고, 어기면 줄 번호와 함께 실패한다', (t) => {
  for (const template of ['empty', 'platformer', 'puzzle', 'topdown']) { const root = copy(t, 'web', template); for (const name of ['rules', 'lint', 'split']) assert.deepEqual(run(root, `checks/${name}.mjs`), { ok: true, text: '' }, `${template} ${name}`); }
  const root = copy(t, 'web', 'empty');
  put(root, 'src/logic/a.js', "// document를 말하는 주석\n/* window */\nexport const a = { document: 1 }.document + 'window.x';\nexport const save = () => localStorage.setItem('a', a);\nimport { draw } from '../ui/draw.js';\nexport { draw };\n");
  const split = run(root, 'checks/split.mjs');
  assert.equal(split.ok, false);
  assert.deepEqual([...split.text.matchAll(/a\.js:(\d+)/g)].map(([, line]) => line), ['4', '5']);
});

test('웹 린터: 안 쓰는 변수와 없는 이름만 찾는다', (t) => {
  const root = copy(t, 'web', 'empty');
  put(root, 'src/a.js', `import { used, unused } from './b.js';
export const out = 1;
export default function named() {}
const { drop, ...rest } = used;
let onlySet; onlySet = 3;
var hoisted = later(); function later() { return typeof nothing; }
for (const key in rest) console.log(hoisted);
class K { static #p = 1; static { this.q = out; } m({ x = 1 }, ...y) { return K.#p + x; } }
new K(); label: for (let i = 0; i < 3; i++) { if (i) continue label; }
try { missing(1); } catch (error) {}
const o = { shorthand, k: 1 }; o.k?.zzz;
switch (o) { case 1: { const inSwitch = 2; } }
let n = 0; n++; ({ y: n } = o); window.x = import.meta.url;
`);
  assert.deepEqual([...run(root, 'checks/lint.mjs').text.matchAll(/a\.js:(\d+) (안 쓰는 변수|선언하지 않은 이름): (\w+)/g)].map(([, line, , name]) => `${line} ${name}`), ['1 unused', '5 onlySet', '10 missing', '11 shorthand', '12 inSwitch']);
  put(root, 'src/a.js', 'const = ;\n');
  assert.match(run(root, 'checks/lint.mjs').text, /a\.js:1 문법 오류/);
});

for (const [id, file] of [['unity', 'Assets/Logic/Game.Logic.asmdef'], ['unreal', 'Source/MyGameLogic/MyGameLogic.Build.cs']]) test(`${engines.get(id)!.name}: 린터와 화면 분리는 컴파일러가 막고, 분리를 빼면 그 파일의 보호도 풀린다`, (t) => {
  const engine = engines.get(id)!;
  for (const template of ['empty', 'platformer']) {
    const root = copy(t, id, template);
    const guards = engine.guards!(root);
    assert.deepEqual(guards.map(({ name }) => name), ['린터', '화면 분리']);
    assert.ok(guards[1].files.includes(file));
    for (const { rule } of guards) assert.ok(readFileSync(join(root, 'AGENTS.md'), 'utf8').includes(rule), rule);
    assert.deepEqual(run(root, 'checks/rules.mjs'), { ok: true, text: '' });
    const config = () => JSON.parse(readFileSync(join(root, 'workflow.config.json'), 'utf8')) as { paths: { protected: string[] } };
    assert.ok(config().paths.protected.includes(file));
    engine.unsplit(root);
    assert.deepEqual(engine.guards!(root).map(({ name }) => name), ['린터']);
    assert.ok(!config().paths.protected.includes(file));
  }
});

test('정적 검사: 제 이름의 검사가 있으면 그 줄로 보이고, 없으면 어디서 보는지 알린다', () => {
  const check = (name: string, text: string) => ({ name, stops: [{ text }] });
  assert.deepEqual(standardOf([check('규칙', '로직 코드의 화면, 저장소 직접 접근')], []).map(({ name, by, check: at }) => [name, by, at]), [['린터', 'none', undefined], ['화면 분리', 'check', '규칙']]);
  assert.deepEqual(standardOf([check('규칙', '외부 파일 로드'), check('린터 (변수와 이름)', '미사용 변수')], []).map(({ name }) => name), ['화면 분리']);
  assert.deepEqual(standardOf([], [{ name: '화면 분리', text: '엔진 참조', rule: '', files: ['a.asmdef'] }]).map(({ by }) => by), ['none', 'compiler']);
});
