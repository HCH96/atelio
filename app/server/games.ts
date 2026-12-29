// 게임을 켠다. 만들고 찾는 일은 projects.ts가 한다.
import { spawnSync } from 'node:child_process';
import { rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, type Config } from '../../kit/loop/config.ts';
import { execShell, outputText, tail } from '../../kit/loop/exec.ts';
import { mergeCommit } from '../../kit/loop/revert.ts';
import { DEFAULT, loadEngines } from '../../engines/index.ts';
import { EngineProblem, type Engine, type Opened } from '../../engines/common.ts';
import { sizeOf, USUAL, type Ratio } from '../../engines/ratio.ts';
import { protoUrl as protoPage } from '../../engines/web/serve.ts';
import { HOME, Problem, readJson, writeJson } from './files.ts';
import type { Game } from './projects.ts';
import { protoFolder } from './shelf.ts';

export { findGame, listGames, type Game } from './projects.ts';

const configs = new Map<string, { at: number; config: Config }>();
/** 설정은 파일이 바뀌었을 때만 다시 읽는다. */
export function configOf({ root }: Game): Config {
  const at = statSync(join(root, 'workflow.config.json')).mtimeMs;
  const known = configs.get(root);
  if (known?.at === at) return known.config;
  const config = loadConfig(root);
  configs.set(root, { at, config });
  return config;
}

const engines = await loadEngines();
export const engineIdOf = (game: Game): string => configOf(game).engine ?? DEFAULT;
export const engineOf = (game: Game): Engine => engines.get(engineIdOf(game))!;

const ratios = new Map<string, { at: number; ratio: Ratio | undefined }>();
/** 게임 화면의 비율과 어떻게 정해졌는지. set 설정에 적음, found 게임의 설정에서 찾음, none 못 찾아 16:9 */
export function ratioOf(game: Game): { ratio: Ratio; from: 'set' | 'found' | 'none' } {
  const { ratio } = configOf(game);
  if (ratio) return { ratio, from: 'set' };
  let known = ratios.get(game.root);
  if (!known || Date.now() - known.at > 30_000) ratios.set(game.root, known = { at: Date.now(), ratio: engineOf(game).ratioOf(game.root) });
  return known.ratio ? { ratio: known.ratio, from: 'found' } : { ratio: USUAL, from: 'none' };
}

// ---- 켜기 ----

/** 저장값(localStorage)은 주소마다 따로라, 게임마다 늘 같은 포트를 쓴다. */
function portOf(key: string, other = false): number {
  const file = join(HOME, 'ports.json');
  const ports = readJson<Record<string, number>>(file) ?? {};
  if (!ports[key] || other) {
    const base = Number(process.env.ATELIO_PORT ?? 4700);
    ports[key] = Math.max(base, ...Object.values(ports)) + 1;
    writeJson(file, ports);
  }
  return ports[key];
}

const playing = new Map<string, Promise<Opened>>();
/** 켜는 데 오래 걸리는 엔진이 지금 하는 일 */
const opening = new Map<string, string>();
export const openingOf = (game: Game): string | undefined => opening.get(game.id);

async function openGame(game: Game, root = game.root, name = game.id, tries = 0): Promise<Opened> {
  try {
    return await engineOf(game).open({ game, root, config: configOf(game), size: sizeOf(ratioOf(game).ratio), port: portOf(name, tries > 2), log: join(game.root, '.workflow/logs/play.log'), now: root === game.root, say: (text) => opening.set(game.id, text) });
  } catch (error) {
    // 다른 프로그램이 그 번호를 잡고 있다. 잠깐이면 기다리고, 계속이면 다음 번호로 옮긴다.
    if ((error as NodeJS.ErrnoException).code === 'EACCES' && tries < 20) { await new Promise((done) => { setTimeout(done, 500); }); return await openGame(game, root, name, tries + 1); }
    throw error instanceof EngineProblem ? new Problem(error.message) : error;
  } finally {
    opening.delete(game.id);
  }
}

/** 창이 따로 뜨는 게임에 하는 부탁. 지금 게임과 고치기 전 게임을 주소로 가린다. */
export async function askGame(game: Game, url: string, name: string, query: Record<string, string | number>): Promise<unknown> {
  for (const opened of [playing.get(game.id), past.get(game.id)?.opened]) {
    const one = await opened?.catch(() => undefined);
    if (one?.url === url && one.ask) return one.ask(name, query).catch(() => { throw new Problem('게임이 종료됨. ‘재시작’으로 다시 실행'); });
  }
  throw new Problem('게임이 종료됨. ‘재시작’으로 다시 실행');
}

/** 켜는 중이거나, 켜 둔 게임이 옛 코드라 곧 새로 켤 것 같은지. 빌드가 있는 엔진은 이때 다른 빌드를 시작하면 사람이 기다린다. */
const running = new Map<string, Opened>();
export const isWanted = (game: Game): boolean => opening.has(game.id) || running.get(game.id)?.stale?.() === true;

/** 켜 둔 게임이 옛 코드가 되면 새 코드를 미리 빌드해 둔다. 안 되면 켤 때 까닭이 나오므로 여기서는 말하지 않는다. */
const ahead = new Map<string, number>();
export function buildAhead(game: Game, stamp: string): void {
  const build = engineOf(game).ahead;
  const known = aheadOf.get(game.id);
  aheadOf.set(game.id, stamp);
  if (!build || known === undefined || known === stamp || opening.has(game.id) || running.get(game.id)?.stale?.() !== true || ahead.has(game.id)) return;
  ahead.set(game.id, Date.now());
  build(game.root).catch(() => {}).finally(() => ahead.delete(game.id));
}
const aheadOf = new Map<string, string>();

/** again은 처음부터 다시. 창이 따로 뜨는 게임은 코드가 바뀌었을 때만 새로 빌드해 켠다. */
export async function play(game: Game, again = false): Promise<string> {
  let opened = playing.get(game.id);
  if (opened) {
    const { url, stop, ask, stale } = await opened;
    if (again && ask && !stale?.() && await ask('restart', {}).then(() => true, () => false)) return url;
    const alive = !(again && ask) && await fetch(url, { signal: AbortSignal.timeout(3000) }).then(({ status }) => status !== 502, () => false);
    if (alive) return url;
    playing.delete(game.id);
    await stop().catch(() => {});
  }
  opened = openGame(game);
  playing.set(game.id, opened);
  opened.catch(() => playing.delete(game.id));
  running.set(game.id, await opened);
  return (await opened).url;
}

// ---- 고치기 전 게임 ----

/** 따로 꺼낸 게임의 준비 명령(라이브러리 설치 등). 폴더마다 한 번만 */
const readied = new Map<string, Promise<void>>();
export function setUp(game: Game, folder: string): Promise<void> {
  const { setup } = configOf(game).commands;
  if (!setup) return Promise.resolve();
  if (!readied.has(folder)) {
    const work = execShell(setup.run, { cwd: folder, timeoutMs: setup.timeoutMinutes * 60_000 }).then((result) => { if (result.code !== 0) throw new Problem(`게임 준비 실패.  ${tail(outputText(result), 5)}`); });
    readied.set(folder, work);
    work.catch(() => readied.delete(folder));
  }
  return readied.get(folder)!;
}

const past = new Map<string, { task: string; opened: Promise<Opened> }>();
const git = (root: string, ...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
const pastFolder = ({ root }: Game): string => join(root, '.workflow/past');
function clearPast(game: Game): void {
  git(game.root, 'worktree', 'remove', '--force', pastFolder(game));
  rmSync(pastFolder(game), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  git(game.root, 'worktree', 'prune');
}

/** 이 작업이 합쳐지기 바로 전의 게임을 따로 켠다. 주소가 달라 지금 게임의 저장값은 건드리지 않는다. */
export async function playPast(game: Game, task: string): Promise<string> {
  const known = past.get(game.id);
  if (known?.task === task) return (await known.opened).url;
  await stopPast(game);
  const config = configOf(game);
  const commit = mergeCommit(game.root, config.mainBranch, task);
  if (!commit) throw new Problem('아직 합치지 않은 작업');
  const opened = (async () => {
    clearPast(game);
    const added = git(game.root, 'worktree', 'add', '-q', '--detach', pastFolder(game), `${commit}^`);
    if (added.status !== 0) throw new Problem(`수정 전 버전을 불러오지 못함.  ${added.stderr}`);
    readied.delete(pastFolder(game));
    await setUp(game, pastFolder(game));
    return openGame(game, pastFolder(game), `${game.id}/past`);
  })();
  past.set(game.id, { task, opened });
  opened.catch(() => { if (past.get(game.id)?.opened === opened) past.delete(game.id); });
  return (await opened).url;
}
export async function stopPast(game: Game): Promise<void> {
  const known = past.get(game.id);
  if (!known) return;
  past.delete(game.id);
  await known.opened.then(({ stop }) => stop()).catch(() => {});
  clearPast(game);
}

/** 프로토타입은 어느 엔진의 게임이든 HTML 하나로 만들어 본다. */
export const protoUrl = (id: string, version?: number): Promise<string> => protoPage(protoFolder, portOf('프로토타입'), id, version).catch((error) => { throw error instanceof EngineProblem ? new Problem(error.message) : error; });

/** 게임의 사본에 만든 프로토타입. 한 번에 하나만 켜 둔다. */
let copy: { id: string; folder: string; opened: Promise<Opened> } | undefined;
export async function playCopy(game: Game, id: string, folder: string): Promise<string> {
  if (copy?.folder === folder) return (await copy.opened).url;
  const before = copy;
  const opened = (async () => {
    if (before) await before.opened.then(({ stop }) => stop()).catch(() => {});
    await setUp(game, folder);
    return openGame(game, folder, '프로토타입 게임');
  })();
  copy = { id, folder, opened };
  opened.catch(() => { if (copy?.opened === opened) copy = undefined; });
  return (await opened).url;
}
export async function stopCopy(id?: string): Promise<void> {
  if (!copy || (id && copy.id !== id)) return;
  const { opened } = copy;
  copy = undefined;
  await opened.then(({ stop }) => stop()).catch(() => {});
}

export async function stopGames(): Promise<void> {
  await Promise.allSettled([stopCopy(), ...[...playing.values(), ...[...past.values()].map(({ opened }) => opened)].map(async (opened) => (await opened).stop())]);
}
