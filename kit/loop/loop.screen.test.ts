// 화면 확인을 시험한다. AI의 응답만 가짜고 서버와 브라우저는 진짜다. Edge나 Chrome이 필요하다.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AiRequest } from './ai.ts';
import { driverOf } from '../../engines/index.ts';
import { SCREEN_FILE } from './screen.ts';
import { codeFile, exists, implemented, loop, project, write } from './testing/helper.ts';

const TASK = { 'F01-01': { grade: '가벼움', marks: ['화면'] } };
const alive = (url: string): Promise<boolean> => fetch(url).then(() => true, () => false);
const urlOf = (folder: string): string => JSON.parse(readFileSync(join(folder, SCREEN_FILE), 'utf8')).url;

/** 구현 AI가 받은 명령을 그대로 실행한다. */
function shoot({ cwd, commands }: AiRequest, args: string): string {
  const command = commands.find((item) => item.includes('screen.ts'))!.replace(/\*$/, args);
  const { stdout, stderr } = spawnSync(command, { cwd, shell: true, encoding: 'utf8' });
  return stdout + stderr;
}

test('화면을 띄워 두고, 찍지 않으면 실패로 세고, 찍은 화면은 프로젝트에 남긴다', async (t) => {
  const root = project(t, TASK);
  let url = '';
  let output = '';
  let tries = 0;
  const { summary, requests } = await loop(root, async (request, id) => {
    write(request.cwd, codeFile(id), `export const n = ${++tries};\n`);
    url = urlOf(request.cwd);
    assert.ok(await alive(url));
    if (tries > 1) output = shoot(request, 'after "click:#collect" "click:#collect"');
    return implemented({ screens: [{ condition: 'C1', file: 'after.png', seen: '동전 2개' }] });
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(output, /화면 오류: 없음[\s\S]*동전 2개/);
  assert.match(requests[1].prompt, /화면을 띄워 확인하지 않은 조건: C1/);
  assert.ok(exists(root, '.workflow/screens/F01-01/C1-after.png'));
  assert.ok(!await alive(url)); // 구현이 끝나면 서버도 끝난다.
});

test('화면 서버가 처음부터 안 뜨면 멈추고, 고친 코드 때문에 안 뜨면 구현 AI에게 이유를 넘긴다', async (t) => {
  const broken = await loop(project(t, TASK, (config) => { config.screen.start = 'node -e "throw Error(\'포트 없음 {port}\')"'; }));
  assert.match(broken.summary.stopped!, /화면 서버가 뜨지 않음[\s\S]*포트 없음/);
  assert.deepEqual(broken.requests, []);

  // 서버가 이 파일을 읽으므로, 잘못 쓰면 서버가 뜨지 않는다.
  const root = project(t, TASK, (config) => { config.screen.start = 'node -e "if(require(\'fs\').existsSync(\'src/bad.js\'))throw Error(\'bad가 있음\')" && node tools/serve.js {port}'; });
  let tries = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    tries += 1;
    write(request.cwd, codeFile(id), `export const n = ${tries};\n`);
    if (tries === 1) write(request.cwd, 'src/bad.js', '');
    if (tries === 2) spawnSync(process.execPath, ['-e', "require('fs').rmSync('src/bad.js')"], { cwd: request.cwd });
    if (tries === 3) shoot(request, 'after');
    return implemented({ screens: [{ condition: 'C1', file: 'after.png', seen: '화면' }] });
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(requests[1].prompt, /bad가 있음[\s\S]*이번에는 화면을 찍을 수 없다/);
});

test('구현 도중 루프가 꺼지면 화면 서버도 끝난다', async (t) => {
  const root = project(t, TASK);
  await new Promise((done) => {
    spawn(process.execPath, [join(import.meta.dirname, 'testing/crash.ts'), root, 'implement'], { stdio: 'inherit' }).on('close', done);
  });
  const url = urlOf(join(`${root}-worktrees`, 'F01-01'));
  for (let wait = 0; wait < 50 && await alive(url); wait += 1) await new Promise((done) => { setTimeout(done, 100); });
  assert.ok(!await alive(url));
});

test('새로고침하고, 저장값을 넣은 상태로 열 수 있다', async (t) => {
  const saved = (coins: number): string => `"store:practice-save=>{\\"version\\":1,\\"state\\":{\\"coins\\":${coins}}}"`;
  const out: Record<string, string> = {};
  const { summary, requests } = await loop(project(t, TASK), (request, id) => {
    write(request.cwd, codeFile(id), 'export const n = 1;\n');
    out.kept = shoot(request, 'kept "click:#collect" "click:#collect" reload');
    out.opened = shoot(request, `opened ${saved(10)}`);
    // 새로고침할 때 처음 값으로 되돌리면 저장이 유지되는지 확인할 수 없다.
    out.changed = shoot(request, `changed ${saved(10)} "click:#collect" reload`);
    out.broken = shoot(request, 'broken "store:practice-save=>{"');
    out.late = shoot(request, `late "click:#collect" ${saved(10)}`);
    out.noValue = shoot(request, 'no-value store:practice-save');
    return implemented({ screens: [{ condition: 'C1', file: 'kept.png', seen: '동전 2개' }] });
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(out.kept, /화면 오류: 없음[\s\S]*동전 2개/);
  assert.match(out.opened, /화면 오류: 없음[\s\S]*동전 10개/);
  assert.match(out.changed, /화면 오류: 없음[\s\S]*동전 11개/);
  assert.match(out.broken, /화면 오류: .*JSON/);
  assert.match(out.late, /^store는 다른 조작보다 앞에/);
  assert.match(out.noValue, /^조작 형식이 틀림: store:practice-save/);
  assert.match(requests[0].prompt, /\[store:키=>값\][^\n]*\[reload\]/);
});

test('작업 쪼개기 스킬에 화면 도구의 조작이 빠짐없이 적혀 있다', async () => {
  const skill = readFileSync(join(import.meta.dirname, '../skills/atelio-tasks/SKILL.md'), 'utf8');
  const line = skill.split('\n').find((item) => item.includes('`[화면]`') && item.includes('조작')) ?? '';
  for (const [, name] of (await driverOf()).actions.matchAll(/\[(\w+)/g)) assert.ok(line.includes(`\`${name}\``), name);
});
