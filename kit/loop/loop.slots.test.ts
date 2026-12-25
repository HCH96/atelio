// 가짜 AI로 슬롯 2개를 시험한다: 동시 실행, 파일 잠금.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEvents } from './events.ts';
import { spans, startOf, together, twoSlots } from './testing/slots.ts';
import { codeFile, commit, exists, implemented, leftovers, loop, project, read, roles, subjects, taskText, write } from './testing/helper.ts';

test('파일이 겹치지 않는 2개는 동시에, 겹치는 1개는 나중에 돈다. 그동안 메인에서 문서를 고칠 수 있다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': { files: `${codeFile('F01-01')}, ${codeFile('F01-02')}` }, 'F02-01': {} }, twoSlots);
  const both = together(2);
  const { summary } = await loop(root, async (request, id) => {
    if (request.role === 'implement' && id !== 'F01-02') {
      await both(); // 둘이 함께 돌고 있지 않으면 여기서 실패한다.
      write(root, `docs/specs/${id}.md`, '쓰는 중');
    }
    return undefined;
  });
  assert.equal(summary.stopped, undefined);
  assert.deepEqual([...summary.merged].sort(), ['F01-01', 'F01-02', 'F02-01']);
  const time = spans(root);
  assert.ok(time['F01-01'].start < time['F02-01'].end && time['F02-01'].start < time['F01-01'].end);
  assert.ok(time['F01-02'].start >= time['F01-01'].end);
  assert.equal(read(root, 'docs/specs/F01-01.md'), '쓰는 중');
  assert.deepEqual(leftovers(root), []);
  const run = readEvents(root).events[0];
  assert.ok(run.type === 'run' && run.action === 'start' && run.slots === 2);
});

test('적지 않은 파일을 바꾸면 그 파일을 쓰는 작업만 기다리고, 그동안 그 파일을 쓰는 새 작업은 시작하지 않는다', async (t) => {
  const shared = 'src/ui/shared.js';
  // 01이 shared를 몰래 바꾼다. 02가 그 파일을 쓰는 중이고, 03은 상관없고, 04는 나중에 그 파일을 쓰려 한다.
  const root = project(t, {
    'F01-01': {}, 'F01-02': { files: `${codeFile('F01-02')}, ${shared}` }, 'F01-03': {}, 'F01-04': { files: `${codeFile('F01-04')}, ${shared}` },
  }, twoSlots);
  const both = together(2);
  const third = together(1);
  let release = (): void => {};
  const until03Merged = new Promise<void>((done) => { release = done; });
  const { summary, logs } = await loop(root, async (request, id) => {
    if (request.role !== 'implement') return undefined;
    if (id === 'F01-01' || id === 'F01-02') await both();
    if (id === 'F01-01') write(request.cwd, shared, 'export const by = 1;\n');
    if (id === 'F01-02') await until03Merged; // 01이 슬롯을 비워야 03이 돌고, 02도 끝날 수 있다.
    if (id === 'F01-03') await third();
    return undefined;
  }, (message) => { if (message === 'F01-03 합침') release(); });
  assert.equal(summary.stopped, undefined);
  assert.deepEqual(summary.merged, ['F01-03', 'F01-02', 'F01-01', 'F01-04']);
  assert.ok(logs.some((line) => line.includes('F01-01 합치기 전에 F01-02 기다림 (같은 파일: src/ui/shared.js)')));
  assert.ok(startOf(root, 'F01-04') >= spans(root)['F01-01'].end);
});

test('한 기능의 작업이 답을 기다리거나 실패해도 다른 슬롯은 계속 돈다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': { files: codeFile('F01-01') }, 'F02-01': {}, 'F02-02': {} }, twoSlots);
  const { summary } = await loop(root, (_, id) => (id === 'F01-01' ? implemented({ questions: [{ content: '?', recommendation: '1' }] }) : undefined));
  // 답을 기다리는 작업은 코드를 버렸으므로 파일도 풀린다.
  assert.deepEqual(summary.blocked, ['F01-01']);
  assert.deepEqual([...summary.merged].sort(), ['F01-02', 'F02-01', 'F02-02']);
});

test('도는 동안 커밋된 새 작업은 빈 슬롯에 바로 들어간다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {} }, twoSlots);
  let release = (): void => {};
  const newMerged = new Promise<void>((done) => { release = done; });
  const { summary } = await loop(root, async (request, id) => {
    if (id === 'F01-01' && request.role === 'implement') await newMerged;
    if (id === 'F01-02' && request.role === 'implement') {
      write(root, 'docs/tasks/F02-01.md', taskText('F02-01'));
      commit(root, '새 작업');
    }
    return undefined;
  }, (message) => { if (message === 'F02-01 합침') release(); });
  assert.deepEqual(summary.merged, ['F01-02', 'F02-01', 'F01-01']);
  assert.ok(exists(root, codeFile('F02-01')));
  assert.equal(subjects(root).length, 4);
});

test('한쪽이 한도에 걸리면 다른 쪽은 하던 단계까지만 끝내고, 다시 실행하면 이어서 한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': {} }, twoSlots);
  const both = together(2);
  let release = (): void => {};
  const limited = new Promise<void>((done) => { release = done; });
  const first = await loop(root, async (_, id) => {
    await both();
    if (id === 'F01-01') return { result: 'limit', message: '' };
    await limited;
    return undefined;
  }, (message) => { if (message.includes('루프를 멈춤')) release(); });
  assert.match(first.summary.stopped!, /사용 한도/);
  assert.deepEqual(roles(first.requests).sort(), ['F01-01 implement', 'F01-02 implement']);
  const second = await loop(root);
  assert.deepEqual([...second.summary.merged].sort(), ['F01-01', 'F01-02', 'F01-03']);
  assert.ok(!roles(second.requests).includes('F01-02 implement')); // 끝낸 구현은 다시 하지 않는다.
});

test('합칠 수 없는 파일은 서로 다른 파일이어도 한 작업씩만 바꾼다', async (t) => {
  const scene = (name: string): string => `src/scenes/${name}.unity`;
  const root = project(t, {
    'F01-01': { files: `${codeFile('F01-01')}, ${scene('Town')}` }, 'F01-02': { files: `${codeFile('F01-02')}, ${scene('Cave')}` }, 'F02-01': {},
  }, (config) => { twoSlots(config); config.paths.exclusive = ['**/*.unity']; });
  const both = together(2); // 씬을 안 쓰는 F02-01은 함께 돌아야 한다.
  const { summary } = await loop(root, async (request, id) => { if (request.role === 'implement' && id !== 'F01-02') await both(); return undefined; });
  assert.deepEqual([...summary.merged].sort(), ['F01-01', 'F01-02', 'F02-01']);
  const time = spans(root);
  assert.ok(time['F01-02'].start >= time['F01-01'].end);
});
