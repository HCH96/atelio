// 한도에 걸린 루프가 풀린 뒤 스스로 이어서 하는지 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClaude, resetTime } from './ai.ts';
import { loadConfig } from './config.ts';
import { readEvents } from './events.ts';
import { LIMIT_FILE, readLimit, RESUME_FILE, waitForLimit } from './limit.ts';
import { runLoop, type LoopTools } from './loop.ts';
import { exists, fakeAi, project, roles, write, type Fake } from './testing/helper.ts';
import { STOP_FILE } from './store.ts';

async function run(root: string, custom: Fake, wait: NonNullable<LoopTools['waitForLimit']>) {
  const ai = fakeAi(custom);
  const summary = await runLoop(root, loadConfig(root), { callAi: ai.call, notify: async () => {}, log: () => {}, waitForLimit: wait });
  return { summary, requests: ai.requests };
}

test('한도가 풀리면 같은 실행에서 멈춘 단계부터 이어서 끝낸다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  let limited = true;
  const waits: (number | undefined)[] = [];
  const { summary, requests } = await run(root, ({ role }) => (role === 'review' && limited ? { result: 'limit', message: '한도', resetsAt: 1234 } : undefined), async (_, until) => {
    waits.push(until);
    limited = false;
    return true;
  });
  assert.deepEqual(waits, [1234]);
  assert.deepEqual(summary, { merged: ['F01-01'], blocked: [], waiting: [] });
  assert.deepEqual(roles(requests), ['F01-01 implement', 'F01-01 review', 'F01-01 review']);
  // 기다린 시간이 일한 시간으로 세지지 않게 실행을 나눠 적는다.
  assert.deepEqual(readEvents(root).events.flatMap((event) => (event.type === 'run' ? [event.action] : [])), ['start', 'end', 'start', 'end']);
});

test('기다리다가 사람이 멈추면 이어서 하지 않는다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { summary } = await run(root, () => ({ result: 'limit', message: '한도' }), async () => false);
  assert.match(summary.stopped!, /사람이 멈춤/);
  assert.deepEqual(summary.merged, []);
});

test('로그인 문제는 기다려도 풀리지 않으므로 멈춘다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { summary } = await run(root, () => ({ result: 'auth', message: '' }), () => assert.fail('기다리면 안 됨'));
  assert.match(summary.stopped!, /로그인/);
});

test('시각이 되거나 바로 하라고 하면 이어서 하고, stop이면 멈춘다. 기다리는 동안 언제까지인지 남긴다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const fast = { pollMs: 10, marginMs: 0 };
  const waiting = waitForLimit(root, '한도', Date.now() + 150, fast);
  assert.equal(readLimit(root)!.known, true);
  assert.equal(await waiting, true);
  assert.ok(!exists(root, LIMIT_FILE));
  const forced = waitForLimit(root, '한도', undefined, fast);
  assert.equal(readLimit(root)!.known, false);
  write(root, RESUME_FILE, '');
  assert.equal(await forced, true);
  const stopped = waitForLimit(root, '한도', undefined, fast);
  write(root, STOP_FILE, '');
  assert.equal(await stopped, false);
});

test('CLI 출력과 문구에서 풀리는 시각을 읽는다', () => {
  const now = new Date(2026, 11, 25, 14, 0);
  assert.equal(resetTime("You've hit your limit · resets 3am", now), new Date(2026, 11, 26, 3, 0).getTime());
  assert.equal(resetTime('resets 7:30pm (Asia/Seoul)', now), new Date(2026, 11, 25, 19, 30).getTime());
  assert.equal(resetTime('Claude AI usage limit reached|1766600000', now), 1766600000000);
  assert.equal(resetTime('모르는 문구', now), undefined);
  const lines = [
    { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1766600000 } },
    { type: 'result', is_error: true, result: "You've hit your limit", session_id: 's' },
  ].map((line) => JSON.stringify(line)).join('\n');
  const parsed = parseClaude({ code: 1, stdout: lines, stderr: '', timedOut: false });
  assert.equal(parsed.resetsAt, 1766600000000);
  assert.match(parsed.error!, /hit your limit/);
});
