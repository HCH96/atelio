// 사용 한도가 풀릴 때까지 기다린다. 기다리는 동안에도 루프의 잠금은 가지고 있어 두 번 켜지지 않는다.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { STOP_FILE } from './store.ts';

/** 기다리는 이유와 시각. 다른 창에서도 언제 이어서 하는지 볼 수 있다. */
export const LIMIT_FILE = '.workflow/limit.json';
/** 이 파일이 생기면 시각이 되기 전에 바로 다시 해 본다. */
export const RESUME_FILE = '.workflow/resume';

export interface LimitWait {
  reason: string;
  since: number;
  /** 다시 해 볼 시각 */
  until: number;
  /** 풀리는 시각을 CLI가 알려 줬는지. 아니면 짐작한 간격마다 다시 해 본다. */
  known: boolean;
}

const POLL_MS = 1000;
/** 풀리는 시각을 모를 때 다시 해 보는 간격 */
const RETRY_MS = 15 * 60_000;
/** 알려 준 시각에 딱 맞추면 아직 안 풀렸을 수 있다. */
const MARGIN_MS = 20_000;

export function readLimit(root: string): LimitWait | undefined {
  try {
    return JSON.parse(readFileSync(join(root, LIMIT_FILE), 'utf8')) as LimitWait;
  } catch {
    return undefined;
  }
}

/** 컴퓨터가 잠들었다 깨도 맞게, 남은 시간이 아니라 시각을 본다. 사람이 stop하면 false */
export async function waitForLimit(root: string, reason: string, resetsAt: number | undefined, { pollMs = POLL_MS, retryMs = RETRY_MS, marginMs = MARGIN_MS } = {}): Promise<boolean> {
  const since = Date.now();
  const known = resetsAt !== undefined && resetsAt > since;
  const until = known ? resetsAt + marginMs : since + retryMs;
  const file = join(root, LIMIT_FILE);
  mkdirSync(dirname(file), { recursive: true });
  rmSync(join(root, RESUME_FILE), { force: true });
  writeFileSync(`${file}.tmp`, JSON.stringify({ reason, since, until, known } satisfies LimitWait));
  renameSync(`${file}.tmp`, file);
  try {
    while (Date.now() < until) {
      if (existsSync(join(root, STOP_FILE))) return false;
      if (existsSync(join(root, RESUME_FILE))) return true;
      await new Promise((done) => { setTimeout(done, pollMs); });
    }
    return !existsSync(join(root, STOP_FILE));
  } finally {
    rmSync(file, { force: true });
    rmSync(join(root, RESUME_FILE), { force: true });
  }
}
