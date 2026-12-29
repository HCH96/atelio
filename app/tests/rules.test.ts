// 규칙 화면: 게임 전체 규칙, 자동 검사, 게임별 기준을 읽고 바꾼다. AI는 부르지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { configOf, type Game } from '../server/games.ts';
import { applyOffer, dropOffer, endMeet, isOver, makingOf, meet, offerOf, openOffer, tested } from '../server/meet.ts';
import { applyChanges, BRIEF, Caught, describe, fileIn, hookOf, readChange, rehearse, rulesView, saveRules, setHook, tryCheck } from '../server/rules.ts';

const AGENTS = '# 프로젝트 규칙\n\n무엇을 만드는지: 시험.\n\n## 구조\n\n- `js/a.js` 값\n\n## 지킬 것\n\n- 외부 파일을 쓰지 않는다. 라이브러리도.\n- 화면에 나오는 글은 한국어다.\n\n문서는 `docs`에 있다.\n';
const RULES = "import { readFileSync } from 'node:fs';\nif (/(src|href)=\"http/.test(readFileSync('js/a.js', 'utf8'))) process.exitCode = 1;\n// (src|href)=\n";
const LOGIC = "import { readFileSync } from 'node:fs';\nif (/document/.test(readFileSync('js/a.js', 'utf8'))) { console.error('js/a.js:1 화면을 직접 씀'); process.exitCode = 1; }\n";

function game(t: TestContext, code = 'export const A = 1;\n', agents = AGENTS) {
  const root = mkdtempSync(join(tmpdir(), 'atelio-rules-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args: string[]): string => { const { status, stdout, stderr } = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(status, 0, stderr); return stdout.trim(); };
  const put = (file: string, text: string): void => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'bench'); git('config', 'user.email', 'bench@localhost'); git('config', 'core.autocrlf', 'false');
  const role = { provider: 'claude', model: 'sonnet' };
  put('workflow.config.json', JSON.stringify({ version: 1, mainBranch: 'main', docs: { design: 'docs/design', specs: 'docs/specs', tasks: 'docs/tasks' }, paths: { editable: ['js/**'], protected: [], tests: ['tests/**'], heavy: ['js/save.js'] }, commands: { checks: [{ name: '규칙', run: 'node checks/rules.mjs' }, { name: '테스트', run: 'node --test' }] }, roles: { implement: role, writeTests: role, checkTests: role, review: role }, slots: 1, maxAttempts: 3, notify: { type: 'none' } }));
  put('.gitignore', '.workflow/\n'); put('AGENTS.md', agents); put('checks/rules.mjs', RULES); put('js/a.js', code);
  for (const folder of ['design', 'specs', 'tasks']) put(`docs/${folder}/.gitkeep`, '');
  git('add', '-A'); git('commit', '-qm', '처음');
  const one: Game = { id: root.split(/[\\/]/).at(-1)!, root, name: '시험' };
  return { one, git, put, read: (file: string) => readFileSync(join(root, file), 'utf8'), names: () => configOf(one).commands.checks.map(({ name }) => name) };
}
const check = (more: object = {}) => readChange({ kind: 'check', action: 'add', text: '로직 분리', about: '코드 모양', run: 'node checks/logic.mjs', stops: [{ text: '화면을 직접 쓰는 코드', rule: '' }], file: 'checks/logic.mjs', code: LOGIC, ...more });

test('규칙, 단계별 기록, 검사가 막는 것, 기본 기준을 읽는다', (t) => {
  const { one, put } = game(t);
  const at = new Date(Date.now() + 60_000).toISOString();
  const result = (step: string, ok: boolean, reason?: string) => JSON.stringify({ v: 1, at, run: 'r', type: 'result', feature: 'F01', task: 'F01-01', step, attempt: 1, ok, ...(reason ? { reason } : {}) });
  put('.workflow/events.jsonl', `${[result('checks', false, '규칙'), result('checks', false, '테스트'), result('checks', true), result('review', true)].join('\n')}\n`);
  const view = rulesView(one);
  assert.deepEqual(view.steps.map(({ name, runs, stopped }) => [name, runs, stopped]), [['테스트 작성', 0, 0], ['테스트 점검', 0, 0], ['구현', 0, 0], ['자동 검사', 3, 2], ['리뷰', 1, 0], ['합치기', 0, 0]]);
  // 앞의 검사에서 막힌 때에는 뒤의 검사가 돌지 않았다.
  assert.deepEqual(view.checks.map(({ name, runs, stopped }) => [name, runs, stopped]), [['규칙', 3, 1], ['테스트', 2, 1]]);
  assert.deepEqual(view.checks[0].stops, [{ text: '외부 파일 로드', rule: '외부 파일' }]);
  assert.equal(view.basics.review.length, 5);
  assert.equal(view.basics['check-tests'].length, 8);
  assert.ok(view.basics.implement[0].text.includes('js/**'));
  assert.ok(Object.values(view.basics).flat().every(({ text, full }) => text && !`${text}${full}`.includes('{{')));
  // 지시문을 고치면 화면의 짧은 이름도 함께 고쳐야 한다.
  for (const [step, names] of Object.entries(BRIEF)) assert.equal(view.basics[step as keyof typeof BRIEF].length, names.length, step);
  assert.deepEqual(view.basics['write-tests'].map(({ full }) => full.slice(0, 7))[7], '기대값은 조건'.slice(0, 7));
});

test('새로 넣은 검사는 넣기 전의 기록을 제 것으로 세지 않는다', async (t) => {
  const { one, put } = game(t);
  put('.workflow/events.jsonl', `${JSON.stringify({ v: 1, at: new Date(Date.now() - 60_000).toISOString(), run: 'r', type: 'result', feature: 'F01', task: 'F01-01', step: 'checks', attempt: 1, ok: true })}\n`);
  await applyChanges(one, [check()]);
  assert.equal(rulesView(one).checks.find(({ name }) => name === '로직 분리')?.runs, 0);
  assert.equal(rulesView(one).steps[3].runs, 1);
});

test('규칙과 검사를 함께 넣으면 커밋 하나로 들어가고, 고치던 다른 파일은 섞이지 않는다', async (t) => {
  const { one, git, put, read, names } = game(t);
  put('js/b.js', '// 고치는 중\n');
  await applyChanges(one, [readChange({ kind: 'rule', action: 'add', text: '로직은 화면을 직접 쓰지 않는다. 계산만 한다.' }), check({ stops: [{ text: '화면을 직접 쓰는 코드', rule: '로직은 화면을 직접 쓰지 않는다. 계산만 한다.' }] })]);
  assert.match(read('AGENTS.md'), /한국어다\.\n- 로직은 화면을 직접 쓰지 않는다\. 계산만 한다\.\n\n문서는/);
  assert.deepEqual(names(), ['규칙', '로직 분리', '테스트']); // 싼 검사는 전체 시험 앞
  assert.equal(git('log', '--format=%s', '-1'), '규칙과 검사 2개 바꿈');
  assert.equal(git('status', '--porcelain'), '?? js/b.js');
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['AGENTS.md', 'checks/logic.mjs', 'workflow.config.json']);
});

test('지금 게임이 이미 걸리는 검사는 넣지 않고 전부 전으로 돌린다', async (t) => {
  const { one, git, read } = game(t, 'document.title = 1;\n');
  const before = [read('AGENTS.md'), read('workflow.config.json'), git('rev-parse', 'HEAD')];
  await assert.rejects(applyChanges(one, [readChange({ kind: 'rule', action: 'add', text: '새 규칙이다.' }), check()]), (error) => error instanceof Caught && error.check === '로직 분리' && /화면을 직접 씀/.test(error.output));
  assert.deepEqual([read('AGENTS.md'), read('workflow.config.json'), git('rev-parse', 'HEAD')], before);
  assert.equal(existsSync(join(one.root, 'checks/logic.mjs')), false);
  assert.equal(git('status', '--porcelain'), '');
});

test('검사 설명만 고치면 돌려 보지 않고, 마지막 검사와 틀린 파일은 거절한다', async (t) => {
  const { one, names } = game(t, '<a href="http');
  await applyChanges(one, [readChange({ kind: 'check', action: 'edit', target: '규칙', text: '모양', about: '모양', stops: [{ text: '새 설명' }] })]);
  assert.deepEqual(names(), ['모양', '테스트']);
  assert.deepEqual(rulesView(one).checks[0].stops, [{ text: '새 설명' }]);
  await applyChanges(one, [readChange({ kind: 'check', action: 'drop', target: '테스트' })]);
  await assert.rejects(applyChanges(one, [readChange({ kind: 'check', action: 'drop', target: '모양' })]), /마지막 검사/);
  await assert.rejects(applyChanges(one, [check({ file: '../밖.mjs', run: 'node ../밖.mjs' })]), /checks 폴더/);
  await assert.rejects(applyChanges(one, [check({ file: 'checks/rules.mjs', run: 'node checks/rules.mjs' })]), /이미 있는 파일/);
  await assert.rejects(applyChanges(one, [check({ file: '', code: '', run: 'node checks/none.mjs' })]), /없는 파일/);
});

test('규칙을 고치고 빼고, 그사이 바뀐 것은 덮어쓰지 않는다', async (t) => {
  const { one, read } = game(t);
  const { stamp } = rulesView(one);
  await applyChanges(one, [readChange({ kind: 'rule', action: 'edit', target: '화면에 나오는 글은 한국어다.', text: '화면 글은 한국어다.' })], stamp);
  assert.match(read('AGENTS.md'), /- 화면 글은 한국어다\./);
  await assert.rejects(applyChanges(one, [readChange({ kind: 'rule', action: 'drop', target: '화면 글은 한국어다.' })], stamp), /다른 곳에서 변경/);
  await applyChanges(one, [readChange({ kind: 'rule', action: 'drop', target: '외부 파일을 쓰지 않는다.' })]);
  assert.doesNotMatch(read('AGENTS.md'), /외부 파일/);
  await assert.rejects(applyChanges(one, [readChange({ kind: 'rule', action: 'drop', target: '없는 규칙이다.' })]), /없는 규칙/);
  await assert.rejects(saveRules(one, '새 글', '옛 글'), /다른 곳에서 변경/);
});

test('절이 없는 규칙 문서에는 마지막 줄 다음에 더하고, 없는 절은 만든다', async (t) => {
  const { one, read } = game(t, undefined, '# 프로젝트 규칙\n\n무엇을 만드는지: 열린 게임.\n\n- 하나다.\n- 둘이다.\n');
  await applyChanges(one, [readChange({ kind: 'rule', action: 'add', text: '셋이다.', section: '지킬 것' })]);
  assert.match(read('AGENTS.md'), /- 둘이다\.\n- 셋이다\.\n$/);
  await applyChanges(one, [readChange({ kind: 'rule', action: 'add', text: '`js/a.js` 값', section: '구조' })]);
  assert.match(read('AGENTS.md'), /- 셋이다\.\n\n## 구조\n\n- `js\/a\.js` 값\n$/);
});

test('규칙 글을 다듬어도 그 규칙을 지키는 검사와의 짝이 이어진다', async (t) => {
  const { one, read } = game(t);
  await applyChanges(one, [check({ stops: [{ text: '화면 쓰기', rule: '화면에 나오는 글은 한국어다.' }] })]);
  await saveRules(one, read('AGENTS.md').replace('화면에 나오는 글은 한국어다.', '화면 글은 모두 한국어다.'), read('AGENTS.md'));
  assert.equal(rulesView(one).checks[1].stops[0].rule, '화면 글은 모두 한국어다.');
});

test('게임별 기준을 더하고 고치고 빼면 설정에만 남고, 다 빼면 자리도 없어진다', async (t) => {
  const { one, read } = game(t);
  const criteria = (action: string, target: string, text: string) => applyChanges(one, [readChange({ kind: 'criteria', step: 'review', action, target, text })]);
  await criteria('add', '', '계산과 그리기를 섞지 않았다');
  await criteria('edit', '계산과 그리기를 섞지 않았다', '한 함수에 섞지 않았다');
  assert.deepEqual(configOf(one).criteria, { review: ['한 함수에 섞지 않았다'] });
  await assert.rejects(criteria('add', '', '한 함수에 섞지 않았다'), /이미 있는 기준/);
  await criteria('drop', '한 함수에 섞지 않았다', '');
  assert.doesNotMatch(read('workflow.config.json'), /criteria/);
});

test('규칙 대화의 변경은 적용을 눌러야 들어가고, 걸리면 까닭이 남는다', async (t) => {
  const { one, put, names } = game(t, 'document.title = 1;\n');
  const talk = (id: string, changes: object[]) => put(`.workflow/meets/${id}.json`, JSON.stringify({ id, title: '분리', startedAt: 1, status: 'ready', said: [], decided: [], removed: [], about: { kind: 'rules', id: '규칙', title: '리뷰' }, offer: offerOf(one, changes) }));
  talk('m1', [check()]);
  assert.deepEqual(names(), ['규칙', '테스트']);
  assert.equal(openOffer(one)?.changes.length, 1);
  await applyOffer(one, 'm1');
  assert.deepEqual([meet(one, 'm1').offer?.state, meet(one, 'm1').offer?.failed?.check], ['open', '로직 분리']);
  put('js/a.js', 'export const A = 1;\n');
  await applyOffer(one, 'm1');
  assert.deepEqual([meet(one, 'm1').offer?.state, meet(one, 'm1').offer?.failed, names()], ['applied', undefined, ['규칙', '로직 분리', '테스트']]);
  talk('m2', [readChange({ kind: 'rule', action: 'drop', target: '없는 규칙이다.' })]);
  assert.match(meet(one, 'm2').offer?.failed?.text ?? '', /없는 규칙/);
  dropOffer(one, 'm2');
  assert.equal(openOffer(one), undefined);
});

test('규칙 대화는 적용하거나 취소하면 끝나고, 할 일이 남아 있으면 저절로 끝나지 않는다', async (t) => {
  const { one, put } = game(t, 'export const A = 1;\n');
  const talk = (values: object) => { put('.workflow/meets/m1.json', JSON.stringify({ id: 'm1', title: '분리', startedAt: 1, status: 'ready', said: [], decided: [], removed: [], about: { kind: 'rules', id: '규칙', title: '리뷰' }, ...values })); };
  const over = () => isOver(meet(one, 'm1'));
  const offer = offerOf(one, [check()]);
  talk({ offer }); endMeet(one, 'm1', true); assert.equal(over(), false);
  await applyOffer(one, 'm1'); assert.equal(over(), true);
  talk({ offer }); dropOffer(one, 'm1'); assert.equal(over(), true);
  talk({ offer }); endMeet(one, 'm1'); assert.deepEqual([over(), openOffer(one)], [true, undefined]);
  talk({ status: 'asking' }); endMeet(one, 'm1', true); assert.equal(over(), false);
  talk({ status: 'thinking' }); endMeet(one, 'm1', true); assert.equal(over(), false); assert.throws(() => endMeet(one, 'm1'), /답변 중/);
  talk({}); assert.equal(over(), false); endMeet(one, 'm1', true); assert.equal(over(), true);
  talk({ offer: { ...offer, state: 'applied' } }); assert.equal(over(), true); // 전에 적용한 대화
  talk({ about: { kind: 'feature', id: 'F01', title: '점프' } }); assert.throws(() => endMeet(one, 'm1'), /규칙 대화만/);
});

test('검사를 지금 게임에 돌려 본 결과가 남는다', async (t) => {
  const { one } = game(t, '<a href="http');
  tryCheck(one, '규칙');
  assert.equal(rulesView(one).checks[0].tried?.running, true);
  while (rulesView(one).checks[0].tried?.running) await new Promise((done) => { setTimeout(done, 50); });
  assert.equal(rulesView(one).checks[0].tried?.ok, false);
  assert.throws(() => tryCheck(one, '없음'), /없는 검사/);
});

test('명령에서 검사 파일을 찾고, 설명이 없는 검사를 알아본다', () => {
  assert.equal(fileIn('node "checks/a b.mjs"'), undefined);
  assert.equal(fileIn('node --no-warnings ./checks/a.mjs --all'), 'checks/a.mjs');
  assert.equal(fileIn('node checks/../js/a.js'), undefined);
  assert.equal(describe('node "{engine}/run.ts" build').about, '빌드');
  assert.equal(describe('node "{engine}/run.ts" test').about, '게임 동작');
});

test('새 검사는 넣기 전에 게임의 파일을 건드리지 않고 돌려 본다', async (t) => {
  const { one, git, put } = game(t, 'document.title = 1;\n');
  const caught = await tested(one, offerOf(one, [check()]));
  assert.deepEqual([caught.failed?.check, caught.passed], ['로직 분리', undefined]);
  assert.match(caught.failed?.text ?? '', /화면을 직접 씀/);
  put('js/a.js', 'export const A = 1;\n');
  git('commit', '-qam', '고침');
  assert.ok((await tested(one, offerOf(one, [check()]))).passed);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(existsSync(join(one.root, '.workflow/try/logic.mjs')), false);
  assert.equal(await rehearse(one, [check({ code: "import '../js/a.js';\n" })]), undefined); // 옆 파일을 부르는 것은 넣을 때 돌린다.
});

test('만드는 중인 검사는 추가하거나 삭제할 때까지 화면에 남는다', (t) => {
  const { one, put } = game(t);
  put('.workflow/meets/m1.json', JSON.stringify({ id: 'm1', title: '린터', startedAt: 1, status: 'failed', said: [], decided: [], removed: [], about: { kind: 'rules', id: '규칙', title: '자동 검사', make: '린터' } }));
  assert.deepEqual(makingOf(one), [{ id: 'm1', name: '린터', status: 'failed', offered: false }]);
  dropOffer(one, 'm1');
  assert.deepEqual(makingOf(one), []);
});

test('직접 커밋할 때의 검사를 켜면 걸리는 커밋이 멈추고, 앱의 커밋은 그대로 되고, 끄면 사라진다', async (t) => {
  const { one, git, put } = game(t);
  assert.equal(hookOf(one), 'off');
  setHook(one, true);
  assert.equal(hookOf(one), 'on');
  const hand = () => { const { ATELIO_COMMIT: _, ...env } = process.env; put('js/n.js', `// ${Math.random()}\n`); git('add', 'js/n.js'); return spawnSync('git', ['commit', '-qm', '손으로'], { cwd: one.root, encoding: 'utf8', windowsHide: true, env }); };
  assert.equal(hand().status, 0);
  put('js/a.js', '<a href="http');
  const stopped = hand();
  assert.equal(stopped.status, 1);
  assert.match(stopped.stderr, /검사 실패: 규칙/);
  await applyChanges(one, [readChange({ kind: 'rule', action: 'add', text: '새 규칙이다.' })]);
  setHook(one, false);
  assert.equal(hookOf(one), 'off');
  put('.git/hooks/pre-commit', '#!/bin/sh\nexit 0\n');
  assert.equal(hookOf(one), 'other');
  assert.throws(() => setHook(one, true), /다른 커밋 훅/);
});
