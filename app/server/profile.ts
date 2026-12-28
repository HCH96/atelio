// 프로파일링 화면. 키트의 기록에서 토큰, 병목, 검증을 세고, 그중 고칠 만한 것을 골라 요약한다.
import type { FixCause, Step, WorkflowEvent } from '../../kit/loop/events.ts';
import { TALK_STEPS, timeline, type Slice } from '../../kit/loop/report.ts';
import { sharedFiles } from '../../kit/loop/paths.ts';
import { adviceOf, backNote, closeNote, fixNote, tellNote, type Note as Advice } from './advice.ts';
import { features } from './docs.ts';
import { Problem } from './files.ts';
import type { Game } from './games.ts';
import { trialsOf } from './trial.ts';
import { committed, eventsOf } from './view.ts';
import { STEP_TITLES } from './work.ts';

type AiEvent = WorkflowEvent & { type: 'ai' };
type ResultEvent = WorkflowEvent & { type: 'result' };
type Trials = ReturnType<typeof trialsOf>;
export type Period = 'all' | 'week' | 'last';

const sum = (values: number[]): number => values.reduce((all, value) => all + value, 0);
const long = ({ start, end }: { start: number; end: number }): number => end - start;
const at = (event: { at: string }): number => Date.parse(event.at);
const middle = (values: number[]): number => { const list = [...values].sort((a, b) => a - b); const half = Math.floor(list.length / 2); return list.length === 0 ? 0 : list.length % 2 ? list[half] : (list[half - 1] + list[half]) / 2; };
/** 캐시에서 읽은 것까지 모두 센다. 키트의 input에는 캐시가 들어 있다. */
const tokensOf = (calls: AiEvent[]): number => sum(calls.map(({ tokens }) => (tokens ? tokens.input + tokens.output : 0)));
const worked = ({ kind }: Slice): boolean => kind === 'ai' || kind === 'script';
const isTalk = (step?: Step): boolean => step !== undefined && TALK_STEPS.includes(step);

const span = (ms: number): string => { const seconds = Math.round(ms / 1000); if (seconds < 60) return `${seconds}초`; const minutes = Math.floor(seconds / 60); return minutes < 60 ? `${minutes}분${seconds % 60 ? ` ${seconds % 60}초` : ''}` : `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}`; };
/** 큰 글씨로 보일 어림한 시간 */
const about = (ms: number): string => (ms < 600_000 ? span(ms) : span(Math.round(ms / 60_000) * 60_000));
const count = (value: number): string => (value >= 1e8 ? `${(value / 1e8).toFixed(1)}억` : value >= 1e4 ? `${Math.round(value / 1e4).toLocaleString('ko')}만` : value.toLocaleString('ko'));
const percent = (part: number, all: number): number => (all > 0 ? Math.round((part / all) * 100) : 0);

/** 화면에 늘 이 순서로 보인다. 일이 진행되는 순서다. */
const ORDER: Step[] = ['prepare', 'plan', 'write-tests', 'check-tests', 'implement', 'checks', 'review', 'merge', 'answer'];
const JUDGES = ['check-tests', 'checks', 'review'] as const;
type Judge = (typeof JUDGES)[number];
/** 이만큼 돌고도 걸러낸 것이 없으면 필요한 단계인지 의심한다. */
const ENOUGH = 20;
const CAUSES: [FixCause, string][] = [['not-considered', '처음에 생각하지 못함'], ['unclear-spec', '모호한 명세'], ['mistake', '구현 실수'], ['missed-by-tests', '테스트 누락'], ['environment', '특정 환경 문제']];

interface Part { step: Step; start: number; end: number; redo?: boolean }
interface Redo { task: string; start: number; end: number; why: string; reason: string; missed: boolean; answer?: string }

/** 기간 안의 것만. 걸친 구간은 자른다. */
function within(parts: Slice[], from: number, to: number): Slice[] {
  return parts.map((part) => ({ ...part, start: Math.max(part.start, from), end: Math.min(part.end, to) })).filter((part) => part.end > part.start);
}

/** 다시 한 구간. 떨어진 때부터 같은 단계를 통과할 때까지, 그리고 점검을 통과한 테스트가 틀려서 다시 쓴 때부터 하던 단계를 마칠 때까지 */
function redosOf(events: WorkflowEvent[], parts: Slice[], now: number): Redo[] {
  const found: Redo[] = [];
  for (const [task, own] of Map.groupBy(parts.filter(worked), (part) => part.task)) {
    const results = events.filter((event): event is ResultEvent => event.type === 'result' && (event.task ?? event.feature) === task);
    for (const [index, result] of results.entries()) {
      if (result.ok) continue;
      const next = results.slice(index + 1).find((other) => other.step === result.step && other.ok);
      found.push({ task, start: at(result), end: next ? at(next) : now, why: `${STEP_TITLES[result.step] ?? result.step} 실패`, reason: result.reason ?? '', missed: false });
    }
    const sorted = [...own].sort((a, b) => a.start - b.start);
    for (const [index, part] of sorted.entries()) {
      if (part.step !== 'write-tests') continue;
      const last = results.findLast((one) => at(one) <= part.start && ['check-tests', 'write-tests'].includes(one.step));
      if (last?.step !== 'check-tests' || !last.ok) continue; // 점검에서 떨어져 다시 쓴 것은 위에서 셌다.
      const answer = sorted[index - 1]?.step === 'answer' ? sorted[index - 1] : undefined;
      const before = sorted.slice(0, index).findLast(({ step }) => step !== 'answer');
      const next = results.find((one) => at(one) > part.start && one.step === (before?.step ?? 'implement') && one.ok);
      const asked = events.findLast((event) => event.type === 'answer' && event.task === task && at(event) <= part.start + 1000);
      found.push({ task, start: answer?.start ?? part.start, end: next ? at(next) : now, why: '잘못된 테스트', reason: asked?.type === 'answer' ? asked.question : '', missed: true, ...(asked?.type === 'answer' ? { answer: `${asked.answer}\n${asked.reason}` } : {}) });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

interface Loop { start: number; end: number; slots: number }
function loopsOf(events: WorkflowEvent[]): Loop[] {
  return events.flatMap((event) => (event.type === 'run' && event.action === 'start' ? [{ start: at(event), end: Math.max(...events.filter(({ run }) => run === event.run).map(at)), slots: event.slots }] : [])).filter((one) => one.end > one.start).sort((a, b) => a.start - b.start);
}

export interface Names { features: Map<string, string>; tasks: Map<string, { title: string; depends: string[]; files?: string[]; /** 확인 항목 수 */ checks?: number }>; live: Set<string> }

/** 자리가 남았는데 돌지 않은 까닭 */
const IDLE = { order: '앞 작업 대기', human: '내 답 대기', files: '같은 파일을 쓰는 작업 대기', none: '남은 작업 없음' };
type Idle = keyof typeof IDLE;

export function profileOf(source: WorkflowEvent[], { features: names, tasks: known, live }: Names, trials: Trials = [], period: Period = 'all', now = Date.now()) {
  const every = [...source].sort((a, b) => at(a) - at(b));
  const allLoops = loopsOf(every);
  const lastLoop = allLoops.at(-1);
  const from = period === 'week' ? now - 7 * 86_400_000 : period === 'last' ? lastLoop?.start ?? now : -Infinity;
  const to = period === 'last' ? lastLoop?.end ?? now : Infinity;
  const inside = (event: WorkflowEvent): boolean => at(event) >= from && at(event) <= to;
  const parts = within(timeline(every, now), from, to);
  const events = every.filter(inside);
  const own = parts.filter(worked);
  const calls = events.filter((event): event is AiEvent => event.type === 'ai');
  if (own.length === 0 && calls.length === 0) return { period, empty: true as const, any: every.length > 0 };

  const told = new Map(every.flatMap((event) => (event.type === 'task' ? [[event.task, event] as const] : [])));
  const titleOf = (id: string): string => known.get(id)?.title ?? told.get(id)?.title ?? names.get(id) ?? id;
  const doneAt = new Map(every.flatMap((event) => (event.type === 'state' && event.state === 'done' && event.task ? [[event.task, at(event)] as const] : [])));
  const ids = [...new Set(own.filter(({ task, feature }) => task !== feature).map(({ task }) => task))];
  const loops = allLoops.filter((one) => one.end > from && one.start <= to).map((one) => ({ ...one, start: Math.max(one.start, from) }));
  const redos = redosOf(every, within(timeline(every, now), -Infinity, Infinity), now).filter((one) => one.start >= from && one.start <= to);
  const redoing = (task: string | undefined, time: number): boolean => redos.some((one) => one.task === task && time >= one.start && time < one.end);

  const filesOf = (id: string): string[] => known.get(id)?.files ?? [];
  const shares = (one: string, other: string): boolean => one !== other && sharedFiles(filesOf(one), filesOf(other)).length > 0;

  // ---- 작업마다 ----
  const jobs = Object.fromEntries(ids.map((id) => {
    const steps: Part[] = [];
    let merging = false;
    for (const part of own.filter(({ task }) => task === id).sort((a, b) => a.start - b.start)) {
      merging = part.step === 'merge' || (merging && part.step === 'checks'); // 합치면서 다시 하는 검사는 합치기로 본다.
      const step = merging ? 'merge' : part.step!;
      const redo = redoing(id, (part.start + part.end) / 2);
      const last = steps.at(-1);
      if (last && last.step === step && last.redo === redo) last.end = part.end; else steps.push({ step, start: part.start, end: part.end, redo });
    }
    const waits = parts.filter(({ task, kind }) => task === id && kind === 'ready');
    const need = (known.get(id)?.depends ?? []).filter((one) => waits.some((wait) => blocks(one, wait.start)));
    const mine = calls.filter(({ task, step }) => task === id && !isTalk(step));
    const redone = redos.filter(({ task }) => task === id);
    return [id, {
      id, title: titleOf(id), time: sum(own.filter(({ task }) => task === id).map(long)), tokens: tokensOf(mine), wait: sum(waits.map(long)), need: need.map((one) => ({ id: one, title: titleOf(one) })),
      redo: sum(own.filter(({ task, start, end }) => task === id && redoing(id, (start + end) / 2)).map(long)), why: [...new Set(redone.map(({ why }) => why))].join(', '), parts: steps.map(({ step, start, end, redo }) => ({ step, name: STEP_TITLES[step] ?? step, time: end - start, ...(redo ? { redo } : {}) })),
    }];
  }));
  function blocks(id: string, when: number): boolean { const end = doneAt.get(id); return end === undefined ? !live.has(id) && told.has(id) : end > when; }
  const list = Object.values(jobs);
  const time = sum(own.map(long));

  // ---- 토큰 ----
  const all = tokensOf(calls);
  const talked = calls.filter(({ step, task }) => isTalk(step) || !task);
  const did = calls.filter((call) => !talked.includes(call));
  const models = (some: AiEvent[]): string => [...new Set(some.map(({ model }) => model))].map((name) => name[0].toUpperCase() + name.slice(1)).join(', ');
  const redoTokens = redos.map((one) => ({ ...one, tokens: tokensOf(did.filter((call) => call.task === one.task && at(call) - call.durationMs / 2 >= one.start && at(call) - call.durationMs / 2 < one.end)) }));
  const again = tokensOf(did.filter((call) => redoing(call.task, at(call) - call.durationMs / 2)));
  const usual = middle(list.map(({ tokens }) => tokens));
  const byTokens = [...list].sort((a, b) => b.tokens - a.tokens);
  const heavy = list.length >= 4 ? byTokens.filter(({ tokens }) => tokens >= usual * 2.5) : [];
  const tokens = {
    all, plan: tokensOf(talked), work: tokensOf(did), again, reused: percent(sum(calls.map((call) => call.tokens?.cached ?? 0)), all), usual,
    steps: [...(talked.length > 0 ? [{ id: 'talk', name: '기획', note: '회의, 명세, 작업 나누기', tokens: tokensOf(talked) }] : []), ...ORDER.flatMap((step) => { const some = did.filter((call) => call.step === step); return some.length > 0 ? [{ id: step, name: STEP_TITLES[step] ?? step, note: models(some), tokens: tokensOf(some) }] : []; })],
    tasks: byTokens.map(({ id, title, tokens: used }) => ({ id, title, tokens: used, big: heavy.some((one) => one.id === id) })),
    redo: redoTokens.filter(({ tokens: used }) => used > 0).map(({ task, why, tokens: used, start, end }) => ({ task, title: titleOf(task), why, tokens: used, time: sum(within(own.filter((part) => part.task === task), start, end).map(long)) })).sort((a, b) => b.tokens - a.tokens),
  };

  // ---- 병목 ----
  const idle: Record<Idle, number> = { order: 0, human: 0, files: 0, none: 0 };
  const runs = loops.map((loop) => {
    const mine = within(own, loop.start, loop.end);
    const waits = within(parts.filter(({ kind }) => kind === 'ready'), loop.start, loop.end);
    const asking = within(parts.filter(({ kind }) => kind === 'human'), loop.start, loop.end);
    const lost: Record<Idle, number> = { order: 0, human: 0, files: 0, none: 0 };
    const points = [...new Set([loop.start, loop.end, ...[...mine, ...waits, ...asking].flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
    for (const [index, start] of points.slice(0, -1).entries()) {
      const end = points[index + 1];
      const over = (one: Slice): boolean => one.start <= start && one.end >= end;
      const running = [...new Set(mine.filter(over).map(({ task }) => task))];
      const busy = running.length;
      const human = asking.filter(over).map(({ task }) => task);
      if (busy >= loop.slots || (busy === 0 && human.length === 0)) continue; // 아무도 없는 짧은 틈은 다음 작업을 준비하는 때다.
      const blocked = waits.filter(over).map(({ task }) => ({ task, need: (known.get(task)?.depends ?? []).filter((id) => blocks(id, start)) }));
      // 순서가 없었어도 같은 파일 때문에 못 돌았을 작업은 순서 탓이 아니다.
      const why: Idle = blocked.some(({ task, need }) => need.some((id) => !human.includes(id)) && !running.some((id) => shares(task, id))) ? 'order' : human.length > 0 ? 'human' : blocked.length > 0 ? 'files' : 'none';
      lost[why] += end - start;
    }
    for (const key of Object.keys(IDLE) as Idle[]) idle[key] += lost[key];
    // 이어서 돈 구간을 칸 하나로 묶고, 빈 줄부터 채운다.
    const blocksOf = [...Map.groupBy(mine, ({ task }) => task)].flatMap(([id, some]) => {
      const joined: { id: string; start: number; end: number }[] = [];
      for (const { start, end } of some.sort((a, b) => a.start - b.start)) { const last = joined.at(-1); if (last && start - last.end < 5000) last.end = Math.max(last.end, end); else joined.push({ id, start, end }); }
      return joined;
    }).sort((a, b) => Math.round(a.start / 2000) - Math.round(b.start / 2000) || long(b) - long(a)); // 함께 시작했으면 긴 것이 윗줄
    const rows: { id: string; start: number; end: number }[][] = Array.from({ length: loop.slots }, () => []);
    for (const one of blocksOf) { const row = rows.find((some) => (some.at(-1)?.end ?? -Infinity) <= one.start + 1500); if (row) row.push(one); else rows.push([one]); }
    const tasks = [...new Set(mine.map(({ task }) => task))];
    const waited = tasks.concat(waits.map(({ task }) => task)).filter((id, index, some) => some.indexOf(id) === index).flatMap((id) => {
      const some = waits.filter(({ task }) => task === id);
      const need = (known.get(id)?.depends ?? []).filter((one) => some.some((wait) => blocks(one, wait.start)));
      const spent = sum(some.map(long));
      return need.length > 0 && spent >= 10_000 ? [{ id, title: titleOf(id), time: spent, need: need.map((one) => ({ id: one, title: titleOf(one) })) }] : [];
    }).sort((a, b) => b.time - a.time);
    // 순서가 하나도 없었다면 걸렸을 시간. 긴 것부터 빈 자리에 넣되, 같은 파일을 고치는 작업은 함께 돌리지 않는다.
    const left = tasks.map((id) => ({ id, size: sum(mine.filter(({ task }) => task === id).map(long)) })).sort((a, b) => b.size - a.size);
    let going: { id: string; end: number }[] = [];
    let least = 0;
    while (left.length > 0 || going.length > 0) {
      for (let next = 0; next >= 0 && going.length < loop.slots;) {
        next = left.findIndex(({ id }) => !going.some((one) => shares(id, one.id)));
        if (next >= 0) going.push(...left.splice(next, 1).map(({ id, size }) => ({ id, end: least + size })));
      }
      least = Math.min(...going.map(({ end }) => end));
      going = going.filter(({ end }) => end > least);
    }
    // 여러 작업이 함께 고친 파일
    const files = [...Map.groupBy(tasks.flatMap((id) => [...new Set(filesOf(id))].map((file) => ({ id, file }))), ({ file }) => file)].map(([file, some]) => ({ file, count: some.length })).filter(({ count: many }) => many > 1).sort((a, b) => b.count - a.count).slice(0, 3);
    return { start: loop.start, end: loop.end, slots: loop.slots, tasks: tasks.length, idle: sum(Object.values(lost)), lost, files, rows: rows.map((row) => row.map((one) => ({ ...one, title: titleOf(one.id) }))), waited, ...(waited.length > 0 && loop.slots > 1 && loop.end - loop.start - least > 30_000 ? { least } : {}) };
  }).filter(({ tasks }) => tasks > 0).reverse();
  const ran = sum(loops.map(long));
  const idled = sum(Object.values(idle));
  const steps = ORDER.flatMap((step) => { const mine = own.filter((part) => part.step === step); return mine.length > 0 ? [{ id: step, name: STEP_TITLES[step] ?? step, time: sum(mine.map(long)) }] : []; });
  const slowest = [...steps].sort((a, b) => b.time - a.time)[0];
  const [reason] = (['order', 'human', 'files'] as const).toSorted((a, b) => idle[b] - idle[a]);
  const main = ran > 0 && idle[reason] / ran >= .25 ? { kind: reason as string, name: { order: '작업 순서', human: '내 답 대기', files: '같은 파일' }[reason], time: idle[reason] } : { kind: 'step', name: slowest?.name ?? '', time: slowest?.time ?? 0 };
  const slots = Math.max(1, ...loops.map((loop) => loop.slots));
  const byTime = [...list].sort((a, b) => b.time - a.time);
  const usualTime = middle(list.map((one) => one.time));
  const slow = {
    ran, loops: runs.length, slots, idle: idled, why: (Object.keys(IDLE) as Idle[]).filter((key) => idle[key] >= 1000).map((key) => ({ id: key, name: IDLE[key], time: idle[key] })).sort((a, b) => b.time - a.time),
    main, time, usual: usualTime, steps, tasks: byTime.map(({ id, title, time: spent }) => ({ id, title, time: spent, big: list.length >= 4 && spent >= usualTime * 2 })), runs,
  };

  // ---- 검증 ----
  const results = events.filter((event): event is ResultEvent => event.type === 'result');
  const fixes = [...told.values()].filter((event) => event.cause && inside(event));
  const escaped = (cause: FixCause) => fixes.filter((event) => event.cause === cause);
  const missedBy: Record<Judge, { task: string; reason: string; at: number }[]> = {
    'check-tests': redos.filter(({ missed }) => missed).map(({ task, reason: text, start }) => ({ task, reason: text, at: start })),
    checks: escaped('missed-by-tests').map((event) => ({ task: event.task, reason: '완성 후 발견', at: at(event) })), review: escaped('mistake').map((event) => ({ task: event.task, reason: '완성 후 발견', at: at(event) })),
  };
  const tested = trials.filter(({ able }) => able);
  const fresh = tested.filter(({ trial }) => !trial || trial.running);
  const weak = tested.filter(({ trial }) => trial && !trial.running && (trial.problem || (trial.items.some(({ result }) => result === 'missed') && !trial.items.some(({ result }) => result === 'caught'))));
  const shaky = tested.flatMap(({ name, trial }) => (trial?.shaky ? [{ name, ...trial.shaky }] : []));
  const judges = JUDGES.map((step) => {
    const mine = results.filter((event) => event.step === step);
    const caught = mine.filter(({ ok }) => !ok).length;
    const missed = missedBy[step].length;
    const [tone, verdict] = mine.length === 0 ? ['', '실행 없음'] : missed > 0 ? ['bad', '기준 보강'] : step === 'checks' && weak.length + shaky.length > 0 ? ['bad', '검사 보강'] : step === 'checks' && fresh.length > 0 ? ['warn', '시험 필요'] : step === 'checks' || caught > 0 ? ['good', '정상'] : mine.length < ENOUGH ? ['', '기록 부족'] : ['warn', '생략 검토'];
    return { id: step, name: STEP_TITLES[step] ?? step, runs: mine.length, caught, missed, time: sum(own.filter((part) => part.step === step).map(long)), tokens: tokensOf(did.filter((call) => call.step === step)), tone, verdict };
  });
  const items = [
    ...results.filter(({ ok, step }) => !ok && (JUDGES as readonly Step[]).includes(step)).map((event) => ({ caught: true, step: STEP_TITLES[event.step] ?? event.step, task: event.task ?? event.feature, title: titleOf(event.task ?? event.feature), reason: (event.reason ?? '').slice(0, 1500), at: at(event) })),
    ...JUDGES.flatMap((step) => missedBy[step].map((one) => ({ caught: false, step: STEP_TITLES[step] ?? step, task: one.task, title: titleOf(one.task), reason: one.reason.slice(0, 1500), at: one.at }))),
  ].sort((a, b) => b.at - a.at);
  const check = {
    caught: sum(judges.map((one) => one.caught)), missed: sum(judges.map((one) => one.missed)), time: sum(judges.map((one) => one.time)), tokens: sum(judges.map((one) => one.tokens)), judges, items,
    causes: CAUSES.map(([cause, name]) => ({ name, count: escaped(cause).length })), fixes: fixes.length, trials,
  };

  // ---- 요약 ----
  interface Watch { where: '병목' | '토큰' | '검증'; title: string; note: string; value: string; to?: string; act?: string; trial?: boolean }
  const todo: Advice[] = [];
  const watch: Watch[] = [];
  const fine: { title: string; note: string }[] = [];
  const alone = slots === 2 ? '1개만 실행' : '자리가 남음';
  const lateRun = (key: Idle) => runs.toSorted((a, b) => b.lost[key] - a.lost[key])[0];
  if (main.kind !== 'step') {
    const what = [`동시에 ${slots}개까지 돌릴 수 있는데, ${about(ran)} 중 ${about(main.time)}은 ${alone}.`];
    const base = { where: '병목' as const, value: about(main.time), what, page: { to: 'runs', act: '동시 실행 보기' } };
    if (main.kind === 'files') {
      const run = lateRun('files');
      const [top] = run.files;
      const name = top?.file.split('/').at(-1) ?? '';
      if (top) todo.push({
        ...base, key: `files|${top.file}`, title: slots === 2 ? '같은 파일 때문에 한 번에 1개씩만 실행' : '같은 파일 때문에 함께 못 돌린 작업', note: `작업 ${run.tasks}개 중 ${top.count}개가 \`${name}\` 수정`,
        why: [`가장 오래 기다린 루프의 작업 ${run.tasks}개 중 ${top.count}개가 \`${name}\` 수정. 같은 파일을 고치는 작업은 동시에 실행 불가.`],
        table: { head: ['여러 작업이 고친 파일', '작업'], rows: run.files.map(({ file, count: many }, index) => ({ cells: [`\`${file}\``, `${many}개`], hot: index === 0 ? [1] : [] })) },
        fix: { kind: 'meet', text: `\`${name}\`를 역할별 파일로 나누기. 이후 서로 다른 파일을 고치는 작업은 동시에 실행 가능`, draft: `${top.file}를 역할별 파일로 나누고 싶어. 이 파일을 고치는 작업이 많아서 한 번에 하나씩만 돌고 있어. 게임 동작은 그대로 두고 어떻게 나누면 좋을지 정하자.` },
      });
    } else if (main.kind === 'order') {
      const run = lateRun('order');
      todo.push({
        ...base, key: `order|${run.waited.map(({ id }) => id).join()}`, title: '앞 작업을 기다리느라 못 돌린 작업', note: `작업 ${run.tasks}개 중 ${run.waited.length}개가 앞 작업을 기다림`, why: ['작업을 나눌 때 앞 작업이 끝난 뒤 시작하도록 순서를 정함.'],
        table: { head: ['기다린 작업', '기다린 시간'], rows: run.waited.slice(0, 5).map(({ id, title, time: spent }) => ({ id, cells: [title, about(spent)], hot: [] })) },
        fix: { kind: 'rule', text: '다음부터 필요한 순서만 정하도록 게임 규칙에 추가', draft: '작업을 나눌 때 앞 작업의 결과를 실제로 쓰는 경우에만 선행 작업으로 적는다.' },
      });
    } else {
      todo.push({
        ...base, key: `human|${loops.at(-1)?.start ?? 0}`, title: '내 답을 기다리며 멈춘 작업', note: `${about(ran)} 중 ${about(main.time)} 대기`, why: ['작업 중 결정이 필요한 질문이 생겨 답이 올 때까지 멈춤.'],
        fix: { kind: 'rule', text: '다음부터 꼭 필요한 질문만 하도록 게임 규칙에 추가', draft: '플레이어가 느끼는 결과가 달라지지 않는 결정은 묻지 않고 정한 뒤 보고에 적는다.' },
      });
    }
  }
  const sized = list.filter(({ id }) => known.get(id)?.checks !== undefined);
  const usualChecks = middle(sized.map(({ id }) => known.get(id)!.checks!));
  const usualFiles = middle(sized.map(({ id }) => filesOf(id).length));
  const large = heavy.filter(({ id }) => usualChecks > 0 && ((known.get(id)?.checks ?? 0) >= usualChecks * 2 || filesOf(id).length >= Math.max(1, usualFiles) * 3));
  const big = sum(large.map((one) => one.tokens));
  if (large.length > 0 && big / tokens.work >= .3) {
    const checksOf = (id: string): number => known.get(id)?.checks ?? 0;
    todo.push({
      key: `big|${large.map(({ id }) => id).join()}`, where: '토큰', title: `너무 크게 나뉜 작업 ${large.length}개`, note: `확인 항목 ${large.slice(0, 3).map(({ id }) => `${checksOf(id)}개`).join(', ')} (보통 ${Math.round(usualChecks)}개)`, value: `토큰 ${count(big)}`,
      what: [`작업 ${large.length}개가 토큰 ${count(big)} 사용. 작업 ${list.length}개가 쓴 토큰의 ${percent(big, tokens.work)}%.`], why: [],
      table: { head: ['작업', '확인 항목', '고칠 파일', '토큰'], rows: [...large.map(({ id, title, tokens: used }) => ({ id, cells: [title, `${checksOf(id)}개`, `${filesOf(id).length}개`, count(used)], hot: [...(checksOf(id) >= usualChecks * 2 ? [1] : []), ...(filesOf(id).length >= Math.max(1, usualFiles) * 3 ? [2] : [])] })), { cells: ['보통 작업', `${Math.round(usualChecks)}개`, `${Math.round(usualFiles)}개`, count(usual)], hot: [], dim: true }] },
      fix: { kind: 'rule', text: '다음부터 더 작게 나누도록 게임 규칙에 추가', draft: `작업 하나의 확인 항목은 ${Math.max(5, Math.floor(usualChecks * 1.5))}개까지로 하고, 넘으면 작업을 나눈다.` }, page: { to: 'tokens', act: '토큰 보기' },
    });
  }
  const wrong = redoTokens.filter(({ missed }) => missed);
  for (const one of wrong.toReversed()) {
    const spent = tokens.redo.find((other) => other.task === one.task && other.why === one.why && other.tokens === one.tokens)?.time ?? one.end - one.start;
    todo.push({
      key: `test|${one.task}@${one.start}`, where: '검증', title: '틀린 테스트가 점검을 통과', note: titleOf(one.task), value: `토큰 ${count(one.tokens)}`, what: ['점검을 통과한 테스트가 틀려서 테스트를 고치고 다시 작업.'], why: [], cost: `${span(spent)}, 토큰 ${count(one.tokens)}`, task: one.task,
      fix: { kind: 'criteria', step: 'checkTests', text: '다음부터 걸러내도록 테스트 점검 기준에 추가', draft: '' }, ...(one.reason ? { source: `작업: ${titleOf(one.task)}\n\n구현하던 AI의 질문:\n${one.reason}\n\n답:\n${one.answer ?? ''}` } : {}),
    });
  }
  const late = (step: 'checks' | 'review', title: string, fix: Advice['fix']): void => {
    const some = missedBy[step];
    if (some.length > 0) todo.push({ key: `${step}|${some.map(({ task }) => task).join()}`, where: '검증', title: `${title} ${some.length}개`, note: '완성 후 발견해 다시 고침', value: `${some.length}개`, what: ['검증을 모두 통과하고 게임에 들어간 뒤 발견.'], why: [], table: { head: ['고친 작업'], rows: some.map(({ task }) => ({ id: task, cells: [titleOf(task)], hot: [] })) }, fix });
  };
  late('checks', '테스트가 놓친 오류', { kind: 'criteria', step: 'writeTests', text: '다음부터 빠뜨리지 않도록 테스트 작성 기준에 추가', draft: '완료 조건마다 경계가 되는 값과 하면 안 되는 경우도 테스트한다.' });
  late('review', '리뷰가 놓친 구현 실수', { kind: 'criteria', step: 'review', text: '다음부터 걸러내도록 리뷰 기준에 추가', draft: '명세의 숫자와 예외를 코드와 하나씩 대조한다.' });
  for (const one of shaky) todo.push({
    key: `shaky|${one.tests.join().replaceAll('|', ' ') || one.name}`, where: '검증', title: '실행할 때마다 결과가 바뀌는 테스트', note: '게임이 멀쩡해도 가끔 실패', value: `${one.runs}번 중 ${one.failed}번`, what: [`코드를 바꾸지 않고 ${one.runs}번 돌렸는데 ${one.failed}번 실패. 멀쩡한 작업도 실패로 처리될 수 있음.`], why: [],
    table: { head: ['실패한 테스트'], rows: one.tests.map((name) => ({ cells: [name], hot: [] })) }, page: { to: 'check', act: '작동 시험 보기' },
    fix: { kind: 'meet', text: '원인을 찾아 테스트나 게임 고치기', draft: `코드를 바꾸지 않아도 가끔 실패하는 테스트가 있어. ${one.tests.map((name) => `‘${name}’`).join(', ')} 테스트가 왜 흔들리는지 찾아서 고치고 싶어.` },
  });
  for (const { name, trial } of weak) todo.push({
    key: `weak|${name}`, where: '검증', title: '틀린 코드를 못 잡는 검사', note: name, value: '보강 필요', what: [trial?.problem ? '현재 게임에서 작동 시험 실패.' : '틀린 코드를 넣었는데 하나도 잡지 못함.'], why: [], page: { to: 'check', act: '작동 시험 보기' },
    ...(trial && !trial.problem ? { table: { head: ['못 잡은 코드'], rows: trial.items.filter(({ result }) => result === 'missed').slice(0, 5).map(({ what }) => ({ cells: [what], hot: [] })) } } : {}),
    fix: { kind: 'meet', about: 'rules', text: '검사 보강하기', draft: `‘${name}’ 검사가 틀린 코드를 못 잡고 있어. 제대로 잡도록 고치자.` },
  });
  const again3 = [...Map.groupBy(results.filter(({ ok }) => !ok), ({ task, step }) => `${task} ${step}`).values()].filter(({ length }) => length >= 3);
  for (const some of again3) {
    const [first] = some;
    const id = first.task ?? first.feature;
    const step = STEP_TITLES[first.step] ?? first.step;
    todo.push({
      key: `again|${id}/${first.step}`, where: '검증', title: '같은 단계에서 계속 실패한 작업', note: `${titleOf(id)}: ${step}`, value: `${some.length}번`, what: [`‘${titleOf(id)}’ 작업이 ${step} 단계에서 ${some.length}번 실패.`], why: [], ...(first.task ? { task: first.task } : {}),
      table: { head: ['실패한 이유'], rows: some.slice(-5).map(({ reason: said = '' }) => ({ cells: [said.length > 160 ? `${said.slice(0, 160)}…` : said || '기록 없음'], hot: [] })) },
      fix: { kind: 'meet', text: '작업이나 명세를 어떻게 바꿀지 정하기', draft: `‘${titleOf(id)}’ 작업이 ${step}에서 ${some.length}번 실패했어. 이유를 찾아보고 다음에 어떻게 할지 정하자.` },
    });
  }
  for (const one of judges) if (one.id !== 'checks' && one.runs > 0 && one.caught === 0 && one.missed === 0) watch.push({ where: '검증', title: `${one.name}${one.name.endsWith('검') ? '이' : '가'} 걸러낸 문제 0개`, note: one.runs < ENOUGH ? `필요한 단계인지는 ${ENOUGH}번 실행 후 판단` : `시간 ${span(one.time)}, 토큰 ${count(one.tokens)}. 생략 검토`, value: one.runs < ENOUGH ? `${one.runs} / ${ENOUGH}번` : `${one.runs}번`, ...(one.runs < ENOUGH ? {} : { to: `rules/${one.id}`, act: '단계 보기' }) });
  if (fresh.length > 0) watch.push({ where: '검증', title: `작동 시험을 안 한 자동 검사 ${fresh.length}개`, note: fresh.map(({ name }) => name).join(', '), value: '시험 필요', trial: true });
  const waitedMe = parts.filter(({ kind }) => kind === 'human').map(long);
  const human = sum(waitedMe);
  if (main.kind !== 'human') { if (human > Math.max(ran, 600_000)) watch.push({ where: '병목', title: '루프보다 긴 내 답 대기', note: `가장 긴 대기 ${about(Math.max(...waitedMe))}`, value: about(human) }); else fine.push({ title: '내 답 대기', note: human > 0 ? `총 ${span(human)}, 가장 긴 대기 ${span(Math.max(...waitedMe))}` : '없음' }); }
  if (again3.length === 0) fine.push({ title: '같은 단계 반복 실패', note: '3번 이상 실패한 작업 없음' });
  const script = judges.find(({ id }) => id === 'checks')!;
  if (script.runs > 0) { if (script.time / Math.max(1, time) >= .2) todo.push({ key: 'script|', where: '병목', title: '오래 걸리는 자동 검사', note: `${script.runs}번 실행, 작업 시간의 ${percent(script.time, time)}%`, value: about(script.time), what: [`자동 검사 ${script.runs}번에 ${about(script.time)}. 작업 시간의 ${percent(script.time, time)}%.`], why: [], page: { to: 'rules/checks', act: '자동 검사 보기' }, fix: { kind: 'meet', about: 'rules', text: '오래 걸리는 검사 줄이기', draft: '자동 검사가 너무 오래 걸려. 어떤 검사가 느린지 찾아서 줄이고 싶어.' } }); else fine.push({ title: '자동 검사 비용', note: `${script.runs}번에 ${span(script.time)}, 토큰 0` }); }
  if (again > 0 && again / Math.max(1, all) < .15 && wrong.length === 0) fine.push({ title: '재작업', note: `토큰 ${count(again)}, 전체의 ${percent(again, all)}%` });

  const merged = [...doneAt].filter(([id, when]) => live.has(id) && when >= from && when <= to).length;
  const begin = new Date(Math.min(...parts.map(({ start }) => start), ...calls.map((call) => at(call) - call.durationMs)));
  return {
    period, since: `${begin.getMonth() + 1}월 ${begin.getDate()}일부터`, total: { time, ran, tokens: all, merged, tasks: list.length, each: { time: list.length > 0 ? time / list.length : 0, tokens: list.length > 0 ? tokens.work / list.length : 0 } },
    todo, watch, fine, tokens, slow, check, jobs,
  };
}

function measured(game: Game, period: string) {
  const done = committed(game);
  const live = new Set(done.tasks.map(({ id }) => id).filter((id) => done.merged.has(id) && !done.reverted.has(id)));
  const tasks = new Map(done.tasks.map(({ id, title, depends, files, conditions }) => [id, { title, depends, files, checks: conditions.match(/^- C\d+ /gm)?.length ?? 0 }]));
  return profileOf(eventsOf(game), { features: new Map(features(game).map(({ id, name }) => [id, name])), tasks, live }, trialsOf(game), ['week', 'last'].includes(period) ? period as Period : 'all');
}

export function profile(game: Game, period = 'all') {
  const view = measured(game, period);
  return view.empty ? view : { ...view, ...adviceOf(game, view.todo) };
}

/** 개선할 것 하나에 하는 일. 화면이 보낸 이름표로 다시 찾는다. */
export async function advise(game: Game, period: string, key: string, act: string, text: string): Promise<void> {
  if (act === 'back') return backNote(game, key);
  const view = measured(game, period);
  const note = view.empty ? undefined : view.todo.find((one) => one.key === key);
  if (!note) throw new Problem('그사이 바뀐 항목. 새로 불러온 목록에서 다시 선택');
  if (act === 'skip') return closeNote(game, note, 'skipped');
  if (act === 'met') return closeNote(game, note, 'met');
  if (act === 'fix') return fixNote(game, note, text);
  if (act === 'tell') return void tellNote(game, note);
  throw new Problem('알 수 없는 요청');
}
