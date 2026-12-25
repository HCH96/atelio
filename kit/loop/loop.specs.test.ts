// 작업에 연결된 명세가 바뀌었을 때를 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { approvePlan } from './loop.ts';
import { commit, loop, project, roles, subjects, taskText, write, type TaskOptions } from './testing/helper.ts';

const SPEC = 'docs/specs/동전.md';

function withSpec(t: TestContext, options: TaskOptions = {}): string {
  const root = project(t, { 'F01-01': options });
  write(root, SPEC, '동전은 1개씩 는다');
  write(root, 'docs/tasks/F01-01.md', taskText('F01-01', options).replace('files:', `specs: ${SPEC}\nfiles:`));
  commit(root, '명세 연결');
  return root;
}
const change = (root: string): void => {
  write(root, SPEC, '동전은 2개씩 는다');
  commit(root, '명세 변경');
};

test('작업하는 동안 연결된 명세가 바뀌면 합치지 않고 새 명세로 처음부터 다시 한다', async (t) => {
  const root = withSpec(t);
  let changed = false;
  const { summary, requests } = await loop(root, (request) => {
    if (request.role === 'review' && !changed) {
      changed = true;
      change(root);
    }
    return undefined;
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.deepEqual(roles(requests), ['F01-01 implement', 'F01-01 review', 'F01-01 implement', 'F01-01 review']);
  assert.match(requests[1].prompt, /1개씩/);
  for (const { prompt } of requests.slice(2)) assert.match(prompt, /2개씩/);
  assert.match(requests[2].prompt, /^(?![\s\S]*이전 시도의 코드가 그대로)/);
});

test('합치면서 검사하는 동안 명세가 바뀌어도 새 명세로 다시 한다', async (t) => {
  const root = withSpec(t);
  let step = 0;
  const { summary, requests } = await loop(root, (request) => {
    if (request.role === 'review' && step === 0) {
      step = 1;
      write(root, 'docs/메모.md', '메인을 바꿔 합치기 검사를 다시 하게 한다');
      commit(root, '메모');
    }
    return undefined;
  }, (message) => {
    if (step === 1 && message.includes('최신 메인 위에서 다시 검사')) {
      step = 2;
      change(root);
    }
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.equal(requests.length, 4);
  assert.match(requests[2].prompt, /2개씩/);
});

test('계획을 승인한 뒤 명세가 바뀌면 계획부터 다시 하고, 다른 문서가 바뀌면 그대로 한다', async (t) => {
  const root = withSpec(t, { grade: '무거움', marks: ['테스트'] });
  await loop(root);
  approvePlan(root, 'F01-01');
  change(root);
  const again = await loop(root);
  assert.deepEqual(roles(again.requests), ['F01-01 plan']);
  assert.match(again.requests[0].prompt, /2개씩/);
  approvePlan(root, 'F01-01');
  write(root, 'docs/specs/다른 기능.md', '상관없음');
  commit(root, '다른 명세');
  assert.deepEqual((await loop(root)).summary.merged, ['F01-01']);
  assert.ok(subjects(root).includes('F01-01 작업 F01-01'));
});
