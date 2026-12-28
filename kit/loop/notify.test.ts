import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNotifier, windowsToast } from './notify.ts';

test('끄면 아무것도 띄우지 않는다', async () => {
  await createNotifier({ type: 'none' }, { ATELIO_TOAST: '없는 파일' })({ kind: 'stopped', title: '멈춤' });
});

test('윈도우 알림은 기다리지 않고 띄우고, 띄우지 못해도 오류를 내지 않는다', { skip: process.platform !== 'win32' }, async () => {
  const calls: string[][] = [];
  const child = { on: () => child, unref: () => {} };
  const run = ((command: string, args: string[]) => { calls.push([command, ...args]); return child; }) as never;
  await windowsToast({ ATELIO_TOAST: 'C:/a.exe' }, run)({ kind: 'merged', title: '병합', body: '두\n줄' });
  await windowsToast({}, run)({ kind: 'stopped', title: '멈춤' });
  assert.deepEqual(calls[0].slice(0, 5), ['C:/a.exe', '--toast', 'merged', '병합', '두 줄']);
  assert.match(calls[1].join(' '), /^powershell\.exe .*toast\.ps1 stopped 멈춤/);
  await windowsToast({}, (() => { throw new Error('없음'); }) as never)({ kind: 'merged', title: '병합' });
});
