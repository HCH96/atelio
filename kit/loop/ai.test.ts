import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyError, claudeArgs, codexArgs, parseClaude, parseCodex, type AiRequest } from './ai.ts';
import { ROLES } from './config.ts';

const request = (role: AiRequest['role'], effort?: string): AiRequest => ({
  choice: { provider: 'claude', model: 'opus', ...(effort ? { effort } : {}) }, role, access: role === 'implement' || role === 'writeTests' ? 'write' : 'isolated', prompt: '', schema: {}, cwd: 'C:/work', commands: ['npm test'], logFile: '',
});
const result = (stdout: string, code = 0, stderr = '') => ({ code, stdout, stderr, timedOut: false });

test('어떤 역할도 이전 세션을 이어받지 않는다', () => {
  for (const role of ROLES) {
    const args = [...claudeArgs(request(role)), ...codexArgs(request(role), 's.json', 'C:/x')];
    assert.ok(!args.some((arg) => ['resume', 'fork', '--resume', '-r', '--continue', '-c=continue', '--fork-session'].includes(arg)), role);
  }
});

test('리뷰는 도구 없이 돌고 세션을 남기지 않는다', () => {
  const claude = claudeArgs(request('review'));
  assert.equal(claude[claude.indexOf('--tools') + 1], '');
  assert.ok(claude.includes('--no-session-persistence') && !claude.includes('--allowedTools'));
  const codex = codexArgs(request('review'), 's.json', 'C:/empty');
  assert.equal(codex[codex.indexOf('--sandbox') + 1], 'read-only');
  assert.equal(codex[codex.indexOf('-C') + 1], 'C:/empty');
  assert.ok(codex.includes('--ephemeral'));
});

test('구현은 정한 검사 명령만 허용하고, effort는 적었을 때만 넘긴다', () => {
  const args = claudeArgs(request('implement', 'high'));
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'Bash(npm test)');
  assert.equal(args[args.indexOf('--effort') + 1], 'high');
  assert.ok(!claudeArgs(request('implement')).includes('--effort'));
  assert.equal(codexArgs(request('implement'), 's.json', 'C:/work').includes('workspace-write'), true);
});

test('CLI 출력에서 응답, 세션, 토큰을 읽는다', () => {
  const codex = [
    { type: 'thread.started', thread_id: 't1' },
    { type: 'item.completed', item: { type: 'agent_message', text: '{"a":1}' } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } },
  ].map((line) => JSON.stringify(line)).join('\n');
  assert.deepEqual(parseCodex(result(codex)), { session: 't1', tokens: { input: 10, cached: 4, output: 2 }, data: { a: 1 } });
  const claude = JSON.stringify({
    session_id: 'c1', structured_output: { b: 2 }, usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 },
    permission_denials: [{ tool_name: 'Bash' }],
  });
  assert.deepEqual(parseClaude(result(claude)), { session: 'c1', tokens: { input: 6, cached: 3, output: 4 }, denied: 1, data: { b: 2 } });
});

test('실패 문구로 한도, 로그인, 그 밖의 오류를 구분한다', () => {
  assert.equal(classifyError('claude', 'You’ve hit your limit · resets 3am'), 'limit');
  assert.equal(classifyError('claude', 'Failed to authenticate. Please run /login'), 'auth');
  assert.equal(classifyError('codex', "You've hit your usage limit."), 'limit');
  assert.equal(classifyError('codex', 'stream disconnected'), 'error');
  assert.match(parseClaude(result('깨진 출력', 1, '이유')).error!, /이유/);
});
