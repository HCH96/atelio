// 루프를 떼어 켜고, 상태를 보고, 멈추는 명령을 시험한다. AI는 부르지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { runningLoop } from './store.ts';
import { exists, project, read } from './testing/helper.ts';

/** 준비 명령에서 오래 기다리는 프로젝트. 경로에 한글과 빈칸이 있다. */
function slow(t: TestContext, seconds: number, tasks = { 'F01-01': {} }) {
  const made = project(t, tasks, (config) => {
    config.commands.setup = { name: '오래 걸림', run: `node -e "require('fs').writeFileSync('env.txt',Object.keys(process.env).join());setTimeout(()=>process.exit(3),${seconds * 1000})"` };
  });
  const root = join(dirname(made), '연습 게임');
  renameSync(made, root);
  const run = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, 'run.ts'), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: '시험' } });
    return { status, text: stdout + stderr };
  };
  return { root, run };
}
const until = async (ready: () => boolean): Promise<void> => {
  for (const end = Date.now() + 30_000; !ready(); await new Promise((done) => { setTimeout(done, 200); })) assert.ok(Date.now() < end, '30초 안에 되지 않음');
};

test('명령이 끝난 뒤에도 돌고, 두 번 켜지지 않고, stop으로 멈춘다', async (t) => {
  const { root, run } = slow(t, 12);
  const started = run('start', '--background');
  assert.equal(started.status, 0, started.text);
  assert.ok(runningLoop(root));
  assert.match(run('status').text, /루프: 돌고 있음/);
  assert.match(run('start', '--background').text, /이미 실행 중/);
  await until(() => exists(`${root}-worktrees`, 'F01-01/env.txt'));
  assert.doesNotMatch(read(`${root}-worktrees`, 'F01-01/env.txt'), /CLAUDE_CODE_SESSION_ID/);
  assert.equal(run('stop').status, 0);
  await until(() => /루프 프로세스가 끝남/.test(read(root, '.workflow/loop.log')));
  assert.match(read(root, '.workflow/loop.log'), /멈춤: 사람이 멈춤/);
  assert.equal(runningLoop(root), undefined);
  assert.match(run('stop').text, /도는 루프가 없음/);
});

test('시작하자마자 끝나면 켜졌다고 하지 않고 이유를 보여 준다', (t) => {
  const { run } = slow(t, 0, {} as { 'F01-01': object });
  const { status, text } = run('start', '--background');
  assert.equal(status, 1);
  assert.match(text, /루프가 바로 끝남[\s\S]*커밋된 작업 문서가 docs\/tasks\/에 없음/);
});
