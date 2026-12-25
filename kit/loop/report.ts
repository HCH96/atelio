// 기록을 읽어 시간과 토큰을 계산한다. 화면은 report-html.ts가 그린다.
// 기록이 없는 값은 undefined로 두어 0과 구분한다.
// 사용법: node loop/report.ts <events.jsonl>... --out <보고서.html>   여러 개를 주면 폴더 이름으로 나눠 함께 보여 준다.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { eventsFile, readEventsFile, type FixCause, type Grade, type Step, type WorkflowEvent } from './events.ts';
import { reportHtml } from './report-html.ts';
import { label } from './tasks.ts';

/** talk: 기획, 명세, 작업 쪼개기에 사람과 AI가 함께한 시간. off: 루프가 꺼져 있어 아무도 일하지 않은 시간 */
export type Kind = 'ai' | 'human' | 'script' | 'ready' | 'merge-wait' | 'talk' | 'off';

export const STEPS: Step[] = ['design', 'spec', 'split', 'prepare', 'plan', 'write-tests', 'check-tests', 'implement', 'checks', 'review', 'merge', 'answer'];
export const TALK_STEPS: Step[] = ['design', 'spec', 'split'];
export const SCRIPT_STEPS: Step[] = ['checks', 'merge'];
export const STEP_NAMES: Record<Step, string> = {
  design: '기획', spec: '명세', split: '작업 쪼개기', prepare: '준비', plan: '구현 계획', 'write-tests': '테스트 작성', 'check-tests': '테스트 검사',
  implement: '구현과 화면 확인', checks: '자동 검사', review: '리뷰', merge: '합치기', answer: '질문에 답하기',
};

export interface Tokens { input: number; cached: number; output: number }

export interface Usage {
  calls: number;
  /** 토큰이 적힌 호출이 하나도 없으면 undefined */
  tokens?: Tokens;
  /** 토큰이 적히지 않은 호출 수 */
  unknown: number;
}

export interface StepStat extends Usage {
  step: Step;
  ms?: number;
  /** 끝난 결과가 적힌 횟수와 그중 실패. 결과 기록이 없으면 undefined */
  results?: { total: number; failed: number };
}

export interface Feature {
  id: string;
  /** 화면에 보여 줄 이름. [성장] F01 */
  name: string;
  tasks: { id: string; name: string; title: string; grade: Grade; done: boolean; turnaround?: number }[];
  /** 상태 기록이 없으면 undefined. 있으면 없던 상태는 0이다. */
  times?: Record<Kind, number>;
  steps: StepStat[];
}

export interface Report {
  features: Feature[];
  steps: StepStat[];
  models: (Usage & { name: string })[];
  bottleneck?: { kind: Kind; step?: Step; ms: number; share: number; worst: string; worstMs: number };
  /** 지금도 사람을 기다리는 작업 */
  waitingNow: { task: string; reason: string; ms: number }[];
  /** 같은 단계의 보통 시간보다 두 배 넘게 걸린 것 */
  slow: { task: string; step: Step; ms: number; median: number }[];
  firstTry?: { passed: number; done: number };
  humanStops?: number;
  slotUse?: number;
  causes: Partial<Record<FixCause, number>>;
  /** 다른 AI가 사람 대신 답한 질문 */
  answers: { task: string; question: string; answer: string; reason: string }[];
  from?: string;
  to?: string;
  broken: number;
}

export interface Slice { feature: string; task: string; kind: Kind; step?: Step; start: number; end: number; slot: boolean; reason: string; open: boolean }
interface Span { start: number; end: number; slots: number }

const at = (event: WorkflowEvent): number => Date.parse(event.at);
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const length = ({ start, end }: { start: number; end: number }): number => end - start;

/** 루프가 켜져 있던 구간. 끝난 기록이 없으면 그 실행의 마지막 기록까지로 본다. */
function loopSpans(events: WorkflowEvent[]): Span[] {
  return events.flatMap((event) => {
    if (event.type !== 'run' || event.action !== 'start') return [];
    const own = events.filter(({ run }) => run === event.run);
    return [{ start: at(event), end: Math.max(...own.map(at)), slots: event.slots }];
  }).sort((a, b) => a.start - b.start);
}

function kindOf(event: WorkflowEvent & { type: 'state' }): Kind | undefined {
  if (event.state === 'done') return undefined;
  if (event.state !== 'running') return event.state;
  if (event.step && TALK_STEPS.includes(event.step)) return 'talk';
  return event.step && SCRIPT_STEPS.includes(event.step) ? 'script' : 'ai';
}

/** 상태가 바뀐 시각 사이를 구간으로 만든다. */
function slices(events: WorkflowEvent[], spans: Span[], now: number): Slice[] {
  const groups = Map.groupBy(events.filter((event) => event.type === 'state'), ({ feature, task }) => `${feature}\n${task ?? ''}`);
  const result: Slice[] = [];
  for (const group of groups.values()) {
    let merging = false;
    group.forEach((event, index) => {
      const kind = kindOf(event);
      merging = event.step === 'merge' || (merging && event.step === 'checks');
      if (!kind) return;
      const next = group[index + 1];
      if (kind === 'talk' && !next) return; // 언제 끝났는지 기록이 없다.
      const slice: Slice = {
        feature: event.feature, task: event.task ?? event.feature, kind, ...(kind === 'ai' || kind === 'script' || kind === 'talk' ? { step: event.step } : {}),
        start: at(event), end: next ? at(next) : now, slot: event.state === 'running' && !merging, reason: event.reason ?? '', open: !next,
      };
      if (kind === 'human' || kind === 'talk' || spans.length === 0) {
        result.push(slice);
        return;
      }
      // 루프가 하는 일과 대기는 루프가 켜져 있던 동안만 센다.
      const inside = spans.map((span) => ({ ...slice, start: Math.max(slice.start, span.start), end: Math.min(slice.end, span.end) })).filter((part) => part.end > part.start);
      result.push(...inside);
      const rest = length(slice) - sum(inside.map(length));
      if (next && rest > 0) result.push({ ...slice, kind: 'off', step: undefined, slot: false, end: slice.start + rest });
    });
  }
  return result;
}

function usage(calls: (WorkflowEvent & { type: 'ai' })[]): Usage {
  const known = calls.flatMap(({ tokens }) => (tokens ? [tokens] : []));
  return {
    calls: calls.length, unknown: calls.length - known.length,
    ...(known.length > 0 ? { tokens: { input: sum(known.map(({ input }) => input)), cached: sum(known.map(({ cached }) => cached)), output: sum(known.map(({ output }) => output)) } } : {}),
  };
}

function stepStats(events: WorkflowEvent[], parts: Slice[]): StepStat[] {
  return STEPS.map((step) => {
    const own = parts.filter((part) => part.step === step);
    const results = events.filter((event) => event.type === 'result' && event.step === step) as (WorkflowEvent & { type: 'result' })[];
    return {
      step, ...usage(events.filter((event) => event.type === 'ai' && event.step === step) as (WorkflowEvent & { type: 'ai' })[]),
      ...(own.length > 0 ? { ms: sum(own.map(length)) } : {}),
      ...(results.length > 0 ? { results: { total: results.length, failed: results.filter(({ ok }) => !ok).length } } : {}),
    };
  });
}

function findBottleneck(parts: Slice[]): Report['bottleneck'] {
  const counted = parts.filter(({ kind }) => kind !== 'off' && kind !== 'talk');
  const total = sum(counted.map(length));
  if (total === 0) return undefined;
  const groups = [...Map.groupBy(counted, ({ kind, step }) => step ?? kind).values()].map((group) => ({ group, ms: sum(group.map(length)) }));
  const { group, ms } = groups.sort((a, b) => b.ms - a.ms)[0];
  const [worst, worstMs] = [...Map.groupBy(group, ({ task }) => task)].map(([task, own]) => [task, sum(own.map(length))] as const).sort((a, b) => b[1] - a[1])[0];
  return { kind: group[0].kind, ...(group[0].step ? { step: group[0].step } : {}), ms, share: ms / total, worst, worstMs };
}

function findSlow(parts: Slice[]): Report['slow'] {
  return [...Map.groupBy(parts.filter(({ step, open }) => step && !open), ({ step }) => step!)].flatMap(([step, group]) => {
    if (group.length < 5) return []; // 몇 번 안 되면 보통 시간을 알 수 없다.
    const sorted = group.map(length).sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return group.filter((part) => length(part) > median * 2).map((part) => ({ task: part.task, step, ms: length(part), median }));
  }).sort((a, b) => b.ms - a.ms);
}

/** 누가 언제 무엇을 했는지 시간 순서대로 그릴 구간. 프로그램의 시간 화면이 쓴다. */
export function timeline(source: WorkflowEvent[], now = Date.now()): Slice[] {
  const events = source.filter((event) => !(event.type === 'state' && (event.step as string) === 'play')).sort((a, b) => at(a) - at(b));
  return slices(events, loopSpans(events), now);
}

const KINDS: Kind[] = ['ai', 'human', 'script', 'ready', 'merge-wait', 'talk', 'off'];

export function analyze(source: WorkflowEvent[], now = Date.now(), broken = 0): Report {
  // 예전에는 플레이 시작도 남겼지만, 언제 끝났는지 알 수 없어 세지 않는다.
  const events = source.filter((event) => !(event.type === 'state' && (event.step as string) === 'play')).sort((a, b) => at(a) - at(b));
  const spans = loopSpans(events);
  const parts = slices(events, spans, now);
  const states = events.filter((event) => event.type === 'state');
  const tasks = new Map(events.flatMap((event) => (event.type === 'task' ? [[event.task, event] as const] : [])));
  const doneAt = new Map(states.flatMap((event) => (event.state === 'done' && event.task ? [[event.task, at(event)] as const] : [])));
  const created = new Map([...events].reverse().flatMap((event) => (event.type === 'task' ? [[event.task, at(event)] as const] : [])));

  const named = (task: string): string => label(task, tasks.get(task)?.category);
  const ids = [...new Set(events.flatMap((event) => (event.type === 'run' ? [] : [event.feature])))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const features = ids.map((id): Feature => {
    const own = events.filter((event) => event.type !== 'run' && event.feature === id);
    const ownParts = parts.filter(({ feature }) => feature === id);
    const ownTasks = [...tasks.values()].filter(({ feature }) => feature === id);
    return {
      id, name: label(id, ownTasks.find(({ category }) => category)?.category),
      tasks: ownTasks.map(({ task, title, grade }) => ({
        id: task, name: named(task), title, grade, done: doneAt.has(task), ...(doneAt.has(task) ? { turnaround: doneAt.get(task)! - created.get(task)! } : {}),
      })),
      ...(ownParts.length > 0 ? { times: Object.fromEntries(KINDS.map((kind) => [kind, sum(ownParts.filter((part) => part.kind === kind).map(length))])) as Record<Kind, number> } : {}),
      steps: stepStats(own, ownParts),
    };
  });

  const calls = events.filter((event) => event.type === 'ai');
  const failed = new Set(events.flatMap((event) => (event.type === 'result' && !event.ok && event.step !== 'plan' ? [event.task] : [])));
  const capacity = sum(spans.map((span) => length(span) * span.slots));
  const bottleneck = findBottleneck(parts);
  const causes: Report['causes'] = {};
  for (const { cause } of tasks.values()) if (cause) causes[cause] = (causes[cause] ?? 0) + 1;
  return {
    features, steps: stepStats(events, parts),
    models: [...Map.groupBy(calls, ({ provider, model }) => `${provider} ${model}`)].map(([name, group]) => ({ name, ...usage(group) })),
    ...(bottleneck ? { bottleneck: { ...bottleneck, worst: named(bottleneck.worst) } } : {}),
    waitingNow: parts.filter(({ kind, open }) => kind === 'human' && open).map((part) => ({ task: named(part.task), reason: part.reason, ms: length(part) })),
    slow: findSlow(parts).map((item) => ({ ...item, task: named(item.task) })),
    answers: events.flatMap((event) => (event.type === 'answer' ? [{ task: named(event.task!), question: event.question, answer: event.answer, reason: event.reason }] : [])),
    ...(doneAt.size > 0 ? { firstTry: { passed: [...doneAt.keys()].filter((id) => !failed.has(id)).length, done: doneAt.size } } : {}),
    ...(states.length > 0 ? { humanStops: states.filter(({ state }) => state === 'human').length } : {}),
    ...(capacity > 0 ? { slotUse: sum(parts.filter(({ slot }) => slot).map(length)) / capacity } : {}),
    causes, ...(events.length > 0 ? { from: events[0].at, to: events.at(-1)!.at } : {}), broken,
  };
}

/** 기록 파일들로 보고서를 만든다. 여러 개면 같은 번호의 기능이 섞이지 않게 폴더 이름을 앞에 붙인다. */
export function writeReport(files: string[], out: string): Report {
  let broken = 0;
  const events = files.flatMap((file) => {
    const read = readEventsFile(file);
    broken += read.broken.length;
    if (files.length === 1) return read.events;
    const name = basename(dirname(resolve(file)));
    return read.events.map((event) => (event.type === 'run' ? event : { ...event, feature: `${name} ${event.feature}`, ...(event.task ? { task: `${name} ${event.task}` } : {}) } as WorkflowEvent));
  });
  const report = analyze(events, Date.now(), broken);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, reportHtml(report));
  return report;
}

export const projectReport = (root: string): string | undefined => {
  if (!existsSync(eventsFile(root))) return undefined;
  const out = join(root, '.workflow/report.html');
  writeReport([eventsFile(root)], out);
  return out;
};

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' } } });
  const missing = positionals.filter((file) => !existsSync(file));
  if (positionals.length === 0 || !values.out || missing.length > 0) {
    console.error(missing.length > 0 ? `기록 파일이 없음: ${missing.join(', ')}` : '사용법: node report.ts <events.jsonl>... --out <보고서.html>');
    process.exitCode = 1;
  } else {
    writeReport(positionals, values.out);
    console.log(`보고서: ${resolve(values.out)}`);
  }
}
