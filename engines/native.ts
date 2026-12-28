// 창이 따로 뜨는 엔진(유니티, 언리얼)이 함께 쓰는 것. 게임 안의 다리와 이 컴퓨터 안의 주소로 말을 주고받는다.
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SHOTS_FOLDER, type Opened, type Shot } from './common.ts';
import type { Size } from './ratio.ts';

export interface State { ready: boolean; frozen: boolean; marks: number; focused: boolean; w: number; h: number; map: string; errors: string[] }

/** 주소에 열쇠가 함께 들어 있다. 다른 프로그램이나 웹 페이지가 게임을 조종하지 못하게 한다. */
export async function call(url: string, path: string, query: Record<string, string | number> = {}, ms = 10_000): Promise<Response> {
  const to = new URL(url);
  to.pathname = `/${path}`;
  for (const [name, value] of Object.entries(query)) to.searchParams.set(name, String(value));
  const answer = await fetch(to, { signal: AbortSignal.timeout(ms) });
  if (!answer.ok) throw new Error(`게임이 대답하지 않음 (${path} ${answer.status})`);
  return answer;
}
export const ask = async <T = State>(url: string, path: string, query: Record<string, string | number> = {}, ms?: number): Promise<T> => (await call(url, path, query, ms)).json() as Promise<T>;

export const rest = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

export interface Launch { exe: string; args: (port: number, key: string) => string[]; cwd: string; log: string; port: number; minutes: number; /** 기다리는 동안 부른다. 엔진의 기록을 읽어 지금 하는 일을 알려 줄 수 있다. */ waiting?: (seconds: number) => void; why: () => string }

/** 게임을 켜고 다리가 대답할 때까지 기다린다. 끌 때는 여기서 켠 것만 끈다. */
export async function launch({ exe, args, cwd, log, port, minutes, waiting, why }: Launch): Promise<Opened & { child: ChildProcess }> {
  const key = randomBytes(12).toString('hex');
  mkdirSync(dirname(log), { recursive: true });
  const out = createWriteStream(log);
  const child = spawn(exe, args(port, key), { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
  child.stdout!.pipe(out, { end: false });
  child.stderr!.pipe(out, { end: false });
  let closed = false;
  const ended = new Promise<void>((done) => { child.on('close', () => { closed = true; out.end(); done(); }).on('error', (error) => { closed = true; out.end(error.message); done(); }); });
  const url = `http://127.0.0.1:${port}/?key=${key}`;
  const stop = async (): Promise<void> => {
    if (closed) return;
    await call(url, 'quit', {}, 2000).catch(() => {});
    await Promise.race([ended, rest(8000)]);
    if (!closed) { child.kill(); await Promise.race([ended, rest(5000)]); }
  };
  const began = Date.now();
  while (!closed && Date.now() - began < minutes * 60_000) {
    const state = await ask(url, 'state', {}, 3000).catch(() => undefined);
    if (state?.ready) return { url, stop, child };
    waiting?.(Math.round((Date.now() - began) / 1000));
    await rest(300);
  }
  const early = closed;
  await stop();
  throw new Error(early ? `게임이 실행 중 종료됨. \n${why()}` : `게임이 ${minutes}분 안에 실행되지 않음. \n${why()}`);
}

export const ACTIONS = '[press:키] [hold:키=>밀리초] [down:키] [up:키] [point:x,y] [run:콘솔 명령] [wait:밀리초] [shot:이름]';
export const GUIDE = [
  '찍을 때마다 지금 코드로 빌드하고 게임을 처음부터 켠 뒤, 조작을 적은 순서대로 하고 마지막에 찍는다. 창은 보이지 않는다.',
  '게임은 켜지자마자 멈춰 있고, `wait`와 `hold`에 적은 시간만큼만 흐른다. 같은 조작이면 늘 같은 순간이 찍힌다. 켠 직후에는 아무것도 흐르지 않았으므로 `wait:500`부터 시작한다.',
  '`hold`는 누르고 있다가 뗀다. 두 키를 함께 누르려면 `down:D` `press:SpaceBar` `wait:300` `up:D`처럼 쓴다. 누른 채로 찍으려면 `up`을 적지 않는다. `point:640,360`은 그 자리를 왼쪽 단추로 누른다.',
  '한 번 켜는 데 20초에서 1분 걸린다. 움직임의 꼭대기처럼 순간을 찾아야 하면 여러 번 켜지 말고 `down:SpaceBar` `wait:100` `shot:a` `wait:100` `shot:b` `wait:100` `shot:c`처럼 한 번에 여러 장 찍는다. 도중에 찍은 것은 `<화면 이름>-a.png`가 된다.',
  '고치기 전 화면은 찍지 않는다. 합친 뒤에 루프가 같은 조작으로 앞뒤를 다시 찍는다. 빌드가 안 되면 오류가 그대로 나온다.',
];

/** 켜지자마자 멈춰 둔 게임을 조작하고 찍는다. 게임은 step에 적은 만큼만 흐른다. */
export async function shoot(url: string, folder: string, name: string, actions: string[], steady: boolean, size: Size): Promise<Shot> {
  const problems: string[] = [];
  const also: string[] = [];
  const press = (key: string, down: number): Promise<unknown> => ask(url, 'key', { name: key, down });
  const flow = (ms: number): Promise<unknown> => ask(url, 'step', { ms }, 120_000);
  const save = async (as: string): Promise<string> => {
    mkdirSync(join(folder, SHOTS_FOLDER), { recursive: true });
    writeFileSync(join(folder, SHOTS_FOLDER, `${as}.png`), Buffer.from(await (await call(url, 'shot')).arrayBuffer()));
    return `${as}.png`;
  };
  for (const action of actions) {
    const [, kind, value] = /^(\w+):([\s\S]+)$/.exec(action) ?? [];
    try {
      if (kind === 'press') { await press(value, 1); await flow(50); await press(value, 0); }
      else if (kind === 'hold') {
        const [, key, time] = /^(.+?)=>(\d+)$/.exec(value) ?? [];
        if (!key) throw new Error(`조작 형식이 틀림: ${action}`);
        await press(key, 1); await flow(Math.min(Number(time), 10_000)); await press(key, 0);
      } else if (kind === 'down') await press(value, 1);
      else if (kind === 'up') await press(value, 0);
      else if (kind === 'point') {
        const [x, y] = value.split(',').map(Number);
        if (![x, y].every(Number.isFinite)) throw new Error(`조작 형식이 틀림: ${action}`);
        for (const part of ['move', 'down', 'up']) { await ask(url, 'point', { x: x / size.w, y: y / size.h, kind: part }); await flow(40); }
      } else if (kind === 'run') await ask(url, 'exec', { line: value });
      else if (kind === 'wait') await flow(Math.min(Number(value) || 0, 30_000));
      else if (kind === 'shot') {
        if (!/^[\p{L}\p{N}_-]+$/u.test(value)) throw new Error('화면 이름은 글자, 숫자, -, _만 쓴다');
        also.push(await save(`${name}-${value}`));
      } else throw new Error(`모르는 조작: ${action}`);
    } catch (error) {
      if (!steady) throw error;
      problems.push(`${action}: ${(error as Error).message}`);
    }
  }
  const file = await save(name);
  const { errors, map } = await ask(url, 'state');
  return { file, errors: [...problems, ...errors], text: `(글자는 읽지 못한다. 그림을 열어 본다) 지금 맵: ${map}${also.length > 0 ? `\n도중에 찍은 것: ${also.map((one) => `${SHOTS_FOLDER}/${one}`).join(', ')}` : ''}` };
}

export const lastLines = (file: string, pick: RegExp, most = 8): string => (existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => pick.test(line)).slice(-most).join('\n') : '');

// ---- 빌드할 때 ----

/** 엔진마다 만들어 둔 것과 잠금을 두는 곳. 게임 폴더도 엔진 폴더도 아니다. */
export const STORE = join(import.meta.dirname, '../.atelio');

/** 컴파일러는 윈도우의 한글(cp949)로, 언리얼은 UTF-8로 말한다. */
function readable(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

export interface Ran { ok: boolean; text: string }
export function run(exe: string, args: string[], { cwd, onLine }: { cwd: string; onLine?: (line: string) => void }): Promise<Ran> {
  return new Promise((done) => {
    // .bat은 cmd가 불러야 한다. 빈칸이 있는 경로는 따옴표로 묶는다.
    const bat = exe.endsWith('.bat');
    const child = bat ? spawn([exe, ...args].map((part) => `"${part}"`).join(' '), { cwd, shell: true, windowsHide: true }) : spawn(exe, args, { cwd, windowsHide: true });
    let text = '';
    const reader = (): ((chunk: Buffer) => void) => {
      let left = Buffer.alloc(0);
      return (chunk) => {
        left = Buffer.concat([left, chunk]);
        const end = left.lastIndexOf(10) + 1;
        const lines = readable(left.subarray(0, end));
        left = left.subarray(end);
        text += lines;
        for (const line of lines.split(/\r?\n/)) if (line.trim()) onLine?.(line.trim());
      };
    };
    child.stdout.on('data', reader());
    child.stderr.on('data', reader());
    child.on('error', (error) => done({ ok: false, text: error.message }));
    child.on('close', (code) => done({ ok: code === 0, text }));
  });
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** 빌드는 한 번에 하나만 돈다. 앱과 루프가 겹치면 차례를 기다린다. */
export async function alone<T>(name: string, work: () => Promise<T>, say?: (text: string) => void): Promise<T> {
  const lock = join(STORE, name, 'build.lock');
  mkdirSync(join(lock, '..'), { recursive: true });
  for (let waited = 0; ; waited += 1) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch { /* 다른 빌드가 돌고 있다. */ }
    let owner = NaN;
    try { owner = Number(readFileSync(lock, 'utf8')); } catch { continue; }
    if (owner > 0 && owner !== process.pid && !alive(owner)) { rmSync(lock, { force: true }); continue; }
    if (waited % 2 === 0 && waited > 0) say?.(`빌드 중 ${waited / 2}초`); // 처음 살펴보기나 루프가 같은 게임을 먼저 빌드하고 있을 때가 많다.
    await rest(500);
  }
  try { return await work(); } finally { rmSync(lock, { force: true }); }
}
