// 가짜 AI로 도는 동안 메인이 바뀌는 상황을 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeFile, commit, exists, implemented, loop, project, read, roles, subjects, write } from './testing/helper.ts';

test('도는 동안 메인이 바뀌면 최신 메인 위에서 전체 검사를 다시 하고 합친다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { summary, logs } = await loop(root, (request) => {
    if (request.role === 'review') {
      write(root, 'docs/specs/새 명세.md', '내용');
      commit(root, '명세 추가');
    }
    return undefined;
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.deepEqual(subjects(root), ['명세 추가', 'F01-01 작업 F01-01']);
  assert.equal(logs.filter((line) => line.includes('검사: 테스트')).length, 2);
});

test('최신 메인과 합쳤을 때 검사가 깨지면 구현으로 돌려보낸다', async (t) => {
  const root = project(t, { 'F01-01': {} });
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
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.deepEqual(roles(requests), ['F01-01 implement', 'F01-01 review', 'F01-01 implement', 'F01-01 review']);
  assert.match(requests[2].prompt, /최신 메인 위에서 테스트 실패/);
  assert.match(requests[2].prompt, /이전 시도의 코드가 그대로 있다/);
  assert.equal(read(root, codeFile('F01-01')), 'export const step = 2;\n');
});

test('최신 메인과 충돌하면 코드를 패치로 남기고 최신 메인에서 다시 구현한다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  let changed = false;
  const { summary, requests } = await loop(root, (request) => {
    if (request.role === 'implement') {
      write(request.cwd, 'index.html', `${changed ? read(request.cwd, 'index.html') : ''}AI\n`);
      return implemented();
    }
    if (!changed) {
      changed = true;
      write(root, 'index.html', '사람\n');
      commit(root, '사람이 고침');
    }
    return undefined;
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(requests[2].prompt, /최신 메인과 충돌: index\.html/);
  assert.match(requests[2].prompt, /이전 시도의 코드는 없다/);
  assert.equal(read(root, 'index.html'), '사람\nAI\n');
  assert.ok(exists(root, '.workflow/failed/F01-01.patch'));
});
