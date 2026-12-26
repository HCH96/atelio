// 다른 작업이 오래 도는 동안 빈 슬롯이 새 일을 몇 초 안에 집어 가는지 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerTask, approvePlan } from './loop.ts';
import { twoSlots } from './testing/slots.ts';
import { commit, implemented, loop, project, taskText, write } from './testing/helper.ts';

const LIMIT_MS = 8000;

test('다른 작업이 도는 동안 답하거나 승인하거나 새 작업을 커밋하면 몇 초 안에 시작한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {}, 'F01-03': { grade: '무거움', marks: ['테스트'] } }, twoSlots);
  let release = (): void => {};
  const longWork = new Promise<void>((done) => { release = done; });
  const giveUp = setTimeout(() => release(), 60_000); // 고쳐지지 않았으면 여기서 풀려 시간으로 실패한다.
  const acted: Record<string, number> = {};
  const started: Record<string, number> = {};
  /** 루프가 다른 일을 마치고 가만히 기다릴 때 한다. */
  const later = (name: string, act: () => void): void => { setTimeout(() => { acted[name] = Date.now(); act(); }, 1500); };
  let asked = false;
  const { summary } = await loop(root, async (request, id) => {
    if (id === 'F01-01' && request.role === 'implement') await longWork;
    if (id === 'F01-02' && !asked) {
      asked = true;
      return implemented({ questions: [{ content: '?', recommendation: '1' }] });
    }
    if (request.access !== 'read' && acted[id]) started[id] ??= Date.now();
    return undefined;
  }, (message) => {
    if (message.startsWith('F01-03 승인 대기')) later('F01-02', () => answerTask(root, 'F01-02', '1'));
    if (message === 'F01-02 병합') later('F01-03', () => approvePlan(root, 'F01-03'));
    if (message === 'F01-03 병합') later('F02-01', () => { write(root, 'docs/tasks/F02-01.md', taskText('F02-01')); commit(root, '새 작업'); });
    if (message === 'F02-01 병합') release();
  });
  clearTimeout(giveUp);
  for (const id of ['F01-02', 'F01-03', 'F02-01']) assert.ok(started[id] - acted[id] < LIMIT_MS, `${id}: ${started[id] - acted[id]}ms`);
  assert.deepEqual(summary.merged, ['F01-02', 'F01-03', 'F02-01', 'F01-01']);
});
