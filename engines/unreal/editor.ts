// 언리얼 5.9부터 들어 있는 공식 MCP 서버로 맵과 블루프린트를 바꾼다. 에디터는 창 없이 켠다.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { leavePort, takePort, type EditorDriver } from '../common.ts';
import { CannotEdit, endProcess, lend, wake, type Desk, type Live, type Told, type Tool } from '../editing.ts';
import { lastLines, rest } from '../native.ts';
import { build, editorArgs, keepConfig, projectOf, type Project } from './build.ts';
import { hasMcp } from './versions.ts';

/** 맡길 도구 묶음. 파이썬, 셸, 콘솔, 파일, 플러그인처럼 아무 일이나 할 수 있는 묶음은 여기 없으므로 부를 수 없다. */
const ALLOWED = [
  ...['Level', 'Actor', 'Primitive', 'Object', 'Asset', 'Material', 'MaterialInstance', 'DataAsset', 'DataTable', 'CurveTable', 'StringTable', 'UserDefinedEnum', 'UserDefinedStruct'].map((name) => `EditorToolset.${name}Toolset`),
  'BlueprintToolsets.BlueprintToolset', 'BlueprintToolsets.BlueprintDslToolset', 'UMGEditor.WidgetBlueprintEditorSubsystem',
];
/** 묶음 안에 있어도 막는 것. 컴퓨터의 아무 파일이나 읽어 온다. */
const REFUSED = /\.Import\w*$/;
export const allowed = (name: string): boolean => ALLOWED.some((set) => name.startsWith(`${set}.`)) && !REFUSED.test(name);

const PLUGINS = ['ModelContextProtocol', 'EditorToolset', 'BlueprintToolsets'];
const LOG = '.workflow/logs/unreal-editor.log';

interface Schema { name: string; description?: string; inputSchema: object }
const sessions = new Map<number, Promise<(method: string, params: object) => Promise<any>>>();
/** 에디터 안의 MCP 서버와 이야기한다. */
function talk(port: number): Promise<(method: string, params: object) => Promise<any>> {
  if (!sessions.has(port)) sessions.set(port, (async () => {
    let session = ''; let last = 0;
    const send = async (method: string, params: object, note = false): Promise<any> => {
      const id = (last += 1);
      const answer = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST', signal: AbortSignal.timeout(300_000), body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(note ? {} : { id }) }),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } : {}) },
      });
      session ||= answer.headers.get('mcp-session-id') ?? '';
      const text = await answer.text();
      if (note) return undefined;
      const lines = text.startsWith('{') ? [text] : text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5));
      const got = lines.map((line) => { try { return JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } }; } catch { return {}; } }).find((one) => one.id === id);
      if (!got) throw new Error(`에디터가 알 수 없는 답을 함 (${answer.status})`);
      if (got.error) throw new Error(got.error.message);
      return got.result;
    };
    await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'atelio', version: '1' } });
    await send('notifications/initialized', {}, true);
    return send;
  })().catch((error: unknown) => { sessions.delete(port); throw error; }));
  return sessions.get(port)!;
}

const textOf = ({ content }: Told): string => content.map(({ text = '' }) => text).join('\n');
/** 켜진 직후나 저장, 컴파일하는 동안에는 바쁘다고만 답한다. 끝날 때까지 다시 부른다. */
async function patiently(port: number, name: string, args: object): Promise<Told> {
  for (const until = Date.now() + 180_000; ;) {
    const told = await (await talk(port))('tools/call', { name, arguments: args }) as Told;
    if (!told.isError || !/slow task/i.test(textOf(told)) || Date.now() > until) return told;
    await rest(500);
  }
}
function use({ port }: Pick<Live, 'port'>, name: string, args: object): Promise<Told> {
  const cut = name.lastIndexOf('.');
  return patiently(port, 'call_tool', { toolset_name: name.slice(0, cut), tool_name: name.slice(cut + 1), arguments: args });
}
async function value<T>(live: Pick<Live, 'port'>, name: string, args: object): Promise<T> {
  const told = await use(live, name, args);
  if (told.isError) throw new Error(textOf(told));
  const data = JSON.parse(textOf(told)) as { returnValue?: T };
  return data.returnValue ?? data as T;
}

let known: Map<string, Schema> | undefined;
async function schemas(live: Live): Promise<Map<string, Schema>> {
  if (known) return known;
  const told = await patiently(live.port, 'describe_toolsets', { toolset_names: ALLOWED, include_schemas: true });
  if (told.isError) throw new Error(textOf(told));
  const { toolsets } = JSON.parse(textOf(told)) as { toolsets: Record<string, { tools?: Schema[] }> };
  known = new Map(Object.values(toolsets).flatMap(({ tools = [] }) => tools).filter(({ name }) => allowed(name)).map((tool) => [tool.name, tool]));
  return known;
}

// 도구가 수백 개라 모두 보여 주면 그것만으로 AI가 읽을 수 있는 양을 넘는다. 이름을 찾고, 쓰는 법을 보고, 부르게 한다.
const TOOLS: Tool[] = [
  { name: 'find_tools', description: '쓸 수 있는 에디터 도구의 이름과 한 줄 설명을 본다. words를 적으면 이름이나 설명에 그 말이 든 것만 나온다. 영어로 적는다.', inputSchema: { type: 'object', properties: { words: { type: 'array', items: { type: 'string' }, description: '예: ["Level", "transform"]' } } } },
  { name: 'describe_tools', description: '도구의 자세한 설명과 받는 값을 본다. 처음 쓰는 도구는 부르기 전에 본다.', inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' } } }, required: ['names'] } },
  { name: 'call_tool', description: '에디터 도구를 부른다. 이름은 find_tools에 나온 그대로 적는다.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'object' } }, required: ['name'] } },
];
const say = (text: string, isError = false): Told => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

export const desk: Desk = {
  start: async (folder, note) => {
    const project = projectOf(folder);
    await build(project); // 새로 쓴 C++ 클래스를 블루프린트와 맵에서 쓸 수 있어야 한다.
    const restore = keepConfig(folder); // 켜지면서 적은 설정만 되돌린다. 그 뒤에 AI가 고친 설정은 남는다.
    const port = await takePort();
    const log = join(folder, LOG);
    mkdirSync(dirname(log), { recursive: true });
    // 창구가 끝나도 루프가 이어서 쓰므로 따로 떼어 켠다. 끄는 것은 적어 둔 번호로 한다.
    const out = openSync(`${log}.out`, 'w');
    const child = spawn(join(project.engine.path, 'Engine/Binaries/Win64/UnrealEditor-Cmd.exe'), editorArgs(project, PLUGINS, port, log), { cwd: folder, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    closeSync(out);
    let ended = false;
    child.on('exit', () => { ended = true; }).on('error', () => { ended = true; });
    child.unref();
    if (child.pid) note(child.pid, port);
    leavePort(port);
    for (const until = Date.now() + 10 * 60_000; Date.now() < until && !ended;) {
      const told = await use({ port }, 'EditorToolset.LevelToolset.GetCurrentLevel', {}).catch(() => undefined);
      if (told && !told.isError) { restore(); return; }
      await rest(500);
    }
    restore();
    throw new Error(`언리얼 에디터가 ${ended ? '켜지는 중에 꺼짐' : '10분 안에 켜지지 않음'}\n${lastLines(log, /Error|Fatal|Assertion/)}`);
  },
  end: async (folder, live, discard) => {
    const restore = keepConfig(folder);
    const told = await use(live, 'EditorToolset.EditorAppToolset.ExitEditor', { bDiscardUnsavedChanges: discard }).catch(() => undefined);
    if (told?.isError && !discard) { restore(); throw new Error(`에디터에 저장하지 않은 것이 있음. 저장하거나 되돌린 뒤 다시 한다. ${textOf(told)}`); }
    sessions.delete(live.port);
    await endProcess(live.pid, /UnrealEditor/i, told ? 20 : 0);
    restore();
  },
  tools: async () => TOOLS,
  call: async (_, live, name, args) => {
    const all = await schemas(live);
    if (name === 'find_tools') {
      const words = (Array.isArray(args.words) ? args.words : []).map((word) => String(word).toLowerCase());
      const found = [...all.values()].filter((tool) => words.length === 0 || words.some((word) => `${tool.name} ${tool.description ?? ''}`.toLowerCase().includes(word)));
      return say(found.map((tool) => `${tool.name}: ${(tool.description ?? '').split('\n')[0].slice(0, words.length === 0 ? 0 : 140)}`.replace(/: $/, '')).join('\n') || '찾은 도구 없음');
    }
    if (name === 'describe_tools') return say((Array.isArray(args.names) ? args.names : []).map((one) => { const tool = all.get(String(one)); return tool ? `## ${tool.name}\n${tool.description ?? ''}\n${JSON.stringify(tool.inputSchema)}` : `## ${one}\n없거나 쓸 수 없게 막은 도구`; }).join('\n\n'));
    const tool = String(args.name ?? '');
    return all.has(tool) ? use(live, tool, (args.arguments ?? {}) as object) : say(`없거나 쓸 수 없게 막은 도구: ${tool}. find_tools로 찾는다`, true);
  },
};

// ---- 리뷰할 때 볼 글 ----

const assetOf = (file: string): string => file.replace(/^Content\//, '/Game/').replace(/\.\w+$/, '');
/** 놓인 것 하나의 상태에서 비었거나 꺼진 값을 빼고 `부품.값 = 내용`을 한 줄씩 적는다. 전부 적으면 하나에 수백 줄이다. */
export function stateLines(text: string): string[] {
  const parse = (one: unknown): any => { try { return typeof one === 'string' ? JSON.parse(one) : one; } catch { return one; } };
  const state = parse(parse(text)?.returnValue) as { class?: string; properties?: object; components?: Record<string, { class?: string; properties?: object }> } | undefined;
  if (!state || typeof state !== 'object') return [text.replace(/\s+/g, ' ')];
  const lines = (name: string, one: { class?: string; properties?: object }): string[] => [`${name}: ${one.class ?? ''}`, ...Object.entries(one.properties ?? {}).flatMap(([key, raw]) => {
    const inside = parse(raw);
    const now = JSON.stringify(inside && typeof inside === 'object' && key in inside ? (inside as Record<string, unknown>)[key] : inside) ?? '';
    return /^(?:false|0|""|"None"|null|"\(\)"|\[\]|\{\}|\{"x":0,"y":0,"z":0\})$/.test(now) ? [] : [`${name}.${key} = ${now}`];
  })];
  return [...lines('자신', state), ...Object.entries(state.components ?? {}).sort(([one], [other]) => (one < other ? -1 : 1)).flatMap(([name, one]) => lines(name, one))];
}

/** 맵에서 볼 값. 놓인 것이 많아 자리와 겉모습만 남긴다. */
const LOOKS = /\.(?:relative(?:Location|Rotation|Scale3D)|\w*(?:mesh|materials?|color|intensity|text|tags|radius|extent|hidden\w*))\s=/i;

/** 맵은 놓인 것마다 종류, 자리, 크기를 한 줄로, 블루프린트는 그래프를 글로 옮긴다. */
async function describe(live: Live, file: string): Promise<string> {
  const path = assetOf(file);
  if (file.endsWith('.umap')) {
    await value(live, 'EditorToolset.LevelToolset.LoadLevel', { levelPath: path, unsavedChangesPolicy: 'Discard' });
    const actors = await value<{ actorPath: string; label: string }[]>(live, 'EditorToolset.LevelToolset.FindActors', {});
    const lines: string[] = [];
    for (const { actorPath, label } of actors.slice(0, 400)) {
      const [head, ...rest] = stateLines(textOf(await use(live, 'EditorToolset.ActorToolset.GetCanonicalActorState', { actor: { refPath: actorPath } })));
      lines.push(`${label} (${head.replace('자신: ', '')})\n${rest.filter((line) => !line.includes(' = ') || LOOKS.test(line)).map((line) => `  ${line}`).join('\n')}`);
    }
    return [`놓인 것 ${actors.length}개${actors.length > 400 ? ' (앞의 400개만)' : ''}`, ...lines.sort()].join('\n');
  }
  const full = `${path}.${path.split('/').at(-1)}`;
  const told = await use(live, 'BlueprintToolsets.BlueprintDslToolset.Read', { assetPath: full });
  if (!told.isError) {
    // 그래프에는 붙여 둔 부품이 나오지 않는다. 따로 읽어 함께 적는다.
    const parts = await value<{ refPath: string }>(live, 'BlueprintToolsets.BlueprintToolset.GetDefaultObject', { blueprint: { refPath: full } })
      .then((actor) => use(live, 'EditorToolset.ActorToolset.GetCanonicalActorState', { actor })).then(textOf, () => '');
    return `${textOf(told).replace(/\\n/g, '\n')}\n${stateLines(parts).join('\n')}`;
  }
  return textOf(await use(live, 'EditorToolset.ObjectToolset.ListProperties', { object: { refPath: full } }));
}

const lent = lend('unreal');
export const editor: EditorDriver = {
  covers: (file) => (file.endsWith('.umap') ? [
    // 맵에 놓인 것을 파일 하나씩 따로 저장하는 방식이면 이 폴더에 생긴다.
    ...['__ExternalActors__', '__ExternalObjects__'].map((folder) => file.replace(/^Content\/(.+)\.umap$/, `Content/${folder}/$1/**`)), file.replace(/\.umap$/, '_BuiltData.uasset'),
  ] : []),
  guide: [
    '언리얼 에디터가 창 없이 켜져 있다. `find_tools`로 도구를 찾고, `describe_tools`로 받는 값을 본 뒤, `call_tool`로 부른다. 맵은 `EditorToolset.LevelToolset`과 `ActorToolset`, 블루프린트는 `BlueprintToolsets`에 있다.',
    '`Content/Maps/Town.umap`은 에디터에서 `/Game/Maps/Town`이다. 블루프린트 클래스를 가리킬 때는 `/Game/BP/BP_Enemy.BP_Enemy_C`처럼 끝에 `_C`를 붙인다.',
    '블루프린트의 그래프는 `BlueprintDslToolset`의 `Docs`를 먼저 읽고 `Read`, `Write`, `Edit`로 바꾼다. 바꾼 뒤에는 `CompileBlueprint`로 오류가 없는지 본다.',
    '바꾼 것은 `SaveCurrentLevel`과 `SaveAsset`으로 바로 저장한다. 저장하지 않으면 파일에 남지 않는다.',
    '빌드, 테스트, 화면 명령은 에디터를 끄고 돈다. 저장하지 않은 것이 있으면 실패한다. 그 뒤에 도구를 부르면 에디터가 다시 켜지고, 새로 쓴 C++ 클래스도 그때부터 보인다. 다시 켜는 데 20초쯤 걸린다.',
  ],
  sweep: lent.sweep,
  open: async (folder, log, tell) => {
    const project: Project = projectOf(folder);
    if (!hasMcp(project.engine)) throw new CannotEdit(`언리얼 ${project.engine.name}에는 AI가 에디터를 조종하는 기능이 없음. 5.9 이상에서만 됨`);
    const opened = await lent.open(folder, log, tell);
    return {
      ...opened,
      read: async (files) => {
        const live = await wake('unreal', folder, tell);
        const texts: Record<string, string> = {};
        for (const file of files) texts[file] = await describe(live, file).catch((error: Error) => `읽지 못함: ${error.message}`);
        return texts;
      },
    };
  },
};
