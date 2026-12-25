// 합치기에서 떨어진 작업을 다시 시도하는 횟수를 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerTask } from './loop.ts';
import { codeFile, commit, implemented, leftovers, loop, project, read, roles, write } from './testing/helper.ts';

const once = (config: any): void => { config.maxAttempts = 1; };

test('마지막 시도에서 리뷰까지 통과한 작업이 합치기에서 떨어지면 다시 구현한다', async (t) => {
  const root = project(t, { 'F01-01': {} }, once);
  let changed = false;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'implement') {
      write(request.cwd, codeFile(id), `export const step = ${changed ? 2 : 1};\n`);
      return implemented();
    }
    if (!changed) {
      changed = true;
      write(root, 'tests/step.test.js', "import assert from 'node:assert/strict';\nimport { step } from '../src/logic/F01-01.js';\nassert.equal(step, 2);\n");
      commit(root, '사람이 테스트 추가');
    }
    return undefined;
  });
  assert.deepEqual(summary, { merged: ['F01-01'], blocked: [], waiting: [] });
  assert.deepEqual(roles(requests), ['F01-01 implement', 'F01-01 review', 'F01-01 implement', 'F01-01 review']);
});

test('합치기에서 계속 떨어지면 정한 횟수에서 멈추고 버린 코드를 남긴다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {} });
  let changes = 0;
  const clash = (request: { role: string; cwd: string }, id: string) => {
    if (id !== 'F01-01') return undefined;
    if (request.role === 'implement') {
      write(request.cwd, 'index.html', `AI ${changes}\n`);
      return implemented();
    }
    write(root, 'index.html', `사람 ${++changes}\n`);
    commit(root, `사람이 고침 ${changes}`);
    return undefined;
  };
  const { summary, requests } = await loop(root, clash);
  assert.deepEqual(summary, { merged: ['F01-02'], blocked: ['F01-01'], waiting: [] });
  assert.equal(roles(requests).filter((item) => item === 'F01-01 implement').length, 3);
  assert.match(read(root, '.workflow/tasks/F01-01.json'), /합치기를 3번 모두 실패[^"]*최신 메인과 충돌: index\.html/);
  assert.match(read(root, '.workflow/failed/F01-01.patch'), /\+AI 2/);
  assert.deepEqual(leftovers(root), []);
  answerTask(root, 'F01-01', '이제 메인을 고치지 않는다');
  assert.deepEqual((await loop(root)).summary.merged, ['F01-01']);
});
