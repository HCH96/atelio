// 합쳐진 작업 하나만 되돌리고, 전후 화면을 찍는지 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareTask } from './compare.ts';
import { loadConfig } from './config.ts';
import { readEvents } from './events.ts';
import { StartError } from './loop.ts';
import { cancelTask, revertedTasks, revertTask } from './revert.ts';
import { codeFile, commit, exists, git, implemented, loop, project, read, taskText, write } from './testing/helper.ts';

test('가운데 작업만 되돌리고 뒤에 합쳐진 것은 남긴다. 루프는 되돌린 작업을 다시 하지 않는다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': {} });
  await loop(root);
  write(root, '메모.txt', '고치는 중'); // 상관없는 파일을 고치는 중이어도 된다.
  revertTask(root, loadConfig(root), 'F01-02', '마음에 안 듦');
  assert.deepEqual(['F01-01', 'F01-02', 'F01-03'].map((id) => exists(root, codeFile(id))), [true, false, true]);
  assert.ok(exists(root, 'docs/tasks/F01-02.md'));
  assert.deepEqual([...revertedTasks(root, 'main')], ['F01-02']);
  assert.equal(readEvents(root).events.filter(({ type }) => type === 'revert').length, 1);
  const again = await loop(root);
  assert.equal(again.requests.length, 0);
  assert.throws(() => revertTask(root, loadConfig(root), 'F01-02'), (error) => error instanceof StartError && /이미 되돌렸음/.test(error.message));
});

test('같은 곳을 나중 작업이 고쳤으면 아무것도 바꾸지 않고 이유를 알린다', async (t) => {
  const root = project(t, { 'F01-01': { files: 'src/logic/a.js' }, 'F01-02': { files: 'src/logic/a.js' } });
  await loop(root, (request, id) => {
    if (request.role !== 'implement') return undefined;
    write(request.cwd, 'src/logic/a.js', `export const a = '${id}';\n`);
    return implemented();
  });
  const head = git(root, 'rev-parse', 'main');
  assert.throws(() => revertTask(root, loadConfig(root), 'F01-01'), (error) => error instanceof StartError && /같은 곳을 고쳐서/.test(error.message));
  assert.equal(git(root, 'rev-parse', 'main'), head);
  assert.throws(() => revertTask(root, loadConfig(root), 'F09-01'), /아직 합쳐지지 않아/);
});

test('수정 작업과 함께 바꾼 명세도 예전으로 돌린다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  write(root, 'docs/specs/F01.md', '- R1 1개\n');
  commit(root, '명세');
  write(root, 'docs/specs/F01.md', '- R1 2개\n');
  write(root, 'docs/tasks/F01-02.md', taskText('F01-02'));
  commit(root, '수정 작업');
  await loop(root);
  assert.deepEqual(revertTask(root, loadConfig(root), 'F01-02').specs, ['docs/specs/F01.md']);
  assert.equal(read(root, 'docs/specs/F01.md'), '- R1 1개\n');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('같은 조작으로 고치기 전과 뒤를 찍는다', async (t) => {
  const root = project(t, { 'F01-01': { marks: ['화면'], files: 'index.html' } });
  const { spawnSync } = await import('node:child_process');
  await loop(root, ({ role, cwd, commands }) => {
    if (role !== 'implement') return undefined;
    write(cwd, 'index.html', read(cwd, 'index.html').replace('<body>', '<body><h1 id="new">새 제목</h1>'));
    spawnSync(commands.at(-1)!.replace(/ \*$/, ' title "click:#new"'), { cwd, shell: true });
    return implemented({ screens: [{ condition: 'C1', file: 'title.png', seen: '제목' }] });
  });
  const made = await compareTask(root, loadConfig(root), 'F01-01');
  assert.deepEqual(made, [{ name: 'C1-title', before: 'before-C1-title.png', after: 'after-C1-title.png' }]);
  for (const file of [made[0].before, made[0].after]) assert.ok(exists(root, `.workflow/screens/F01-01/${file}`));
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1);
});

test('답을 기다리는 작업을 그만두면 문서와 명세가 예전으로 돌아가고 나머지는 계속한다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  write(root, 'docs/specs/F01.md', '- R1 1개\n');
  commit(root, '명세');
  write(root, 'docs/specs/F01.md', '- R1 2개\n');
  write(root, 'docs/tasks/F01-02.md', taskText('F01-02'));
  commit(root, '수정 작업');
  await loop(root, (request, id) => (id === 'F01-02' && request.role === 'implement' ? implemented({ questions: [{ content: '무엇', recommendation: '이것' }] }) : request.role === 'answer' ? { result: 'error', message: '모름' } : undefined));
  assert.throws(() => cancelTask(root, loadConfig(root), 'F01-01'), /이미 합쳐졌음/);
  cancelTask(root, loadConfig(root), 'F01-02');
  assert.equal(exists(root, 'docs/tasks/F01-02.md'), false);
  assert.equal(exists(root, '.workflow/tasks/F01-02.json'), false);
  assert.equal(read(root, 'docs/specs/F01.md'), '- R1 1개\n');
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal((await loop(root)).requests.length, 0);
});

test('다음 작업이 기다리는 작업은 그만두지 않는다', (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': { depends: 'F01-01' } });
  assert.throws(() => cancelTask(root, loadConfig(root), 'F01-01'), /다음에 하기로 한 작업/);
});
