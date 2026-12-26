// 가짜 codex 프로그램을 PATH에 두고, start와 answer 명령을 처음부터 끝까지 실행한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ROLES } from './config.ts';
import { commit, leftovers, project, read, subjects, taskText, write, type TaskOptions } from './testing/helper.ts';

/** 가짜 codex만 쓰는 프로젝트와 명령 실행기 */
function cli(t: TestContext, options: TaskOptions) {
  const root = project(t, { 'F01-01': options }, (config) => {
    for (const role of ROLES) config.roles[role] = { provider: 'codex', model: `fake-${role}` };
    config.notify = { type: 'discord', webhookEnv: 'ATELIO_TEST_NO_SUCH_HOOK' };
  });
  const bin = join(dirname(root), 'bin');
  cpSync(join(import.meta.dirname, 'testing/fake-codex.js'), join(bin, 'node_modules/@openai/codex/bin/codex.js'));
  cpSync(join(import.meta.dirname, '../package.json'), join(bin, 'node_modules/@openai/codex/package.json'));
  const calls = join(dirname(root), 'calls.jsonl');
  // Windows의 환경 변수 이름은 대소문자를 가리지 않으므로 PATH를 하나만 남긴다.
  const env = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(path|node_test_context)$/i.test(name)));
  const run = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, 'run.ts'), ...args], {
      cwd: root, encoding: 'utf8', env: { ...env(), PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_CODEX_LOG: calls },
    });
    return { status, stdout, stderr };
  };
  return { root, run };
}

test('명령으로 루프를 돌리고, 답하고, 이어서 끝낸다. 디스코드 주소가 없어도 멈추지 않는다', (t) => {
  const { root, run } = cli(t, {});
  const first = run('start');
  assert.equal(first.status, 1, first.stderr);
  assert.match(first.stdout, /ATELIO_TEST_NO_SUCH_HOOK가 없어 알림을 건너뜀/);
  assert.match(first.stdout, /답변 대기: F01-01[\s\S]*질문: 이름은\?[\s\S]*추천: a/);
  assert.equal(run('answer', 'F01-01', 'b로 한다').status, 0);
  const second = run('start');
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(subjects(root), ['F01-01 작업 F01-01']);
  assert.deepEqual(leftovers(root), []);

  const seen = read(dirname(root), 'calls.jsonl').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(seen.map(({ model }) => model), ['fake-implement', 'fake-answer', 'fake-implement', 'fake-review']);
  assert.ok(seen[2].files.includes('src'));
  assert.deepEqual(seen[3].files, []); // 리뷰어가 받은 폴더는 비어 있다.
  assert.equal(seen[3].folder, seen[3].cwd);
});

test('무거움 작업의 계획을 보여 주고, approve로 한 번만 승인한다', (t) => {
  const { root, run } = cli(t, { grade: '무거움', marks: ['테스트'] });
  const first = run('start');
  assert.equal(first.status, 1, first.stderr);
  assert.match(first.stdout, /구현 계획[\s\S]*1\. 첫째[\s\S]*승인: approve F01-01/);
  assert.match(read(root, '.workflow/plans/F01-01.md'), /가장 먼저 깨질 곳: 약한 곳/);
  assert.equal(run('approve', 'F01-01').status, 0);
  assert.equal(run('approve', 'F01-01').status, 1);
});

test('review는 커밋하기 전의 명세, 작업, 계획을 다른 AI에게 한 번 보여 주고 결과를 알린다', (t) => {
  const { root, run } = cli(t, {});
  const heavy = { grade: '무거움', marks: ['테스트'] };
  const draft = (plan?: string): void => write(root, 'docs/tasks/성장/F02-01_저장.md', taskText('F02-01', { ...heavy, plan }).replace('files:', 'specs: docs/specs/성장/F02.md\nfiles:'));
  write(root, 'docs/specs/성장/F02.md', '- R1 콤보는 저장하지 않는다');
  draft();
  assert.match(run('review', 'F02').stderr, /F02-01: 무거운 작업인데 "## 구현 계획"이 없음/);
  draft('1. 상태를 통째로 저장한다');
  const { status, stdout, stderr } = run('review', 'F02');
  assert.equal(status, 0, stderr);
  assert.match(stdout, /고칠 것\n- F02-01: 콤보까지 저장됨[\s\S]*미리 물을 것\n- 예전 저장은\?\n {2}추천: 이어받는다/);
  assert.match(run('review', 'F01').stdout, /무거운 작업이 없어/);
  assert.match(run('review', 'F09').stderr, /F09의 남은 작업 문서가 없음/);
  const calls = read(dirname(root), 'calls.jsonl').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(calls.map(({ model }) => model), ['fake-review']);
  assert.match(calls[0].prompt, /콤보는 저장하지 않는다[\s\S]*상태를 통째로 저장한다/);
});

test('카테고리 폴더에 둔 작업은 상태에 카테고리가 보이고, AI가 대신 답한 것도 보여 준다', (t) => {
  const { root, run } = cli(t, {});
  write(root, 'docs/tasks/성장/F02-01_이름.md', taskText('F02-01', { depends: 'F01-01' }));
  commit(root, '성장 작업');
  assert.match(run('status').stdout, /- F01-01 작업 F01-01\n- \[성장\] F02-01 작업 F02-01/);
  const env = 'AI_ANSWERS';
  process.env[env] = '1';
  t.after(() => { delete process.env[env]; });
  const done = run('start');
  assert.equal(done.status, 0, done.stdout + done.stderr);
  for (const { stdout } of [done, run('status')]) assert.match(stdout, /AI가 대신 답한 것[\s\S]*\[성장\] F02-01 이름은\?\n {2}답: a로 한다 \(명세에 있음\)/);
});
