// 가짜 AI로 합치기 줄을 시험한다: 순서, 서로 기다림, 충돌, 꺼진 뒤 이어 하기.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEvents } from './events.ts';
import { together, twoSlots } from './testing/slots.ts';
import { codeFile, implemented, leftovers, loop, project, read, roles, subjects, write } from './testing/helper.ts';

const A = codeFile('F01-01');
const B = codeFile('F01-02');

test('함께 끝나도 한 번에 하나씩 합치고, 뒤의 작업은 최신 메인 위에서 전체 검사를 다시 한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': {} }, (config) => { config.slots = 3; });
  const all = together(3);
  const { summary, logs } = await loop(root, async (request) => {
    if (request.role === 'review') await all();
    return undefined;
  });
  assert.equal(summary.merged.length, 3);
  assert.equal(logs.filter((line) => line.includes('최신 메인 위에서 다시 검사')).length, 2);
  // 합치기가 시작되면 그 작업이 끝나기 전에 다른 합치기가 시작되지 않는다.
  let merging = '';
  for (const event of readEvents(root).events) {
    if (event.type !== 'state') continue;
    if (event.state === 'running' && event.step === 'merge') {
      assert.ok(merging === '' || merging === event.task);
      merging = event.task!;
    } else if (event.task === merging && event.state === 'done') merging = '';
  }
  assert.deepEqual(leftovers(root), []);
});

test('서로의 파일을 바꿔 서로 기다리면 먼저 끝난 쪽을 먼저 합치고, 충돌한 쪽만 다시 구현한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {} }, twoSlots);
  const both = together(2);
  let release = (): void => {};
  const secondDone = new Promise<void>((done) => { release = done; });
  let again = false;
  const { summary, requests } = await loop(root, async (request, id) => {
    if (request.role !== 'implement') return undefined;
    if (again) {
      write(request.cwd, B, `${read(request.cwd, B)}export const more = 1;\n`);
      return implemented();
    }
    await both();
    if (id === 'F01-01') { // 2번이 먼저 끝나 줄에 선 다음에 끝난다.
      await secondDone;
      again = true;
    }
    write(request.cwd, A, `export const by = '${id}';\n`);
    write(request.cwd, B, `export const by = '${id}';\n`);
    return implemented();
  }, (message) => { if (message.startsWith('F01-02 합치기 전에 F01-01 기다림')) release(); });
  assert.deepEqual(summary, { merged: ['F01-02', 'F01-01'], blocked: [], waiting: [] });
  assert.equal(roles(requests).filter((item) => item === 'F01-01 implement').length, 2);
  assert.equal(roles(requests).filter((item) => item === 'F01-02 implement').length, 1);
  assert.equal(read(root, B), "export const by = 'F01-02';\nexport const more = 1;\n");
});

test('둘이 도는 중에 꺼져도 잠금을 기억하고 이어서 끝낸다', async (t) => {
  // 01은 02의 파일을 바꾸고 줄에서 기다린다. 그때 꺼진다.
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': { files: B } }, twoSlots);
  const code = await new Promise((done) => {
    spawn(process.execPath, [join(import.meta.dirname, 'testing/crash-slots.ts'), root, B], { stdio: 'inherit' }).on('close', done);
  });
  assert.equal(code, 9);
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role !== 'implement' || id !== 'F01-03') return undefined;
    write(request.cwd, codeFile(id), 'export {};\n');
    return implemented();
  });
  assert.deepEqual({ ...summary, merged: [...summary.merged].sort() }, { merged: ['F01-01', 'F01-02', 'F01-03'], blocked: [], waiting: [] });
  assert.equal(summary.merged[0], 'F01-02');
  // 01이 다시 구현해 02의 파일을 놓은 뒤에야 03이 시작한다. 그다음에는 어느 쪽이 먼저 끝나도 된다.
  const steps = readEvents(root).events.flatMap((event) => (event.type === 'state' && event.state === 'running' ? [`${event.task} ${event.step}`] : []));
  const released = steps.indexOf('F01-01 checks', steps.lastIndexOf('F01-01 implement'));
  assert.ok(released > 0 && steps.indexOf('F01-03 implement') > released, steps.join(', '));
  assert.ok(!roles(requests).includes('F01-01 implement') || roles(requests).indexOf('F01-01 implement') > roles(requests).indexOf('F01-02 review'));
  assert.equal(subjects(root).length, 3);
  assert.deepEqual(leftovers(root), []);
});
