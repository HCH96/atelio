// 언리얼 게임을 빌드하고, 다리를 준비하고, 테스트한다. 엔진 폴더에는 아무것도 쓰지 않는다.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineProblem } from '../common.ts';
import { lastLines } from '../native.ts';
import { compilerFor, unreals, type Unreal } from './versions.ts';

const ROOT = join(import.meta.dirname, '../..');
export const NAME = 'AtelioBridge';

export interface Project { file: string; root: string; engine: Unreal; /** 에디터용 빌드 대상. C++ 코드가 없는 게임이면 없다. */ target?: string }

export const projectFile = (root: string): string | undefined => (existsSync(root) ? readdirSync(root).find((name) => name.endsWith('.uproject')) : undefined);
export const associationOf = (root: string): string => { const file = projectFile(root); return file ? String((JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '')) as { EngineAssociation?: string }).EngineAssociation ?? '') : ''; };

export function projectOf(root: string): Project {
  const file = projectFile(root);
  if (!file) throw new EngineProblem('이 폴더에 .uproject 파일이 없어요');
  const version = associationOf(root);
  const engine = unreals().find(({ id }) => id.toLowerCase() === version.toLowerCase());
  if (!engine) throw new EngineProblem(version ? `이 게임은 언리얼 ${version}로 만들었는데, 이 컴퓨터에 그 버전이 없어요. 에픽 게임즈 런처에서 ${version}을 깔아 주세요. 다른 버전으로는 열지 않아요` : '이 게임이 어느 언리얼로 만들어졌는지 적혀 있지 않아요. 언리얼 에디터로 한 번 열어 저장해 주세요');
  const source = join(root, 'Source');
  const target = existsSync(source) ? readdirSync(source).find((name) => name.endsWith('Editor.Target.cs'))?.replace(/\.Target\.cs$/, '') : undefined;
  if (target && !/^[\x20-\x7e]*$/.test(root)) throw new EngineProblem('언리얼은 한글이 든 폴더에서 C++ 코드를 빌드하지 못해요. 게임 폴더를 영어로만 된 경로로 옮긴 뒤 다시 열어 주세요');
  return { file: join(root, file), root, engine, ...(target ? { target } : {}) };
}

/** 컴파일러는 윈도우의 한글(cp949)로, 언리얼은 UTF-8로 말한다. */
function readable(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

export interface Ran { ok: boolean; text: string }
function run(exe: string, args: string[], { cwd, onLine }: { cwd: string; onLine?: (line: string) => void }): Promise<Ran> {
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

/** 빌드 기록에서 사람이 볼 오류만 고른다. */
function reason(text: string): string {
  if (/Live Coding is active/i.test(text)) return '언리얼 에디터가 이 게임을 열고 있어서 빌드할 수 없어요. 에디터를 닫고 다시 해 주세요';
  if (/LNK1104|cannot open file .*\.dll|being used by another process/i.test(text)) return '이 게임이 이미 켜져 있어서 새로 빌드할 수 없어요. 켜 둔 게임이나 언리얼 에디터를 닫고 다시 해 주세요';
  const lines = text.split(/\r?\n/).filter((line) => /\berror\b/i.test(line) && !/WarningsAsErrors|0 error/i.test(line)).map((line) => line.trim());
  return [...new Set(lines)].slice(0, 20).join('\n') || text.trim().split('\n').slice(-15).join('\n');
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** 언리얼의 빌드 도구는 한 번에 하나만 돈다. 앱과 루프가 겹치면 차례를 기다린다. */
async function alone<T>(work: () => Promise<T>, say?: (text: string) => void): Promise<T> {
  const lock = join(ROOT, '.atelio/unreal/build.lock');
  mkdirSync(join(lock, '..'), { recursive: true });
  for (let waited = 0; ; waited += 1) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch { /* 다른 빌드가 돌고 있다. */ }
    let owner = NaN;
    try { owner = Number(readFileSync(lock, 'utf8')); } catch { continue; }
    if (owner > 0 && owner !== process.pid && !alive(owner)) { rmSync(lock, { force: true }); continue; }
    if (waited === 2) say?.('다른 빌드가 끝나기를 기다리는 중');
    await rest(500);
  }
  try { return await work(); } finally { rmSync(lock, { force: true }); }
}
const rest = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/**
 * 늘 프로젝트를 주고 빌드한다. 프로젝트 없이 플러그인만 빌드하면 중간 파일이 엔진 폴더에 생긴다.
 */
async function compile(engine: Unreal, target: string, project: string, cwd: string, say?: (text: string) => void): Promise<void> {
  const compiler = compilerFor(engine);
  if (!compiler) throw new EngineProblem('C++ 컴파일러가 없어요. Visual Studio Installer에서 "C++를 사용한 게임 개발"을 깔아 주세요');
  for (let again = 0; ; again += 1) {
    const began = Date.now();
    const { ok, text } = await run(join(engine.path, 'Engine/Build/BatchFiles/Build.bat'), [target, 'Win64', 'Development', `-Project=${project}`, '-WaitMutex', '-NoHotReload', `-CompilerVersion=${compiler}`], {
      cwd, onLine: (line) => { const [, now, all] = /^\[(\d+)\/(\d+)\]/.exec(line) ?? []; if (!now) return; const left = Math.ceil((Date.now() - began) / 1000 / Number(now) * (Number(all) - Number(now))); say?.(`코드를 빌드하는 중 ${now}/${all}${Number(now) > 1 && left > 2 ? `. 약 ${left}초 남았어요` : ''}`); },
    });
    // 언리얼 에디터가 직접 빌드하고 있으면 기록 파일을 함께 쓰지 못해 바로 꺼진다.
    if (/Error while creating log file/.test(text) && again < 60) { say?.('다른 언리얼 빌드가 끝나기를 기다리는 중'); await rest(3000); continue; }
    if (!ok || /^Unhandled exception/m.test(text)) throw new EngineProblem(`빌드하지 못했어요.\n${reason(text)}`);
    return;
  }
}

export async function build({ engine, file, root, target }: Project, say?: (text: string) => void): Promise<void> {
  if (!target) return;
  say?.('코드를 빌드하는 중');
  await alone(() => compile(engine, target, file, root, say), say);
}

// ---- 다리 ----

/** 게임을 멈추고 찍는 플러그인을 이 버전으로 만들어 둔다. 게임이 아니라 Atelio의 폴더에 둔다. */
export async function bridgeFor(engine: Unreal, say?: (text: string) => void): Promise<string> {
  const source = join(import.meta.dirname, 'bridge');
  const files = readdirSync(source, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
  const { BuildId } = JSON.parse(readFileSync(join(engine.path, 'Engine/Binaries/Win64/UnrealEditor.modules'), 'utf8')) as { BuildId: string };
  const stamp = files.reduce((hash, path) => hash.update(readFileSync(path)), createHash('sha1').update(BuildId)).digest('hex');
  const host = join(ROOT, '.atelio/unreal', engine.id.replace(/[^\w.-]/g, '_'), stamp.slice(0, 10));
  const folder = join(host, 'Plugins', NAME);
  const plugin = join(folder, `${NAME}.uplugin`);
  const done = join(folder, 'Binaries/Win64/UnrealEditor.modules');
  if (existsSync(done)) return plugin;
  await alone(async () => {
    if (existsSync(done)) return;
    say?.(`언리얼 ${engine.name}에 처음 연결하는 중. 한 번만 해요`);
    cpSync(source, folder, { recursive: true });
    cpSync(join(import.meta.dirname, 'host'), host, { recursive: true });
    await compile(engine, 'AtelioHostEditor', join(host, 'AtelioHost.uproject'), host);
    if (!existsSync(done)) throw new EngineProblem('언리얼에 연결할 플러그인을 만들지 못했어요');
  }, say);
  return plugin;
}

/**
 * 언리얼은 켜질 때 게임의 Config 파일에 설정을 더 적는다. 그대로 두면 고친 것을 합칠 때 부딪히므로 켜기 전 내용으로 되돌린다.
 * 켜기 전에 불러 두고, 켜진 뒤에 돌려받은 함수를 부른다.
 */
export function keepConfig(root: string): () => void {
  const folder = join(root, 'Config');
  const read = (): Map<string, string> => new Map((existsSync(folder) ? readdirSync(folder) : []).filter((name) => /^Default\w+\.ini$/.test(name)).map((name) => [name, readFileSync(join(folder, name), 'latin1')]));
  const before = read();
  return () => {
    for (const [name, text] of read()) {
      if (!before.has(name)) rmSync(join(folder, name));
      else if (before.get(name) !== text) writeFileSync(join(folder, name), before.get(name)!, 'latin1');
    }
  };
}

// ---- 테스트 ----

const cmd = ({ engine }: Project): string => join(engine.path, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe');
// 다른 컴퓨터와 이야기하는 플러그인은 쓰지 않는다. 켜 두면 윈도우 방화벽이 허용할지 묻는다.
const ALONE = ['-DisablePlugins=UdpMessaging,TcpMessaging', '-notraceserver'];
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
