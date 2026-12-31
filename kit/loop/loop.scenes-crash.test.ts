// 씬을 잠근 작업이 있는 채로 꺼졌다가 이어서 하는지 시험한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { crossed, fakeEditor, scene, scenes } from './testing/scenes.ts';
import { codeFile, leftovers, loop, project, read, type TaskOptions } from './testing/helper.ts';

const using = (id: string, name: string): TaskOptions => ({ files: `${codeFile(id)}, ${scene(name)}` });

for (const [name, point] of [['씬을 잠그고 에디터를 켠 순간', 'F01-01 에디터 켜는 중'], ['다른 작업의 씬을 기다리는 동안', '멈추고'], ['잠금을 양보한 직후', '양보함']]) {
  test(`${name}에 꺼져도 다시 실행하면 둘 다 끝난다`, async (t) => {
    const root = project(t, { 'F01-01': using('F01-01', 'Town'), 'F01-02': using('F01-02', 'Cave') }, scenes());
    const exit = await new Promise((done) => { spawn(process.execPath, [join(import.meta.dirname, 'testing/crash-scenes.ts'), root, point], { stdio: 'inherit' }).on('close', done); });
    assert.equal(exit, 9);
    const editor = fakeEditor();
    const { summary } = await loop(root, crossed(), undefined, { editor });
    assert.deepEqual([...summary.merged].sort(), ['F01-01', 'F01-02']);
    for (const file of ['Town', 'Cave']) assert.deepEqual(read(root, scene(file)).trim().split('\n').sort(), ['F01-01', 'F01-02']);
    assert.ok(editor.calls.some((call) => call.startsWith('정리'))); // 꺼지면서 남은 에디터를 먼저 끈다.
    assert.deepEqual(leftovers(root), []);
  });
}
