// 프로파일링의 개선할 것: 고치거나 제외한 것을 적어 두고, 틀린 테스트의 설명은 한 번만 받는다. AI는 부르지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { adviceOf, backNote, closeNote, covered, fixNote, tellNote, type Note } from '../server/advice.ts';
import type { Game } from '../server/games.ts';

function game(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'atelio-advice-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args: string[]): string => { const { status, stdout, stderr } = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(status, 0, stderr); return stdout.trim(); };
  const put = (file: string, text: string): void => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'bench'); git('config', 'user.email', 'bench@localhost'); git('config', 'core.autocrlf', 'false');
  const role = { provider: 'claude', model: 'sonnet' };
  put('workflow.config.json', JSON.stringify({ version: 1, mainBranch: 'main', docs: { design: 'docs/design', specs: 'docs/specs', tasks: 'docs/tasks' }, paths: { editable: ['js/**'], protected: [], tests: ['tests/**'], heavy: [] }, commands: { checks: [{ name: '테스트', run: 'node --test' }] }, roles: { implement: role, writeTests: role, checkTests: role, review: role }, slots: 1, maxAttempts: 3, notify: { type: 'none' } }));
  put('.gitignore', '.workflow/\n'); put('AGENTS.md', '# 규칙\n\n## 지킬 것\n\n- 외부 파일을 쓰지 않는다.\n');
  for (const folder of ['design', 'specs', 'tasks']) put(`docs/${folder}/.gitkeep`, '');
  git('add', '-A'); git('commit', '-qm', '처음');
  const one: Game = { id: root.split(/[\\/]/).at(-1)!, root, name: '시험' };
  return { one, git, read: (file: string) => readFileSync(join(root, file), 'utf8') };
}
const note = (key: string, more: Partial<Note> = {}): Note => ({ key, where: '검증', title: '틀린 테스트가 점검을 통과', note: '베기', value: '토큰 1만', what: ['다시 작업.'], why: [], ...more });

test('제외한 것은 다시 나오지 않고, 새것이 섞이면 다시 나온다', () => {
  const seen = [{ key: 'big|F01-01,F01-02' }, { key: 'script|' }];
  assert.deepEqual(['big|F01-02', 'big|F01-02,F01-01', 'big|F01-01,F02-01', 'files|F01-01', 'script|'].map((key) => covered(key, seen)), [true, true, false, false, true]);
});

test('제외하면 목록에서 빠져 기록에 남고, 되돌리면 다시 나온다', (t) => {
  const { one } = game(t);
  const list = [note('test|F01-01@1'), note('test|F01-02@2')];
  closeNote(one, list[0], 'skipped');
  const after = adviceOf(one, list);
  assert.deepEqual(after.todo.map(({ key }) => key), ['test|F01-02@2']);
  assert.deepEqual(after.past.map(({ key, how, note: said }) => [key, how, said]), [['test|F01-01@1', 'skipped', '베기']]);
  backNote(one, 'test|F01-01@1');
  assert.equal(adviceOf(one, list).todo.length, 2);
  assert.equal(adviceOf(one, list).past.length, 0);
});

test('고치면 규칙과 기준에 넣어 커밋하고, 넣지 못하면 목록에 그대로 둔다', async (t) => {
  const { one, git, read } = game(t);
  const rule = note('big|F01-01', { fix: { kind: 'rule', text: '', draft: '' } });
  const criteria = note('test|F01-01@1', { fix: { kind: 'criteria', step: 'checkTests', text: '', draft: '' } });
  await fixNote(one, rule, '확인 항목은 10개까지로 한다.');
  await fixNote(one, criteria, '재는 순간을 계산한다.');
  assert.match(read('AGENTS.md'), /- 외부 파일을 쓰지 않는다\.\n- 확인 항목은 10개까지로 한다\./);
  assert.deepEqual(JSON.parse(read('workflow.config.json')).criteria, { checkTests: ['재는 순간을 계산한다.'] });
  assert.equal(git('status', '--porcelain'), '');
  assert.deepEqual(adviceOf(one, [rule, criteria]).past.map(({ how }) => how), ['fixed', 'fixed']);
  const again = note('test|F01-02@2', { fix: criteria.fix! });
  await assert.rejects(fixNote(one, again, '재는 순간을 계산한다.'), /이미 있는 기준/);
  await assert.rejects(fixNote(one, again, ' '), /비어 있음/);
  await assert.rejects(fixNote(one, note('files|a', { fix: { kind: 'meet', text: '', draft: '' } }), '회의'), /추가할 수 없는/);
  assert.equal(adviceOf(one, [again]).todo.length, 1);
});

test('설명은 한 번만 받고, 실패하면 다시 받을 수 있고, 쓴 토큰을 기록한다', async (t) => {
  const { one, read } = game(t);
  const item = note('test|F01-01@1', { task: 'F01-01', source: '탄이 지나간 뒤에 잼' });
  let calls = 0;
  let good = false;
  const call = (async ({ prompt }: { prompt: string }) => {
    calls += 1;
    assert.match(prompt, /탄이 지나간 뒤에 잼/);
    return good ? { result: 'ok', data: { what: '늦게 잼', why: '탄이 빠름', before: 'wait(2.5)', after: 'wait(2)', rule: '기준: 재는 순간을\n계산한다' }, tokens: { input: 10, cached: 0, output: 5 } } : { result: 'error', message: '끊김' };
  }) as unknown as Parameters<typeof tellNote>[2];
  await tellNote(one, item, call);
  assert.equal(adviceOf(one, [item]).todo[0].told?.problem, 'AI 답을 받지 못함');
  good = true;
  await Promise.all([tellNote(one, item, call), tellNote(one, item, call)]);
  await tellNote(one, item, call);
  assert.equal(calls, 2);
  const [shown] = adviceOf(one, [item]).todo;
  assert.deepEqual([shown.told?.what, shown.told?.before, shown.told?.rule], ['늦게 잼', 'wait(2.5)', '재는 순간을 계산한다']);
  assert.ok(!('source' in shown) && shown.ask);
  assert.deepEqual(read('.workflow/events.jsonl').trim().split('\n').map((line) => JSON.parse(line).tokens?.input), [undefined, 10]);
});
