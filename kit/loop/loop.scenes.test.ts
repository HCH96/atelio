// 씬이나 블루프린트처럼 합칠 수 없는 파일을 파일마다 잠그는지 시험한다. AI와 에디터만 가짜다.
import assert from 'node:assert/strict';
import { utimesSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { answerTask } from './loop.ts';
import { Store } from './store.ts';
import { crossed, fakeEditor, scene, scenes } from './testing/scenes.ts';
import { spans, together } from './testing/slots.ts';
import { answered, codeFile, exists, implemented, leftovers, loop, project, read, roles, write, type TaskOptions } from './testing/helper.ts';

const using = (id: string, ...names: string[]): TaskOptions => ({ files: [codeFile(id), ...names.map(scene)].join(', ') });
const code = (cwd: string, id: string): void => write(cwd, codeFile(id), `export const name = '${id}';\n`);
const calls = (requests: Awaited<ReturnType<typeof loop>>['requests'], id: string) => requests.filter(({ role, prompt }) => role === 'implement' && prompt.includes(`# 작업 ${id}`));

test('다른 씬을 바꾸는 작업은 함께 돌고, 같은 씬을 바꾸는 작업은 앞의 것이 합쳐진 뒤에 돈다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town'), 'F01-02': using('F01-02', 'Town'), 'F02-01': using('F02-01', 'Cave') }, scenes());
  const both = together(2);
  const { summary } = await loop(root, async ({ role }, id) => { if (role === 'implement' && id !== 'F01-02') await both(); return undefined; }, undefined, { editor: fakeEditor() });
  assert.deepEqual([...summary.merged].sort(), ['F01-01', 'F01-02', 'F02-01']);
  const time = spans(root);
  assert.ok(time['F01-02'].start >= time['F01-01'].end);
});

test('씬을 잠근 작업에만 에디터를 켜고, AI가 실패해도 끈다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town'), 'F01-02': {} }, scenes(1));
  const editor = fakeEditor();
  let tries = 0;
  const { requests, summary } = await loop(root, ({ role, cwd }, id) => {
    if (role !== 'implement' || id !== 'F01-01') return undefined;
    if ((tries += 1) === 1) return { result: 'error', message: '끊김' };
    code(cwd, id); write(cwd, scene('Town'), '적 하나\n');
    return implemented();
  }, undefined, { editor });
  assert.deepEqual(summary.merged, ['F01-01', 'F01-02']);
  assert.deepEqual(editor.calls.filter((call) => !call.startsWith('정리')), ['켬 F01-01', '끔 F01-01']);
  assert.match(calls(requests, 'F01-01')[0].editor!.args[0], /F01-01$/);
  assert.match(calls(requests, 'F01-01')[0].prompt, /지금 잠가 둔 파일: src\/scenes\/Town\.unity[\s\S]*저장은 `save`로 한다/);
  assert.equal(calls(requests, 'F01-02')[0].editor, undefined);
  assert.match(requests.find(({ role }) => role === 'review')!.prompt, /에디터가 읽은 내용으로 견줌: src\/scenes\/Town\.unity[\s\S]*\+읽음: 적 하나/);
});

test('도중에 필요해진 씬은 다른 작업이 놓을 때까지 슬롯을 비우고 기다렸다가, 최신 메인을 가져와 하던 코드에서 이어 한다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town'), 'F01-02': {}, 'F01-03': {} }, scenes());
  let release = (): void => {};
  const free = new Promise<void>((done) => { release = done; });
  let seen = '';
  const { summary, requests, logs } = await loop(root, async ({ role, cwd }, id) => {
    if (role !== 'implement') return undefined;
    if (id === 'F01-01') { await free; code(cwd, id); write(cwd, scene('Town'), 'F01-01\n'); return implemented(); }
    if (id !== 'F01-02') return undefined;
    if (!exists(cwd, codeFile(id))) { code(cwd, id); return implemented({ files: [scene('Town')] }); }
    seen = read(cwd, scene('Town'));
    write(cwd, scene('Town'), `${seen}F01-02\n`);
    return implemented();
  }, (message) => { if (message === 'F01-03 병합') release(); }, { editor: fakeEditor() }); // 02가 슬롯을 비워야 03이 돈다.
  assert.deepEqual(summary.merged, ['F01-03', 'F01-01', 'F01-02']);
  assert.ok(logs.some((line) => line.startsWith('F01-02 멈추고 F01-01 기다림 (같은 파일: src/scenes/Town.unity)')));
  assert.equal(seen, 'F01-01\n');
  assert.equal(read(root, scene('Town')), 'F01-01\nF01-02\n');
  assert.match(calls(requests, 'F01-02')[1].prompt, /# 하던 코드/);
  assert.equal(new Store(root).load('F01-02').totalAttempts, 1); // 파일을 달라고 한 것은 시도로 세지 않는다.
});

test('서로의 씬을 기다리면 늦게 시작한 쪽이 양보하고, 둘 다 끝난다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town'), 'F01-02': using('F01-02', 'Cave') }, scenes());
  const { summary, logs, requests } = await loop(root, crossed(), undefined, { editor: fakeEditor() });
  assert.deepEqual(summary.merged, ['F01-01', 'F01-02']);
  assert.equal(logs.filter((line) => line.includes('양보함')).length, 1);
  assert.ok(logs.some((line) => line.startsWith('F01-02 F01-01와 서로 기다려서')));
  for (const name of ['Town', 'Cave']) assert.equal(read(root, scene(name)), 'F01-01\nF01-02\n');
  const last = calls(requests, 'F01-02').at(-1)!.prompt;
  assert.match(last, /이 작업이 에디터로 바꾼 것을 되돌렸다: src\/scenes\/Cave\.unity/);
  assert.match(last, /지금 잠가 둔 파일: src\/scenes\/Cave\.unity, src\/scenes\/Town\.unity/); // 다시 할 때는 한꺼번에 잠근다.
  assert.ok(exists(root, '.workflow/yielded/F01-02.patch'));
  assert.deepEqual(leftovers(root), []);
});

test('잠그지 않은 씬을 바꾸면 그것만 되돌리고 이유를 알려 준다. 함께 저장되는 파일은 괜찮다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town') }, scenes(1));
  let tries = 0;
  const { summary, requests } = await loop(root, ({ role, cwd }, id) => {
    if (role !== 'implement') return undefined;
    code(cwd, id); write(cwd, scene('Town'), '마을\n'); write(cwd, 'src/scenes/Town.unity.parts/tree.unity', '나무\n');
    if ((tries += 1) === 1) write(cwd, scene('Cave'), '몰래\n');
    else assert.ok(!exists(cwd, scene('Cave')) && exists(cwd, scene('Town')));
    return implemented({ files: tries === 2 ? ['src/logic/a.js'] : [] });
  }, undefined, { editor: fakeEditor() });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(calls(requests, 'F01-01')[1].prompt, /잠그지 않은 에디터 파일을 바꿔서 되돌림: src\/scenes\/Cave\.unity/);
  assert.match(calls(requests, 'F01-01')[2].prompt, /`files`에 적을 수 없는 경로: src\/logic\/a\.js/);
  assert.ok(!exists(root, scene('Cave')) && exists(root, 'src/scenes/Town.unity.parts/tree.unity'));
});

test('씬을 잠근 작업이 물으면 답을 받을 때까지 잠금과 하던 것을 그대로 둔다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town'), 'F01-02': using('F01-02', 'Town') }, scenes());
  const ask = (asks: boolean) => ({ role, cwd }: { role: string; cwd: string }, id: string) => {
    if (role === 'answer') return answered('play');
    if (role !== 'implement') return undefined;
    code(cwd, id);
    if (!asks) { write(cwd, scene('Town'), `${read(cwd, scene('Town'))}${id}\n`); return implemented(); }
    write(cwd, scene('Town'), '묻기 전\n');
    return implemented({ questions: [{ content: '몇 마리?', recommendation: '셋' }] });
  };
  const first = await loop(root, ask(true), undefined, { editor: fakeEditor() });
  assert.deepEqual(first.summary.blocked, ['F01-01']);
  assert.match(first.summary.waiting[0].reason, /F01-01 기다림 \(같은 파일: src\/scenes\/Town\.unity\. F01-01는 사람의 답을 기다리는 중\)/);
  assert.deepEqual(roles(first.requests).filter((role) => role.startsWith('F01-02')), []);
  answerTask(root, 'F01-01', '셋');
  const second = await loop(root, ask(false), undefined, { editor: fakeEditor() });
  assert.deepEqual(second.summary.merged, ['F01-01', 'F01-02']);
  assert.equal(read(root, scene('Town')), '묻기 전\nF01-01\nF01-02\n');
  assert.deepEqual(leftovers(root), []);
});

test('씬을 바꾼 작업은 저장한 뒤의 게임 화면을 확인해야 한다', async (t) => {
  const root = project(t, { 'F01-01': using('F01-01', 'Town') }, (config) => { const { screen } = config; scenes(1)(config); config.screen = screen; });
  let tries = 0;
  const { summary, requests } = await loop(root, ({ role, cwd }, id) => {
    if (role !== 'implement') return undefined;
    tries += 1;
    const shot = (): void => write(cwd, '.workflow/screens/town.png', 'png');
    code(cwd, id);
    if (tries === 2) { shot(); const before = new Date(Date.now() - 5000); utimesSync(join(cwd, '.workflow/screens/town.png'), before, before); }
    if (tries < 3) write(cwd, scene('Town'), `마을 ${tries}\n`);
    if (tries === 3) shot();
    return implemented({ screens: tries === 1 ? [] : [{ condition: 'C0', file: 'town.png', seen: '마을' }] });
  }, undefined, { editor: fakeEditor() });
  assert.deepEqual(summary.merged, ['F01-01']);
  const prompts = calls(requests, 'F01-01').map(({ prompt }) => prompt);
  assert.match(prompts[0], /`condition`을 `C0`으로 적는다/);
  assert.match(prompts[1], /에디터 파일을 바꾸고 게임 화면을 확인하지 않음: src\/scenes\/Town\.unity/);
  assert.match(prompts[2], /에디터에서 저장하기 전에 찍은 화면: C0/);
  assert.ok(exists(root, '.workflow/screens/F01-01/C0-town.png'));
});
