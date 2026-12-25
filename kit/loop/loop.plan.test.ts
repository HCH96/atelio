// 작업 문서에 적어 미리 승인받은 계획과 테스트 변경을 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answered, codeFile, implemented, loop, project, read, roles, write } from './testing/helper.ts';

const HEAVY = { grade: '무거움', marks: ['테스트'] };

test('문서에 계획이 있는 무거운 작업은 승인을 다시 묻지 않고 끝까지 한다', async (t) => {
  const root = project(t, { 'F01-01': { ...HEAVY, plan: '1. 저장 버전을 2로 올린다', testChanges: '- tests/save.test.js 새 게임: 동전 0개 → 동전 0개, 0단계' } });
  const { summary, requests, notices } = await loop(root);
  assert.deepEqual(summary, { merged: ['F01-01'], blocked: [], waiting: [] });
  assert.deepEqual(roles(requests), ['F01-01 writeTests', 'F01-01 checkTests', 'F01-01 implement', 'F01-01 review']);
  for (const { prompt } of requests) assert.match(prompt, /승인한 구현 계획\n1\. 저장 버전을 2로 올린다/);
  for (const { prompt } of requests.slice(0, 2)) assert.match(prompt, /새 게임: 동전 0개 → 동전 0개, 0단계/);
  assert.ok(!notices.some(({ kind }) => kind === 'needs-human'));
});

test('무거운 작업인데 계획이 없거나 비었으면 지금처럼 계획을 세워 승인을 묻는다', async (t) => {
  const root = project(t, { 'F01-01': HEAVY, 'F01-02': { ...HEAVY, plan: '' } });
  const { summary, requests } = await loop(root);
  assert.deepEqual(roles(requests), ['F01-01 plan', 'F01-02 plan']);
  assert.deepEqual(summary.blocked, ['F01-01', 'F01-02']);
});

test('도중에 무거움으로 올라간 작업은 문서에 계획이 있어도 승인을 묻는다', async (t) => {
  const root = project(t, { 'F01-01': { plan: '1. 파일을 만든다' } });
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role !== 'implement' || request.access === 'read') return undefined;
    write(request.cwd, 'src/save/save.js', `${read(request.cwd, 'src/save/save.js')}// 고침\n`);
    write(request.cwd, codeFile(id), 'export {};\n');
    return implemented();
  });
  assert.deepEqual(roles(requests), ['F01-01 implement', 'F01-01 plan']);
  assert.deepEqual(summary.blocked, ['F01-01']);
});

test('계획이 지금 코드와 안 맞는다는 질문은, 되돌리기 어려운 부분이면 사람에게 넘긴다', async (t) => {
  const root = project(t, { 'F01-01': { ...HEAVY, plan: '1. 저장 버전을 2로 올린다' } });
  const { summary, requests } = await loop(root, (request) => {
    if (request.role === 'answer') return answered('irreversible', '버전 3으로 올린다');
    return request.role === 'implement' ? implemented({ questions: [{ content: '저장이 이미 버전 2다', recommendation: '3으로' }] }) : undefined;
  });
  assert.deepEqual(summary.blocked, ['F01-01']);
  const implement = requests.find(({ role }) => role === 'implement')!;
  assert.match(implement.prompt, /계획이 지금 코드와 맞지 않/);
  assert.match(requests.at(-1)!.prompt, /계획이 지금 코드와 맞지 않[\s\S]*저장[\s\S]*저장 버전을 2로 올린다/);
});

test('바뀌는 기존 테스트를 적었는데 [테스트] 조건이 없으면 시작하지 않는다', async (t) => {
  await assert.rejects(loop(project(t, { 'F01-01': { testChanges: '- tests/game.test.js' } })), /바뀌는 기존 테스트가 있으면 \[테스트\] 조건이 필요함/);
});
