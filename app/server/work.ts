// 작업 화면. 자리마다 도는 에이전트, 다음 차례, 합치기 줄, 로그, 그리고 사람이 답할 것을 선택지로 만든다.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Role } from '../../kit/loop/config.ts';
import type { Step, WorkflowEvent } from '../../kit/loop/events.ts';
import { answerTask, approvePlan } from '../../kit/loop/loop.ts';
import { Store, type Question } from '../../kit/loop/store.ts';
import { features } from './docs.ts';
import { Problem } from './files.ts';
import { configOf, type Game } from './games.ts';
import { activity, eventsOf, loopView, openQuestions, STAGE_NAMES, taskViews, type TaskView } from './view.ts';

const AGENT: Partial<Record<Step, [Role, string]>> = {
  plan: ['implement', '계획'], 'write-tests': ['writeTests', '테스트 작성'], 'check-tests': ['checkTests', '테스트 점검'], implement: ['implement', '구현'], review: ['review', '리뷰'], answer: ['answer', '질문 답변'],
};
const SCRIPT: Partial<Record<Step, string>> = { prepare: '준비', checks: '자동 검사', merge: '합치기' };
export const STEP_TITLES: Record<string, string> = { design: '회의, 문답', spec: '명세', split: '초안 작성', prepare: '준비', answer: '질문 답변', ...STAGE_NAMES };

type StateEvent = WorkflowEvent & { type: 'state' };
interface Now { step?: Step; merging: boolean; reason: string }
/** 작업마다 지금 어느 단계인지. 합치면서 다시 하는 검사는 합치기로 본다. */
function nowOf(events: WorkflowEvent[]): Map<string, Now> {
  const found = new Map<string, Now>();
  for (const event of events) {
    if (event.type !== 'state' || !event.task) continue;
    const { step, reason = '' } = event as StateEvent;
    found.set(event.task, { ...(step ? { step } : {}), merging: step === 'merge' || (found.get(event.task)?.merging === true && step === 'checks'), reason });
  }
  return found;
}

/** 게임마다 어느 자리에 무엇이 있었는지. 하나가 끝나도 다른 것의 자리가 바뀌지 않게 한다. */
const seats = new Map<string, (string | undefined)[]>();
function seat(game: Game, ids: string[], slots: number): (string | undefined)[] {
  const next = Array.from({ length: Math.max(slots, ids.length) }, (_, index) => { const id = seats.get(game.id)?.[index]; return id && ids.includes(id) ? id : undefined; });
  for (const id of ids) if (!next.includes(id)) next[next.indexOf(undefined)] = id;
  seats.set(game.id, next);
  return next;
}

export function workView(game: Game) {
  const config = configOf(game);
  const events = eventsOf(game);
  const now = nowOf(events);
  const tasks = taskViews(game);
  const names = new Map(features(game).map(({ id, name }) => [id, name]));
  const loop = loopView(game);
  const store = new Store(game.root);
  const running = tasks.filter(({ status }) => status === 'running');
  const job = (task: TaskView) => {
    const { step = 'implement' } = now.get(task.id) ?? {};
    const [role, name] = AGENT[step] ?? [];
    const { model, effort } = role ? config.roles[role] : { model: '', effort: undefined };
    return {
      id: task.id, title: task.title, feature: task.feature, featureName: names.get(task.feature) ?? task.feature, grade: task.grade, branch: `atelio/${task.id}`, stages: task.stages,
      agent: { role: name ?? SCRIPT[step] ?? step, model, effort }, ...(role ? { activity: activity(game, task.id) } : {}), line: task.line, from: task.from, until: task.until, attempts: Math.max(1, task.attempts),
    };
  };
  const working = running.filter(({ id }) => !now.get(id)?.merging);
  const byId = new Map(working.map((task) => [task.id, task]));
  const waiting = tasks.filter(({ status }) => status === 'queued').map((task) => ({ task, record: store.load(task.id) }));
  const finished = ({ record }: typeof waiting[number]): boolean => record.prepared && record.phase === 'merge';
  const titles = new Map(tasks.map(({ id, title }) => [id, title]));
  const after = ({ waits }: TaskView): string => `「${titles.get(waits[0]) ?? waits[0]}」${waits.length > 1 ? ` 외 ${waits.length - 1}개` : ''} 다음에 시작`;
  // 키트가 적은 까닭에는 작업 번호와 파일 이름이 들어 있다. 순서만 기다리는 것이면 짧게, 다른 까닭이면 그대로 보인다.
  const held = (task: TaskView): string => { const reason = now.get(task.id)?.reason ?? ''; return !/기다림/.test(reason) ? '' : /같은 파일/.test(reason) ? '같은 파일을 바꾸는 작업 다음에 시작' : reason; };
  const why = (task: TaskView): string => (task.waits.length > 0 ? after(task) : !loop.running ? (loop.starting ? '곧 시작' : '루프를 켜면 시작') : held(task) || '자리 나면 시작');
  return {
    loop, slots: seat(game, working.map(({ id }) => id), config.slots).map((id) => (id ? job(byId.get(id)!) : null)),
    // 키트와 같은 순서: 시작했던 것을 먼저, 그다음 번호 순서
    queue: waiting.filter((item) => !finished(item)).sort((a, b) => Number(b.record.prepared) - Number(a.record.prepared)).map(({ task }) => ({ id: task.id, title: task.title, grade: task.grade, reason: why(task) })),
    merge: [...running.filter(({ id }) => now.get(id)?.merging).map(({ id, title }) => ({ id, title, now: true, reason: '' })),
      ...waiting.filter(finished).sort((a, b) => (a.record.finished ?? 0) - (b.record.finished ?? 0)).map(({ task }) => ({ id: task.id, title: task.title, reason: !loop.running ? '루프를 켜면 합침' : /^(?:선행 작업|F\d+-\d+) /.test(now.get(task.id)?.reason ?? '') ? '앞 작업 다음 차례' : now.get(task.id)?.reason || '앞 작업 다음 차례' }))],
    log: logOf(events).slice(-120),
  };
}

const short = (text: string, length = 180): string => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > length ? `${line.slice(0, length)}…` : line; };

/** 기록을 시간 순서의 한 줄들로 바꾼다. */
export function logOf(events: WorkflowEvent[]): { at: number; text: string; kind: '' | 'good' | 'bad' | 'mine' }[] {
  return events.flatMap((event) => {
    const line = (text: string, kind: '' | 'good' | 'bad' | 'mine' = '') => [{ at: Date.parse(event.at), text, kind }];
    switch (event.type) {
      case 'run': return event.action === 'start' ? line(`루프 켜짐 (동시 작업 ${event.slots}개)`) : line(`루프 꺼짐: ${short(event.reason)}`, /모두 처리함|사람이 멈춤/.test(event.reason) ? '' : 'bad');
      case 'state': {
        if (!event.task) return [];
        if (event.state === 'running') return event.step && !['split', 'spec', 'design'].includes(event.step) ? line(`${event.task} ${STEP_TITLES[event.step] ?? event.step} 시작`) : [];
        if (event.state === 'human') return ['고칠 내용 승인', '값 맞추기'].includes(event.reason ?? '') ? [] : line(`${event.task} 확인 필요: ${short(event.reason ?? '')}`, 'mine');
        if (event.state === 'merge-wait') return line(`${event.task} 합치기 대기${event.reason ? `: ${short(event.reason)}` : ''}`);
        if (event.state === 'done') return line(`${event.task} ${event.reason ?? '게임에 합침'}`, event.reason ? '' : 'good');
        return event.reason ? line(`${event.task} ${short(event.reason)}`) : line(`${event.task} 대기`);
      }
      case 'result': return line(`${event.task} ${STEP_TITLES[event.step] ?? event.step} ${event.ok ? '통과' : `실패: ${short(event.reason ?? '')}`}`, event.ok ? '' : 'bad');
      case 'ai': return event.result === 'ok' || event.role === 'talk' ? [] : line(`${event.task ?? event.feature} ${STEP_TITLES[event.step] ?? event.step}: ${event.result === 'limit' ? '사용 한도' : 'AI 실행 오류'} (${event.model})`, 'bad');
      case 'answer': return line(`${event.task ?? event.feature} 질문에 에이전트가 답변: ${short(event.answer)}`);
      case 'revert': return line(`${event.task} 되돌림${event.reason ? `: ${short(event.reason)}` : ''}`);
      default: return [];
    }
  });
}

// ---- 답하기 ----

export interface AskView { question: string; why: string; options: { id: string; label: string; result: string }[]; recommended: number; raw?: string }
const RETRY = { id: 'retry', label: '다시 시도', result: '실패 기록을 읽고 다른 방법으로 재시도' };
const CANCEL = { id: 'cancel', label: '이 작업 그만두기', result: '작업 문서와 브랜치 삭제, 관련 명세 변경 되돌림' };
const isFailure = ({ aiError, content }: Question): boolean => aiError === true || /모두 실패/.test(content);

function askOf(question: Question): AskView {
  const { content, recommendation, plain, plainChoice, handed, options = [], recommended = 0 } = question;
  if (isFailure(question)) return { question: question.aiError ? 'AI 실행 오류' : '재시도 횟수 초과', why: short(content, 700), options: [question.aiError ? { ...RETRY, result: '일시적인 오류면 그대로 재시도' } : RETRY, CANCEL], recommended: 0, raw: recommendation };
  const choices = options.length > 1 ? options.map((option, index) => ({ id: `o${index}`, ...option })) : [{ id: 'o0', label: plainChoice ?? short(recommendation, 120), result: '에이전트 추천' }];
  return { question: plain ?? content, why: handed ?? '', options: choices, recommended: options.length > 1 ? recommended : 0, raw: `${content}\n\n추천: ${recommendation}` };
}

/** 질문, 계획 승인, 실패를 모두 같은 선택지로 만든다. */
export function asksOf(game: Game, id: string): AskView[] {
  const record = new Store(game.root).load(id);
  if (record.status !== 'blocked') return [];
  if (record.waiting === 'plan') return [{ question: '구현 계획 승인', why: `무거움 트랙, 구현 전 승인 단계. ${record.raised ? ` ${record.raised}` : ''} 직접 적으면 계획을 다시 작성`, options: [{ id: 'approve', label: '승인하고 구현', result: '다음 단계로 진행' }, CANCEL], recommended: 0 }];
  return openQuestions(record).map(askOf);
}

/** 고른 것을 키트의 답으로 바꿔 적는다. 그만두기를 골랐으면 cancel을 돌려준다. */
export function chooseTask(game: Game, id: string, answers: { question?: string; text?: string; option?: string }[]): 'answered' | 'cancel' {
  const record = new Store(game.root).load(id);
  const asks = asksOf(game, id);
  if (asks.length === 0) throw new Problem('대기 중인 질문 없음');
  if (answers.length !== asks.length || asks.some(({ question }, index) => answers[index].question !== undefined && answers[index].question !== question)) throw new Problem('질문이 바뀜. 확인 후 다시 답변');
  if (answers.some(({ option, text }) => option === 'cancel' && !text?.trim())) return 'cancel';
  const lines = asks.map(({ options }, index) => {
    const { text, option } = answers[index];
    if (text?.trim()) return text.trim();
    const chosen = options.find((one) => one.id === option);
    if (!chosen) throw new Problem('답이 비어 있음');
    return chosen.id === 'retry' ? '지금까지 실패한 이유를 읽고, 같은 방법을 되풀이하지 말고 다시 한다' : chosen.id === 'approve' ? '' : chosen;
  });
  if (record.waiting === 'plan') {
    if (lines[0] === '') approvePlan(game.root, id); else answerTask(game.root, id, String(lines[0]));
    return 'answered';
  }
  const open = openQuestions(record);
  answerTask(game.root, id, lines.map((line, index) => (typeof line === 'string' ? line : (open[index].options?.length ?? 0) > 1 ? `${line.label}. ${line.result}` : `추천대로 한다: ${open[index].recommendation}`)));
  return 'answered';
}

// ---- 에이전트가 한 일 ----

const LOG_NAMES: Record<string, string> = { ...STAGE_NAMES, implement: '구현', answer: '질문 답변', 'review-plan': '계획 리뷰', '화면-서버': '화면 서버' };
const MOST = 600_000;

function tailOf(file: string): string {
  const handle = openSync(file, 'r');
  try {
    const { size } = fstatSync(handle);
    const buffer = Buffer.alloc(Math.min(size, MOST));
    readSync(handle, buffer, 0, buffer.length, size - buffer.length);
    const text = buffer.toString('utf8');
    return size > MOST ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    closeSync(handle);
  }
}

interface LogLine { kind: '' | 'said' | 'bad' | 'good'; text: string }
interface Block { type?: string; text?: string; name?: string; input?: Record<string, unknown>; is_error?: boolean; content?: unknown }
const TOOLS: Record<string, string> = { Read: '읽음', Edit: '고침', Write: '씀', Grep: '찾음', Glob: '파일 찾음', Bash: '실행', StructuredOutput: '결과 냄' };

/** 줄마다 JSON인 에이전트의 출력을 사람이 읽을 줄로 바꾼다. 명령의 출력은 그대로 둔다. */
export function logLines(text: string): LogLine[] {
  return text.split('\n').flatMap((line): LogLine[] => {
    if (!line.trim()) return [];
    if (!line.startsWith('{')) return [{ kind: /(?:^|\s)(?:Error|FAIL|not ok|✖|실패)/.test(line) ? 'bad' : '', text: line.trimEnd().slice(0, 400) }];
    let item: { type?: string; message?: { content?: Block[] | string } };
    try { item = JSON.parse(line) as typeof item; } catch { return []; }
    const blocks = Array.isArray(item.message?.content) ? item.message.content : [];
    if (item.type === 'assistant') {
      return blocks.flatMap((block): LogLine[] => {
        if (block.type === 'text' && block.text?.trim()) return [{ kind: 'said', text: block.text.trim() }];
        if (block.type !== 'tool_use' || !block.name) return [];
        const { file_path: path, command, pattern } = block.input ?? {};
        return [{ kind: '', text: `${TOOLS[block.name] ?? block.name} ${short(String(path ?? command ?? pattern ?? '').replaceAll('\\', '/').replace(/^.*-worktrees\/F\d+-\d+\//, ''), 200)}`.trim() }];
      });
    }
    if (item.type === 'user') return blocks.filter((block) => block.is_error).map((block) => ({ kind: 'bad', text: short(typeof block.content === 'string' ? block.content : JSON.stringify(block.content), 300) }));
    return [];
  });
}

export function taskLog(game: Game, id: string, wanted: string) {
  const folder = join(game.root, '.workflow/logs');
  const files = !/^F\d+-\d+$/.test(id) || !existsSync(folder) ? [] : readdirSync(folder).filter((name) => name.startsWith(`${id}-`) && name.endsWith('.log')).map((file) => {
    const [, attempt, name] = new RegExp(`^${id}-(?:(\\d+)-)?(.+)\\.log$`).exec(file)!;
    return { file, name: `${LOG_NAMES[name] ?? name.replace(/^검사-/, '자동 검사: ').replaceAll('_', ' ')}${attempt ? ` ${attempt}번째` : ''}`, at: statSync(join(folder, file)).mtimeMs };
  }).sort((a, b) => b.at - a.at);
  // 처음에는 방금 한 에이전트의 일을 보여 준다. 서버 출력은 볼 일이 드물다.
  const file = files.find((one) => one.file === wanted) ?? files.find(({ name }) => !/화면 서버|비교|자동 검사/.test(name)) ?? files[0];
  return { file: file?.file ?? '', files, lines: file ? logLines(tailOf(join(folder, file.file))).slice(-400) : [] };
}
