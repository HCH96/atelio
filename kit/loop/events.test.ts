import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { eventsFile, eventWriter, readEvents, type EventData } from './events.ts';

function folder(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), 'atelio-events-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

const ready: EventData = { type: 'state', feature: 'F01', task: 'F01-01', state: 'ready' };

test('기록한 내용을 시각, 실행 이름과 함께 순서대로 읽는다', (t) => {
  const root = folder(t);
  const write = eventWriter(root, 'run-1', () => new Date('2026-12-23T10:00:00Z'));
  const call: EventData = {
    type: 'ai', feature: 'F01', task: 'F01-01', step: 'implement', role: 'implement', attempt: 1, provider: 'claude', model: 'opus',
    durationMs: 1200, result: 'ok', tokens: { input: 100, cached: 80, output: 5 },
  };
  write(ready);
  write(call);
  const base = { v: 1, at: '2026-12-23T10:00:00.000Z', run: 'run-1' };
  assert.deepEqual(readEvents(root), { events: [{ ...base, ...ready }, { ...base, ...call }], broken: [] });
});

test('기록이 없으면 빈 목록이다', (t) => {
  assert.deepEqual(readEvents(folder(t)), { events: [], broken: [] });
});

test('쓰는 도중에 꺼져도 다음 기록이 망가지지 않고, 끊긴 줄은 번호로 알린다', (t) => {
  const root = folder(t);
  eventWriter(root, 'run-1')(ready);
  appendFileSync(eventsFile(root), '{"v":1,"at":"2026');
  eventWriter(root, 'run-2')(ready);
  const { events, broken } = readEvents(root);
  assert.deepEqual(events.map(({ run }) => run), ['run-1', 'run-2']);
  assert.deepEqual(broken, [2]);
});
