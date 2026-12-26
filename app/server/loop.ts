// 키트의 루프를 켜고 끈다. 루프는 따로 떼어 켜므로 이 프로그램을 닫아도 계속 돈다.
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESUME_FILE } from '../../kit/loop/limit.ts';
import { runningLoop, STOP_FILE } from '../../kit/loop/store.ts';
import { KIT, Problem, ROOT } from './files.ts';
import type { Game } from './games.ts';

export function kit(game: Game, ...args: string[]): Promise<{ code: number; text: string }> {
  return new Promise((done) => {
    const toast = join(ROOT, 'Atelio/Atelio.exe');
    const child = spawn(process.execPath, [join(KIT, 'loop/run.ts'), ...args], { cwd: game.root, windowsHide: true, env: { ...process.env, ...(existsSync(toast) ? { ATELIO_TOAST: toast } : {}) } });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { output += chunk; });
    child.on('error', (error) => done({ code: -1, text: error.message }));
    child.on('close', (code) => done({ code: code ?? -1, text: output.trim() }));
  });
}

const starting = new Map<string, Promise<void>>();

/** 켜져 있으면 그대로 둔다. 새 작업은 도는 루프가 몇 초 안에 집어 간다. */
export function startLoop(game: Game): Promise<void> {
  if (runningLoop(game.root)) return Promise.resolve();
  const known = starting.get(game.id);
  if (known) return known;
  const work = kit(game, 'start', '--background').then(({ code, text }) => {
    // 할 일이 금방 끝나 이미 꺼졌으면 문제가 아니다.
    if (code !== 0 && !/이미 실행 중/.test(text) && !/합침: |대기: |답변 대기: /.test(text)) throw new Problem(`루프를 켜지 못함: ${text.split('\n').slice(0, 6).join('\n')}`);
  }).finally(() => starting.delete(game.id));
  starting.set(game.id, work);
  return work;
}

export const isStarting = (game: Game): boolean => starting.has(game.id);

/** 승인이나 답이 막 끝나가는 루프와 엇갈리면 아무도 집어 가지 않는다. 잠시 지켜보다가 꺼지면 다시 켠다. */
export async function ensureLoop(game: Game, hasWork: () => boolean): Promise<void> {
  await startLoop(game);
  setTimeout(() => {
    if (!runningLoop(game.root) && hasWork()) startLoop(game).catch(() => {});
  }, 8000).unref();
}

const quitting = new Set<string>();
export const isQuittingAny = (game: Game): number => [...quitting].filter((key) => key.startsWith(`${game.id}/`)).length;
export const isQuitting = (game: Game, id: string): boolean => quitting.has(`${game.id}/${id}`);

/** 만드는 중인 작업 하나를 그만둔다. 루프를 하던 단계까지만 하고 멈추게 한 뒤 지우고, 다른 작업은 이어서 한다. */
export function quitRunning(game: Game, id: string, drop: () => void): void {
  const key = `${game.id}/${id}`;
  if (quitting.has(key)) return;
  quitting.add(key);
  if (runningLoop(game.root)) stopLoop(game);
  const wait = (): void => {
    if (runningLoop(game.root)) return void setTimeout(wait, 500).unref();
    try { drop(); } catch (error) { console.error(`${id}를 그만두지 못함: ${(error as Error).message}`); }
    quitting.delete(key);
    startLoop(game).catch(() => {});
  };
  wait();
}

export function stopLoop(game: Game): void {
  if (!runningLoop(game.root)) throw new Problem('실행 중인 루프 없음');
  writeFileSync(join(game.root, STOP_FILE), '');
}
export const resumeNow = (game: Game): void => writeFileSync(join(game.root, RESUME_FILE), '');
