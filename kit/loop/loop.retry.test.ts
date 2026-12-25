// 가짜 AI로 재시도와 사람에게 넘기기를 시험한다: 실패, 질문, 지켜야 할 경로.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerTask, StartError } from './loop.ts';
import { codeFile, commit, exists, git, implemented, leftovers, loop, project, read, reviewed, roles, subjects, write } from './testing/helper.ts';

test('검사와 리뷰에서 떨어지면 코드를 남긴 채 이유를 넘겨 다시 구현한다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const seen: string[] = [];
  let tries = 0;
  let reviews = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'review') return ++reviews === 1 ? reviewed('파일은 있지만 비었음', [{ reason: 5, detail: '범위 밖' }], false) : undefined;
    tries += 1;
    seen.push(exists(request.cwd, codeFile(id)) ? read(request.cwd, codeFile(id)) : '');
    write(request.cwd, codeFile(id), tries === 1 ? 'export const r = Math.random();\n' : `export const r = ${tries};\n`);
    return implemented();
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.deepEqual(seen, ['', 'export const r = Math.random();\n', 'export const r = 2;\n']);
  const prompts = requests.filter(({ role }) => role === 'implement').map(({ prompt }) => prompt);
  assert.match(prompts[1], /규칙 실패[\s\S]*src\/logic\/F01-01\.js:1/);
  assert.match(prompts[2], /C1: 파일은 있지만 비었음[\s\S]*작업 범위 밖 변경: 범위 밖/);
  assert.deepEqual(subjects(root), ['F01-01 작업 F01-01']);
});

test('3번 실패하면 그 작업만 멈추고, 답을 받으면 처음부터 다시 한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': { depends: 'F01-01' }, 'F01-03': {} });
  const bad = await loop(root, (request, id) => {
    if (id !== 'F01-01' || request.role !== 'implement') return undefined;
    write(request.cwd, codeFile(id), 'throw new Error();\nMath.random();\n');
    return implemented();
  });
  assert.deepEqual(bad.summary, {
    merged: ['F01-03'], blocked: ['F01-01'], waiting: [{ id: 'F01-02', reason: '선행 작업 F01-01 기다림' }],
  });
  assert.equal(roles(bad.requests).filter((item) => item === 'F01-01 implement').length, 3);
  assert.match(read(root, '.workflow/failed/F01-01.patch'), /Math\.random/);
  assert.ok(!exists(root, codeFile('F01-01')));
  assert.deepEqual(leftovers(root), []);
  assert.ok(bad.notices.some(({ kind, body }) => kind === 'needs-human' && /3번 모두 실패/.test(body!)));

  assert.deepEqual((await loop(root)).requests, []); // 답하기 전에는 다시 부르지 않는다.
  answerTask(root, 'F01-01', '난수를 쓰지 말고 고정값으로 한다');
  const good = await loop(root);
  assert.deepEqual(good.summary.merged, ['F01-01', 'F01-02']);
  assert.match(good.requests[0].prompt, /답: 난수를 쓰지 말고 고정값으로 한다/);
  assert.match(good.requests[0].prompt, /이전 시도의 코드는 없다/);
});

test('큰 질문은 시도로 세지 않고 멈추며, 답은 구현과 리뷰에 모두 전달된다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { summary } = await loop(root, (request, id) => {
    write(request.cwd, codeFile(id), '쓰다 만 코드');
    return implemented({ questions: [{ content: '동전은 몇 개?', recommendation: '1개' }] });
  });
  assert.deepEqual(summary.blocked, ['F01-01']);
  assert.throws(() => answerTask(root, 'F01-09', '답'), StartError);
  answerTask(root, 'F01-01', '2개');
  const { requests } = await loop(root);
  for (const { prompt } of requests) assert.match(prompt, /질문: 동전은 몇 개\?\n {2}- 답: 2개/);
  assert.match(requests[0].logFile, /F01-01-1-implement/);
});

test('고칠 수 없는 파일을 바꾸거나 직접 커밋하면 되돌리고 실패로 센다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  let tries = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'review') return undefined;
    write(request.cwd, codeFile(id), `export const n = ${++tries};\n`);
    if (tries === 1) {
      write(request.cwd, 'tests/game.test.js', '');
      write(request.cwd, 'workflow.config.json', '{}');
      write(request.cwd, 'tests/새 파일.js', '');
    }
    if (tries === 2) commit(request.cwd, '몰래');
    return implemented();
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(requests[1].prompt, /되돌림: tests\/game\.test\.js, tests\/새 파일\.js, workflow\.config\.json/);
  assert.match(requests[2].prompt, /Git 커밋이나 브랜치를 바꿔서 되돌림/);
  assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'main').split('\n'), [codeFile('F01-01')]);
  assert.doesNotMatch(git(root, 'log', '--format=%s', 'main'), /몰래/);
});
