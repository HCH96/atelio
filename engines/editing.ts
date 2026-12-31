// 구현 AI에게 맡길 에디터를 켜고 끈다. AI는 에디터에 바로 붙지 않고 desk.ts의 창구를 거친다.
// 같은 폴더에서 빌드나 화면 찍기가 돌면 에디터를 먼저 꺼야 한다. 그래서 켜 둔 에디터를 게임 폴더의 파일에 적어 둔다.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { EditorDriver } from './common.ts';
import { rest, STORE } from './native.ts';

const FILE = '.workflow/editor.json';
export const EDITOR_LOG = '.workflow/logs/editor.log';
/** 이 컴퓨터에서 함께 켜 둘 수 있는 에디터 수. 하나가 메모리를 2~4GB 쓴다. */
const SEATS = 2;

export interface Live { engine: string; pid: number; port: number; seat: string }
export interface Tool { name: string; description?: string; inputSchema: object }
export interface Told { content: { type: string; text?: string }[]; isError?: boolean }

/** 엔진마다 채우는 것. engines/<엔진>/editor.ts의 desk */
export interface Desk {
  /** 켠 뒤 말을 걸 수 있을 때까지 기다린다. 프로세스를 알게 되면 바로 note를 부른다. */
  start: (folder: string, note: (pid: number, port: number) => void) => Promise<void>;
  /** 끈다. 저장하지 않은 것이 있으면 버려도 될 때만 끄고, 아니면 그 이름을 던진다. */
  end: (folder: string, live: Live, discard: boolean) => Promise<void>;
  /** AI에게 보여 줄 도구 */
  tools: (folder: string, live: Live) => Promise<Tool[]>;
  call: (folder: string, live: Live, name: string, args: Record<string, unknown>) => Promise<Told>;
  /** 끈 뒤에 게임 폴더에 남은 것을 치운다. 에디터가 갑자기 꺼졌을 때도 부른다. */
  tidy?: (folder: string) => void;
}
export const deskOf = async (engine: string): Promise<Desk> => ((await import(`./${engine}/editor.ts`)) as { desk: Desk }).desk;

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const read = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return undefined; } };
/** 이 폴더에 켜 둔 에디터. 꺼졌으면 undefined */
export const liveIn = (folder: string): Live | undefined => { const live = read<Live>(join(folder, FILE)); return live && alive(live.pid) ? live : undefined; };

/** 자리가 날 때까지 기다린다. 자리의 주인은 에디터이고, 켜기 전에는 켜는 프로그램이다. */
async function takeSeat(folder: string, say: (text: string) => void): Promise<string> {
  const room = join(STORE, 'editors');
  mkdirSync(room, { recursive: true });
  for (let waited = 0; ; waited += 1) {
    for (let index = 0; index < SEATS; index += 1) {
      const seat = join(room, `seat-${index}.json`);
      const owner = read<{ pid: number }>(seat);
      if (owner && !alive(owner.pid)) rmSync(seat, { force: true });
      try { writeFileSync(seat, JSON.stringify({ pid: process.pid, folder }), { flag: 'wx' }); return seat; } catch { /* 다른 에디터가 쓰고 있다. */ }
    }
    if (waited === 0) say(`에디터 ${SEATS}개가 켜져 있어 하나가 꺼지기를 기다림`);
    await rest(1000);
  }
}

/** 켜져 있으면 그것을 돌려주고, 아니면 켠다. */
export async function wake(engine: string, folder: string, say: (text: string) => void = () => {}): Promise<Live> {
  const now = liveIn(folder);
  if (now) return now;
  const desk = await deskOf(engine);
  await shut(folder); // 갑자기 꺼졌으면 남은 것부터 치운다.
  const seat = await takeSeat(folder, say);
  let live: Live = { engine, pid: 0, port: 0, seat };
  mkdirSync(join(folder, dirname(FILE)), { recursive: true });
  try {
    await desk.start(folder, (pid, port) => {
      live = { engine, pid, port, seat };
      writeFileSync(seat, JSON.stringify({ pid, folder }));
      writeFileSync(join(folder, FILE), JSON.stringify(live));
    });
    return live;
  } catch (error) {
    if (live.pid) await shut(folder); else { desk.tidy?.(folder); rmSync(seat, { force: true }); }
    throw error;
  }
}

/** 켜 둔 에디터가 있으면 끈다. discard가 아니면 저장하지 않은 것이 있을 때 끄지 않고 이유를 던진다. */
export async function shut(folder: string, discard = true): Promise<void> {
  const live = read<Live>(join(folder, FILE));
  if (!live) return;
  const desk = await deskOf(live.engine);
  if (alive(live.pid)) await desk.end(folder, live, discard);
  desk.tidy?.(folder);
  rmSync(join(folder, FILE), { force: true });
  rmSync(live.seat, { force: true });
}

/** 끄라고 했는데도 남아 있으면 이 프로세스만 끝낸다. 번호를 다른 프로그램이 이어받았을 수 있어 이름도 본다. */
export async function endProcess(pid: number, name: RegExp, seconds: number): Promise<void> {
  for (let waited = 0; waited < seconds * 5; waited += 1) { if (!alive(pid)) return; await rest(200); }
  const { stdout } = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  if (name.test(stdout ?? '')) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  for (let waited = 0; waited < 50 && alive(pid); waited += 1) await rest(200);
}

/** 엔진의 editor.ts가 이것으로 EditorDriver를 채운다. */
export const lend = (engine: string): Pick<EditorDriver, 'open' | 'sweep'> => ({
  sweep: (folder) => shut(folder),
  open: async (folder, _, say) => {
    // 고치던 코드가 컴파일되지 않으면 켜지지 않는다. 그것은 구현 AI가 고칠 일이므로, 창구가 도구를 쓸 때 다시 켜고 이유를 알려 준다.
    await wake(engine, folder, say).catch((error: Error) => { if (error instanceof CannotEdit) throw error; say(`에디터가 켜지지 않음. 도구를 쓸 때 다시 켬: ${error.message.split('\n')[0]}`); });
    return { server: { command: process.execPath, args: [join(import.meta.dirname, 'desk.ts'), engine, folder] }, stop: () => shut(folder, false).catch((error: Error) => { say(`저장하지 않은 것은 버림: ${error.message.split('\n')[0]}`); return shut(folder); }) };
  },
});
/** 구현 AI가 고칠 수 없는 이유. 프로그램이나 라이선스가 없다. */
export class CannotEdit extends Error {}
