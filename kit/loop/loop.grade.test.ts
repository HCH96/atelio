// 가짜 AI로 등급마다 정해진 단계만 도는지 시험한다: 단계, 계획 승인, 등급 상승.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEvents } from './events.ts';
import { answerTask, approvePlan, StartError } from './loop.ts';
import { codeFile, commit, exists, git, implemented, leftovers, loop, planned, project, read, roles, subjects, taskText, write, type TaskOptions } from './testing/helper.ts';

/** 끝난 단계를 순서대로 */
const steps = (root: string): string[] => readEvents(root).events.flatMap((event) => (event.type === 'result' && event.ok ? [event.step] : []));

const CODE = ['implement', 'checks', 'review', 'merge'];
const GRADES: [name: string, options: TaskOptions, steps: string[]][] = [
  ['가벼움', { grade: '가벼움' }, ['implement', 'checks', 'merge']],
  ['보통, 테스트 조건 없음', { grade: '보통' }, CODE],
  ['보통, 테스트 조건 있음', { grade: '보통', marks: ['테스트', '코드'] }, ['write-tests', 'check-tests', ...CODE]],
  ['무거움', { grade: '무거움', marks: ['테스트', '코드'] }, ['plan', 'write-tests', 'check-tests', ...CODE]],
];
for (const [name, options, expected] of GRADES) {
  test(`${name}: 정해진 단계만 거쳐 합친다`, async (t) => {
    const root = project(t, { 'F01-01': options });
    if (options.grade === '무거움') {
      assert.deepEqual((await loop(root)).summary.blocked, ['F01-01']);
      approvePlan(root, 'F01-01');
    }
    assert.deepEqual((await loop(root)).summary, { merged: ['F01-01'], blocked: [], waiting: [] });
    assert.deepEqual(steps(root), expected);
    assert.deepEqual(subjects(root), ['F01-01 작업 F01-01']);
    assert.deepEqual(leftovers(root), []);
  });
}

test('무거움은 승인하기 전에 코드를 쓰지 않고, 의견을 주면 계획을 다시 세운다', async (t) => {
  const root = project(t, { 'F01-01': { grade: '무거움', marks: ['테스트'] }, 'F01-02': {} });
  const first = await loop(root, (request) => {
    if (request.access !== 'read') return undefined;
    write(request.cwd, 'src/몰래.js', ''); // 읽기만 해야 하는 단계에서 쓴 파일은 버린다.
    return planned({ direction: ['처음 계획'] });
  });
  assert.deepEqual(first.summary, { merged: ['F01-02'], blocked: ['F01-01'], waiting: [] });
  assert.deepEqual(roles(first.requests), ['F01-01 plan', 'F01-02 implement', 'F01-02 review']);
  assert.ok(first.notices.some(({ kind, body }) => kind === 'needs-human' && /구현 계획 승인/.test(body!)));
  assert.deepEqual((await loop(root)).requests, []); // 승인 없이는 다시 실행해도 시작하지 않는다.

  answerTask(root, 'F01-01', '예전 저장도 지켜 줘');
  const second = await loop(root, (request) => (request.access === 'read' ? planned({ direction: ['고친 계획'] }) : undefined));
  assert.deepEqual(roles(second.requests), ['F01-01 plan']);
  assert.match(second.requests[0].prompt, /예전 저장도 지켜 줘[\s\S]*처음 계획/);

  approvePlan(root, 'F01-01');
  assert.throws(() => approvePlan(root, 'F01-01'), StartError);
  const third = await loop(root);
  assert.deepEqual(roles(third.requests), ['F01-01 writeTests', 'F01-01 checkTests', 'F01-01 implement', 'F01-01 review']);
  for (const { prompt } of third.requests) assert.match(prompt, /사람이 승인한 구현 계획[\s\S]*고친 계획/);
  assert.ok(!exists(root, 'src/몰래.js'));
});

for (const grade of ['가벼움', '보통']) {
  test(`${grade} 작업이 위험한 경로를 건드리면 코드를 패치로 남기고 무거움으로 올려 계획 승인부터 다시 한다`, async (t) => {
    const root = project(t, { 'F01-01': { grade } });
    const save = () => loop(root, (request, id) => {
      if (request.role !== 'implement' || request.access === 'read') return undefined;
      write(request.cwd, 'src/save/save.js', `${read(request.cwd, 'src/save/save.js')}// 고침\n`);
      write(request.cwd, codeFile(id), 'export {};\n');
      return implemented();
    });
    const first = await save();
    assert.deepEqual(roles(first.requests), ['F01-01 implement', 'F01-01 plan']);
    assert.deepEqual(first.summary.blocked, ['F01-01']);
    assert.match(first.requests[1].prompt, /무거운 이유\n.*위험한 경로를 건드림: src\/save\/save\.js/);
    assert.match(read(root, '.workflow/risky/F01-01.patch'), /src\/save\/save\.js/);
    assert.equal(git(root, 'status', '--porcelain'), '');
    assert.ok(readEvents(root).events.some((event) => event.type === 'task' && event.grade === 'heavy'));

    approvePlan(root, 'F01-01');
    const second = await save();
    assert.deepEqual(second.summary.merged, ['F01-01']);
    assert.deepEqual(roles(second.requests), ['F01-01 implement', 'F01-01 review']); // 가벼움이었어도 리뷰를 거친다.
  });
}

test('승인한 뒤 작업 문서가 바뀌면 승인을 무르고 계획부터 다시 한다', async (t) => {
  const options = { grade: '무거움', marks: ['테스트'] };
  const root = project(t, { 'F01-01': options });
  await loop(root);
  approvePlan(root, 'F01-01');
  write(root, 'docs/tasks/F01-01.md', taskText('F01-01', options).replace('파일을 만든다', '파일을 만들고 저장도 바꾼다'));
  commit(root, '범위 변경');
  const { requests, summary } = await loop(root);
  assert.deepEqual(roles(requests), ['F01-01 plan']);
  assert.deepEqual(summary.blocked, ['F01-01']);
});

test('등급과 완료 조건의 표시가 맞지 않으면 시작하지 않는다', async (t) => {
  const root = project(t, { 'F01-01': { grade: '가벼움', marks: ['테스트'] }, 'F01-02': { grade: '무거움' }, 'F01-03': { marks: ['눈'] } });
  await assert.rejects(loop(root), (error) => error instanceof StartError && /가벼움은 테스트를 먼저 쓰지 않으므로/.test(error.message)
    && /무거움에는 \[테스트\]/.test(error.message) && /C1에 \[테스트\], \[유지\]/.test(error.message));
});
