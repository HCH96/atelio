// 언리얼 게임을 빌드하고, 다리를 준비하고, 테스트한다. 엔진 폴더에는 아무것도 쓰지 않는다.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineProblem } from '../common.ts';
import { shut } from '../editing.ts';
import { alone, lastLines, rest, run, STORE, type Ran } from '../native.ts';
import { compilerFor, unreals, type Unreal } from './versions.ts';

export const NAME = 'AtelioBridge';

export interface Project { file: string; root: string; engine: Unreal; /** 에디터용 빌드 대상. C++ 코드가 없는 게임이면 없다. */ target?: string }

export const projectFile = (root: string): string | undefined => (existsSync(root) ? readdirSync(root).find((name) => name.endsWith('.uproject')) : undefined);
export const associationOf = (root: string): string => { const file = projectFile(root); return file ? String((JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '')) as { EngineAssociation?: string }).EngineAssociation ?? '') : ''; };

export function projectOf(root: string): Project {
  const file = projectFile(root);
  if (!file) throw new EngineProblem('.uproject 파일 없음');
  const version = associationOf(root);
  const engine = unreals().find(({ id, also }) => [id, ...also].some((name) => name.toLowerCase() === version.toLowerCase()));
  if (!engine) throw new EngineProblem(version ? `이 게임은 언리얼 ${version} 프로젝트, 해당 버전 설치 안 됨. 에픽 게임즈 런처에서 ${version} 설치 후 재시도` : '언리얼 버전 기록 없음. 언리얼 에디터로 한 번 열어 저장한 뒤 재시도');
  const source = join(root, 'Source');
  const target = existsSync(source) ? readdirSync(source).find((name) => name.endsWith('Editor.Target.cs'))?.replace(/\.Target\.cs$/, '') : undefined;
  if (target && !/^[\x20-\x7e]*$/.test(root)) throw new EngineProblem('언리얼 C++ 빌드는 한글 경로를 지원하지 않음. 게임 폴더를 영문 경로로 옮긴 뒤 다시 열기');
  return { file: join(root, file), root, engine, ...(target ? { target } : {}) };
}

/** 빌드 기록에서 사람이 볼 오류만 고른다. */
function reason(text: string): string {
  if (/Live Coding is active/i.test(text)) return '언리얼 에디터가 이 게임을 열고 있어 빌드 불가. 에디터를 닫고 재시도';
  if (/LNK1104|cannot open file .*\.dll|being used by another process/i.test(text)) return '게임이 실행 중이라 빌드 불가. 게임이나 언리얼 에디터를 닫고 재시도';
  const lines = text.split(/\r?\n/).filter((line) => /\berror\b/i.test(line) && !/WarningsAsErrors|0 error/i.test(line)).map((line) => line.trim());
  return [...new Set(lines)].slice(0, 20).join('\n') || text.trim().split('\n').slice(-15).join('\n');
}

/**
 * 늘 프로젝트를 주고 빌드한다. 프로젝트 없이 플러그인만 빌드하면 중간 파일이 엔진 폴더에 생긴다.
 */
async function compile(engine: Unreal, target: string, project: string, cwd: string, say?: (text: string) => void): Promise<void> {
  const compiler = compilerFor(engine);
  if (!compiler) throw new EngineProblem('C++ 컴파일러 없음. Visual Studio Installer에서 "C++를 사용한 게임 개발" 설치 후 재시도');
  for (let again = 0; ; again += 1) {
    const began = Date.now();
    const { ok, text } = await run(join(engine.path, 'Engine/Build/BatchFiles/Build.bat'), [target, 'Win64', 'Development', `-Project=${project}`, '-WaitMutex', '-NoHotReload', `-CompilerVersion=${compiler}`], {
      cwd, onLine: (line) => { const [, now, all] = /^\[(\d+)\/(\d+)\]/.exec(line) ?? []; if (!now) return; const left = Math.ceil((Date.now() - began) / 1000 / Number(now) * (Number(all) - Number(now))); say?.(`코드 빌드 중 ${now}/${all}${Number(now) > 1 && left > 2 ? `. 약 ${left}초 남음` : ''}`); },
    });
    // 언리얼 에디터가 직접 빌드하고 있으면 기록 파일을 함께 쓰지 못해 바로 꺼진다.
    if (/Error while creating log file/.test(text) && again < 60) { say?.('다른 언리얼 빌드 대기 중'); await rest(3000); continue; }
    if (!ok || /^Unhandled exception/m.test(text)) throw new EngineProblem(`빌드 실패. \n${reason(text)}`);
    return;
  }
}

export async function build({ engine, file, root, target }: Project, say?: (text: string) => void): Promise<void> {
  if (!target) return;
  await shut(root, false); // 켜 둔 에디터가 빌드한 파일을 잡고 있다.
  say?.('코드 빌드 중');
  await alone('unreal', () => compile(engine, target, file, root, say), say);
}

// ---- 다리 ----

/** 게임을 멈추고 찍는 플러그인을 이 버전으로 만들어 둔다. 게임이 아니라 Atelio의 폴더에 둔다. */
export async function bridgeFor(engine: Unreal, say?: (text: string) => void): Promise<string> {
  const source = join(import.meta.dirname, 'bridge');
  const files = readdirSync(source, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
  const { BuildId } = JSON.parse(readFileSync(join(engine.path, 'Engine/Binaries/Win64/UnrealEditor.modules'), 'utf8')) as { BuildId: string };
  const stamp = files.reduce((hash, path) => hash.update(readFileSync(path)), createHash('sha1').update(BuildId)).digest('hex');
  const host = join(STORE, 'unreal', engine.id.replace(/[^\w.-]/g, '_'), stamp.slice(0, 10));
  const folder = join(host, 'Plugins', NAME);
  const plugin = join(folder, `${NAME}.uplugin`);
  const done = join(folder, 'Binaries/Win64/UnrealEditor.modules');
  if (existsSync(done)) return plugin;
  await alone('unreal', async () => {
    if (existsSync(done)) return;
    say?.(`언리얼 ${engine.name} 연결 중 (첫 실행만)`);
    cpSync(source, folder, { recursive: true });
    cpSync(join(import.meta.dirname, 'host'), host, { recursive: true });
    await compile(engine, 'AtelioHostEditor', join(host, 'AtelioHost.uproject'), host);
    if (!existsSync(done)) throw new EngineProblem('언리얼 연결 플러그인 생성 실패');
  }, say);
  return plugin;
}

/**
 * 언리얼은 켜질 때 게임의 Config 파일에 설정을 더 적는다. 그대로 두면 고친 것을 합칠 때 부딪히므로 켜기 전 내용으로 되돌린다.
 * 켜기 전에 불러 두고, 켜진 뒤에 돌려받은 함수를 부른다.
 */
export function keepConfig(root: string): () => void {
  const folder = join(root, 'Config');
  const kept = join(root, '.workflow/unreal/config');
  type Kept = Record<string, { text: string; time: number }>;
  const read = (): Kept => Object.fromEntries((existsSync(folder) ? readdirSync(folder) : []).filter((name) => /^Default\w+\.ini$/.test(name)).map((name) => [name, { text: readFileSync(join(folder, name), 'latin1'), time: statSync(join(folder, name)).mtimeMs }]));
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  mkdirSync(kept, { recursive: true });
  // 게임 켜기와 검사가 겹치면 나중 것이 볼 때는 이미 엔진이 바꾼 뒤다. 그래서 먼저 시작한 쪽이 적어 둔 모습을 쓴다.
  let before: Kept | undefined;
  for (const name of readdirSync(kept)) {
    const file = join(kept, name);
    if (!alive(Number(name.split('-')[0]))) rmSync(file, { force: true });
    else try { before ??= JSON.parse(readFileSync(file, 'utf8')) as Kept; } catch { /* 막 지워졌거나 쓰는 중 */ }
  }
  before ??= read();
  const mine = join(kept, `${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.json`);
  writeFileSync(mine, JSON.stringify(before));
  const first = before;
  /** 그사이 합쳐진 작업이 바꾼 설정은 깃에 적힌 것과 같다. 그것은 건드리지 않는다. */
  const settled = (name: string): boolean => { const { status, stdout } = spawnSync('git', ['status', '--porcelain', '--', `Config/${name}`], { cwd: root, encoding: 'utf8', windowsHide: true }); return status === 0 && stdout.trim() === ''; };
  return () => {
    for (const [name, { text }] of Object.entries(read())) {
      const old = first[name];
      if (old?.text === text || settled(name)) continue;
      if (!old) { rmSync(join(folder, name)); continue; }
      writeFileSync(join(folder, name), old.text, 'latin1');
      utimesSync(join(folder, name), new Date(old.time), new Date(old.time)); // 고친 때가 바뀌면 게임이 낡았다고 여겨 다시 빌드한다.
    }
    rmSync(mine, { force: true });
  };
}

// ---- 테스트 ----

const cmd = ({ engine }: Project): string => join(engine.path, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe');
// 다른 컴퓨터와 이야기하는 플러그인은 쓰지 않는다. 켜 두면 윈도우 방화벽이 허용할지 묻는다.
// AndroidFileServer는 켜질 때마다 게임 설정에 제 번호를 적는다.
// 5.9는 게임을 켤 때도 다른 프로그램이 조종할 수 있는 MCP 서버를 연다. 다른 플러그인이 쓰고 있어 뺄 수 없으므로 저절로 켜지지 않게만 한다.
const ALONE = ['-DisablePlugins=UdpMessaging,TcpMessaging,AndroidFileServer', '-notraceserver', '-ini:EditorPerProjectUserSettings:[/Script/ModelContextProtocol.ModelContextProtocolSettings]:bAutoStartServer=False'];
const QUIET = [...ALONE, '-unattended', '-nopause', '-nosplash', '-nullrhi', '-NoSound', '-stdout', '-FullStdOutLogOutput'];

/** 테스트 파일에 적힌 이름만 골라 돌린다. 파일을 주지 않으면 이 게임의 테스트를 모두 돌린다. */
export async function test(project: Project, files: string[]): Promise<Ran> {
  const all = files.length > 0 ? files.map((file) => join(project.root, file)) : testFiles(project.root);
  const names = [...new Set(all.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/IMPLEMENT_\w+_TEST\s*\(\s*\w+\s*,\s*(?:TEXT\()?"([^"]+)"/g)].map(([, name]) => name)))];
  if (names.length === 0) return { ok: files.length === 0, text: '테스트가 없음' };
  const restore = keepConfig(project.root);
  const { text } = await run(cmd(project), [project.file, `-ExecCmds=Automation RunTests ${names.join('+')}; Quit`, ...QUIET], { cwd: project.root }).finally(restore);
  const done = [...text.matchAll(/Test Completed\. Result=\{?(\w+)\}? Name=\{?.*?\}? Path=\{?([^}\r\n]+)\}?/g)].map(([, result, path]) => ({ ok: /^(Success|Passed)$/.test(result), path }));
  const errors = text.split(/\r?\n/).filter((line) => /LogAutomationController: Error|Fatal error|Assertion failed/.test(line)).map((line) => line.replace(/^\[[^\]]+\]\[\s*\d+\]/, ''));
  const missing = names.filter((name) => !done.some(({ path }) => path === name || path.startsWith(`${name}.`)));
  const lines = [...done.map(({ ok, path }) => `${ok ? '통과' : '실패'} ${path}`), ...missing.map((name) => `돌지 않음 ${name}`), ...errors];
  return { ok: done.length > 0 && missing.length === 0 && done.every(({ ok }) => ok), text: lines.join('\n') || text.slice(-3000) };
}
const testFiles = (root: string): string[] => readdirSync(join(root, 'Source'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /Tests?[\\/]?$/.test(entry.parentPath) && entry.name.endsWith('.cpp')).map((entry) => join(entry.parentPath, entry.name));

/** 화면 없이 켜졌다가 오류 없이 꺼지는지 */
export async function smoke(project: Project): Promise<Ran> {
  const restore = keepConfig(project.root);
  const { ok, text } = await run(cmd(project), [project.file, '-game', '-ExecCmds=Quit', ...QUIET], { cwd: project.root }).finally(restore);
  const wrong = text.split(/\r?\n/).filter((line) => /Fatal error|Assertion failed|Failed to load map|could not be found/i.test(line));
  return { ok: ok && wrong.length === 0, text: wrong.slice(0, 8).join('\n') || (ok ? '켜짐' : text.slice(-2000)) };
}

// ---- 켤 때 ----

/** AI에게 맡길 에디터. 게임 파일을 바꾸지 않게 필요한 플러그인은 명령으로만 켠다. */
export const editorArgs = (project: Project, plugins: string[], port: number, log: string): string[] => [
  project.file, `-EnablePlugins=${plugins.join(',')}`, '-ModelContextProtocolStartServer', `-ModelContextProtocolPort=${port}`, ...ALONE, '-nullrhi', '-unattended', '-nopause', '-nosplash', '-NoSound', `-abslog=${log}`,
];

export const gameArgs = (project: Project, plugin: string, log: string, more: string[]) => (port: number, key: string): string[] => [
  project.file, '-game', '-windowed', `-PLUGIN=${plugin}`, `-EnablePlugins=${NAME}`, `-AtelioPort=${port}`, `-AtelioKey=${key}`, '-nosplash', '-unattended', ...ALONE, `-abslog=${log}`, ...more,
];
export const editor = ({ engine }: Project): string => join(engine.path, 'Engine/Binaries/Win64/UnrealEditor.exe');
export const why = (log: string): string => lastLines(log, /Error|Fatal|Assertion/);
/** 코드가 마지막 빌드 뒤에 바뀌었는지 견줄 표시 */
export function codeStamp(root: string): number {
  let last = 0;
  for (const folder of ['Source', 'Config', 'Content']) if (existsSync(join(root, folder))) for (const entry of readdirSync(join(root, folder), { recursive: true, withFileTypes: true })) if (entry.isFile()) last = Math.max(last, statSync(join(entry.parentPath, entry.name)).mtimeMs);
  return last;
}
