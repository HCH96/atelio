// 유니티의 공식 Pipeline 패키지와 유니티 CLI의 MCP 서버로 씬과 프리팹을 바꾼다. 에디터는 창 없이 켠다.
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { EditorDriver } from '../common.ts';
import { CannotEdit, endProcess, lend, type Desk, type Live, type Told, type Tool } from '../editing.ts';
import { rest, run } from '../native.ts';
import { hidden, keepSettings, KEPT, prepare, projectOf, putBack, reason } from './build.ts';
import { canPipeline, cli, PIPELINE } from './versions.ts';

/** 맡길 도구. 스크립트를 바로 실행하거나, 빌드, 패키지, 메뉴처럼 아무 일이나 할 수 있는 도구는 여기 없으므로 부를 수 없다. */
const ALLOWED = /^(?:scene|gameobject|component|prefab|asset|material|console|animation|animator|scriptableobject|tag|layer|editor_save_project|editor_status)(?:_|$)/;
/** 게임 밖의 파일을 읽어 오거나, 글자로 파일을 써서 잠그지 않은 것까지 건드리거나, 여기서는 쓸 일이 없는 것 */
const REFUSED = /eval|exec|run|import$|_text$|timeline|selection|console_(?:write|clear)/;
export const allowed = (name: string): boolean => ALLOWED.test(name) && !REFUSED.test(name);
const LOG = '.workflow/logs/unity-editor.log';
const SCENES = 'ProjectSettings/EditorBuildSettings.asset';
const READY = '.workflow/unity/scenes-before.asset';

type Send = (method: string, params: object) => Promise<any>;
let line: { pid: number; child: ChildProcess; send: Promise<Send> } | undefined;
/** 유니티 CLI가 띄우는 MCP 서버를 거쳐 에디터와 이야기한다. */
function talk(pid: number): Promise<Send> {
  if (line?.pid === pid && line.child.exitCode === null) return line.send;
  hangUp();
  const child = spawn(cli()!, ['mcp', '--pid', String(pid), '--non-interactive', '--no-banner'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  // 이 연결 때문에 루프나 빌드 명령이 끝나지 못하면 안 된다. 답을 기다리는 동안은 아래의 시간 제한이 붙잡아 둔다.
  child.unref();
  for (const pipe of [child.stdin, child.stdout]) (pipe as unknown as { unref: () => void }).unref();
  const waiting = new Map<number, { done: (value: any) => void; fail: (error: Error) => void }>();
  const broken = (): void => { for (const { fail } of waiting.values()) fail(new Error('유니티 CLI가 꺼짐')); waiting.clear(); };
  child.on('error', broken).on('exit', broken);
  child.stdin!.on('error', () => {});
  createInterface({ input: child.stdout! }).on('line', (text) => {
    try {
      const { id, result, error } = JSON.parse(text) as { id?: number; result?: unknown; error?: { message: string } };
      const one = waiting.get(id ?? -1);
      waiting.delete(id ?? -1);
      if (error) one?.fail(new Error(error.message)); else one?.done(result);
    } catch { /* 답이 아닌 줄 */ }
  });
  let last = 0;
  const send: Send = (method, params) => new Promise((done, fail) => {
    const id = (last += 1);
    const timer = setTimeout(() => { waiting.delete(id); fail(new Error(`${method} 답이 5분 동안 없음`)); }, 300_000);
    waiting.set(id, { done: (value) => { clearTimeout(timer); done(value); }, fail: (error) => { clearTimeout(timer); fail(error); } });
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const ready = send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'atelio', version: '1' } }).then(() => { child.stdin!.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); return send; });
  ready.catch(() => {});
  line = { pid, child, send: ready };
  return ready;
}
function hangUp(): void { line?.child.kill(); line = undefined; }
process.on('exit', hangUp);

const textOf = ({ content }: Told): string => content.map(({ text = '' }) => text).join('\n');
/** 스크립트를 다시 컴파일하는 동안에는 받지 못한다. 끝날 때까지 다시 부른다. */
async function use(pid: number, name: string, args: object): Promise<Told> {
  for (const until = Date.now() + 180_000; ;) {
    const told = await (await talk(pid))('tools/call', { name, arguments: args }) as Told;
    if (!told.isError || !/compiling|reloading|not reachable|unreachable|busy/i.test(textOf(told)) || Date.now() > until) return told;
    await rest(1000);
  }
}
const listed = async (pid: number): Promise<Tool[]> => ((await (await talk(pid))('tools/list', {})) as { tools: Tool[] }).tools;

export const desk: Desk = {
  start: async (folder, note) => {
    const project = projectOf(folder);
    await prepare(folder);
    keepSettings(folder);
    hidden(folder, '.claude/skills/unity-pipeline/');
    const manifest = join(folder, 'Packages/manifest.json');
    const packages = JSON.parse(readFileSync(manifest, 'utf8')) as { dependencies: Record<string, string> };
    packages.dependencies[PIPELINE.name] ??= PIPELINE.version;
    writeFileSync(manifest, `${JSON.stringify(packages, null, 2)}\n`);
    const log = join(folder, LOG);
    mkdirSync(dirname(log), { recursive: true });
    rmSync(log, { force: true });
    // 창구가 끝나도 루프가 이어서 쓰므로 따로 떼어 켠다. 끄는 것은 적어 둔 번호로 한다.
    const child = spawn(project.engine.exe, ['-batchmode', '-nographics', '-projectPath', folder, '-logFile', log], { cwd: folder, detached: true, stdio: 'ignore', windowsHide: true });
    let ended = false;
    child.on('exit', () => { ended = true; }).on('error', () => { ended = true; });
    child.unref();
    if (child.pid) note(child.pid, 0);
    for (const until = Date.now() + 15 * 60_000; Date.now() < until && !ended;) {
      const tools = await listed(child.pid!).catch(() => []);
      if (tools.some(({ name }) => name.startsWith('scene_'))) {
        if (existsSync(join(folder, SCENES))) copyFileSync(join(folder, SCENES), join(folder, READY));
        return;
      }
      hangUp(); // 켜지기 전에 붙은 연결은 도구를 다시 찾지 않는다.
      await rest(1000);
    }
    throw new Error(`유니티 에디터가 ${ended ? '켜지는 중에 꺼짐' : '15분 안에 켜지지 않음'}\n${existsSync(log) ? reason(readFileSync(log, 'utf8')) : ''}`);
  },
  end: async (folder, live, discard) => {
    if (!discard) {
      const told = await use(live.pid, 'editor_status', {}).catch(() => undefined);
      if (told && !told.isError && /"sceneDirty":\s*true/.test(textOf(told))) throw new Error('에디터에 저장하지 않은 씬이 있음. scene_save로 저장하거나 scene_open으로 다시 연 뒤 다시 한다');
      if (told) await use(live.pid, 'editor_save_project', {}).catch(() => undefined); // 프리팹과 에셋에 바꾼 값은 이때 파일로 남는다.
    }
    hangUp();
    await run(cli()!, ['close', folder, discard ? '--discard' : '--if-saved', '--timeout', '30', '--non-interactive', '--no-banner'], { cwd: folder }).catch(() => undefined);
    await endProcess(live.pid, /^"?Unity\.exe/i, 5);
  },
  tidy: (folder) => {
    // 켤 때 유니티가 고쳐 쓴 설정은 되돌리고, 켠 뒤에 AI가 바꾼 씬 목록은 남긴다.
    const [now, before] = [SCENES, READY].map((file) => join(folder, file));
    if (existsSync(join(folder, KEPT)) && existsSync(now) && existsSync(before) && !readFileSync(now).equals(readFileSync(before))) copyFileSync(now, join(folder, KEPT, SCENES));
    putBack(folder);
    rmSync(before, { force: true });
  },
  tools: async (_, { pid }) => (await listed(pid)).filter(({ name }) => allowed(name)),
  call: (_, { pid }: Live, name, args) => use(pid, name, args),
};

const lent = lend('unity');
export const editor: EditorDriver = {
  covers: (file) => [`${file}.meta`, `${file.replace(/\.\w+$/, '')}/**`], // 라이트맵과 내비메시는 씬 이름의 폴더에 생긴다.
  guide: [
    '유니티 에디터가 창 없이 켜져 있다. 씬은 `scene_*`, 씬에 놓인 것은 `gameobject_*`와 `component_*`, 프리팹은 `prefab_*`, 재질과 그 밖의 에셋은 `material_*`, `asset_*` 도구로 바꾼다.',
    '씬을 바꾸기 전에 `scene_open`으로 그 씬을 연다. 바꾼 뒤에는 `scene_save`로, 프리팹과 에셋은 `editor_save_project`로 바로 저장한다. 저장하지 않으면 파일에 남지 않는다.',
    '새 C# 파일을 쓴 뒤 그 클래스를 `component_add`로 붙이려면 먼저 `asset_refresh`를 부르고, `console_get`으로 컴파일 오류가 없는지 본다.',
    '새 씬은 `scene_add_to_build`로 목록에 넣어야 게임에 들어간다. 그러려면 `ProjectSettings/EditorBuildSettings.asset`도 잠가 달라고 한다. 다른 `ProjectSettings` 파일은 바꿔도 남지 않는다.',
    '빌드, 테스트, 화면 명령은 에디터를 끄고 돈다. 저장하지 않은 씬이 있으면 실패한다. 그 뒤에 도구를 부르면 에디터가 다시 켜진다. 다시 켜는 데 20초쯤 걸린다.',
  ],
  sweep: lent.sweep,
  open: async (folder, log, say) => {
    const { engine } = projectOf(folder);
    if (!canPipeline(engine)) throw new CannotEdit(`유니티 ${engine.name}에는 AI가 에디터를 조종하는 기능이 없음. 유니티 6 이상에서만 됨`);
    if (!cli()) throw new CannotEdit('유니티 CLI가 없음. 마이크로소프트 스토어에서 Unity CLI를 설치한 뒤 다시 시작');
    return lent.open(folder, log, say);
  },
};
