// 키트의 문서, 작업 상태, 기록을 읽어 화면에 보여 줄 쉬운 말로 바꾼다. 여기서는 아무것도 바꾸지 않는다.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type FixCause, type Grade, readEvents, type State, type Step, type WorkflowEvent } from '../../kit/loop/events.ts';
import { Git } from '../../kit/loop/git.ts';
import { readLimit } from '../../kit/loop/limit.ts';
import { planText } from '../../kit/loop/prompts.ts';
import { analyze, timeline, type Report } from '../../kit/loop/report.ts';
import { runningLoop, STOP_FILE, Store, type TaskRecord } from '../../kit/loop/store.ts';
import { CAUSES, conditionsWith, readTasks, TaskError, testConditions, type Task } from '../../kit/loop/tasks.ts';
import { describeTool } from './claude.ts';
import { features, type FeatureDoc } from './docs.ts';
import { git, readJson, readText } from './files.ts';
import { configOf, engineIdOf, type Game } from './games.ts';
import { isQuitting, isQuittingAny, isStarting } from './loop.ts';

/** running 도는 중, queued 차례 기다림, ask 답 필요, plan 승인 필요, stuck 막힘, done 끝남, reverted 되돌림 */
export type Status = 'running' | 'queued' | 'ask' | 'plan' | 'stuck' | 'done' | 'reverted';
export interface Stage { step: Step; name: string; state: 'done' | 'now' | 'wait' | 'todo' }
export interface TaskView {
  id: string; title: string; category: string; feature: string; grade: Grade; gradeReason: string; raised?: string; cause?: string;
  status: Status;
  /** 지금 상태를 한 문장으로 */
  line: string;
  stages: Stage[];
  /** 먼저 끝나야 하는 작업 */
  waits: string[];
  /** 문서에 적힌 선행 작업 전부. 이미 끝난 것도 있다. */
  depends: string[];
  /** 이 게임에서 비슷한 작업이 걸린 시간으로 어림한 끝나는 때 */
  until?: number;
  /** 처음 시작한 때 */
  from?: number;
  since?: number; doneAt?: number; revertedAt?: number; helper?: boolean; attempts: number;
  shots: { name: string; before?: string; after: string }[];
  /** 달라진 장면을 바로 만들어 보여 줄 수 있는지 */
  scene?: boolean;
}

export const STAGE_NAMES: Partial<Record<Step, string>> = {
  plan: '계획', 'write-tests': '테스트 작성', 'check-tests': '테스트 점검', implement: '구현', checks: '자동 검사', review: '리뷰', merge: '합치기',
};
const DOING: Partial<Record<Step, string>> = {
  prepare: '준비 중', plan: '계획 작성 중', 'write-tests': '테스트 작성 중', 'check-tests': '테스트 점검 중', implement: '구현 중',
  checks: '자동 검사 중', review: '코드 리뷰 중', merge: '합치는 중', answer: '질문에 답변 중',
};
export const CAUSE_NAMES = Object.fromEntries(Object.entries(CAUSES).map(([name, cause]) => [cause, name])) as Record<FixCause, string>;

// ---- 읽은 것을 바뀔 때까지 기억하기 ----

const stat = (file: string): string => {
  const found = statSync(file, { throwIfNoEntry: false });
  return found ? `${found.mtimeMs}:${found.size}` : '';
};
/** 메인 브랜치의 커밋이 바뀌었는지. Git을 부르지 않고 파일만 본다. */
export const headStamp = (game: Game): string => {
  const { mainBranch } = configOf(game);
  return `${readText(join(game.root, '.git/refs/heads', mainBranch))?.trim() ?? ''}${stat(join(game.root, '.git/packed-refs'))}`;
};
const memory = new Map<string, { stamp: string; value: unknown }>();
export function remember<T>(key: string, stamp: string, make: () => T): T {
  const known = memory.get(key);
  if (known?.stamp === stamp) return known.value as T;
  const value = make();
  memory.set(key, { stamp, value });
  return value;
}

export const eventsOf = (game: Game): WorkflowEvent[] => remember(`events ${game.root}`, stat(join(game.root, '.workflow/events.jsonl')), () => readEvents(game.root).events);

interface Merged { commit: string; at: number; notes: string[] }
interface Committed { tasks: Task[]; problem: string; merged: Map<string, Merged>; reverted: Map<string, number>; added: Map<string, number> }

/** 메인에 커밋된 작업과, 합쳐지고 되돌려진 기록 */
export function committed(game: Game): Committed {
  return remember(`tasks ${game.root}`, `${headStamp(game)}${stat(join(game.root, 'workflow.config.json'))}`, () => {
    const config = configOf(game);
    let tasks: Task[] = [];
    let problem = '';
    try {
      tasks = readTasks(new Git(game.root, config.mainBranch), config);
    } catch (error) {
      if (!(error instanceof TaskError)) throw error;
      problem = error.message;
    }
    const merged = new Map<string, Merged>();
    const reverted = new Map<string, number>();
    const log = git(game.root, 'log', '--format=%x01%H%x02%ct%x02%(trailers:key=Atelio-Task,valueonly)%x02%(trailers:key=Atelio-Revert,valueonly)%x02%b', `refs/heads/${config.mainBranch}`);
    for (const part of log.split('\x01').slice(1)) {
      const [commit, at, task, revert, body] = part.split('\x02');
      if (revert.trim() && !reverted.has(revert.trim())) reverted.set(revert.trim(), Number(at) * 1000);
      if (task.trim() && !merged.has(task.trim())) merged.set(task.trim(), { commit, at: Number(at) * 1000, notes: body.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2)) });
    }
    const added = new Map<string, number>();
    const files = git(game.root, 'log', '--diff-filter=A', '--format=%x01%ct', '--name-only', `refs/heads/${config.mainBranch}`, '--', config.docs.tasks);
    for (const part of files.split('\x01').slice(1)) {
      const [at, ...names] = part.split('\n');
      for (const file of names) {
        const id = /(F\d+-\d+)[^/]*\.md$/.exec(file)?.[1];
        if (id) added.set(id, Number(at) * 1000);
      }
    }
    return { tasks, problem, merged, reverted, added };
  });
}

function lastState(events: WorkflowEvent[]): Map<string, { state: State; step?: Step; at: number; reason?: string }> {
  const found = new Map<string, { state: State; step?: Step; at: number; reason?: string }>();
  for (const event of events) if (event.type === 'state' && event.task) found.set(event.task, { state: event.state, ...(event.step ? { step: event.step } : {}), at: Date.parse(event.at), ...(event.reason ? { reason: event.reason } : {}) });
  return found;
}

const PHASE_STEP: Record<TaskRecord['phase'], Step> = { plan: 'plan', 'write-tests': 'write-tests', 'check-tests': 'check-tests', implement: 'implement', verify: 'checks', merge: 'merge' };

function stagesOf(task: Task, record: TaskRecord, now: Step | undefined, status: Status): Stage[] {
  const heavy = task.grade === 'heavy' || record.raised !== undefined;
  const steps: Step[] = [
    ...(heavy && (record.raised !== undefined || task.plan === '') ? ['plan' as const] : []), ...(testConditions(task) ? ['write-tests', 'check-tests'] as const : []),
    'implement', 'checks', ...(task.grade !== 'light' || heavy ? ['review' as const] : []), 'merge',
  ];
  const finished = status === 'done' || status === 'reverted';
  const started = record.prepared || status === 'running' || status === 'plan';
  const at = finished ? steps.length : !started ? -1 : Math.max(0, steps.indexOf(now ?? PHASE_STEP[record.phase]));
  return steps.map((step, index) => ({ step, name: STAGE_NAMES[step]!, state: index < at ? 'done' : index === at && status === 'running' ? 'now' : index === at && status !== 'queued' ? 'wait' : 'todo' }));
}

/** 도는 AI가 방금 무엇을 했는지. 키트가 바로바로 적는 기록의 끝부분만 읽는다. */
export function activity(game: Game, task: string): string | undefined {
  const folder = join(game.root, '.workflow/logs');
  if (!existsSync(folder)) return undefined;
  const newest = readdirSync(folder).filter((name) => name.startsWith(`${task}-`) && name.endsWith('.log')).map((name) => join(folder, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!newest) return undefined;
  const handle = openSync(newest, 'r');
  let text: string;
  try {
    const { size } = fstatSync(handle);
    const length = Math.min(size, 200_000);
    const buffer = Buffer.alloc(length);
    readSync(handle, buffer, 0, length, size - length);
    text = buffer.toString('utf8');
  } finally {
    closeSync(handle);
  }
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('"tool_use"')) continue;
    try {
      const blocks = (JSON.parse(line) as { message?: { content?: { type?: string; name?: string; input?: Record<string, unknown> }[] } }).message?.content ?? [];
      const said = blocks.filter(({ type }) => type === 'tool_use').map(({ name, input }) => describeTool(name ?? '', input)).findLast(Boolean);
      if (said) return said;
    } catch { /* 앞이 잘린 줄 */ }
  }
  return undefined;
}

function shotsOf(game: Game, id: string): TaskView['shots'] {
  const folder = join(game.root, '.workflow/screens', id);
  if (!existsSync(folder)) return [];
  const files = readdirSync(folder);
  const path = (file: string): string => `.workflow/screens/${id}/${file}`;
  const pairs = files.filter((file) => file.startsWith('after-') && files.includes(`before-${file.slice(6)}`)).map((file) => ({ name: file.slice(6, -4), before: path(`before-${file.slice(6)}`), after: path(file) }));
  return pairs.length > 0 ? pairs : files.filter((file) => /^C\d+-.+\.png$/.test(file)).map((file) => ({ name: file.slice(0, -4), after: path(file) }));
}

/** 자동 검사가 화면을 찍으며 한 조작. 새로 여는 것은 게임 자리에서 할 수 없고, 기다리기만 한 것은 따로 보여 줄 까닭이 없다. */
export function sceneOf(game: Game, id: string): string[] | undefined {
  if (engineIdOf(game) !== 'web') return undefined;
  const folder = join(game.root, '.workflow/screens', id);
  if (!existsSync(folder)) return undefined;
  for (const file of readdirSync(folder).filter((name) => /^C\d+-.+\.json$/.test(name) && !/before/.test(name)).sort()) {
    const steps = readJson<string[]>(join(folder, file));
    if (Array.isArray(steps) && steps.some((step) => /^(?:run|store):/.test(step)) && !steps.some((step) => /^(?:open|fill):|^reload$|createElement/.test(step))) return steps;
  }
  return undefined;
}

export const openQuestions = (record: TaskRecord): TaskRecord['questions'] => record.questions.filter(({ answer }) => !answer);
const isStuck = (record: TaskRecord): boolean => openQuestions(record).some(({ aiError, content }) => aiError || /모두 실패/.test(content));

/** 기록이 없을 때 쓰는 어림. 단위는 초 */
const USUAL: Record<Grade | 'fixed', number> = { fixed: 45, light: 150, normal: 300, heavy: 600 };
const kindOf = (task: Task): Grade | 'fixed' => (task.fixed.length > 0 ? 'fixed' : task.grade);
/** 작업마다 루프가 처음 시작한 때. 기획하며 이야기한 시간은 넣지 않는다. */
function firstState(events: WorkflowEvent[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const event of events) if (event.type === 'state' && event.task && event.state === 'running' && !['design', 'spec', 'split'].includes(event.step ?? '') && !found.has(event.task)) found.set(event.task, Date.parse(event.at));
  return found;
}
/** 지금 이어서 도는 일을 언제 시작했는지. 답을 기다리다가 다시 돌면 그때부터 센다. */
function runningSince(events: WorkflowEvent[], id: string): number | undefined {
  let from: number | undefined;
  for (const event of events) if (event.type === 'state' && event.task === id) from = event.state === 'running' ? from ?? Date.parse(event.at) : undefined;
  return from;
}
/** 최근에 끝난 비슷한 작업 다섯 개의 가운데 값 */
function usualOf(done: Committed, started: Map<string, number>, slow: number): (task: Task) => number {
  const took = new Map<string, number[]>();
  for (const task of done.tasks) { const [from, to] = [started.get(task.id), done.merged.get(task.id)?.at]; if (from && to && to > from) took.set(kindOf(task), [...took.get(kindOf(task)) ?? [], to - from]); }
  return (task) => { const times = (took.get(kindOf(task)) ?? []).slice(-5).sort((a, b) => a - b); return times.length > 0 ? times[Math.floor(times.length / 2)] : USUAL[kindOf(task)] * slow * 1000; };
}

function taskView(game: Game, task: Task, done: Committed, last: ReturnType<typeof lastState>, alive: boolean): TaskView {
  const record = new Store(game.root).load(task.id);
  const state = last.get(task.id);
  const merged = done.merged.get(task.id);
  const running = alive && !merged && state?.state === 'running';
  const status: Status = done.reverted.has(task.id) ? 'reverted' : merged ? 'done'
    : record.status === 'blocked' ? (record.waiting === 'plan' ? 'plan' : isStuck(record) ? 'stuck' : 'ask')
    : running ? 'running' : 'queued';
  const waiting = task.depends.filter((id) => !done.merged.has(id));
  const before = waiting.map((id) => `「${done.tasks.find((item) => item.id === id)?.title ?? id}」`);
  const line = {
    running: DOING[state?.step ?? 'implement'] ?? '실행 중',
    queued: waiting.length > 0 ? `${before.join(', ')} 완료 후 시작` : !alive && isStarting(game) ? '곧 시작' : !alive ? (record.prepared ? '중지됨. 루프 시작 시 재개' : '루프 시작 대기')
      : state?.state === 'merge-wait' ? '앞 작업 다음 차례' : state?.reason?.includes('기다림') ? '같은 파일을 바꾸는 작업 대기' : '자리 나면 시작',
    ask: '답변 대기', plan: '계획 승인 대기', stuck: record.questions.some(({ aiError, answer }) => aiError && !answer) ? 'AI 실행 오류로 중단' : '재시도 횟수 초과',
    done: '병합됨', reverted: '되돌림',
  }[status];
  return {
    id: task.id, title: task.title, category: task.category, feature: task.feature, grade: record.raised ? 'heavy' : task.grade, gradeReason: record.raised ?? task.gradeReason,
    ...(record.raised ? { raised: record.raised } : {}), ...(task.cause ? { cause: CAUSE_NAMES[task.cause] } : {}),
    status, line: isQuitting(game, task.id) ? '취소 중. 현재 단계 완료 후 삭제' : line, waits: waiting, depends: task.depends, stages: stagesOf(task, record, running ? state?.step : undefined, status), ...(state ? { since: state.at } : {}), ...(merged ? { doneAt: merged.at } : {}), ...(done.reverted.has(task.id) ? { revertedAt: done.reverted.get(task.id)! } : {}), attempts: record.totalAttempts,
    shots: shotsOf(game, task.id), ...(status === 'done' && sceneOf(game, task.id) ? { scene: true } : {}),
  };
}

export interface LoopView {
  running: boolean; starting: boolean; stopping: boolean;
  limit?: { until: number; known: boolean; reason: string };
  /** 끝까지 돌지 못하고 멈춘 이유 */
  stopped?: string;
}

const friendly = (reason: string): string => (
  /로그인이 필요/.test(reason) ? 'Claude Code 로그인 만료. 터미널에서 claude 실행 후 로그인하고 루프 시작'
    : /사용 한도/.test(reason) ? '사용 한도 도달로 중단. 해제 후 루프 시작'
      : /연달아 AI 실행 오류/.test(reason) ? `Claude 연속 오류로 중단.  ${reason.split('. ').slice(1).join('. ').slice(0, 200)}`
        : reason.slice(0, 300));

export function loopView(game: Game): LoopView {
  const running = runningLoop(game.root) !== undefined;
  const limit = running ? readLimit(game.root) : undefined;
  const end = eventsOf(game).findLast((event) => event.type === 'run');
  const reason = !running && end?.type === 'run' && end.action === 'end' ? end.reason : '';
  return {
    running, starting: isStarting(game), stopping: running && existsSync(join(game.root, STOP_FILE)),
    ...(limit ? { limit: { until: limit.until, known: limit.known, reason: limit.reason } } : {}),
    ...(reason && !/모두 처리함|사람이 멈춤/.test(reason) ? { stopped: friendly(reason) } : {}),
  };
}

/** 다른 작업을 빼거나 다시 넣으려고 만든 작업. 만든 순서대로 */
export function helpers(game: Game): [string, { target: string; way: 'out' | 'in' }][] {
  const folder = join(game.root, '.workflow/feedback');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => name.endsWith('.json') && !name.endsWith('-tape.json')).sort()
    .map((name) => readJson<{ task?: string; target?: string; way?: 'out' | 'in' }>(join(folder, name)))
    .flatMap((item) => (item?.task && item.target && item.way ? [[item.task, { target: item.target, way: item.way }] as [string, { target: string; way: 'out' | 'in' }]] : []));
}

export function taskViews(game: Game): TaskView[] {
  const done = committed(game);
  const last = lastState(eventsOf(game));
  const alive = runningLoop(game.root) !== undefined;
  const started = firstState(eventsOf(game));
  const usual = usualOf(done, started, engineIdOf(game) === 'web' ? 1 : 2); // 엔진 게임은 AI가 고치며 빌드도 해 봐서 오래 걸린다.
  const views = done.tasks.map((task) => { const view = taskView(game, task, done, last, alive); const from = view.status === 'running' ? runningSince(eventsOf(game), task.id) : undefined; return view.status === 'running' && from ? { ...view, from, until: from + usual(task) } : view; });
  // AI가 골라 뺀 작업은 되돌린 것으로 보이고, 빼고 다시 넣은 작업 자체는 목록에 따로 나오지 않는다.
  const byId = new Map(views.map((view) => [view.id, view]));
  for (const [id, { target, way }] of helpers(game)) {
    const helper = byId.get(id);
    const view = byId.get(target);
    if (!helper || !view || !['done', 'reverted'].includes(helper.status)) continue;
    helper.helper = true;
    if (helper.status === 'reverted') continue;
    if (way === 'out') Object.assign(view, { status: 'reverted', revertedAt: helper.doneAt, line: '되돌림' });
    else Object.assign(view, { status: 'done', doneAt: helper.doneAt, revertedAt: undefined, line: '다시 넣음' });
  }
  return views;
}

export const hasReadyWork = (game: Game): boolean => taskViews(game).some(({ status }) => status === 'queued' || status === 'running');

/** 결과가 나온 단계를 언제 시작했는지로 걸린 시간을 센다. */
function tookOf(events: WorkflowEvent[], result: WorkflowEvent & { type: 'result' }): number | undefined {
  const begun = events.slice(0, events.indexOf(result)).findLast((event) => event.type === 'state' && event.state === 'running' && event.step === result.step);
  return begun ? Date.parse(result.at) - Date.parse(begun.at) : undefined;
}

export function taskDetail(game: Game, id: string) {
  const done = committed(game);
  const task = done.tasks.find((item) => item.id === id);
  if (!task) return undefined;
  const record = new Store(game.root).load(id);
  const events = eventsOf(game).filter((event) => event.type !== 'run' && event.task === id);
  const view = taskViews(game).find((item) => item.id === id)!;
  const merged = done.merged.get(id);
  return {
    ...view, scope: task.scope, conditions: conditionsWith(task.conditions, ['테스트', '유지', '코드', '화면']).split(/\n(?=- C\d+ )/).filter(Boolean).map((line) => {
      const [, number, mark, body] = /^- (C\d+) \[(.+?)\] ([\s\S]*)$/.exec(line)!;
      return { id: number, mark, text: body.trim() };
    }),
    files: task.files, depends: task.depends, specs: task.specs, testChanges: task.testChanges, approvedPlan: record.plan && record.approved ? planText(record.plan) : record.raised ? '' : task.plan,
    ...(record.waiting === 'plan' && record.plan ? { planToApprove: record.plan } : {}),
    questions: openQuestions(record).map(({ content, recommendation, handed, aiError, plain, plainChoice }) => ({ content, recommendation, handed, aiError, plain, plainChoice })),
    answered: record.questions.filter(({ answer }) => answer).map(({ content, answer, by }) => ({ content, answer, by: by ?? 'me' })),
    history: record.history, notes: merged?.notes ?? [],
    ...(view.status === 'running' ? { activity: activity(game, id) } : {}),
    steps: events.flatMap((event) => (event.type === 'result' ? [{ step: STAGE_NAMES[event.step] ?? event.step, ok: event.ok, at: Date.parse(event.at), attempt: event.attempt, reason: event.reason, took: tookOf(events, event) }] : [])),
    ...(merged ? { commit: merged.commit } : {}), addedAt: done.added.get(id), changedFiles: merged ? git(game.root, 'show', '--stat=120', '--format=', merged.commit).trim().split('\n').slice(0, -1).map((line) => line.trim()) : [],
  };
}

// ---- 기능 트리 ----

export interface TreeFeature extends FeatureDoc { total: number; done: number; running: number; waiting: number; needs: number; fixes: number }

export function tree(game: Game): TreeFeature[] {
  const views = taskViews(game);
  const docs = features(game);
  const known = new Set(docs.map(({ id }) => id));
  for (const { feature, category } of views) {
    if (known.has(feature)) continue;
    known.add(feature);
    docs.push({ id: feature, name: '이름 없는 기능', category, about: '', design: [] });
  }
  return docs.map((doc) => {
    const own = views.filter(({ feature }) => feature === doc.id);
    return {
      ...doc, total: own.length, done: own.filter(({ status }) => status === 'done').length, running: own.filter(({ status }) => status === 'running').length, waiting: own.filter(({ status }) => status === 'queued').length,
      needs: own.filter(({ status }) => ['ask', 'plan', 'stuck'].includes(status)).length, fixes: own.filter(({ cause, status, helper }) => cause && status === 'done' && !helper).length,
    };
  });
}

export function featureDetail(game: Game, id: string) {
  const doc = tree(game).find((item) => item.id === id);
  if (!doc) return undefined;
  const tasks = taskViews(game).filter(({ feature }) => feature === id);
  const files = [doc.spec, ...doc.design].filter((file) => file !== undefined);
  const log = files.length > 0 ? git(game.root, 'log', '--format=%x01%ct%x02%s%x02%b', '-30', '--', ...files) : '';
  const changes = log.split('\x01').slice(1).map((part) => {
    const [at, subject, body] = part.split('\x02');
    return { at: Number(at) * 1000, what: subject.trim(), why: body.split('\n').filter((line) => line.trim() && !/^(Atelio-|Co-Authored)/.test(line)).join('\n').trim() };
  });
  return { ...doc, specText: doc.spec ? readText(join(game.root, doc.spec)) : undefined, designText: doc.design.map((file) => readText(join(game.root, file)) ?? '').join('\n\n---\n\n'), tasks, changes };
}

// ---- 시간 ----

export function timeView(game: Game): { report: Report; slices: ReturnType<typeof timeline>; titles: Record<string, string>; names: Record<string, string> } {
  const events = eventsOf(game);
  const titles: Record<string, string> = {};
  for (const event of events) if (event.type === 'task') titles[event.task] = event.title;
  const names = Object.fromEntries(features(game).map(({ id, name }) => [id, name]));
  for (const [id, name] of Object.entries(names)) titles[id] ??= `기획: ${name}`;
  titles.F00 ??= '게임의 숫자와 기능 읽기';
  return { report: analyze(events), slices: timeline(events), titles, names };
}

/** 화면에서 보여 줄 게 바뀌었는지 비교할 값 */
export function stampOf(game: Game): string {
  const flow = join(game.root, '.workflow');
  const folder = (name: string): string => {
    const path = join(flow, name);
    return existsSync(path) ? readdirSync(path).map((file) => `${file}${stat(join(path, file))}`).join() : '';
  };
  return [headStamp(game), stat(join(flow, 'events.jsonl')), folder('tasks'), folder('feedback'), folder('talks'), folder('meets'), stat(join(flow, 'checks.json')), stat(join(flow, 'trials.json')), stat(join(flow, 'advice.json')), stat(join(game.root, '.git/hooks/pre-commit')), stat(join(game.root, 'AGENTS.md')), stat(join(game.root, 'workflow.config.json')), stat(join(flow, 'loop.lock')), stat(join(flow, 'limit.json')), stat(join(flow, 'stop')), stat(join(flow, 'setup.json')), stat(join(flow, 'board.json')), stat(join(flow, 'atelio.json')), String(isStarting(game)), String(isQuittingAny(game)), folder('screens')].join('|');
}
export const readFlow = <T>(game: Game, file: string): T | undefined => readJson<T>(join(game.root, '.workflow', file));
export const readBinary = (file: string): Buffer | undefined => (existsSync(file) ? readFileSync(file) : undefined);
