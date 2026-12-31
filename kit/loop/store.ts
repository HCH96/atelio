// 작업의 진행 상태. 작업마다 .workflow/tasks/에 파일 하나로 두고, 작업 문서는 건드리지 않는다.
// 합쳐졌는지는 여기가 아니라 메인 브랜치의 커밋으로 판단한다. 이 폴더가 지워져도 끝난 작업을 다시 하지 않는다.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Grade } from './events.ts';

/** 사람이 고를 수 있는 답 하나 */
export interface Option {
  label: string;
  /** 고르면 무엇이 어떻게 되는지 */
  result: string;
}

export interface Question {
  content: string;
  recommendation: string;
  answer?: string;
  /** 사람 대신 답한 AI. 비었으면 사람의 답이다. */
  by?: 'ai';
  /** AI가 답하지 않고 사람에게 넘긴 이유 */
  handed?: string;
  /** 사람에게 넘길 때 코드를 모르는 말로 다시 쓴 질문과 추천 */
  plain?: string;
  plainChoice?: string;
  /** 사람에게 넘길 때 고를 수 있게 적은 답. recommended는 추천하는 것의 순서 */
  options?: Option[];
  recommended?: number;
  /** 답대로 하려면 기존 테스트의 기대값을 고쳐야 함 */
  fixTests?: boolean;
  /** 작업이 아니라 AI 실행이 실패해서 멈춘 것 */
  aiError?: boolean;
}

/** 바뀌지 않은 코드 중 완료 조건의 근거가 되는 위치 */
export interface CodePlace {
  condition: string;
  file: string;
  line: number;
}

/** 사람이 승인하는 구현 계획 */
export interface Plan {
  direction: string[];
  risks: string[];
  source: string;
  failure: string;
  alternatives: string;
  weakest: string;
}

export type Phase = 'plan' | 'write-tests' | 'check-tests' | 'implement' | 'verify' | 'merge';

export interface TaskRecord {
  id: string;
  /** ready: 시작하거나 이어서 할 수 있음, blocked: 사람의 답을 기다림 */
  status: 'ready' | 'blocked' | 'done';
  /** 끊기면 이 단계부터 다시 한다. */
  phase: Phase;
  /** 무엇을 기다리는지. plan이면 계획 승인이다. */
  waiting?: 'answer' | 'plan';
  /** 시작할 때의 작업 문서. 문서가 바뀌면 처음부터 다시 한다. */
  source?: string;
  /** 위험한 경로를 건드려 무거움으로 올린 이유 */
  raised?: string;
  plan?: Plan;
  approved: boolean;
  /** 계획을 다시 세울 때 반영할 사람의 의견 */
  feedback: string[];
  /** 먼저 쓴 테스트 파일 */
  testFiles: string[];
  /** 테스트를 쓴 세션. 검사가 다른 세션인지 확인한다. */
  testWriter?: string;
  testAttempts: number;
  testFailure: string;
  /** 구현 전에 테스트를 돌린 결과 */
  testRun: string;
  /** 기존 테스트의 기대값을 구현하면서 고쳐도 된다고 답이 났음 */
  mayFixTests?: boolean;
  /** 구현 전에 이미 통과해 [유지]처럼 다루는 조건 */
  alreadyMet: string[];
  /** 테스트를 다시 쓰는 동안 보관한, 하던 코드 */
  parked?: { commit: string; files: string[] };
  /** 마지막으로 사람이 답한 뒤 AI가 대신 답한 횟수 */
  aiAnswers: number;
  /** 마지막으로 사람이 답한 뒤의 시도 횟수 */
  attempts: number;
  totalAttempts: number;
  /** 마지막으로 사람이 답한 뒤 합치기에서 떨어진 횟수. 구현 시도와 따로 센다. */
  mergeFailures: number;
  /** 지금까지 실패한 이유. 한 줄에 하나 */
  history: string[];
  /** 바로 전 시도의 실패 내용. 다음 구현에 넘긴다. */
  failure: string;
  questions: Question[];
  places: CodePlace[];
  decisions: string[];
  /** 구현한 AI와 세션. 리뷰가 다른 세션인지 확인하고 같은 모델이면 표시한다. */
  implementer?: { provider: string; model: string; session: string };
  /** 이 작업이 실제로 바꾼 파일. 작업 문서의 목록과 함께 다른 작업이 쓰지 못하게 잠근다. */
  changed: string[];
  /** 리뷰까지 통과해 합치기 줄에 선 시각 */
  finished?: number;
  /** 리뷰까지 통과한 커밋 */
  verified?: string;
  /** 잠가 둔 에디터 파일(씬, 프리팹, 블루프린트). 합쳐지거나 버려질 때까지 다른 작업이 바꾸지 못한다. */
  locks: string[];
  /** 일하다가 더 필요해진 에디터 파일. 차례가 오면 잠근다. */
  wants: string[];
  /** 하던 코드에 최신 메인을 가져와야 하는지. 나중에 잠근 파일은 그사이 바뀌었을 수 있다. */
  behind?: boolean;
  /** 에디터 파일을 더 달라고 한 횟수 */
  asked: number;
  /** 워크트리를 만든 시각. 서로 기다리면 늦게 시작한 쪽이 양보한다. */
  begun?: number;
  /** 워크트리에서 준비 명령까지 끝났는지. 그때부터 합쳐지거나 버려질 때까지 파일을 잠근다. */
  prepared: boolean;
  /** 기록에 남긴 등급. 문서에서 바뀌면 다시 남긴다. */
  grade?: Grade;
}

const emptyRecord = (id: string): TaskRecord => ({
  id, status: 'ready', phase: 'implement', attempts: 0, totalAttempts: 0, mergeFailures: 0, history: [], failure: '', questions: [], places: [], decisions: [], changed: [], locks: [], wants: [], asked: 0, prepared: false,
  approved: false, feedback: [], testFiles: [], testAttempts: 0, testFailure: '', testRun: '', alreadyMet: [], aiAnswers: 0,
});

export class Store {
  private readonly folder: string;

  constructor(root: string) {
    this.folder = join(root, '.workflow', 'tasks');
  }

  load(id: string): TaskRecord {
    const file = join(this.folder, `${id}.json`);
    return existsSync(file) ? { ...emptyRecord(id), ...JSON.parse(readFileSync(file, 'utf8')) as TaskRecord } : emptyRecord(id);
  }

  /** 쓰는 도중에 꺼져도 이전 내용이 남게 새 파일을 만든 뒤 바꿔 끼운다. */
  save(record: TaskRecord): void {
    mkdirSync(this.folder, { recursive: true });
    const file = join(this.folder, `${record.id}.json`);
    writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }
}

/** 상태 파일이 바뀌었는지 비교할 값. 다른 창에서 답하거나 승인한 것을 알아챌 때 쓴다. */
export function storeStamp(root: string): string {
  const folder = join(root, '.workflow', 'tasks');
  if (!existsSync(folder)) return '';
  return readdirSync(folder).filter((name) => name.endsWith('.json'))
    .map((name) => `${name} ${statSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs}`).join('\n');
}

/** 이 파일이 있으면 도는 루프가 하던 단계까지만 하고 멈춘다. */
export const STOP_FILE = '.workflow/stop';

/** 루프를 동시에 두 개 돌리지 않게 막는다. 이미 돌고 있으면 그 프로세스 번호를 돌려준다. */
export function acquireLock(root: string): { release: () => void } | { owner: number } {
  const file = join(root, '.workflow', 'loop.lock');
  mkdirSync(join(root, '.workflow'), { recursive: true });
  for (;;) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return { release: () => rmSync(file, { force: true }) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const owner = Number(readFileSync(file, 'utf8'));
    if (owner && isAlive(owner)) return { owner };
    rmSync(file, { force: true });
  }
}

/** 지금 돌고 있는 루프의 프로세스 번호 */
export function runningLoop(root: string): number | undefined {
  const file = join(root, '.workflow', 'loop.lock');
  const owner = existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0;
  return owner && isAlive(owner) ? owner : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // 신호를 보내지 않고 살아 있는지만 확인한다.
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
