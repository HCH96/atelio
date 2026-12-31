// 작업 루프. 작업마다 워크트리를 만들고, 등급에 맞는 단계만 거쳐 메인에 합친다.
//   가벼움: 구현 → 자동 검사 → 합치기
//   보통:   (테스트 작성 → 테스트 검사 →) 구현 → 자동 검사 → 리뷰 → 합치기. 테스트 단계는 [테스트], [유지] 조건이 있을 때만
//   무거움: (계획 → 사람의 승인 →) 테스트 작성 → 테스트 검사 → 구현 → 자동 검사 → 리뷰 → 합치기. 작업 문서에 승인받은 계획이 있으면 계획 단계를 건너뛴다
// 씬이나 블루프린트처럼 합칠 수 없는 파일은 파일마다 잠근다. 잠근 작업만 에디터를 켜서 바꾸고, 메인에 합친 뒤에 푼다.
// 슬롯 수만큼 동시에 돌고, 리뷰까지 끝난 작업은 슬롯을 비우고 합치기 줄에 선다. 합치기는 한 번에 하나만 한다.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { AiRequest, AiResult, CallAi } from './ai.ts';
import type { Config, ModelChoice, Role } from './config.ts';
import { eventWriter, type EventData, type FixCause, type State, type Step } from './events.ts';
import { execShell, outputText, tail } from './exec.ts';
import { Git, type Worktree } from './git.ts';
import type { Notifier } from './notify.ts';
import { matchesAny, pathProblem, sharedFiles } from './paths.ts';
import {
  ANSWER_SCHEMA, answerPrompt, CHECK_TESTS_SCHEMA, checkTestsPrompt, EDITED, HANDED, IMPLEMENT_FILES_SCHEMA, IMPLEMENT_SCHEMA, implementPrompt, isAnswers, isImplementation, isPlan,
  isReview, isTestReview, isTestsAnswer, PLAN_SCHEMA, planPrompt, planText,
  REVIEW_SCHEMA, reviewConditions, reviewFailures, reviewPrompt, TESTS_SCHEMA, testsPrompt, type Document, type EditorFiles, type Implementation, type NewQuestion,
} from './prompts.ts';
import type { EditorDriver, OpenedEditor } from '../../engines/common.ts';
import { driverOf } from '../../engines/index.ts';
import { capture, ratioFor, screenCommand, SHOTS_FOLDER, startScreen } from './screen.ts';
import { acquireLock, STOP_FILE, Store, storeStamp, type CodePlace, type Phase, type Question, type TaskRecord } from './store.ts';
import { conditionIds, conditionsWith, GRADE_NAMES, label, readTasks, screenConditions, TaskError, taskHash, testConditions, type Task } from './tasks.ts';

export interface LoopTools {
  callAi: CallAi;
  notify: Notifier;
  log: (message: string) => void;
  /** 모든 모델이 사용 한도에 걸렸을 때 풀리기를 기다린다. 이어서 할 수 있으면 true, 사람이 멈추면 false. 없으면 기다리지 않고 멈춘다. */
  waitForLimit?: (reason: string, until: number | undefined) => Promise<boolean>;
  /** 엔진의 에디터 대신 쓸 것. 루프를 시험할 때 쓴다. */
  editor?: EditorDriver;
}

export interface LoopSummary {
  merged: string[];
  /** 사람의 답을 기다리는 작업 */
  blocked: string[];
  /** 선행 작업이나 고치는 중인 파일 때문에 이번에 하지 못한 작업과 이유 */
  waiting: { id: string; reason: string }[];
  /** 끝까지 돌지 못하고 멈춘 이유 */
  stopped?: string;
}

/** 루프를 시작할 수 없음. 아무것도 바꾸지 않은 상태다. */
export class StartError extends Error {}
/** 한도나 로그인처럼 작업과 관계없는 이유로 루프를 멈춰야 함. 다시 실행하면 이어서 한다. */
class StopLoop extends Error {}
/** 쓸 수 있는 모델이 모두 사용 한도에 걸림. until은 가장 먼저 풀리는 시각이고, 모르면 비운다. */
class LimitStop extends StopLoop {
  readonly until: number | undefined;

  constructor(message: string, until: number | undefined) {
    super(message);
    this.until = until;
  }
}
/** AI가 두 번 이어서 쓸 수 있는 응답을 주지 못함 */
class AiFailure extends Error {}

/** 도는 동안 새 답, 승인, 커밋이 있는지 보는 간격 */
const POLL_MS = 2000;
/** 합치기에서 이만큼 떨어지면 사람에게 넘긴다. 구현 시도 횟수와 따로 센다. */
const MAX_MERGE_FAILURES = 3;
/** 한 작업의 질문에 AI가 대신 답하는 횟수. 넘으면 사람에게 넘긴다. AI끼리 묻고 답하기만 되풀이하지 않게 한다. */
const MAX_AI_ANSWERS = 3;
/** 한 작업이 에디터 파일을 더 달라고 할 수 있는 횟수. 넘으면 실패한 시도로 센다. */
const MAX_FILE_REQUESTS = 5;
/** 리뷰에 넣을 에디터 파일 하나의 변경 줄 수. 씬 하나가 수만 줄일 수 있다. */
const MOST_SCENE_LINES = 1500;

interface Failure {
  step: Step;
  detail: string;
  /** 돌아갈 단계. 비우면 구현이다. */
  back?: Phase;
  /** 버린 코드를 이미 패치로 남겼는지 */
  saved?: boolean;
}

/** next: 다음 단계로, stop: 이 작업은 여기까지 */
type Outcome = 'next' | 'stop' | Failure;

function firstPhase(task: Task, record: TaskRecord): Phase {
  if (isHeavy(task, record) && !isApproved(task, record)) return 'plan';
  return testConditions(task) ? 'write-tests' : 'implement';
}

/** 워크트리를 버리고 처음 단계부터 다시 하게 한다. 승인받은 계획은 남는다. */
function restart(task: Task, record: TaskRecord): void {
  Object.assign(record, { phase: firstPhase(task, record), prepared: false, behind: false, begun: undefined, testFiles: [], testAttempts: 0, testFailure: '', testRun: '', alreadyMet: [], parked: undefined });
}

/** 작업 하나를 처리하는 동안 함께 쓰는 것 */
interface Job {
  task: Task;
  record: TaskRecord;
  worktree: Worktree;
  specs: Document[];
  /** 이전 시도의 코드가 워크트리에 남아 있는지 */
  codeKept: boolean;
}

const oneLine = (text: string, limit: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit)}…` : line;
};
const modelKey = ({ provider, model }: ModelChoice): string => `${provider} ${model}`;
const isHeavy = (task: Task, record: TaskRecord): boolean => task.grade === 'heavy' || record.raised !== undefined;
/** 메인에 커밋된 문서의 계획은 이미 승인받은 것이다. 도중에 무거움으로 올라갔으면 새로 승인받아야 한다. */
const isApproved = (task: Task, record: TaskRecord): boolean => record.approved || (record.raised === undefined && task.plan !== '');
/** 리뷰까지 통과해 합치기만 남았는지 */
const isFinished = ({ prepared, phase }: TaskRecord): boolean => prepared && phase === 'merge';
const unique = (files: string[]): string[] => [...new Set(files)];
const branchOf = (id: string): string => `atelio/${id}`;

class Loop {
  private readonly root: string;
  private readonly config: Config;
  private readonly tools: LoopTools;
  private readonly git: Git;
  private readonly store: Store;
  private emit: (data: EventData) => void;
  /** 마지막으로 읽은 작업 문서 폴더. 그대로면 다시 읽지 않는다. */
  private tasksHash = '';
  /** 한도에 걸린 모델과 풀리는 시각. 모르면 undefined */
  private readonly exhausted = new Map<string, number | undefined>();
  /** 한도 때문에 멈췄으면 그 이유 */
  private limited: LimitStop | undefined;
  /** 마지막으로 쓸 수 있는 응답을 받은 뒤에 AI 오류로 멈춘 작업 */
  private readonly failing = new Set<string>();
  private readonly merged: string[] = [];
  /** 이번 실행에서 AI가 대신 답한 질문 수 */
  private answeredByAi = 0;
  /** 이번 실행에서 다시 고르지 않을 작업과 이유 */
  private readonly held = new Map<string, string>();
  /** 지금 도는 작업. merge는 슬롯을 쓰지 않는다. */
  private readonly running = new Map<string, { task: Task; kind: 'work' | 'merge'; done: Promise<void> }>();
  /** 멈추는 이유. 정해지면 하던 단계까지만 하고 새 단계를 시작하지 않는다. */
  private stopped: string | undefined;
  private editor: EditorDriver | undefined;

  constructor(root: string, config: Config, tools: LoopTools) {
    this.root = root;
    this.config = config;
    this.tools = tools;
    this.git = new Git(root, config.mainBranch);
    this.store = new Store(root);
    this.emit = eventWriter(root, `loop-${new Date().toISOString()}`);
  }

  async run(): Promise<LoopSummary> {
    const problem = this.git.identityProblem();
    if (problem) throw new StartError(problem);
    let tasks = this.readTasks();
    if (tasks.length === 0) throw new StartError(`${this.config.mainBranch}에 커밋된 작업 문서가 ${this.config.docs.tasks}/에 없음`);
    const uncommitted = this.git.uncommitted(this.config.docs.tasks);
    if (uncommitted.length > 0) this.tools.log(`커밋하지 않은 작업 문서는 쓰지 않음: ${uncommitted.join(', ')}`);

    rmSync(join(this.root, STOP_FILE), { force: true });
    this.editor = this.tools.editor ?? (await driverOf(this.config.engine)).editor;
    for (;;) {
      this.emit({ type: 'run', action: 'start', slots: this.config.slots });
      tasks = await this.runOnce(tasks);
      this.emit({ type: 'run', action: 'end', reason: this.stopped ?? '할 수 있는 작업을 모두 처리함' });
      const { limited } = this;
      if (!limited || !this.tools.waitForLimit) break;
      if (!await this.tools.waitForLimit(limited.message, limited.until)) {
        this.stopped = '한도가 풀리기를 기다리다가 사람이 멈춤. 다시 시작하면 이어서 한다';
        break;
      }
      this.tools.log('사용 한도 초기화. 재개');
      this.exhausted.clear();
      this.limited = undefined;
      this.stopped = undefined;
      this.emit = eventWriter(this.root, `loop-${new Date().toISOString()}`); // 기다린 시간은 루프가 꺼진 시간으로 센다.
    }
    const { stopped } = this;
    const summary = this.summarize(tasks, stopped);
    const counts = `병합 ${summary.merged.length}개, 답변 대기 ${summary.blocked.length}개, 대기 ${summary.waiting.length}개${this.answeredByAi > 0 ? `\nAI가 대신 답함 ${this.answeredByAi}개. status와 보고서에서 볼 수 있음` : ''}`;
    await this.tools.notify(stopped ? { kind: 'stopped', title: '루프 중단', body: `${oneLine(stopped, 500)}\n${counts}` } : { kind: 'finished', title: '루프 완료', body: counts });
    return summary;
  }

  /** 할 수 있는 작업이 없어지거나 멈출 때까지 돈다. */
  private async runOnce(tasks: Task[]): Promise<Task[]> {
    try {
      for (;;) {
        const seen = this.stamp();
        tasks = this.reread(tasks);
        this.register(tasks);
        if (!this.stopped) {
          this.startMerge(tasks); // 메인이 그대로면 바로 합쳐지므로, 새 작업이 최신 메인에서 시작한다.
          this.untangle(tasks);
          this.fillSlots(tasks);
        }
        if (this.running.size === 0) break;
        await this.untilChanged(seen);
      }
    } catch (error) {
      this.stop(error);
    }
    await Promise.all([...this.running.values()].map(({ done }) => done));
    return tasks;
  }

  /** 메인의 커밋과 작업 상태. 바뀌었으면 새로 할 수 있는 일이 있을 수 있다. */
  private stamp(): string {
    return `${this.git.mainHead()}\n${storeStamp(this.root)}`;
  }

  /** 도는 작업이 하나 끝나거나, 그사이 사람이 답하거나 커밋할 때까지 기다린다. */
  private async untilChanged(seen: string): Promise<void> {
    const finished = Promise.race([...this.running.values()].map(({ done }) => done)).then(() => true);
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const pause = new Promise<boolean>((done) => { timer = setTimeout(() => done(false), POLL_MS); });
      const ended = await Promise.race([finished, pause]);
      clearTimeout(timer);
      if (!this.stopped && existsSync(join(this.root, STOP_FILE))) this.stop(new StopLoop('사람이 멈춤. 다시 시작하면 이어서 한다'));
      if (ended || (!this.stopped && this.stamp() !== seen)) return;
    }
  }

  /** 상태는 파일에 있어 다시 실행하면 이어진다. 루프 코드의 오류여도 알림과 요약까지는 남긴다. */
  private stop(error: unknown): void {
    const reason = error instanceof StopLoop ? error.message : `루프 오류: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    if (this.stopped && this.stopped !== reason) this.tools.log(`멈추는 중에 생긴 다른 문제: ${reason}`);
    if (!this.stopped && this.running.size > 1) this.tools.log('루프 중지. 다른 작업은 현재 단계까지만 진행');
    if (!this.stopped && error instanceof LimitStop) this.limited = error;
    this.stopped ??= reason;
  }

  private launch(task: Task, kind: 'work' | 'merge', job: () => Promise<void>): void {
    const entry = { task, kind, done: Promise.resolve() };
    this.running.set(task.id, entry); // 시작하자마자 다른 작업이 볼 수 있어야 한다.
    entry.done = job().catch((error: unknown) => this.stop(error)).finally(() => this.running.delete(task.id));
  }

  // ---- 작업 고르기 ----

  private readTasks(): Task[] {
    this.tasksHash = this.git.folderHash(this.config.docs.tasks);
    try {
      return readTasks(this.git, this.config);
    } catch (error) {
      throw error instanceof TaskError ? new StartError(error.message) : error;
    }
  }

  /** 도는 동안 커밋된 새 작업도 집어 온다. 문서가 틀렸으면 이전 목록으로 계속한다. */
  private reread(before: Task[]): Task[] {
    if (this.git.folderHash(this.config.docs.tasks) === this.tasksHash) return before;
    try {
      return this.readTasks();
    } catch (error) {
      if (!(error instanceof StartError)) throw error;
      this.tools.log(`새로 커밋된 작업 문서에 오류가 있어 이전 목록으로 계속\n${error.message}`);
      return before;
    }
  }

  /** 새 작업과 바뀐 등급을 기록하고, 합친 직후에 끊긴 작업을 정리한다. */
  private register(tasks: Task[]): void {
    const merged = this.git.mergedTasks();
    for (const task of tasks) {
      const record = this.store.load(task.id);
      if (merged.has(task.id)) {
        if (record.status !== 'done' && record.grade) this.close(task, record);
        continue;
      }
      if (record.grade === task.grade) continue;
      const isNew = !record.grade;
      this.emit({ type: 'task', feature: task.feature, task: task.id, title: task.title, grade: task.grade, reason: task.gradeReason, ...extraOf(task) });
      this.store.save({ ...record, grade: task.grade });
      if (isNew) this.state(task, 'ready');
    }
  }

  /** 워크트리에 작업 중인 코드가 있어 파일을 잠그고 있는 다른 작업 */
  private holders(tasks: Task[], merged: Set<string>, self: Task): { task: Task; record: TaskRecord }[] {
    const all = new Map([...tasks, ...[...this.running.values()].map(({ task }) => task)].map((task) => [task.id, task]));
    return [...all.values()].filter(({ id }) => id !== self.id && !merged.has(id)).map((task) => ({ task, record: this.store.load(task.id) }))
      .filter(({ task, record }) => this.running.has(task.id) || (record.prepared && record.status !== 'done'));
  }

  /** 에디터로만 바꾸는 파일의 경로 규칙. 아예 고치지 못하게 막은 것은 뺀다. */
  private get editorOnly(): string[] {
    const { exclusive = [], protected: locked } = this.config.paths;
    return exclusive.filter((path) => !locked.includes(path));
  }

  private scenes(files: string[]): string[] {
    return files.filter((file) => matchesAny(file, this.editorOnly));
  }

  /** 잠근 파일과 함께 바꿔도 되는 파일까지 */
  private covered(locks: string[]): string[] {
    return unique(locks.flatMap((file) => [file, ...this.editor?.covers(file) ?? []]));
  }

  /** 쓰기로 했는데 아직 잠그지 못한 에디터 파일. 작업 문서에 적힌 것은 시작할 때, 도중에 필요해진 것은 그때 잠근다. */
  private unlocked(task: Task, record: TaskRecord): string[] {
    return unique([...this.scenes(task.files), ...record.wants]).filter((file) => !record.locks.includes(file));
  }

  /** 다른 작업이 바꾸면 안 되는 파일. 에디터 파일은 문서에 적혀 있어도 잠갔을 때만 센다. */
  private heldFiles({ files }: Task, record: TaskRecord): string[] {
    const scenes = this.scenes(files);
    return unique([...files.filter((file) => !scenes.includes(file)), ...record.changed, ...this.covered(record.locks)]);
  }

  /** 먼저 끝나야 하는 작업과 겹치는 파일. 시작 전이면 쓸 파일 전체를, 일하는 중이면 새로 잠글 파일을, 끝난 뒤면 목록에 없는데 바꾼 파일만 비교한다. */
  private blockers(tasks: Task[], merged: Set<string>, task: Task): { task: Task; record: TaskRecord; files: string[] }[] {
    const record = this.store.load(task.id);
    const wanted = isFinished(record) ? record.changed.filter((file) => !matchesAny(file, [...task.files, ...this.covered(record.locks)]))
      : record.prepared ? this.unlocked(task, record) : unique([...task.files, ...record.changed, ...record.wants]);
    if (wanted.length === 0) return [];
    return this.holders(tasks, merged, task)
      .map((other) => ({ ...other, files: sharedFiles(wanted, this.heldFiles(other.task, other.record)) }))
      .filter(({ files }) => files.length > 0);
  }

  private waitReason(tasks: Task[], merged: Set<string>, task: Task): string | undefined {
    if (this.held.has(task.id)) return this.held.get(task.id);
    const unmet = task.depends.filter((id) => !merged.has(id));
    if (unmet.length > 0) return `선행 작업 ${unmet.join(', ')} 기다림`;
    const blockers = this.blockers(tasks, merged, task);
    return blockers.length > 0 ? blockers.map(({ task: { id }, record, files }) => `${id} 기다림 (같은 파일: ${files.join(', ')}${record.status === 'blocked' ? `. ${id}는 사람의 답을 기다리는 중` : ''})`).join(', ') : undefined;
  }

  // ---- 에디터 파일 잠그기 ----

  /** 기다릴 작업이 없을 때만 부른다. 살펴본 뒤에 다른 작업이 끼어들지 못하게 사이에 await를 두지 않는다. */
  private lock(task: Task, record: TaskRecord): void {
    const files = this.unlocked(task, record);
    // 워크트리가 없으면 잠금도 처음부터 다시 정한다. 있으면 그 파일은 그사이 바뀌었을 수 있어 메인을 가져와야 한다.
    record.locks = record.prepared ? [...record.locks, ...files] : unique([...this.scenes(task.files), ...record.wants]);
    if (record.prepared && files.length > 0) record.behind = true;
    record.wants = [];
    this.store.save(record);
    if (files.length > 0) this.tools.log(`${task.id} 에디터 파일 잠금: ${files.join(', ')}`);
  }

  /** 잠근 파일을 바꾸기 전에 최신 메인을 가져온다. 하던 코드와 부딪히면 테스트만 남기고 다시 구현한다. */
  private catchUp(job: Job): void {
    const { task, record, worktree } = job;
    const conflicts = worktree.takeMain(`${task.id} 최신 메인 가져오기`);
    if (conflicts.length > 0) this.fail(job, this.startOver(job, conflicts, `최신 메인과 충돌: ${conflicts.join(', ')}`));
    record.behind = false;
    record.changed = worktree.taskFiles();
    job.codeKept = this.codeFiles(worktree, record).length > 0;
    this.store.save(record);
  }

  /** 서로의 파일을 기다리는 작업이 있으면, 가장 늦게 시작한 것이 잠금을 내놓는다. 그러지 않으면 영원히 끝나지 않는다. */
  private untangle(tasks: Task[]): void {
    for (;;) {
      const merged = this.git.mergedTasks();
      const waiting = tasks.map((task) => ({ task, record: this.store.load(task.id) }))
        .filter(({ task, record }) => !merged.has(task.id) && !this.running.has(task.id) && record.status === 'ready' && record.prepared && !isFinished(record) && this.unlocked(task, record).length > 0);
      if (waiting.length < 2) return;
      const waits = new Map(waiting.map(({ task }) => [task.id, this.blockers(tasks, merged, task).map((blocker) => blocker.task.id)]));
      const inCircle = (start: string): boolean => {
        const seen = new Set<string>();
        const left = [...waits.get(start)!];
        for (let id = left.pop(); id; id = left.pop()) {
          if (id === start) return true;
          if (!seen.has(id)) left.push(...waits.get(id) ?? []);
          seen.add(id);
        }
        return false;
      };
      const [last] = waiting.filter(({ task }) => inCircle(task.id)).sort((a, b) => (b.record.begun ?? 0) - (a.record.begun ?? 0) || b.task.id.localeCompare(a.task.id));
      if (!last) return;
      this.giveWay(last.task, last.record, waits.get(last.task.id)!);
    }
  }

  /** 코드는 두고 에디터로 바꾼 것만 버린다. 다시 시작할 때는 필요한 파일을 한꺼번에 잠근다. */
  private giveWay(task: Task, record: TaskRecord, others: string[]): void {
    const worktree = this.git.openWorktree(join(this.worktrees, task.id), branchOf(task.id));
    const files = worktree ? worktree.taskFiles().filter((file) => matchesAny(file, [...this.editorOnly, ...this.covered(record.locks)])) : [];
    if (worktree && files.length > 0) {
      worktree.savePatch(join(this.root, '.workflow/yielded', `${task.id}.patch`));
      worktree.undo(files);
      worktree.saveProgress(`${task.id} 에디터 파일 양보`);
      record.failure = `${record.failure}\n다른 작업과 서로 기다리게 되어, 이 작업이 에디터로 바꾼 것을 되돌렸다: ${files.join(', ')}. 코드는 그대로 있다. 이번에는 필요한 파일이 모두 잠겨 있으므로 에디터에서 다시 바꾼다.`.trim();
    }
    if (!worktree) restart(task, record);
    record.wants = unique([...record.locks, ...record.wants]);
    record.locks = [];
    record.changed = worktree?.taskFiles() ?? [];
    this.store.save(record);
    rmSync(this.sceneFolder(task), { recursive: true, force: true });
    const reason = `${others.join(', ')}와 서로 기다려서 에디터 파일을 양보함. 필요한 파일을 한꺼번에 잠글 수 있을 때 재개`;
    this.tools.log(`${task.id} ${reason}`);
    this.state(task, 'ready', undefined, reason);
  }

  /** 시작했던 작업을 먼저, 그다음 번호 순서로 고른다. */
  private fillSlots(tasks: Task[]): void {
    while ([...this.running.values()].filter(({ kind }) => kind === 'work').length < this.config.slots) {
      const merged = this.git.mergedTasks();
      const ready = tasks.filter((task) => {
        const record = this.store.load(task.id);
        return !merged.has(task.id) && !this.running.has(task.id) && record.status === 'ready' && !isFinished(record);
      });
      const started = ready.filter(({ id }) => this.store.load(id).prepared);
      const next = [...started, ...ready.filter((task) => !started.includes(task))].find((task) => !this.waitReason(tasks, merged, task));
      if (!next) return;
      this.lock(next, this.store.load(next.id));
      this.launch(next, 'work', () => this.work(next, tasks));
    }
  }

  /** 줄에 선 순서대로 보되, 기다릴 작업이 있으면 건너뛴다. */
  private startMerge(tasks: Task[]): void {
    if ([...this.running.values()].some(({ kind }) => kind === 'merge')) return;
    const merged = this.git.mergedTasks();
    const line = tasks.map((task) => ({ task, record: this.store.load(task.id) }))
      .filter(({ task, record }) => !merged.has(task.id) && !this.running.has(task.id) && !this.held.has(task.id) && record.status === 'ready' && isFinished(record))
      .sort((a, b) => a.record.finished! - b.record.finished!);
    const next = line.find(({ task }) => this.blockers(tasks, merged, task).length === 0)
      ?? line.find(({ task }) => this.onlyWaitsForFinished(tasks, merged, task)); // 서로 기다리면 먼저 끝난 쪽부터 합친다.
    if (next) this.launch(next.task, 'merge', () => this.merge(next.task));
  }

  /** 기다리는 작업을 끝까지 따라가도 아직 일하는 작업이 없는지. 그러면 서로 기다리는 것이다. */
  private onlyWaitsForFinished(tasks: Task[], merged: Set<string>, start: Task): boolean {
    const seen = new Set<string>([start.id]);
    const left = [start];
    for (let task = left.pop(); task; task = left.pop()) {
      for (const blocker of this.blockers(tasks, merged, task)) {
        // 잠글 차례를 기다리는 작업은 이 작업이 합쳐져야 움직일 수도 있다. 그 작업은 움직이기 전에 메인을 가져오므로 먼저 합쳐도 된다.
        const idle = !this.running.has(blocker.task.id) && blocker.record.status === 'ready' && this.unlocked(blocker.task, blocker.record).length > 0;
        if ((!isFinished(blocker.record) && !idle) || this.held.has(blocker.task.id)) return false;
        if (!seen.has(blocker.task.id)) left.push(blocker.task);
        seen.add(blocker.task.id);
      }
    }
    return true;
  }

  private summarize(tasks: Task[], stopped: string | undefined): LoopSummary {
    const done = this.git.mergedTasks();
    const left = tasks.filter(({ id }) => !done.has(id));
    const blocked = left.filter(({ id }) => this.store.load(id).status === 'blocked').map(({ id }) => id);
    const waiting = left.filter(({ id }) => !blocked.includes(id)).map((task) => ({ id: task.id, reason: this.waitReason(tasks, done, task) ?? '다시 실행하면 이어서 함' }));
    return { merged: this.merged, blocked, waiting, ...(stopped ? { stopped } : {}) };
  }

  // ---- 작업 하나 ----

  /** 리뷰까지 하고 합치기 줄에 세운다. 사람의 답이 필요하면 거기서 끝난다. */
  private async work(task: Task, tasks: Task[]): Promise<void> {
    const record = this.store.load(task.id);
    const specs = this.followDocument(task, record);
    const job = await this.open(task, record, specs);
    while (!this.stopped) {
      if (!isFinished(record) && this.unlocked(task, record).length > 0) {
        const reason = this.waitReason(tasks, this.git.mergedTasks(), task);
        if (reason) { // 슬롯을 비우고 차례를 기다린다. 하던 코드와 이미 잠근 파일은 그대로 둔다.
          this.state(task, 'ready', undefined, reason);
          this.tools.log(`${task.id} 멈추고 ${reason}`);
          return;
        }
        this.lock(task, record);
      }
      if (record.behind) this.catchUp(job);
      const outcome = await this.stepOrGiveUp(job);
      if (outcome === 'stop') return;
      if (outcome !== 'next') this.fail(job, outcome);
      else if (isFinished(record)) {
        const reason = this.waitReason(tasks, this.git.mergedTasks(), task);
        this.state(task, 'merge-wait', undefined, reason);
        if (reason) this.tools.log(`${task.id} 합치기 전에 ${reason}`);
        return;
      }
    }
    this.state(task, 'ready', undefined, '루프 중단');
  }

  /** 이유를 남기고 돌아갈 단계를 정한다. */
  private fail({ task, record }: Job, { step, detail, back = 'implement' }: Failure): void {
    this.tools.log(`${task.id} 실패 [${step}] ${oneLine(detail, 150)}`);
    record.phase = back;
    if (step === 'write-tests' || step === 'check-tests') record.testFailure = detail;
    else {
      record.failure = detail;
      record.history.push(`${record.totalAttempts}번째 시도 [${step}] ${oneLine(detail, 200)}`);
    }
    this.store.save(record);
  }

  /** AI 오류는 그 작업만 멈춘다. 여러 작업에서 연달아 나면 작업 탓이 아니므로 루프를 멈춘다. */
  private async stepOrGiveUp(job: Job): Promise<Outcome> {
    try {
      return await this.step(job);
    } catch (error) {
      if (!(error instanceof AiFailure)) throw error;
      const { task, record } = job;
      if (this.failing.size > 1) {
        for (const id of this.failing) if (id !== task.id) this.release(id);
        this.state(task, 'ready', undefined, '중단');
        throw new StopLoop(`여러 작업에서 연달아 AI 실행 오류가 남 (${[...this.failing].join(', ')}). ${error.message}`);
      }
      record.questions.push({ content: error.message, recommendation: '일시적인 문제면 그대로 다시 한다. 시간 초과면 작업을 나눈다. 자세한 내용은 .workflow/logs/에 있다', aiError: true });
      return this.block(job, error.message, 'failed');
    }
  }

  /** AI 오류로 멈췄던 작업을 답 없이 다시 할 수 있게 한다. */
  private release(id: string): void {
    const { waiting: _, ...record } = this.store.load(id);
    const open = record.questions.filter(({ answer }) => !answer);
    if (record.status !== 'blocked' || open.length === 0 || !open.every(({ aiError }) => aiError)) return;
    this.store.save({ ...record, status: 'ready', questions: record.questions.filter((question) => !open.includes(question)) });
    this.emit({ type: 'state', feature: id.split('-')[0], task: id, state: 'ready', reason: '작업 탓이 아닌 AI 오류' });
  }

  private async step(job: Job): Promise<Outcome> {
    const { record } = job;
    const { maxAttempts } = this.config;
    switch (record.phase) {
      case 'plan': return this.plan(job);
      case 'write-tests': return record.testAttempts >= maxAttempts ? this.giveUp(job, `테스트 작성을 ${maxAttempts}번`, record.testFailure) : this.writeTests(job);
      case 'check-tests': return this.checkTests(job);
      case 'implement': return record.attempts >= maxAttempts ? this.giveUp(job, `구현을 ${maxAttempts}번`, record.failure) : this.implement(job);
      case 'verify': return this.verify(job);
      case 'merge': return 'next';
    }
  }

  /** 시작한 뒤에 작업 문서나 명세가 바뀌었으면 승인받은 계획과 테스트도 맞지 않으므로 처음부터 다시 한다. 지금 명세를 돌려준다. */
  private followDocument(task: Task, record: TaskRecord): Document[] {
    const specs = task.specs.map((file) => ({ path: file, text: this.git.show(`refs/heads/${this.config.mainBranch}`, file) ?? '' }));
    const source = taskHash(task, specs);
    if (record.source === source) return specs;
    if (record.source) {
      this.tools.log(`${task.id} 작업 문서나 명세가 바뀌어 재시작`);
      Object.assign(record, {
        plan: undefined, raised: undefined, approved: false, feedback: [], attempts: 0, mergeFailures: 0, history: [], failure: '', decisions: [],
        aiAnswers: 0, questions: record.questions.filter(({ by }) => by !== 'ai'), // 예전 문서를 보고 한 답이다.
      });
      restart(task, record);
    }
    record.source = source;
    this.store.save(record);
    return specs;
  }

  private get worktrees(): string {
    return join(dirname(this.root), `${basename(this.root)}-worktrees`);
  }

  /** 이전 실행이 남긴 워크트리가 온전하면 이어서 쓰고, 아니면 새로 만든다. */
  private async open(task: Task, record: TaskRecord, specs: Document[]): Promise<Job> {
    const path = join(this.worktrees, task.id);
    if (existsSync(path)) await this.editor?.sweep(path);
    const existing = record.prepared ? this.git.openWorktree(path, branchOf(task.id)) : undefined;
    if (existing) {
      if (!isFinished(record)) this.tools.log(`${task.id} ${task.title}: 재개 (${record.phase})`);
      if (existing.changedFiles().length > 0) {
        existing.savePatch(join(this.root, '.workflow/interrupted', `${task.id}.patch`));
        existing.discard(); // 중간에 끊긴 코드는 믿을 수 없다.
      }
      return { task, record, worktree: existing, specs, codeKept: this.codeFiles(existing, record).length > 0 };
    }
    this.tools.log(`${task.id} ${task.title}: 시작`);
    this.git.removeWorktree(path, branchOf(task.id));
    restart(task, record);
    this.store.save(record);
    const worktree = this.git.addWorktree(path, branchOf(task.id));
    record.begun = Date.now();
    rmSync(this.sceneFolder(task), { recursive: true, force: true });
    const { setup } = this.config.commands;
    if (setup) {
      this.tools.log(`${task.id} 준비: ${setup.name}`);
      this.state(task, 'running', 'prepare');
      const result = await execShell(setup.run, { cwd: path, timeoutMs: setup.timeoutMinutes * 60_000 });
      if (result.code !== 0) throw new StopLoop(`준비 명령 실패: ${setup.run}\n${tail(outputText(result), 20)}`);
    }
    record.prepared = true;
    this.store.save(record);
    return { task, record, worktree, specs, codeKept: false };
  }

  // ---- 계획 ----

  private async plan(job: Job): Promise<Outcome> {
    const { task, record, worktree } = job;
    this.tools.log(`${task.id} 계획`);
    const { data, session } = await this.ask(job, 'implement', 'plan', {
      prompt: planPrompt(task, job.specs, record), schema: PLAN_SCHEMA, valid: isPlan, access: 'read', attempt: record.feedback.length + 1,
      after: () => worktree.discard(),
    });
    this.result(job, 'plan', data.questions.length === 0, undefined, record.feedback.length + 1);
    if (data.questions.length > 0) return this.answer(job, 'plan', data.questions, session);
    const { questions: _, ...plan } = data;
    record.plan = plan;
    const file = join(this.root, '.workflow/plans', `${task.id}.md`);
    const notes = [
      ...(record.raised ? [`무거움으로 올린 이유: ${record.raised}`] : []),
      ...(testConditions(task) ? [] : ['주의: [테스트] 조건이 없어 테스트를 먼저 쓰지 않는다. 필요하면 작업 문서에 조건을 더한다.']),
    ];
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `# ${task.id} ${task.title} 구현 계획\n\n${notes.map((note) => `${note}\n\n`).join('')}${planText(plan)}\n`);
    return this.block(job, `구현 계획 승인: .workflow/plans/${task.id}.md`, 'plans', 'plan');
  }

  // ---- 테스트 먼저 쓰기 ----

  private async writeTests(job: Job): Promise<Outcome> {
    const { task, record, worktree } = job;
    const command = this.config.commands.runTests!;
    this.clearParked(job);
    const attempt = record.testAttempts + 1;
    this.tools.log(`${task.id} 테스트 작성 ${attempt}/${this.config.maxAttempts}`);
    const head = worktree.head();
    let moved = false;
    const { data, session } = await this.ask(job, 'writeTests', 'write-tests', {
      prompt: testsPrompt(task, job.specs, record, this.config), schema: TESTS_SCHEMA, valid: isTestsAnswer,
      access: 'write', attempt, commands: [command.run.replaceAll('{files}', '*')],
      after: () => { moved = worktree.restorePosition(head) || moved; },
      interrupted: () => worktree.discard(),
    });

    const { tests, protected: locked } = this.config.paths;
    const forbidden = worktree.changedFiles().filter((file) => !matchesAny(file, tests) || matchesAny(file, locked));
    worktree.restore(forbidden);
    (await driverOf(this.config.engine)).settle?.(worktree.path);
    worktree.saveProgress(`${task.id} 테스트 ${attempt}`);
    record.testFiles = worktree.taskFiles();
    record.changed = [...record.testFiles, ...(record.parked?.files ?? [])];
    if (data.questions.length > 0) return this.answer(job, 'write-tests', data.questions, session);
    record.testAttempts = attempt;
    record.testWriter = session;

    const files = record.testFiles.filter((file) => existsSync(join(worktree.path, file)));
    // 셸 명령에 그대로 들어가므로 특별한 뜻이 있는 글자를 막는다.
    const unsafe = files.filter((file) => !/^[\p{L}\p{N}_./-]+$/u.test(file));
    const problems = [
      ...(forbidden.length > 0 ? [`테스트가 아닌 파일을 바꿔서 되돌림: ${forbidden.join(', ')}`] : []),
      ...(moved ? ['Git 커밋이나 브랜치를 바꿔서 되돌림'] : []),
      ...(files.length === 0 ? ['새로 쓴 테스트가 없음'] : []),
      ...(unsafe.length > 0 ? [`파일 이름에 쓸 수 없는 글자가 있음: ${unsafe.join(', ')}`] : []),
    ];
    if (problems.length === 0) problems.push(...await this.runNewTests(job, files));
    this.result(job, 'write-tests', problems.length === 0, problems.join(' / '), attempt);
    if (problems.length > 0) return { step: 'write-tests', detail: problems.join('\n'), back: 'write-tests' };
    record.phase = 'check-tests';
    this.store.save(record);
    return 'next';
  }

  /** 구현 전에 돌려 본다. 유지 조건뿐이면 통과해야 한다. 새 동작의 테스트가 이미 통과하면, 테스트가 잘못된 것인지는 다음 단계의 AI가 본다. */
  private async runNewTests({ task, record, worktree }: Job, files: string[]): Promise<string[]> {
    const { run, timeoutMinutes } = this.config.commands.runTests!;
    const line = run.replaceAll('{files}', files.map((file) => `"${file}"`).join(' '));
    const result = await execShell(line, { cwd: worktree.path, timeoutMs: timeoutMinutes * 60_000 });
    worktree.discard();
    const text = tail(outputText(result), 200);
    record.testRun = `$ ${line}\n종료 코드 ${result.code}\n${text}`;
    if (result.timedOut) return [`구현 전에 돌린 테스트가 제한 시간을 넘김\n${tail(text, 30)}`];
    if (!conditionsWith(task.conditions, ['테스트']) && result.code !== 0) return [`[유지] 조건뿐인데 지금 코드에서 실패함\n${tail(text, 60)}`];
    return [];
  }

  private async checkTests(job: Job): Promise<Outcome> {
    const { task, record, worktree } = job;
    this.tools.log(`${task.id} 테스트 검사`);
    const conditions = testConditions(task);
    const { data, session } = await this.ask(job, 'checkTests', 'check-tests', {
      prompt: checkTestsPrompt(task, job.specs, record, worktree.taskDiff(record.testFiles), this.config.criteria?.checkTests), schema: CHECK_TESTS_SCHEMA,
      valid: (value) => isTestReview(value, conditions), access: 'isolated', attempt: record.testAttempts,
    });
    if (session && session === record.testWriter) throw new StopLoop(`테스트 검사가 작성과 같은 세션에서 돌았음: ${session}`);
    const failures = reviewFailures(data, 'tests');
    const already = failures.length > 0 ? [] : conditionIds(conditionsWith(task.conditions, ['테스트'])).filter((id) => data.already.includes(id));
    const note = already.length > 0 ? `${already.join(', ')}는 구현하기 전에도 이미 통과해 [유지]처럼 다룸` : '';
    this.result(job, 'check-tests', failures.length === 0, failures.join(' / ') || note, record.testAttempts);
    if (failures.length > 0) return { step: 'check-tests', detail: failures.map((line) => `- ${line}`).join('\n'), back: 'write-tests' };
    if (note) record.decisions.push(note);
    record.alreadyMet = already;
    if (record.parked) this.bringBack(job);
    job.codeKept = this.codeFiles(worktree, record).length > 0;
    record.testFailure = '';
    record.phase = 'implement';
    this.store.save(record);
    return 'next';
  }

  // ---- 구현 ----

  /** 먼저 쓴 테스트를 뺀, 구현 AI가 바꾼 파일 */
  private codeFiles(worktree: Worktree, record: TaskRecord): string[] {
    return worktree.taskFiles().filter((file) => !record.testFiles.includes(file));
  }

  private async implement(job: Job): Promise<Outcome> {
    const { task, record, worktree } = job;
    this.tools.log(`${task.id} 구현 ${record.attempts + 1}/${this.config.maxAttempts}`);
    const head = worktree.head();
    let moved = false;
    const edits = record.locks.length > 0;
    const needsScreen = screenConditions(task) !== '' || (edits && this.config.screen !== undefined);
    const shots = join(worktree.path, SHOTS_FOLDER);
    rmSync(shots, { recursive: true, force: true });
    const editor = edits ? await this.openEditor(job) : undefined;
    const screen = needsScreen ? await this.openScreen(job).catch(async (error: unknown) => { await editor?.stop(); throw error; }) : undefined;
    const files: EditorFiles | undefined = this.editorOnly.length > 0 ? { only: this.editorOnly, locked: record.locks, ...(this.editor ? { editor: this.editor } : {}) } : undefined;
    const commands = this.config.commands.checks.map(({ run }) => run);
    const work = async (): Promise<{ data: Implementation; made?: { provider: string; model: string; session: string } }> => {
      const fixed = await this.applyFixed(job, screen !== undefined);
      if (fixed) return { data: fixed };
      const { data, choice, session } = await this.ask(job, 'implement', 'implement', {
        prompt: implementPrompt(task, job.specs, record, this.config, job.codeKept, this.config.screen ? await driverOf(this.config.engine) : undefined, await ratioFor(this.config, worktree.path), files), schema: files ? IMPLEMENT_FILES_SCHEMA : IMPLEMENT_SCHEMA, valid: isImplementation,
        ...(editor ? { editor: editor.server } : {}),
        access: 'write', attempt: record.totalAttempts + 1, commands: needsScreen ? [...commands, `${screenCommand} *`] : commands,
        after: () => { moved = worktree.restorePosition(head) || moved; },
        interrupted: () => worktree.discard(),
      });
      return { data, made: { provider: choice.provider, model: choice.model, session: session ?? '' } };
    };
    const { data, made } = await work().then(async (done) => { await this.readScenes(job, editor, 'after'); return done; }).finally(async () => { await screen?.stop(); await editor?.stop(); });

    const { editable, tests, heavy, protected: locked } = this.config.paths;
    const forbidden = worktree.changedFiles().filter((file) => !matchesAny(file, editable) || matchesAny(file, [...locked, ...tests]))
      .filter((file) => !(record.mayFixTests && matchesAny(file, tests) && !matchesAny(file, locked) && !record.testFiles.includes(file) && worktree.hadFile(file)));
    const mine = this.covered(record.locks);
    const loose = this.scenes(worktree.changedFiles()).filter((file) => !forbidden.includes(file) && !matchesAny(file, mine));
    worktree.restore([...forbidden, ...loose]);
    const asked = data.questions.length === 0 ? unique((data.files ?? []).map((file) => file.trim().replaceAll('\\', '/').replace(/^\.\//, '')).filter(Boolean)) : [];
    const refused = asked.filter((file) => pathProblem(file) || !matchesAny(file, editable) || matchesAny(file, [...locked, ...tests]) || this.scenes([file]).length === 0);
    const wants = refused.length > 0 || record.asked >= MAX_FILE_REQUESTS ? [] : asked.filter((file) => !matchesAny(file, mine));
    if (data.questions.length === 0 && wants.length === 0) { // 질문하거나 파일을 더 달라고 한 것은 시도로 세지 않는다.
      record.attempts += 1;
      record.totalAttempts += 1;
    }
    record.places = data.places;
    record.decisions.push(...data.decisions);
    if (made) record.implementer = made;

    (await driverOf(this.config.engine)).settle?.(worktree.path);
    record.changed = [...new Set([...worktree.taskFiles(), ...worktree.changedFiles()])];
    const risky = worktree.changedFiles().filter((file) => matchesAny(file, heavy));
    if (risky.length > 0 && !isHeavy(task, record)) return this.raise(job, risky);
    worktree.saveProgress(`${task.id} 시도 ${record.totalAttempts}`);
    job.codeKept = this.codeFiles(worktree, record).length > 0;
    if (data.questions.length > 0) return this.answer(job, 'implement', data.questions, made?.session || undefined);
    if (wants.length > 0) {
      record.asked += 1;
      record.wants = wants;
      this.store.save(record);
      this.tools.log(`${task.id} 에디터 파일이 더 필요함: ${wants.join(', ')}`);
      return 'next'; // 다음 단계를 시작하기 전에 잠그거나, 다른 작업이 쓰고 있으면 멈춘다.
    }

    const scenes = this.scenes(record.changed);
    const conditions = conditionIds(screenConditions(task));
    const needed = scenes.length > 0 && this.config.screen && conditions.length === 0 ? [EDITED] : conditions;
    // 에디터에서 저장하기 전에 찍은 화면은 바꾼 것을 확인한 것이 아니다.
    const saved = Math.max(0, ...scenes.map((file) => statSync(join(worktree.path, file), { throwIfNoEntry: false })?.mtimeMs ?? 0));
    const shot = data.screens.filter(({ condition, file }) => needed.includes(condition) && file.endsWith('.png') && existsSync(join(shots, basename(file))));
    const seen = shot.filter(({ file }) => statSync(join(shots, basename(file))).mtimeMs >= saved);
    for (const { condition, file } of seen) this.keepShot(task, condition, join(shots, basename(file)));
    const unseen = needed.filter((id) => !seen.some(({ condition }) => condition === id));
    const early = unseen.filter((id) => shot.some(({ condition }) => condition === id));
    const problems = [
      ...(forbidden.length > 0 ? [`고칠 수 없는 파일을 바꿔서 되돌림: ${forbidden.join(', ')}`] : []),
      ...(loose.length > 0 ? [`잠그지 않은 에디터 파일을 바꿔서 되돌림: ${loose.join(', ')}. 바꿔야 하면 \`files\`에 적어 먼저 잠근다`] : []),
      ...(refused.length > 0 ? [`\`files\`에 적을 수 없는 경로: ${refused.join(', ')}. ${this.editorOnly.join(', ')} 가운데 고쳐도 되는 폴더에 있는 것만 적는다`] : []),
      ...(asked.length > 0 && refused.length === 0 ? [record.asked >= MAX_FILE_REQUESTS ? `에디터 파일을 ${MAX_FILE_REQUESTS}번 넘게 더 달라고 함` : `이미 잠겨 있는 파일을 다시 달라고 하고 끝냄: ${asked.join(', ')}`] : []),
      ...(moved ? ['Git 커밋이나 브랜치를 바꿔서 되돌림'] : []),
      ...(job.codeKept || this.alreadyDone(task, record) ? [] : ['바뀐 코드가 없음']),
      ...(needed === conditions && unseen.length > 0 ? [`화면을 띄워 확인하지 않은 조건: ${unseen.join(', ')}`] : []),
      ...(needed !== conditions && unseen.length > 0 ? [`에디터 파일을 바꾸고 게임 화면을 확인하지 않음: ${scenes.join(', ')}. 화면을 찍어 보고 \`screens\`에 \`${EDITED}\`으로 적는다`] : []),
      ...(early.length > 0 ? [`에디터에서 저장하기 전에 찍은 화면: ${early.join(', ')}. 저장한 뒤에 다시 찍는다`] : []),
    ];
    this.result(job, 'implement', problems.length === 0, problems.join(' / '));
    if (problems.length > 0) return { step: 'implement', detail: problems.join('\n') };
    record.phase = 'verify';
    this.store.save(record);
    return 'next';
  }

  /**
   * 사람이 값까지 정한 작업은 적힌 대로 바꾼다. 검사와 합치기는 다른 작업과 같다.
   * 지금 코드와 맞지 않거나 검사에서 떨어지면 다음 시도부터 AI가 맡는다.
   */
  private async applyFixed({ task, record, worktree, codeKept }: Job, canShoot: boolean): Promise<Implementation | undefined> {
    if (task.fixed.length === 0 || record.totalAttempts > 0 || codeKept) return undefined;
    const texts = new Map<string, string>();
    const places: CodePlace[] = [];
    for (const { file, from, to } of task.fixed) {
      const path = join(worktree.path, file);
      const text = texts.get(file) ?? (existsSync(path) ? readFileSync(path, 'utf8') : '');
      const at = text.indexOf(from);
      if (at < 0 || text.indexOf(from, at + 1) >= 0) return undefined;
      texts.set(file, text.slice(0, at) + to + text.slice(at + from.length));
      places.push({ condition: 'C1', file, line: text.slice(0, at).split('\n').length });
    }
    this.state(task, 'running', 'implement');
    for (const [file, text] of texts) writeFileSync(join(worktree.path, file), text);
    const screens: Implementation['screens'] = [];
    for (const line of screenConditions(task).split('\n').filter(Boolean)) {
      const condition = conditionIds(line)[0];
      if (!condition || !canShoot) continue;
      const actions = [...line.matchAll(/`(\w+:[^`]+)`/g)].map(([, action]) => action);
      try { screens.push({ condition, file: (await capture(worktree.path, condition, actions.length > 0 ? actions : ['wait:500'])).file, seen: '정해진 값으로 바꾼 뒤의 화면' }); } catch (error) { this.tools.log(`${task.id} ${oneLine((error as Error).message, 200)}`); }
    }
    return { places, screens, decisions: [], questions: [] };
  }

  /** 조건이 모두 테스트로 확인되고 새 동작도 이미 되던 것뿐이면 고칠 코드가 없다. */
  private alreadyDone({ conditions }: Task, { alreadyMet }: TaskRecord): boolean {
    return alreadyMet.length > 0 && !conditionsWith(conditions, ['코드', '화면'])
      && conditionIds(conditionsWith(conditions, ['테스트'])).every((id) => alreadyMet.includes(id));
  }

  /** 이전 시도의 코드 때문에 뜨지 않으면, 이유를 넘겨 구현 AI가 고치게 한다. 화면을 못 찍은 시도는 실패로 끝나고 다음 시도에서 다시 띄운다. */
  private async openScreen(job: Job): Promise<{ stop: () => Promise<void> } | undefined> {
    try {
      return await startScreen(this.config, job.worktree.path, this.logFile(job, '화면-서버', job.record.totalAttempts + 1));
    } catch (error) {
      const { message } = error as Error;
      if (!job.codeKept) throw new StopLoop(message);
      this.tools.log(`${job.task.id} ${oneLine(message, 200)}`);
      job.record.failure = `${job.record.failure}\n${message}\n이번에는 화면을 찍을 수 없다. 서버가 다시 뜨게 고치면 다음 시도에서 확인한다.`.trim();
      return undefined;
    }
  }

  // ---- 에디터 ----

  private sceneFolder(task: Task): string {
    return join(this.root, '.workflow/scenes', task.id);
  }

  /** 잠근 파일이 있을 때만 켠다. 켤 수 없으면 작업 탓이 아니므로 루프를 멈춘다. */
  private async openEditor(job: Job): Promise<OpenedEditor | undefined> {
    if (!this.editor) return undefined;
    const { task, record, worktree } = job;
    this.tools.log(`${task.id} 에디터 켜는 중 (${record.locks.join(', ')})`);
    try {
      const opened = await this.editor.open(worktree.path, this.logFile(job, '에디터', record.totalAttempts + 1), (text) => this.tools.log(`${task.id} ${text}`));
      await this.readScenes(job, opened, 'before');
      return opened;
    } catch (error) {
      throw new StopLoop(`에디터를 켤 수 없음. ${(error as Error).message}`);
    }
  }

  /** 글자로 볼 수 없는 파일은 바꾸기 전과 뒤의 내용을 글로 남긴다. 리뷰하는 AI는 이것으로 본다. */
  private async readScenes({ task, record, worktree }: Job, editor: OpenedEditor | undefined, when: 'before' | 'after'): Promise<void> {
    if (!editor?.read) return;
    const file = join(this.sceneFolder(task), `${when}.json`);
    const known: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> : {};
    // 처음 잠갔을 때의 모습이 바꾸기 전이다. 다음 시도에서 다시 읽으면 이미 바뀐 뒤다.
    const files = when === 'before' ? record.locks.filter((one) => known[one] === undefined) : this.scenes(unique([...worktree.taskFiles(), ...worktree.changedFiles()])).filter((one) => matchesAny(one, this.covered(record.locks)));
    const there = files.filter((one) => existsSync(join(worktree.path, one)));
    const texts = there.length > 0 ? await editor.read(there) : {};
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...known, ...Object.fromEntries(files.map((one) => [one, texts[one] ?? ''])) }, null, 1));
  }

  /** 리뷰에 넣을 변경. 에디터 파일은 글로 옮긴 것이 있으면 그것을 견주고, 너무 길면 자른다. */
  private changeOf({ task, worktree }: Job): string {
    const files = worktree.taskFiles();
    const scenes = this.scenes(files);
    if (scenes.length === 0) return worktree.taskDiff();
    const code = files.filter((file) => !scenes.includes(file));
    const read = (when: string): Record<string, string> => { const file = join(this.sceneFolder(task), `${when}.json`); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, string> : {}; };
    const [before, after] = [read('before'), read('after')];
    const parts = scenes.map((file) => {
      const told = after[file] ?? before[file];
      const text = told === undefined ? worktree.taskDiff([file]) : `에디터가 읽은 내용으로 견줌: ${file}\n${this.compare(task, before[file] ?? '', after[file] ?? '')}`;
      const lines = text.split('\n');
      return lines.length > MOST_SCENE_LINES ? `${lines.slice(0, MOST_SCENE_LINES).join('\n')}\n(길어서 ${lines.length - MOST_SCENE_LINES}줄 줄임)` : text;
    });
    return [...(code.length > 0 ? [worktree.taskDiff(code)] : []), ...parts].join('\n');
  }

  private compare(task: Task, before: string, after: string): string {
    const [one, other] = ['before', 'after'].map((name) => join(this.sceneFolder(task), `${name}.txt`));
    writeFileSync(one, `${before}\n`);
    writeFileSync(other, `${after}\n`);
    const { stdout } = spawnSync('git', ['diff', '--no-index', '-U10', '--', one, other], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return stdout.split('\n').slice(4).join('\n') || '달라진 내용 없음';
  }

  /** 사람이 볼 수 있게 확인한 화면을 프로젝트 폴더에 남긴다. */
  private keepShot(task: Task, condition: string, file: string): void {
    const folder = join(this.root, SHOTS_FOLDER, task.id);
    mkdirSync(folder, { recursive: true });
    copyFileSync(file, join(folder, `${condition}-${basename(file)}`));
    const actions = file.replace(/\.png$/, '.json');
    if (existsSync(actions)) copyFileSync(actions, join(folder, `${condition}-${basename(actions)}`));
  }

  /** 위험한 경로를 건드렸으면 코드를 패치로 남기고, 무거움으로 올려 계획 승인부터 다시 한다. */
  private raise(job: Job, risky: string[]): Outcome {
    const { task, record, worktree } = job;
    const reason = `${GRADE_NAMES[task.grade]} 작업이 위험한 경로를 건드림: ${risky.join(', ')}`;
    this.result(job, 'implement', false, reason);
    this.tools.log(`${task.id} 무거움으로 올림. ${reason}`);
    worktree.savePatch(join(this.root, '.workflow/risky', `${task.id}.patch`));
    record.raised = reason;
    record.approved = false;
    record.attempts = 0;
    record.history.push(`${record.totalAttempts}번째 시도 [implement] ${reason}`);
    restart(task, record);
    this.store.save(record);
    this.emit({ type: 'task', feature: task.feature, task: task.id, title: task.title, grade: 'heavy', reason, ...extraOf(task) });
    this.state(task, 'ready', undefined, reason);
    this.cleanUp(task);
    return 'stop'; // 다음에 이 작업을 다시 고르면 계획부터 시작한다.
  }

  // ---- 자동 검사와 리뷰 ----

  private async verify(job: Job): Promise<Outcome> {
    const light = job.task.grade === 'light' && !isHeavy(job.task, job.record);
    const failure = await this.check(job) ?? (light ? undefined : await this.review(job));
    if (failure) return failure;
    job.record.verified = job.worktree.head();
    job.record.phase = 'merge';
    job.record.finished = Date.now();
    this.store.save(job.record);
    return 'next';
  }

  private async check(job: Job): Promise<Failure | undefined> {
    const { task, record, worktree } = job;
    this.state(task, 'running', 'checks');
    for (const { name, run, timeoutMinutes } of this.config.commands.checks) {
      this.tools.log(`${task.id} 검사: ${name}`);
      const result = await execShell(run, { cwd: worktree.path, timeoutMs: timeoutMinutes * 60_000 });
      worktree.discard(); // 검사가 만든 파일이 커밋에 섞이지 않게 한다.
      const text = outputText(result);
      const file = this.logFile(job, `검사-${name.replace(/[^\p{L}\p{N}]+/gu, '_')}`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `$ ${run}\n종료 코드 ${result.code}\n${text}\n`);
      if (result.code !== 0) {
        this.result(job, 'checks', false, name);
        return { step: 'checks', detail: `${name} 실패 (${run})\n${tail(text, 60)}` };
      }
    }
    this.result(job, 'checks', true);
    record.failure = '';
    return undefined;
  }

  private async review(job: Job): Promise<Failure | undefined> {
    const { task, record, worktree } = job;
    this.tools.log(`${task.id} 리뷰`);
    const change = { files: worktree.taskFiles(), diff: this.changeOf(job) };
    const { data, choice, session } = await this.ask(job, 'review', 'review', {
      prompt: reviewPrompt(task, job.specs, record, change, (file) => worktree.fileAt(file), this.config.criteria?.review), schema: REVIEW_SCHEMA,
      valid: (value) => isReview(value, reviewConditions(task)), access: 'isolated', attempt: record.totalAttempts,
    });
    if (session && session === record.implementer?.session) throw new StopLoop(`리뷰가 구현과 같은 세션에서 돌았음: ${session}`);
    const sameModel = record.implementer?.provider === choice.provider && record.implementer.model === choice.model;
    if (sameModel) this.tools.log(`${task.id} 구현과 같은 모델이 새 세션에서 리뷰함`);
    const failures = reviewFailures(data);
    this.result(job, 'review', failures.length === 0, failures.join(' / '));
    return failures.length > 0 ? { step: 'review', detail: failures.map((line) => `- ${line}`).join('\n') } : undefined;
  }

  // ---- 합치기 ----

  /** 줄의 맨 앞 작업을 합친다. 떨어지면 그 작업만 구현으로 돌아가 빈 슬롯을 기다린다. */
  private async merge(task: Task): Promise<void> {
    const record = this.store.load(task.id);
    const specs = this.followDocument(task, record);
    const job = await this.open(task, record, specs);
    if (!isFinished(record)) { // 문서가 바뀌었거나 워크트리가 없어져 처음부터 다시 한다.
      this.state(task, 'ready', undefined, '처음부터 다시 함');
      return;
    }
    const failure = await this.combine(job);
    if (!failure) return;
    record.mergeFailures += 1;
    record.attempts = 0; // 구현은 이미 통과했으므로, 합치기에서 떨어진 것은 구현 시도로 세지 않는다.
    this.fail(job, failure);
    if (record.mergeFailures >= MAX_MERGE_FAILURES) {
      await this.giveUp(job, `합치기를 ${MAX_MERGE_FAILURES}번`, failure.detail, failure.saved);
      return;
    }
    this.state(task, 'ready', undefined, '합치지 못해 다시 구현');
  }

  private async combine(job: Job): Promise<Failure | undefined> {
    const { task, record, worktree } = job;
    for (;;) {
      this.state(task, 'running', 'merge');
      const made = worktree.combine(record.verified!, this.commitMessage(task, record), task.id);
      if ('problem' in made) {
        this.result(job, 'merge', false, made.problem);
        if (!made.conflicts) {
          worktree.saveProgress(`${task.id} 합치기 실패`);
          return { step: 'merge', detail: made.problem };
        }
        return this.startOver(job, made.conflicts, made.problem);
      }
      if (made.moved) {
        this.tools.log(`${task.id} 메인이 바뀌어 최신 메인 위에서 다시 검사`);
        const failure = await this.check(job);
        if (failure) return { step: 'merge', detail: `최신 메인 위에서 ${failure.detail}` };
      }
      if (this.git.mainHead() !== made.base) { // 검사하는 동안 메인이 또 바뀌었다.
        this.followDocument(task, record);
        if (isFinished(record)) continue;
        this.state(task, 'ready', undefined, '명세가 바뀌어 재시작');
        return undefined;
      }
      const problem = this.git.advanceMain(made.commit, made.base);
      if (problem) {
        const reason = `메인에 합칠 수 없음. 고치는 중인 파일과 겹치면 커밋한 뒤 다시 실행한다: ${oneLine(problem, 300)}`;
        this.held.set(task.id, reason);
        this.state(task, 'human', 'merge', reason);
        this.tools.log(`${task.id} ${reason}`);
        await this.tools.notify({ kind: 'needs-human', title: `${label(task.id, task.category)} ${task.title}`, body: reason });
        return undefined;
      }
      this.merged.push(task.id);
      this.result(job, 'merge', true);
      this.tools.log(`${task.id} 병합`);
      this.close(task, record);
      await this.tools.notify({ kind: 'merged', title: `${label(task.id, task.category)} ${task.title} 병합됨`, body: `시도 ${record.totalAttempts}번` });
      return undefined;
    }
  }

  /** 최신 메인과 부딪힌 코드는 패치로 남기고 버린다. 검사를 통과한 테스트는 다시 쓰지 않고 옮긴다. 테스트끼리 충돌했을 때만 새로 쓴다. */
  private startOver(job: Job, conflicts: string[], detail: string): Failure {
    const { task, record, worktree } = job;
    const head = worktree.head();
    worktree.savePatch(join(this.root, '.workflow/failed', `${task.id}.patch`));
    worktree.resetToMain();
    job.codeKept = false;
    if (conflicts.some((file) => record.testFiles.includes(file))) {
      const { begun } = record;
      restart(task, record);
      Object.assign(record, { prepared: true, begun });
      return { step: 'merge', detail, back: record.phase, saved: true };
    }
    worktree.takeFiles(head, record.testFiles);
    worktree.saveProgress(`${task.id} 테스트`);
    return { step: 'merge', detail, saved: true };
  }

  /** AI가 혼자 정한 작은 결정은 커밋 메시지에 남긴다. */
  private commitMessage(task: Task, { decisions }: TaskRecord): string {
    const lines = [...new Set(decisions)].map((decision) => `- ${oneLine(decision, 300)}`);
    return `${task.id} ${task.title}${lines.length > 0 ? `\n\nAI가 정한 것\n${lines.join('\n')}` : ''}`;
  }

  /** 합쳐진 작업의 뒷정리. 폴더를 지우지 못해도 이미 합쳐졌으므로 계속한다. */
  private close(task: Task, record: TaskRecord): void {
    this.state(task, 'done');
    record.status = 'done';
    this.store.save(record);
    this.cleanUp(task);
  }

  private cleanUp(task: Task): void {
    try {
      this.git.removeWorktree(join(this.worktrees, task.id), branchOf(task.id));
    } catch (error) {
      this.tools.log(`${task.id} 워크트리를 지우지 못함. 다른 프로그램이 쓰고 있을 수 있음: ${oneLine(String(error), 200)}`);
    }
  }

  // ---- 질문에 답하기 ----

  /** 질문한 AI가 아닌 새 세션이 답하고, 하던 단계를 이어서 한다. 사람이 정할 것이거나 확신이 없으면 넘긴다. */
  private async answer(job: Job, step: Step, asked: NewQuestion[], asker: string | undefined): Promise<Outcome> {
    const { task, record, worktree } = job;
    if (record.aiAnswers >= MAX_AI_ANSWERS) return this.blockForQuestions(job, asked.map((question) => ({ ...question, handed: `AI가 이미 ${MAX_AI_ANSWERS}번 답함` })));
    this.store.save(record);
    this.tools.log(`${task.id} 질문을 다른 AI에게 물음: ${oneLine(asked.map(({ content }) => content).join(' / '), 150)}`);
    const reply = await this.ask(job, 'answer', 'answer', {
      prompt: answerPrompt(task, job.specs, record, step, asked), schema: ANSWER_SCHEMA, valid: (value) => isAnswers(value, asked.length),
      access: 'read', attempt: record.questions.length + 1, after: () => worktree.discard(),
    }).catch((error: unknown) => {
      if (error instanceof AiFailure) return undefined;
      throw error;
    });
    if (!reply) return this.blockForQuestions(job, asked.map((question) => ({ ...question, handed: '답하는 AI의 실행 오류' })));
    const { data, session } = reply;
    if (session && session === asker) throw new StopLoop(`질문한 세션이 스스로 답했음: ${session}`);
    const noTests = step === 'implement' && !conditionsWith(task.conditions, ['테스트']);
    const questions = asked.map((question, index): Question => {
      const { kind, answer, reason, fixTests, plain, plainChoice, options = [], recommended = 0 } = data.answers[index];
      const handed = HANDED[kind] ?? (!answer.trim() ? HANDED.unsure : undefined);
      if (handed) return { ...question, ...(fixTests ? { fixTests } : {}), handed: `${handed}${reason.trim() ? `. ${reason.trim()}` : ''}`, ...(plain?.trim() ? { plain: plain.trim() } : {}), ...(plainChoice?.trim() ? { plainChoice: plainChoice.trim() } : {}), ...(options.length > 1 ? { options, recommended: options[recommended] ? recommended : 0 } : {}) };
      this.answeredByAi += 1;
      this.emit({ type: 'answer', feature: task.feature, task: task.id, step, question: question.content, answer, reason });
      return { ...question, answer, by: 'ai' };
    });
    if (questions.some(({ handed }) => handed)) return this.blockForQuestions(job, questions);
    record.questions.push(...questions);
    record.aiAnswers += 1;
    // 테스트 단계가 없는 작업은 단계를 늘리지 않고, 구현하면서 기존 테스트의 기대값만 고치게 한다.
    if (step === 'implement' && data.answers.some(({ fixTests }) => fixTests) && noTests) record.mayFixTests = true;
    else if (step === 'implement' && data.answers.some(({ fixTests }) => fixTests)) this.park(job, questions.filter((_, index) => data.answers[index].fixTests));
    this.store.save(record);
    return 'next';
  }

  /** 기존 테스트를 고쳐야 하면 하던 코드를 보관하기로 적고 테스트 단계로 돌아간다. */
  private park({ record, worktree }: Job, questions: Question[]): void {
    Object.assign(record, {
      parked: { commit: worktree.head(), files: this.codeFiles(worktree, record) }, phase: 'write-tests', testAttempts: 0,
      testFailure: `구현하다가 기존 테스트를 고쳐야 하는 것이 드러났다.\n${questions.map(({ content, answer }) => `- ${content}\n  - ${answer}`).join('\n')}`,
    });
  }

  /** 새 테스트는 코드가 없는 상태에서 돌려 봐야 한다. 치우다가 꺼졌어도 다시 하면 된다. */
  private clearParked(job: Job): void {
    const { task, record, worktree } = job;
    if (!record.parked || (worktree.taskFiles().length > 0 && this.codeFiles(worktree, record).length === 0)) return;
    worktree.resetToFork();
    worktree.takeFiles(record.parked.commit, record.testFiles);
    worktree.saveProgress(`${task.id} 테스트`);
    job.codeKept = false;
  }

  /** 보관한 코드를 되돌려 놓는다. */
  private bringBack({ task, record, worktree }: Job): void {
    worktree.takeFiles(record.parked!.commit, record.parked!.files);
    worktree.saveProgress(`${task.id} 하던 코드`);
    record.parked = undefined;
  }

  // ---- 사람에게 넘기기 ----

  private giveUp(job: Job, what: string, failure: string, saved = false): Promise<Outcome> {
    const content = `${what} 모두 실패. 마지막 이유: ${oneLine(failure, 500)}`;
    job.record.questions.push({ content, recommendation: `기록과 버린 코드(.workflow/failed/${job.task.id}.patch)를 보고 다음 시도에서 다르게 할 것을 정한다` });
    return this.block(job, content, saved ? undefined : 'failed');
  }

  private blockForQuestions(job: Job, questions: Question[]): Promise<Outcome> {
    job.record.questions.push(...questions);
    return this.block(job, questions.filter(({ answer }) => !answer).map(({ content, plain }) => plain ?? content).join('\n'), 'questions');
  }

  /**
   * 이 작업만 멈춘다. 코드는 패치로 남기고 버린다. folder가 없으면 이미 남긴 것이다.
   * 에디터 파일을 잠근 작업이 질문한 것이면 버리지 않고 잠금도 그대로 둔다. 에디터에서 한 일은 다시 하기 어렵고, 답을 받으면 바로 이어서 한다.
   */
  private async block(job: Job, reason: string, folder: string | undefined, waiting: 'answer' | 'plan' = 'answer'): Promise<Outcome> {
    const { task, record, worktree } = job;
    const keep = folder === 'questions' && record.locks.length > 0;
    if (record.parked && !keep) this.bringBack(job); // 버린 코드의 패치에 함께 남긴다.
    if (folder) worktree.savePatch(join(this.root, '.workflow', folder, `${task.id}.patch`));
    record.status = 'blocked';
    record.waiting = waiting;
    if (!keep) {
      restart(task, record);
      Object.assign(record, { locks: [], wants: [], asked: 0, changed: [] });
    }
    this.store.save(record);
    this.state(task, 'human', waiting === 'plan' ? 'plan' : undefined, oneLine(reason, 300));
    this.tools.log(`${task.id} ${waiting === 'plan' ? '승인' : '답변'} 대기: ${oneLine(reason, 200)}${keep ? `. 잠근 파일은 그대로 둠: ${record.locks.join(', ')}` : ''}`);
    if (!keep) this.cleanUp(task);
    await this.tools.notify({ kind: 'needs-human', title: `${label(task.id, task.category)} ${task.title}`, body: oneLine(reason, 1000) });
    return 'stop';
  }

  // ---- AI 호출 ----

  /** 한도에 걸린 모델은 이번 실행에서 빼고 다음 모델로 넘긴다. 그 밖의 오류는 한 번만 다시 시도하고 AiFailure를 낸다. */
  private async ask<T>(job: Job, role: Role, step: Step, call: {
    prompt: string; schema: object; valid: (data: unknown) => data is T; access: AiRequest['access']; attempt: number; commands?: string[]; editor?: AiRequest['editor'];
    /** 부를 때마다 바로 뒤에 할 일 */
    after?: () => void;
    /** 쓸 수 있는 응답 없이 끝났을 때 할 일 */
    interrupted?: () => void;
  }): Promise<{ data: T; choice: ModelChoice; session?: string }> {
    const { task } = job;
    const { attempt } = call;
    const primary = this.config.roles[role];
    const choices: ModelChoice[] = [primary, ...primary.fallback];
    for (let errors = 0; ;) {
      const choice = choices.find((item) => !this.exhausted.has(modelKey(item)));
      if (!choice) {
        this.state(task, 'ready', undefined, '사용 한도');
        const times = choices.map((item) => this.exhausted.get(modelKey(item)));
        throw new LimitStop(`${step} 단계에서 쓸 수 있는 모델이 모두 사용 한도에 걸림. 한도가 풀린 뒤 다시 실행하면 이어서 한다`, times.every((time) => time !== undefined) ? Math.min(...times) : undefined);
      }
      this.state(task, 'running', step);
      const startedAt = Date.now();
      const answer: AiResult = await this.tools.callAi({
        choice, role, access: call.access, prompt: call.prompt, schema: call.schema, cwd: job.worktree.path,
        commands: call.commands ?? [], logFile: this.logFile(job, step, attempt), ...(call.editor ? { editor: call.editor } : {}),
      });
      call.after?.();
      if (answer.denied) this.tools.log(`${task.id} 권한이 없어 거부된 도구 호출 ${answer.denied}번. 자세한 내용은 .workflow/logs/에 있음`);
      const usable = answer.result === 'ok' && call.valid(answer.data);
      this.emit({
        type: 'ai', feature: task.feature, task: task.id, step, role, attempt, provider: choice.provider, model: choice.model,
        ...(choice.effort ? { effort: choice.effort } : {}), ...(answer.session ? { session: answer.session } : {}),
        durationMs: Date.now() - startedAt, result: answer.result === 'ok' && !usable ? 'error' : answer.result,
        ...(answer.tokens ? { tokens: answer.tokens } : {}),
      });
      if (answer.result === 'ok' && call.valid(answer.data)) {
        this.failing.clear();
        return { data: answer.data, choice, ...(answer.session ? { session: answer.session } : {}) };
      }

      call.interrupted?.();
      const message = answer.result === 'ok' ? '응답이 정해진 형식이 아님' : oneLine(answer.message, 300);
      if (answer.result === 'limit') {
        this.exhausted.set(modelKey(choice), answer.resetsAt);
        this.tools.log(`${modelKey(choice)} 사용 한도. 이번 실행에서 쓰지 않음`);
        continue;
      }
      errors += 1;
      if (answer.result === 'auth') {
        this.state(task, 'ready', undefined, '중단');
        throw new StopLoop(`${choice.provider} 로그인이 필요함. ${message}`);
      }
      if (errors >= 2) {
        this.failing.add(task.id);
        throw new AiFailure(`${step} 단계에서 ${modelKey(choice)} 실행 오류가 두 번 남. ${message}`);
      }
      this.tools.log(`${modelKey(choice)} 실행 오류. 한 번 다시 시도함: ${message}`);
    }
  }

  // ---- 기록 ----

  private logFile({ task, record }: Job, name: string, attempt = record.totalAttempts): string {
    return join(this.root, '.workflow/logs', `${task.id}-${attempt}-${name}.log`);
  }

  private state(task: Task, state: State, step?: Step, reason?: string): void {
    this.emit({ type: 'state', feature: task.feature, task: task.id, state, ...(step ? { step } : {}), ...(reason ? { reason } : {}) });
  }

  private result({ task, record }: Job, step: Step, ok: boolean, reason?: string, attempt = record.totalAttempts): void {
    this.emit({ type: 'result', feature: task.feature, task: task.id, step, attempt, ok, ...(reason ? { reason } : {}) });
  }
}

export async function runLoop(root: string, config: Config, tools: LoopTools): Promise<LoopSummary> {
  const lock = acquireLock(root);
  if ('owner' in lock) throw new StartError(`루프가 이미 실행 중임 (프로세스 ${lock.owner}). 아니라면 .workflow/loop.lock을 지운다`);
  try {
    return await new Loop(root, config, tools).run();
  } finally {
    lock.release();
  }
}

const extraOf = ({ cause, category }: Task): { cause?: FixCause; category?: string } => ({ ...(cause ? { cause } : {}), ...(category ? { category } : {}) });

const AS_RECOMMENDED = /^(?:모두 )?추천대로(?: 해| 한다)?[.!]?$/;

function resume(root: string, record: TaskRecord, reason: string): void {
  const { waiting: _, ...rest } = record;
  new Store(root).save({ ...rest, status: 'ready', attempts: 0, mergeFailures: 0, aiAnswers: 0, asked: 0, failure: '' });
  const id = record.id;
  const feature = id.split('-')[0];
  eventWriter(root, `answer-${new Date().toISOString()}`)({ type: 'state', feature, task: id, state: 'ready', reason });
}

/** 멈춘 작업의 답을 적고 다시 시작할 수 있게 한다. 답이 여러 개면 열린 질문의 순서대로 적는다. 계획을 기다리는 작업이면 의견을 반영해 계획을 다시 세운다. 루프가 도는 동안에도 쓸 수 있다. */
export function answerTask(root: string, id: string, answer: string | string[]): void {
  const record = new Store(root).load(id);
  if (record.status !== 'blocked') throw new StartError(`${id}는 답을 기다리는 작업이 아님`);
  const open = record.questions.filter((question) => !question.answer);
  if (Array.isArray(answer) && (record.waiting === 'plan' || answer.length !== open.length)) throw new StartError(`${id}의 열린 질문은 ${open.length}개인데 답은 ${answer.length}개임`);
  if (record.waiting === 'plan') record.feedback.push(String(answer));
  else {
    for (const [index, question] of open.entries()) {
      const own = Array.isArray(answer) ? answer[index] : answer;
      // '추천대로'만 넘기면 새 세션은 무엇이 추천이었는지 모른다.
      question.answer = AS_RECOMMENDED.test(own.trim()) && !question.aiError ? `추천대로 한다: ${question.recommendation}` : own;
      if (question.fixTests) record.mayFixTests = true;
    }
  }
  resume(root, record, '사람이 답함');
}

export function approvePlan(root: string, id: string): void {
  const record = new Store(root).load(id);
  if (record.status !== 'blocked' || record.waiting !== 'plan') throw new StartError(`${id}는 계획 승인을 기다리는 작업이 아님`);
  resume(root, { ...record, approved: true }, '사람이 계획을 승인함');
}
