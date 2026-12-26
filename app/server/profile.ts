// 프로파일링 화면. 키트의 기록에서 단계별, 기능별 시간과 토큰을 세고, 제일 큰 병목을 한 줄로 고른다.
import type { WorkflowEvent } from '../../kit/loop/events.ts';
import { timeline, type Slice } from '../../kit/loop/report.ts';
import { features } from './docs.ts';
import type { Game } from './games.ts';
import { committed, eventsOf } from './view.ts';
import { STEP_TITLES } from './work.ts';

const sum = (values: number[]): number => values.reduce((all, value) => all + value, 0);
const long = ({ start, end }: Slice): number => end - start;
/** 에이전트나 프로그램이 실제로 일한 구간. 차례를 기다리거나 사람을 기다린 것은 뺀다. */
const worked = ({ kind }: Slice): boolean => ['ai', 'script', 'talk'].includes(kind);

type AiEvent = WorkflowEvent & { type: 'ai' };
/** 캐시에서 읽은 것까지 모두 센다. 키트의 input에는 캐시가 들어 있다. */
const tokensOf = (events: AiEvent[]): number => sum(events.map(({ tokens }) => (tokens ? tokens.input + tokens.output : 0)));

const span = (ms: number): string => { const seconds = Math.round(ms / 1000); if (seconds < 60) return `${seconds}초`; const minutes = Math.floor(seconds / 60); return minutes < 60 ? `${minutes}분${seconds % 60 ? ` ${seconds % 60}초` : ''}` : `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`; };
const has = (word: string): boolean => { const code = word.charCodeAt(word.length - 1) - 0xac00; return code >= 0 && code < 11172 && code % 28 !== 0; };

const is = (text: string): string => `${text}${has(text) ? '이에요' : '예요'}`;

const waitName = (event: WorkflowEvent | undefined): string => {
  if (event?.type !== 'state') return '루프 질문';
  const { reason = '', step } = event;
  return step === 'plan' ? '계획 승인' : step === 'merge' ? '합치기에서 막힘' : /모두 실패|오류/.test(reason) ? '실패 확인' : ['기획 승인', '기획 질문에 답', '고칠 내용 승인', '값 맞추기'].includes(reason) ? { '기획 질문에 답': '기획 질문', '고칠 내용 승인': '수정 승인' }[reason] ?? reason : '루프 질문';
};

const day = (at: number): string => { const one = new Date(at); return `${one.getFullYear()}-${String(one.getMonth() + 1).padStart(2, '0')}-${String(one.getDate()).padStart(2, '0')}`; };
/** 자정을 넘긴 구간은 날마다 나눠 센다. */
function perDay({ start, end }: Slice): [string, number][] {
  const found: [string, number][] = [];
  for (let from = start; from < end;) {
    const next = new Date(from);
    next.setHours(24, 0, 0, 0);
    const to = Math.min(end, next.getTime());
    found.push([day(from), to - from]);
    from = to;
  }
  return found;
}

export function profileOf(source: WorkflowEvent[], names: Map<string, string>, titles: Map<string, string>, live: Set<string>, now = Date.now()) {
  const parts = timeline(source, now);
  const events = [...source].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const own = parts.filter(worked);
  const calls = events.filter((event): event is AiEvent => event.type === 'ai');
  const time = sum(own.map(long));
  if (own.length === 0) return { since: '', redo: [], human: { total: 0, items: [] } };
  const row = (id: string, name: string, mine: Slice[], asked: AiEvent[], count: number, more: object = {}) => ({ id, name, time: sum(mine.map(long)), tokens: tokensOf(asked), count, ...more });
  const byTime = (a: { time: number }, b: { time: number }): number => b.time - a.time;

  const steps = [...new Set([...own.map(({ step }) => step), ...calls.map(({ step }) => step)])].filter((step) => step !== undefined).map((step) => {
    const mine = own.filter((part) => part.step === step);
    const asked = calls.filter((call) => call.step === step);
    const made = row(step, STEP_TITLES[step] ?? step, mine, asked, Math.max(mine.length, asked.length));
    return mine.length > 0 ? made : { ...made, time: sum(asked.map(({ durationMs }) => durationMs)), inside: true }; // 기획하며 부른 검토처럼 상태 없이 부른 것만 남은 단계. 그 시간은 이미 기획에 들어 있어 전체에는 더하지 않는다.
  }).sort(byTime);

  const taskEvents = events.filter((event) => event.type === 'task');
  const taskName = (id: string): string => titles.get(id) ?? taskEvents.find(({ task }) => task === id)?.title ?? id;
  const featureName = (id: string): string => (id === 'F00' ? '회의와 기능 지도' : names.get(id) ?? id);
  const featureRows = [...new Set(own.map(({ feature }) => feature))].map((id) => row(id, featureName(id), own.filter(({ feature }) => feature === id), calls.filter(({ feature }) => feature === id), new Set(own.filter(({ feature, task }) => feature === id && task !== id).map(({ task }) => task)).size, id === 'F00' ? { link: false } : { note: id })).sort(byTime);
  const taskRows = [...new Set(own.filter(({ feature, task }) => task !== feature).map(({ task }) => task))].map((id) => row(id, taskName(id), own.filter(({ task }) => task === id), calls.filter(({ task }) => task === id), Math.max(1, events.filter((event) => event.type === 'result' && event.task === id && !event.ok).length + 1), { note: id })).sort(byTime);

  // 떨어진 때부터 같은 단계의 다음 결과가 나올 때까지 그 작업이 일한 시간이 다시 한 시간이다.
  const results = events.filter((event) => event.type === 'result');
  const redo = results.flatMap((event, index) => {
    if (event.ok) return [];
    const from = Date.parse(event.at);
    const next = results.slice(index + 1).find((other) => other.task === event.task && other.step === event.step);
    const to = next ? Date.parse(next.at) : now;
    const again = sum(own.filter(({ task }) => task === event.task).map((part) => Math.max(0, Math.min(part.end, to) - Math.max(part.start, from))));
    return [{ at: from, task: event.task ?? event.feature, title: taskName(event.task ?? event.feature), step: STEP_TITLES[event.step] ?? event.step, time: again, reason: (event.reason ?? '').slice(0, 500) }];
  });

  const waits = new Map<string, { what: string; title: string; time: number }>();
  for (const part of parts.filter(({ kind }) => kind === 'human')) {
    const what = waitName(events.find((event) => event.type === 'state' && event.state === 'human' && Date.parse(event.at) === part.start && (event.task ?? event.feature) === part.task));
    const title = part.task === part.feature ? featureName(part.feature) : taskName(part.task);
    const known = waits.get(`${what} ${part.task}`);
    waits.set(`${what} ${part.task}`, { what, title, time: (known?.time ?? 0) + long(part) });
  }
  const items = [...waits.values()].filter(({ time: waited }) => waited >= 1000).sort(byTime);

  const days = new Map<string, { day: string; time: number; tokens: number; merged: number }>();
  const on = (name: string) => { const known = days.get(name) ?? { day: name, time: 0, tokens: 0, merged: 0 }; days.set(name, known); return known; };
  for (const part of own) for (const [name, spent] of perDay(part)) on(name).time += spent;
  for (const call of calls) on(day(Date.parse(call.at))).tokens += tokensOf([call]);
  const mergedAt = new Map(events.flatMap((event) => (event.type === 'state' && event.state === 'done' && event.task && live.has(event.task) ? [[event.task, Date.parse(event.at)] as const] : [])));
  for (const at of mergedAt.values()) on(day(at)).merged += 1;
  // 사이에 쉰 날도 0으로 남긴다. 그래야 날짜 간격이 맞는다.
  const dates = [...days.keys()].sort();
  for (const at = new Date(`${dates[0]}T12:00`); day(at.getTime()) < dates.at(-1)!; at.setDate(at.getDate() + 1)) on(day(at.getTime()));

  /** 시간 줄에 그릴 구간. 루프가 꺼져 있던 때는 뺀다. */
  const lanes = parts.filter(({ kind, start: from, end }) => kind !== 'off' && end > from).map(({ feature, task, kind, step, start: from, end, open }) => ({
    id: task, feature, title: task === feature ? featureName(feature) : taskName(task), kind: worked({ kind } as Slice) ? 'work' : kind === 'human' ? 'human' : 'wait', what: step ? STEP_TITLES[step] ?? step : kind === 'human' ? '나를 기다림' : kind === 'merge-wait' ? '합치기 차례를 기다림' : '슬롯을 기다림', start: from, end, ...(open ? { open } : {}),
  }));

  const [first] = steps;
  const mine = own.filter(({ step }) => step === first.id);
  const jobs = Math.max(1, new Set(mine.map(({ task }) => task)).size);
  const again = sum(redo.map(({ time: spent }) => spent));
  const queued = sum(parts.filter(({ kind }) => kind === 'ready' || kind === 'merge-wait').map(long));
  const start = new Date(Math.min(...parts.map(({ start: at }) => at)));
  return {
    since: `${start.getMonth() + 1}월 ${start.getDate()}일부터`,
    headline: {
      text: `${first.name}${has(first.name) ? '이' : '가'} 전체 시간의 ${Math.round((first.time / time) * 100)}%를 써요`,
      why: [jobs === 1 ? `모두 ${is(span(first.time))}.` : `${first.id === 'design' || first.id === 'split' ? '하나에' : '작업 하나에'} 평균 ${span(first.time / jobs)}, 모두 ${is(span(first.time))}.`, again > 0 ? `검사나 검토에 걸려 다시 한 시간은 전체의 ${Math.round((again / time) * 100)}%, ${is(span(again))}.` : '', queued > 60_000 ? `작업이 차례를 기다린 시간은 모두 ${is(span(queued))}.` : ''].filter(Boolean).join(' '),
    },
    total: { time, tokens: tokensOf(calls), merged: mergedAt.size }, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)), lanes, steps, features: featureRows, tasks: taskRows, redo: redo.sort((a, b) => b.at - a.at), human: { total: sum(items.map(({ time: waited }) => waited)), items },
  };
}

export function profile(game: Game) {
  const done = committed(game);
  return profileOf(eventsOf(game), new Map(features(game).map(({ id, name }) => [id, name])), new Map(done.tasks.map(({ id, title }) => [id, title])), new Set(done.tasks.map(({ id }) => id).filter((id) => done.merged.has(id) && !done.reverted.has(id))));
}
