// 루프와 스킬이 남기는 기록. .workflow/events.jsonl에 한 줄에 하나씩 쌓고, 보고서는 이 파일만 읽어 만든다.
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Provider, Role } from './config.ts';

export type Grade = 'light' | 'normal' | 'heavy';

/** 앞의 세 단계는 대화하는 스킬이, 나머지는 루프가 남긴다. */
export type Step =
  | 'design' | 'spec' | 'split'
  /** 워크트리를 만들고 준비 명령을 돌림 */
  | 'prepare'
  | 'plan' | 'write-tests' | 'check-tests' | 'implement' | 'checks' | 'review' | 'merge'
  /** 루프 도중의 질문에 다른 AI가 답함 */
  | 'answer';

/** 준비 대기, 실행, 사람 대기, 합치기 대기, 완료 */
export type State = 'ready' | 'running' | 'human' | 'merge-wait' | 'done';

/** 모호한 명세, 구현 실수, 테스트가 못 잡음, 처음에 생각하지 못함, 실제 환경 문제 */
export type FixCause = 'unclear-spec' | 'mistake' | 'missed-by-tests' | 'not-considered' | 'environment';

interface Target {
  feature: string;
  /** 기획과 명세처럼 작업으로 나누기 전이면 비운다. */
  task?: string;
}

export type EventData =
  /** 루프가 돌기 시작하고 끝난 시각. 슬롯 사용률을 계산할 때 쓴다. */
  | { type: 'run'; action: 'start'; slots: number }
  | { type: 'run'; action: 'end'; reason: string }
  /** 작업이 생기거나 등급이 바뀜. 같은 작업이면 나중 줄이 맞다. */
  | Target & { type: 'task'; task: string; title: string; grade: Grade; reason: string; cause?: FixCause; category?: string }
  /** 상태가 바뀜. 다음 상태가 나올 때까지 이 상태였던 것으로 센다. */
  | Target & { type: 'state'; state: State; step?: Step; reason?: string }
  /** 단계 하나가 끝난 결과 */
  | Target & { type: 'result'; step: Step; attempt: number; ok: boolean; reason?: string }
  /** 다른 AI가 사람 대신 답한 질문 */
  | Target & { type: 'answer'; step: Step; question: string; answer: string; reason: string }
  /** 합쳐진 작업을 사람이 되돌림 */
  | Target & { type: 'revert'; task: string; reason: string }
  /** AI를 한 번 부른 기록 */
  | Target & {
    type: 'ai'; step: Step; role: Role | 'talk'; attempt: number; provider: Provider; model: string; effort?: string; session?: string;
    durationMs: number; result: 'ok' | 'limit' | 'auth' | 'error';
    /** input은 캐시에서 읽은 것까지 더한 값이고, cached는 그중 캐시에서 읽은 양이다. 모르면 비운다. */
    tokens?: { input: number; cached: number; output: number };
  };

/** at은 UTC 시각, run은 루프 실행이나 대화 하나의 이름 */
export type WorkflowEvent = EventData & { v: 1; at: string; run: string };

export const eventsFile = (root: string): string => join(root, '.workflow', 'events.jsonl');

/** 쓰는 도중에 꺼졌으면 마지막 줄이 끊겨 있다. 새 기록이 거기에 이어 붙지 않게 확인한다. */
function endsMidLine(file: string): boolean {
  if (!existsSync(file)) return false;
  const handle = openSync(file, 'r');
  try {
    const { size } = fstatSync(handle);
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    readSync(handle, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    closeSync(handle);
  }
}

/** 기록을 남기는 함수를 만든다. */
export function eventWriter(root: string, run: string, now: () => Date = () => new Date()): (data: EventData) => void {
  const file = eventsFile(root);
  mkdirSync(dirname(file), { recursive: true });
  return (data) => {
    const event: WorkflowEvent = { v: 1, at: now().toISOString(), run, ...data };
    appendFileSync(file, `${endsMidLine(file) ? '\n' : ''}${JSON.stringify(event)}\n`);
  };
}

const TYPES = new Set<string>(['run', 'task', 'state', 'result', 'answer', 'revert', 'ai'] satisfies EventData['type'][]);

function parseEvent(line: string): WorkflowEvent | undefined {
  try {
    const event = JSON.parse(line) as Partial<WorkflowEvent> | null;
    const valid = event?.v === 1 && TYPES.has(event.type ?? '') && typeof event.run === 'string' && !Number.isNaN(Date.parse(event.at ?? ''));
    return valid ? event as WorkflowEvent : undefined;
  } catch {
    return undefined;
  }
}

/** 읽을 수 없는 줄은 건너뛰고 줄 번호를 함께 돌려준다. */
export function readEventsFile(file: string): { events: WorkflowEvent[]; broken: number[] } {
  const events: WorkflowEvent[] = [];
  const broken: number[] = [];
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const event = parseEvent(line);
    if (event) events.push(event);
    else broken.push(index + 1);
  });
  return { events, broken };
}

export const readEvents = (root: string): ReturnType<typeof readEventsFile> => readEventsFile(eventsFile(root));
