// 유니티 게임을 화면 없이 빌드하고 테스트한다. 에디터 창은 켜지 않고, 해 볼 때는 개발용으로 빌드한 게임을 켠다.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { EngineProblem } from '../common.ts';
import { shut } from '../editing.ts';
import { alone, launch, rest, run, type Ran } from '../native.ts';
import { sizeOf, type Size } from '../ratio.ts';
import { json, noteLicense, unities, type Unity } from './versions.ts';

const BRIDGE = join(import.meta.dirname, 'bridge');
const PACKAGE = 'Packages/com.atelio.bridge';

export interface Project { root: string; engine: Unity }

export const isProject = (root: string): boolean => existsSync(join(root, 'ProjectSettings/ProjectVersion.txt')) && existsSync(join(root, 'Assets'));
export const versionOf = (root: string): string => /^m_EditorVersion:\s*(\S+)/m.exec(existsSync(join(root, 'ProjectSettings/ProjectVersion.txt')) ? readFileSync(join(root, 'ProjectSettings/ProjectVersion.txt'), 'utf8') : '')?.[1] ?? '';

export function projectOf(root: string): Project {
  if (!isProject(root)) throw new EngineProblem('유니티 프로젝트가 아님. Assets와 ProjectSettings 폴더가 있어야 함');
  const version = versionOf(root);
  const engine = unities().find(({ id }) => id === version);
  if (!engine) throw new EngineProblem(version ? `이 게임은 유니티 ${version} 프로젝트, 해당 버전 설치 안 됨. 유니티 허브의 "설치"에서 ${version} 설치 후 재시도` : '유니티 버전 기록 없음. 유니티로 한 번 열어 저장한 뒤 재시도');
  return { root, engine };
}

export const LICENSE = '유니티 라이선스 없음. 유니티 허브 로그인 > 톱니바퀴 > 라이선스 > 추가에서 무료 개인용 라이선스를 받은 뒤 재시작';

/** 유니티의 기록에서 사람이 볼 이유만 고른다. */
const NO_LICENSE = /No valid Unity Editor license|License is not active|return code 198/i;
export function reason(text: string): string {
  if (NO_LICENSE.test(text)) return LICENSE;
  if (/another Unity instance is running with this project|Multiple Unity instances cannot open the same project/i.test(text)) return '유니티 에디터가 이 게임을 열고 있어 빌드 불가. 에디터를 닫고 재시도';
  const said = /ATELIO-PROBLEM (.+)/.exec(text)?.[1];
  if (said) return said;
  const lines = text.split(/\r?\n/).filter((line) => /error CS\d+|ATELIO-ERROR|^\s*Error building Player|An error occurred while resolving packages|Exception:/.test(line)).map((line) => line.replace('ATELIO-ERROR ', '').trim());
  return [...new Set(lines)].slice(0, 20).join('\n') || text.trim().split(/\r?\n/).slice(-15).join('\n');
}

// ---- 짝 파일(.meta) ----

const importer = (path: string, folder: boolean): string => {
  if (folder) return 'folderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n';
  return path.endsWith('.asmdef') ? 'AssemblyDefinitionImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n' : '';
};
/**
 * 유니티는 파일마다 .meta를 두고 그 안의 번호로 서로를 찾는다. 유니티가 만들면 번호가 그때그때 달라 워크트리와 본 폴더가 어긋난다.
 * 그래서 없는 것은 경로로 정한 번호로 먼저 만들고, 짝이 사라진 것은 지운다. 있는 것은 건드리지 않는다.
 */
export function pairUp(root: string): void {
  const walk = (folder: string): void => {
    const names = readdirSync(folder, { withFileTypes: true }).filter(({ name }) => !name.startsWith('.') && !name.endsWith('~'));
    const all = new Set(names.map(({ name }) => name));
    for (const entry of names) {
      const path = join(folder, entry.name);
      if (entry.name.endsWith('.meta')) { if (!all.has(entry.name.slice(0, -5))) rmSync(path); continue; }
      if (!all.has(`${entry.name}.meta`)) {
        const at = relative(root, path).replaceAll('\\', '/');
        writeFileSync(`${path}.meta`, `fileFormatVersion: 2\nguid: ${createHash('md5').update(at.toLowerCase()).digest('hex')}\n${importer(path, entry.isDirectory())}`);
      }
      if (entry.isDirectory()) walk(path);
    }
  };
  if (existsSync(join(root, 'Assets'))) walk(join(root, 'Assets'));
}

// ---- 켜기 전과 뒤 ----

export const KEPT = '.workflow/unity/before';
const settings = (root: string): string[] => ['ProjectSettings', 'Packages'].flatMap((folder) => (existsSync(join(root, folder)) ? readdirSync(join(root, folder), { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => join(folder, name)) : []));
/** 유니티가 켜지면서 설정 파일을 새로 만들거나 고쳐 쓴다. 고친 것을 합칠 때 부딪히지 않게 켜기 전 것을 따로 두었다가 되돌린다. */
export function keepSettings(root: string): void {
  putBack(root); // 지난번에 빌드하다 꺼졌으면 그때 것이 남아 있다.
  const making = join(root, `${KEPT}-making`);
  rmSync(making, { recursive: true, force: true });
  for (const file of settings(root)) cpSync(join(root, file), join(making, file), { preserveTimestamps: true });
  renameSync(making, join(root, KEPT));
}
export function putBack(root: string): void {
  rmSync(join(root, PACKAGE), { recursive: true, force: true });
  const kept = join(root, KEPT);
  if (!existsSync(kept)) return;
  // 그사이 합쳐진 작업이 바꾼 설정은 깃에 적힌 것과 같다. 그것은 건드리지 않는다.
  const { status, stdout } = spawnSync('git', ['-c', 'core.quotepath=off', 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', 'ProjectSettings', 'Packages'], { cwd: root, encoding: 'utf8', windowsHide: true });
  const dirty = status === 0 ? new Set(stdout.split('\0').map((line) => line.slice(3))) : undefined;
  const ours = (file: string): boolean => !dirty || dirty.has(file.replaceAll('\\', '/'));
  for (const file of settings(root)) if (!existsSync(join(kept, file)) && ours(file)) rmSync(join(root, file));
  for (const file of settings(kept)) if (ours(file)) if (!existsSync(join(root, file)) || !readFileSync(join(root, file)).equals(readFileSync(join(kept, file)))) cpSync(join(kept, file), join(root, file), { preserveTimestamps: true });
  rmSync(kept, { recursive: true, force: true });
}

/** 워크트리에서 처음 켤 때 본 폴더가 읽어 둔 에셋을 가져온다. Bee는 빌드 도구의 기록이라 두고 온다. 가져오면 꺼진 도구를 30초씩 기다린다. 없거나 쓰고 있으면 유니티가 처음부터 읽는다. */
async function borrowLibrary(root: string, say?: (text: string) => void): Promise<void> {
  if (existsSync(join(root, 'Library'))) return;
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim();
  const from = common ? join(dirname(common), 'Library') : '';
  if (!from || !existsSync(from) || dirname(from) === root) return;
  say?.('읽어 둔 에셋 가져오는 중');
  try { await cp(from, join(root, 'Library'), { recursive: true, preserveTimestamps: true, filter: (path) => !/\.pid$|-lock$|[\\/]Library[\\/]Bee$|ilpp-configuration/.test(path) }); } catch { rmSync(join(root, 'Library'), { recursive: true, force: true }); }
}

const TOOK = '.workflow/unity/took.json';
/** 빌드하는 동안 사람이 직접 커밋해도 도우미 코드가 섞이지 않게, 이 컴퓨터에서만 쓰는 깃 목록에서 뺀다. */
export const hideBridge = (root: string): void => hidden(root, `${PACKAGE}/`);
export function hidden(root: string, folder: string): void {
  const { status, stdout } = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (status !== 0) return;
  const file = stdout.trim();
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (text.includes(folder)) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${folder}\n`);
}

/** 켜기 전에 할 일. 읽어 둔 에셋을 가져오고 짝 파일을 채운다. */
export async function prepare(root: string, say?: (text: string) => void): Promise<void> {
  putBack(root);
  await borrowLibrary(root, say);
  pairUp(root);
}

/** 유니티를 화면 없이 켜서 일을 하나 시킨다. 다리는 그동안만 넣어 둔다. */
async function batch(project: Project, name: string, args: string[], { say, what, bridge = false, skip, before }: { say?: (text: string) => void; what: string; bridge?: boolean; /** 차례를 기다리는 동안 남이 끝냈으면 하지 않는다. */ skip?: () => boolean; before?: () => void }): Promise<Ran> {
  const { root, engine } = project;
  await shut(root, false); // 같은 게임을 둘이 함께 열 수 없다.
  return alone('unity', async () => {
    putBack(root);
    if (skip?.()) return { ok: true, text: '' };
    await borrowLibrary(root, say);
    pairUp(root);
    before?.();
    mkdirSync(join(root, '.workflow/unity'), { recursive: true });
    keepSettings(root);
    const log = join(root, '.workflow/logs', `unity-${name}.log`);
    mkdirSync(dirname(log), { recursive: true });
    rmSync(log, { force: true });
    const took = json<Record<string, number>>(join(root, TOOK)) ?? {};
    const first = !existsSync(join(root, 'Library'));
    const began = Date.now();
    const tell = (): void => {
      const seconds = Math.round((Date.now() - began) / 1000);
      const left = (took[name] ?? 0) - seconds;
      say?.(`${what} ${seconds}초${left > 2 ? `. 약 ${left}초 남음` : first ? '. 첫 실행은 에셋을 읽느라 몇 분 걸림' : ''}`);
    };
    const timer = setInterval(tell, 1000);
    try {
      if (bridge) hideBridge(root);
      if (bridge) cpSync(BRIDGE, join(root, PACKAGE), { recursive: true });
      tell();
      const { ok } = await run(engine.exe, ['-batchmode', '-nographics', '-projectPath', root, '-logFile', log, ...args], { cwd: root });
      const text = existsSync(log) ? readFileSync(log, 'utf8') : '';
      noteLicense(!NO_LICENSE.test(text));
      if (ok && !first) writeFileSync(join(root, TOOK), JSON.stringify({ ...took, [name]: Math.round((Date.now() - began) / 1000) }));
      return { ok, text };
    } finally {
      clearInterval(timer);
      putBack(root);
    }
  }, say);
}

// ---- 빌드 ----

/** 게임이 마지막으로 바뀐 때. 켠 뒤에 바뀌었는지 볼 때 쓴다. */
export function codeStamp(root: string): number {
  let last = 0;
  for (const { time } of parts(root)) last = Math.max(last, time);
  return last;
}
const parts = (root: string): { file: string; time: number; size: number }[] => ['Assets', 'Packages', 'ProjectSettings'].filter((folder) => existsSync(join(root, folder))).flatMap((folder) => readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).filter((file) => !file.includes('com.atelio.bridge')).map((file) => { const { mtimeMs, size } = statSync(file); return { file: relative(root, file), time: mtimeMs, size }; }));
const contents = (folder: string): string => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort().reduce((hash, file) => hash.update(readFileSync(file)), createHash('sha1')).digest('hex');

const BUILT = '.workflow/unity/built.json';
interface Built { stamp: string; folder: string }
/** 마지막으로 빌드한 게임. 켜 둔 게임이 있어도 새로 빌드할 수 있게 빌드마다 다른 폴더에 둔다. */
export const game = (root: string): string => join(root, '.workflow/unity', json<Built>(join(root, BUILT))?.folder ?? 'none', 'Game.exe');

/** 개발용 게임을 빌드한다. 지난번 뒤로 바뀐 것이 없으면 그대로 쓴다. */
export async function build(project: Project, say?: (text: string) => void): Promise<void> {
  const { root, engine } = project;
  const stamp = (): string => { pairUp(root); return createHash('sha1').update(JSON.stringify([engine.id, contents(BRIDGE), parts(root).sort((a, b) => (a.file < b.file ? -1 : 1))])).digest('hex'); };
  const fresh = (): boolean => existsSync(game(root)) && json<Built>(join(root, BUILT))?.stamp === stamp();
  if (!existsSync(join(root, KEPT)) && fresh()) return;
  const folder = `Game-${Date.now().toString(36)}`;
  const exe = join(root, '.workflow/unity', folder, 'Game.exe');
  let already = false; let made = '';
  const { ok, text } = await batch(project, 'build', ['-executeMethod', 'Atelio.Build.Player', '-atelioOut', exe], { say, what: '게임 빌드 중', bridge: true, skip: () => (already = fresh()), before: () => { made = stamp(); } });
  if (already) return;
  if (!ok || !existsSync(exe)) { rmSync(dirname(exe), { recursive: true, force: true }); throw new EngineProblem(`빌드 실패. \n${reason(text)}`); }
  writeFileSync(join(root, BUILT), JSON.stringify({ stamp: made, folder } satisfies Built));
  // 켜져 있는 게임의 폴더는 지워지지 않는다. 다음에 지운다.
  for (const name of readdirSync(join(root, '.workflow/unity'))) if (name.startsWith('Game-') && name !== folder) try { rmSync(join(root, '.workflow/unity', name), { recursive: true, force: true }); } catch { /* 켜져 있다. */ }
}

// ---- 테스트 ----

const testFiles = (root: string): string[] => readdirSync(join(root, 'Assets'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.cs')).map((entry) => join(entry.parentPath, entry.name)).filter((file) => /\[(?:Unity)?Test(?:Case)?\b/.test(readFileSync(file, 'utf8')));

/** EditMode 테스트를 돌린다. 파일을 주면 그 파일의 클래스만 돌린다. */
export async function test(project: Project, files: string[]): Promise<Ran> {
  const all = files.length > 0 ? files.map((file) => join(project.root, file)) : testFiles(project.root);
  const names = [...new Set(all.filter((file) => file.endsWith('.cs')).flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    const space = /^\s*namespace\s+([\w.]+)/m.exec(text)?.[1];
    return [...text.matchAll(/\bclass\s+([\p{L}_][\p{L}\p{N}_]*)/gu)].map(([, name]) => (space ? `${space}.${name}` : name));
  }))];
  if (names.length === 0) return { ok: files.length === 0, text: '테스트가 없음' };
  const results = join(project.root, '.workflow/unity/tests.xml');
  rmSync(results, { force: true });
  const { text } = await batch(project, 'test', ['-runTests', '-testPlatform', 'EditMode', '-testResults', results, ...(files.length > 0 ? ['-testFilter', names.join(';')] : [])], { what: '테스트 실행 중' });
  if (!existsSync(results)) return { ok: false, text: reason(text) };
  return readResults(readFileSync(results, 'utf8'));
}

const plain = (text: string): string => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replace(/&#(x?)([\da-f]+);/gi, (_, hex: string, code: string) => String.fromCodePoint(parseInt(code, hex ? 16 : 10))).replaceAll('&amp;', '&').trim();
export function readResults(xml: string): Ran {
  const cases = [...xml.matchAll(/<test-case\b([^>]*?)(?:\/>|>([\s\S]*?)<\/test-case>)/g)].map(([, head, body = '']) => ({
    name: plain(/\bfullname="([^"]*)"/.exec(head)?.[1] ?? ''), result: /\bresult="([^"]*)"/.exec(head)?.[1] ?? '', message: plain(/<message>([\s\S]*?)<\/message>/.exec(body)?.[1] ?? ''),
  }));
  const bad = cases.filter(({ result }) => result !== 'Passed' && result !== 'Skipped');
  return { ok: cases.length > 0 && bad.length === 0, text: cases.length === 0 ? '돌린 테스트가 없음' : cases.map(({ name, result, message }) => `${result === 'Passed' ? '통과' : result === 'Skipped' ? '건너뜀' : '실패'} ${name}${message ? `\n  ${message}` : ''}`).join('\n') };
}

// ---- 켜기 ----

export const start = (project: Project, { log, port, more, say, size = sizeOf() }: { log: string; port: number; more: string[]; say?: (text: string) => void; size?: Size }) => launch({
  exe: game(project.root), args: (at, key) => ['-atelioPort', String(at), '-atelioKey', key, '-screen-fullscreen', '0', '-screen-width', String(size.w), '-screen-height', String(size.h), '-logFile', log, ...more], cwd: dirname(game(project.root)), log: log.replace(/\.log$/, '-out.log'), port, minutes: 3, why: () => why(log),
  waiting: (seconds) => { if (seconds > 5) say?.(`게임 실행 대기 (${seconds}초)`); },
});
const why = (log: string): string => (existsSync(log) ? readFileSync(log, 'utf8').split(/\r?\n/).filter((line) => /Exception|Error|Crash/i.test(line)).slice(-8).join('\n') : '');

/** 켜졌다가 오류 없이 1초 흐르는지 */
export async function smoke(project: Project, port: number): Promise<Ran> {
  const { ask } = await import('../native.ts');
  const opened = await start(project, { log: join(project.root, '.workflow/logs/unity-smoke.log'), port, more: ['-atelioSteady', '-atelioAway'] }); // -batchmode에서는 프레임을 그리지 않아 다리가 대답하지 못한다.
  try {
    for (let waited = 0; waited < 20 && !(await ask(opened.url, 'state')).frozen; waited += 1) await rest(100);
    await ask(opened.url, 'step', { ms: 1000 }, 60_000);
    const { errors } = await ask(opened.url, 'state');
    return { ok: errors.length === 0, text: errors.join('\n') || '켜짐' };
  } finally { await opened.stop(); }
}
