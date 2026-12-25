// 손으로 계산해 둔 기록으로 보고서의 값을 확인한다.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { EventData, WorkflowEvent } from './events.ts';
import { reportHtml } from './report-html.ts';
import { analyze, writeReport, type Report } from './report.ts';

const ZERO = Date.parse('2026-01-01T00:00:00Z');
const event = (seconds: number, run: string, data: EventData): WorkflowEvent => ({ v: 1, at: new Date(ZERO + seconds * 1000).toISOString(), run, ...data });
const state = (task: string, value: string, step?: string) => ({ type: 'state', feature: task.slice(0, 3), task, state: value, ...(step ? { step } : {}) }) as EventData;
const ai = (task: string, step: string, tokens?: object, model = 'opus') => ({
  type: 'ai', feature: task.slice(0, 3), task, step, role: 'implement', attempt: 1, provider: 'claude', model, durationMs: 1, result: 'ok', ...(tokens ? { tokens } : {}),
}) as EventData;
const made = (task: string, extra: object = {}) => ({ type: 'task', feature: task.slice(0, 3), task, title: `작업 ${task}`, grade: 'heavy', reason: '', ...extra }) as EventData;
const result = (task: string, step: string, ok: boolean) => ({ type: 'result', feature: task.slice(0, 3), task, step, attempt: 1, ok }) as EventData;

// 첫 실행 0~100초(슬롯 2개), 꺼짐 100~300초, 둘째 실행 300~400초(슬롯 1개)
const LOG = [
  event(0, 'a', { type: 'run', action: 'start', slots: 2 }),
  event(0, 'a', made('F01-01')), event(0, 'a', state('F01-01', 'ready')),
  event(0, 'a', made('F02-01', { cause: 'mistake' })), event(0, 'a', state('F02-01', 'ready')),
  event(10, 'a', state('F01-01', 'running', 'plan')),
  event(20, 'a', state('F02-01', 'running', 'implement')),
  event(30, 'a', ai('F01-01', 'plan', { input: 100, cached: 40, output: 10 })),
  event(30, 'a', state('F01-01', 'human', 'plan')),
  event(60, 'a', ai('F02-01', 'implement')),
  event(60, 'a', result('F02-01', 'implement', true)),
  event(60, 'a', state('F02-01', 'running', 'checks')),
  event(65, 'a', result('F02-01', 'checks', true)),
  event(65, 'a', state('F02-01', 'merge-wait')),
  event(75, 'a', state('F02-01', 'running', 'merge')),
  event(80, 'a', state('F02-01', 'running', 'checks')), // 합치면서 다시 한 검사는 슬롯을 쓰지 않는다.
  event(100, 'a', state('F02-01', 'done')),
  event(100, 'a', { type: 'run', action: 'end', reason: '' }),
  event(230, 'answer', state('F01-01', 'ready')),
  event(300, 'b', { type: 'run', action: 'start', slots: 1 }),
  event(310, 'b', state('F01-01', 'running', 'implement')),
  event(350, 'b', ai('F01-01', 'implement', { input: 1000, cached: 0, output: 20 })),
  event(350, 'b', result('F01-01', 'implement', false)),
  event(350, 'b', state('F01-01', 'running', 'implement')),
  event(390, 'b', ai('F01-01', 'implement', undefined, 'sonnet')),
  event(390, 'b', state('F01-01', 'done')),
  event(400, 'b', { type: 'run', action: 'end', reason: '' }),
];
const seconds = (report: Report, id: string) => Object.fromEntries(Object.entries(report.features.find((item) => item.id === id)!.times!).map(([kind, ms]) => [kind, ms / 1000]));

test('상태가 바뀐 시각으로 일한 시간과 기다린 시간을 나눈다. 루프가 꺼진 시간은 따로 센다', () => {
  const report = analyze(LOG);
  assert.deepEqual(seconds(report, 'F01'), { ai: 100, human: 200, script: 0, ready: 20, 'merge-wait': 0, talk: 0, off: 70 });
  assert.deepEqual(seconds(report, 'F02'), { ai: 40, human: 0, script: 30, ready: 20, 'merge-wait': 10, talk: 0, off: 0 });
  assert.deepEqual(report.bottleneck, { kind: 'human', ms: 200_000, share: 200 / 420, worst: 'F01-01', worstMs: 200_000 });
  // 슬롯이 일한 시간: 계획 20 + 구현 40 + 검사 5 + 구현 80, 슬롯 시간: 100*2 + 100*1
  assert.equal(report.slotUse, 145 / 300);
  assert.deepEqual(report.firstTry, { passed: 1, done: 2 });
  assert.equal(report.humanStops, 1);
  assert.deepEqual(report.causes, { mistake: 1 });
  assert.equal(report.features[0].tasks[0].turnaround, 390_000);
});

test('토큰은 기능, 단계, 모델로 나누고, 적히지 않은 호출은 0으로 치지 않는다', () => {
  const report = analyze(LOG);
  const step = (id: string, name: string) => report.features.find((item) => item.id === id)!.steps.find((item) => item.step === name)!;
  assert.deepEqual(step('F01', 'implement'), { step: 'implement', calls: 2, unknown: 1, tokens: { input: 1000, cached: 0, output: 20 }, ms: 80_000, results: { total: 1, failed: 1 } });
  assert.deepEqual(step('F02', 'implement'), { step: 'implement', calls: 1, unknown: 1, ms: 40_000, results: { total: 1, failed: 0 } });
  assert.deepEqual(step('F02', 'review'), { step: 'review', calls: 0, unknown: 0 });
  assert.deepEqual(report.models, [{ name: 'claude opus', calls: 3, unknown: 1, tokens: { input: 1100, cached: 40, output: 30 } }, { name: 'claude sonnet', calls: 1, unknown: 1 }]);
});

test('화면에는 병목이 맨 위에 나오고, 없는 값은 0이 아니라 기록 없음으로 나온다', () => {
  const html = reportHtml(analyze(LOG));
  assert.match(html, /<h1>가장 큰 병목: 나를 기다린 시간\. 전체의 48%인 3분 20초이고, F01-01에서 3분 20초로/);
  assert.match(html, /구현과 화면 확인<\/th><td>1분 20초<\/td>\s*<td>1번 중 1번<\/td><td>1,000 <small>\+ 기록 없음 1번/);
  assert.match(html, /<td colspan="3"><span class="none">기록 없음<\/span> <small>\(호출 1번\)/);
  assert.match(html, /기록 없음: 기획, 명세, 작업 쪼개기/);
  assert.doesNotMatch(html, /<td>0<\/td><td>0<\/td><td>0<\/td>|undefined|NaN/);

  const empty = reportHtml(analyze([]));
  assert.match(empty, /가장 큰 병목: 기록 없음/);
  assert.doesNotMatch(empty, /undefined|NaN|>0%/);
  // 상태 없이 AI 호출만 적힌 기록
  assert.match(reportHtml(analyze([event(0, 'a', ai('F01-01', 'implement', { input: 1, cached: 0, output: 1 }))])), /AI가 일한 시간 <b><span class="none">기록 없음/);
});

test('중간에 꺼진 실행은 마지막 기록까지만 일한 것으로 보고, 아직 기다리는 작업은 지금까지로 센다', () => {
  const report = analyze([
    event(0, 'a', { type: 'run', action: 'start', slots: 1 }), event(0, 'a', made('F01-01')),
    event(0, 'a', state('F01-01', 'running', 'implement')), event(0, 'a', state('F01-02', 'human')), event(20, 'a', ai('F01-01', 'implement')),
    event(500, 'b', { type: 'run', action: 'start', slots: 1 }), event(500, 'b', state('F01-01', 'running', 'review')), event(510, 'b', state('F01-01', 'done')),
  ], ZERO + 1_000_000);
  assert.deepEqual(seconds(report, 'F01'), { ai: 30, human: 1000, script: 0, ready: 0, 'merge-wait': 0, talk: 0, off: 480 });
  assert.deepEqual(report.waitingNow.map(({ task, ms }) => [task, ms]), [['F01-02', 1_000_000]]);
});

test('카테고리와 AI가 대신 답한 질문을 보여 주고, 예전 기록의 플레이 시간은 세지 않는다', () => {
  const talk = (at: number, value: string, step?: string) => event(at, 't', { type: 'state', feature: 'F01', state: value, ...(step ? { step } : {}) } as EventData);
  const report = analyze([
    talk(0, 'running', 'play'), talk(50, 'running', 'split'), talk(60, 'done'),
    event(100, 'a', { type: 'run', action: 'start', slots: 1 }), event(100, 'a', made('F01-01', { category: '성장' })), event(100, 'a', state('F01-01', 'running', 'implement')),
    event(110, 'a', { type: 'answer', feature: 'F01', task: 'F01-01', step: 'implement', question: '이름은?', answer: '<b>a', reason: 'R1' }),
    event(120, 'a', state('F01-01', 'human')), event(130, 'a', state('F01-01', 'done')),
  ]);
  assert.equal(report.features[0].times!.talk, 10_000);
  const html = reportHtml(report);
  assert.match(html, /<h3>\[성장\] F01<\/h3>/);
  assert.match(html, /\[성장\] F01-01에서 /);
  assert.match(html, /AI가 대신 답한 질문<\/h2><ul><li>\[성장\] F01-01 이름은\? → &#60;b&#62;a <small>R1/);
  assert.doesNotMatch(html, /플레이/);
});

test('대화한 단계는 시작과 끝이 모두 있을 때만 세고, 보통보다 두 배 넘게 걸린 단계를 찾는다', () => {
  const talk = (at: number, value: string, step?: string) => event(at, 't', { type: 'state', feature: 'F01', state: value, ...(step ? { step } : {}) } as EventData);
  const report = analyze([talk(0, 'running', 'design'), talk(60, 'done'), talk(100, 'running', 'spec')], ZERO + 9_000_000);
  assert.equal(report.features[0].times!.talk, 60_000);
  assert.equal(report.steps.find(({ step }) => step === 'spec')!.ms, undefined);

  const reviews = [10, 10, 10, 10, 21].flatMap((length, index) => [event(index * 100, 'a', state(`F01-0${index}`, 'running', 'review')), event(index * 100 + length, 'a', state(`F01-0${index}`, 'done'))]);
  assert.deepEqual(analyze(reviews).slow, [{ task: 'F01-04', step: 'review', ms: 21_000, median: 10_000 }]);
});

test('여러 기록을 함께 주면 폴더 이름으로 나누고, 글자는 그대로 보여 주기만 한다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'atelio-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['하나', '둘']) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, 'events.jsonl'), `${LOG.map((item) => JSON.stringify(item)).join('\n').replaceAll('작업 F01-01', '<script>나쁨')}\n끊긴 줄`);
  }
  const report = writeReport(['하나', '둘'].map((name) => join(root, name, 'events.jsonl')), join(root, 'out/report.html'));
  assert.deepEqual(report.features.map(({ id }) => id), ['둘 F01', '둘 F02', '하나 F01', '하나 F02']);
  const html = readFileSync(join(root, 'out/report.html'), 'utf8');
  assert.match(html, /읽을 수 없는 줄 2개/);
  assert.doesNotMatch(html, /<script>나쁨/);
});
