// 프로세스를 실제로 끝내고 다시 실행해, 이어서 하는지 시험한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEvents } from './events.ts';
import { StartError } from './loop.ts';
import { codeFile, exists, git, implemented, leftovers, loop, project, read, roles, subjects, write } from './testing/helper.ts';

// 끊긴 순간 → 다시 실행했을 때 AI를 부르는 단계
const CRASHES: [name: string, point: string, calls: string[]][] = [
  ['구현 도중', 'implement', ['F01-01 implement', 'F01-01 review']],
  ['자동 검사 도중', '검사: 테스트', ['F01-01 review']],
  ['리뷰 도중', 'review', ['F01-01 review']],
  ['합친 직후', 'F01-01 병합', []],
];

for (const [name, point, calls] of CRASHES) {
  test(`${name}에 꺼져도 다시 실행하면 이어서 끝낸다`, async (t) => {
    const root = project(t, { 'F01-01': {} });
    const code = await new Promise((done) => {
      spawn(process.execPath, [join(import.meta.dirname, 'testing/crash.ts'), root, point], { stdio: 'inherit' }).on('close', done);
    });
    assert.equal(code, 9);
    assert.ok(exists(root, '.workflow/loop.lock')); // 정말로 정리하지 못하고 꺼졌다.
    const { summary, requests } = await loop(root);
    assert.deepEqual(roles(requests), calls);
    assert.equal(summary.stopped, undefined);
    assert.deepEqual(subjects(root), ['F01-01 작업 F01-01']);
    assert.equal(read(root, codeFile('F01-01')), "export const name = 'F01-01';\n");
    assert.deepEqual(leftovers(root), []);
    assert.equal(readEvents(root).events.filter((event) => event.type === 'state' && event.state === 'done').length, 1);
  });
}

test('루프가 도는 동안에는 두 번째 루프를 시작하지 않는다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { summary } = await loop(root, async (request, id) => {
    await assert.rejects(loop(root), (error) => error instanceof StartError && /이미 실행 중/.test(error.message));
    if (request.role === 'review') return undefined;
    write(request.cwd, codeFile(id), 'export {};\n');
    return implemented();
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.ok(!exists(root, '.workflow/loop.lock'));
});

test('기록 폴더를 지워도 합쳐진 작업은 다시 하지 않는다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  await loop(root);
  git(root, 'clean', '-fdqx');
  assert.ok(!exists(root, '.workflow'));
  assert.deepEqual((await loop(root)).requests, []);
});
