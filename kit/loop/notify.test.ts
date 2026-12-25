import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNotifier, windowsToast } from './notify.ts';

const discord = { type: 'discord', webhookEnv: 'HOOK' } as const;
const ADDRESS = 'https://example.invalid/secret';

test('주소가 없으면 한 번 알리고, 보내지 않은 채 정상으로 끝난다', async () => {
  for (const env of [{}, { HOOK: '  ' }]) {
    const logs: string[] = [];
    const notify = createNotifier(discord, (line) => logs.push(line), env, () => assert.fail('보내면 안 됨'));
    await notify({ kind: 'merged', title: '하나' });
    await notify({ kind: 'merged', title: '둘' });
    assert.equal(logs.length, 1);
    assert.match(logs[0], /HOOK.*건너뜀/);
  }
});

test('보내기에 실패해도 오류를 내지 않고, 주소를 로그에 남기지 않는다', async () => {
  const logs: string[] = [];
  const log = (line: string): void => { logs.push(line); };
  await createNotifier(discord, log, { HOOK: ADDRESS }, async () => { throw new TypeError(`실패 ${ADDRESS}`); })({ kind: 'stopped', title: '멈춤' });
  await createNotifier(discord, log, { HOOK: ADDRESS }, async () => new Response('', { status: 404 }))({ kind: 'stopped', title: '멈춤' });
  await createNotifier(discord, log, { HOOK: '주소가 아님' })({ kind: 'stopped', title: '멈춤' });
  assert.equal(logs.length, 3);
  assert.doesNotMatch(logs.join(), /secret|주소가 아님/);
});

test('디스코드 글자 수에 맞추고 사람을 부르지 않게 보낸다', async () => {
  let sent: { content: string; allowed_mentions: object } | undefined;
  const send = async (address: unknown, init?: RequestInit): Promise<Response> => {
    assert.equal(address, ADDRESS);
    sent = JSON.parse(String(init?.body));
    return new Response(null, { status: 204 });
  };
  await createNotifier(discord, assert.fail, { HOOK: ADDRESS }, send)({ kind: 'needs-human', title: '질문', body: '@everyone '.repeat(500) });
  assert.equal(sent!.content.length, 2000);
  assert.deepEqual(sent!.allowed_mentions, { parse: [] });
});

test('윈도우 알림은 기다리지 않고 띄우고, 띄우지 못해도 오류를 내지 않는다', { skip: process.platform !== 'win32' }, async () => {
  const calls: string[][] = [];
  const child = { on: () => child, unref: () => {} };
  const run = ((command: string, args: string[]) => { calls.push([command, ...args]); return child; }) as never;
  await windowsToast({ ATELIO_TOAST: 'C:/a.exe' }, run)({ kind: 'merged', title: '합침', body: '두\n줄' });
  await windowsToast({}, run)({ kind: 'stopped', title: '멈춤' });
  assert.deepEqual(calls[0].slice(0, 5), ['C:/a.exe', '--toast', 'merged', '합침', '두 줄']);
  assert.match(calls[1].join(' '), /^powershell\.exe .*toast\.ps1 stopped 멈춤/);
  await windowsToast({}, (() => { throw new Error('없음'); }) as never)({ kind: 'merged', title: '합침' });
});
