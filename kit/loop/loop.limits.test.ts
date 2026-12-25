// 가짜 AI로 한도, 로그인, 오류, 준비 명령 실패를 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerTask } from './loop.ts';
import { exists, loop, ok, project, roles, subjects, write } from './testing/helper.ts';

const codexFirst = (config: any): void => {
  config.roles.implement = { provider: 'codex', model: 'x', fallback: [{ provider: 'claude', model: 'opus' }] };
};

test('구현 모델이 한도에 걸리면 쓰다 만 코드를 버리고 다음 모델이 이어받는다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {} }, codexFirst);
  const { summary, requests } = await loop(root, (request) => {
    if (request.choice.provider !== 'codex') return undefined;
    write(request.cwd, 'src/logic/partial.js', '쓰다 만 코드');
    return { result: 'limit', message: 'usage limit' };
  });
  assert.deepEqual(summary.merged, ['F01-01', 'F01-02']);
  assert.deepEqual(requests.filter(({ role }) => role === 'implement').map(({ choice }) => choice.provider), ['codex', 'claude', 'claude']);
  assert.ok(!exists(root, 'src/logic/partial.js'));
});

test('이어받을 모델이 없으면 멈추고, 다시 실행하면 끝난 단계는 건너뛴다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const first = await loop(root, (request) => (request.role === 'review' ? { result: 'limit', message: '' } : undefined));
  assert.match(first.summary.stopped!, /사용 한도/);
  assert.deepEqual(first.notices.map(({ kind }) => kind), ['stopped']);
  assert.deepEqual(subjects(root), []);
  const second = await loop(root);
  assert.deepEqual(roles(second.requests), ['F01-01 review']);
  assert.deepEqual(second.summary.merged, ['F01-01']);
});

test('로그인이 필요하면 다른 모델로 넘기지 않고 멈춘다', async (t) => {
  const root = project(t, { 'F01-01': {} }, codexFirst);
  const { summary, requests } = await loop(root, () => ({ result: 'auth', message: 'codex login' }));
  assert.match(summary.stopped!, /codex 로그인이 필요함/);
  assert.equal(requests.length, 1);
});

test('실행 오류와 형식이 틀린 응답은 한 번만 다시 부른다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  let calls = 0;
  const once = await loop(root, (request) => {
    calls += 1;
    if (calls === 1) return { result: 'error', message: '연결 끊김' };
    return request.role === 'review' && calls === 3 ? ok({ conditions: [], problems: [] }) : undefined; // 조건을 빠뜨린 리뷰
  });
  assert.deepEqual(once.summary.merged, ['F01-01']);
  assert.equal(calls, 4);
});

for (const [name, answer] of [
  ['실행 오류', { result: 'error', message: '연결 끊김' }], ['시간 초과', { result: 'error', message: '제한 시간 초과' }], ['형식 오류', ok({ 엉뚱한: 1 })],
] as const) {
  test(`한 작업에서 ${name}가 두 번 나면 그 작업만 멈추고 나머지는 계속한다`, async (t) => {
    const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': {} });
    const { summary, requests, notices } = await loop(root, (_, id) => (id === 'F01-01' ? answer : undefined));
    assert.deepEqual(summary, { merged: ['F01-02', 'F01-03'], blocked: ['F01-01'], waiting: [] });
    assert.equal(roles(requests).filter((item) => item.startsWith('F01-01')).length, 2);
    assert.ok(notices.some(({ kind, title, body }) => kind === 'needs-human' && title.startsWith('F01-01') && /두 번/.test(body!)));
    answerTask(root, 'F01-01', '다시 해 본다');
    assert.deepEqual((await loop(root)).summary.merged, ['F01-01']);
  });
}

test('여러 작업에서 연달아 오류가 나면 전체를 멈추고, 앞에서 멈춘 작업도 답 없이 이어서 한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': {} });
  const { summary, requests } = await loop(root, () => ({ result: 'error', message: '연결 끊김' }));
  assert.match(summary.stopped!, /여러 작업에서 연달아[\s\S]*연결 끊김/);
  assert.deepEqual(roles(requests), ['F01-01 implement', 'F01-01 implement', 'F01-02 implement', 'F01-02 implement']);
  assert.deepEqual(summary.blocked, []);
  const second = await loop(root);
  assert.deepEqual([...second.summary.merged].sort(), ['F01-01', 'F01-02', 'F01-03']);
  for (const { prompt } of second.requests) assert.doesNotMatch(prompt, /연결 끊김/);
});

test('사이에 다른 작업이 성공했으면 연달아 난 오류로 보지 않는다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': {} });
  const { summary } = await loop(root, (_, id) => (id === 'F01-02' ? undefined : { result: 'error', message: '연결 끊김' }));
  assert.deepEqual(summary, { merged: ['F01-02'], blocked: ['F01-01', 'F01-03'], waiting: [] });
});

test('준비 명령은 워크트리마다 한 번 돌고, 실패하면 작업 탓으로 세지 않고 멈춘다', async (t) => {
  const setup = (run: string) => (config: any): void => { config.commands.setup = { name: '설치', run }; };
  const root = project(t, { 'F01-01': {} }, setup('node -e "require(\'fs\').mkdirSync(\'node_modules/pkg\',{recursive:true})"'));
  const { summary } = await loop(root, (request) => {
    assert.ok(exists(request.role === 'implement' ? request.cwd : root, request.role === 'implement' ? 'node_modules/pkg' : '.'));
    return undefined;
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.ok(!exists(root, 'node_modules'));

  const failed = await loop(project(t, { 'F01-01': {} }, setup('node -e "process.exit(3)"')));
  assert.match(failed.summary.stopped!, /준비 명령 실패/);
  assert.deepEqual(failed.requests, []);
});
