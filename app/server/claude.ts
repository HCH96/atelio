// 화면에서 부르는 Claude. 루프의 AI 호출은 키트가 하고, 여기는 사람과 나누는 대화와 프로토타입만 맡는다.
// 돈이 따로 드는 API가 아니라, 로그인된 Claude Code를 명령줄로 부른다.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { classifyError, parseClaude, resetTime, type Tokens } from '../../kit/loop/ai.ts';

export interface Ask {
  model: string;
  effort?: string;
  cwd: string;
  prompt: string;
  schema: object;
  /** read: 읽기만, write: 이 폴더의 파일을 고침 */
  access: 'read' | 'write';
  /** 이어 갈 대화 */
  resume?: string;
  timeoutMinutes?: number;
  /** 무엇을 하는지 쉬운 말로 */
  onProgress?: (text: string) => void;
  /** 답의 `say`를 쓰는 대로. 자주 부르지 않게 0.4초에 한 번만 */
  onSay?: (text: string) => void;
}

export interface Usage { model: string; effort?: string; session?: string; tokens?: Tokens; durationMs: number }
export type Reply<T> = { usage: Usage } & (
  | { result: 'ok'; data: T }
  | { result: 'limit' | 'auth' | 'error' | 'stopped'; message: string; resetsAt?: number }
);

/** 마지막으로 알게 된 사용량. 5시간과 7일 한도를 얼마나 썼는지 */
export const plan: { fiveHour?: { used: number; resetsAt: number }; week?: { used: number; resetsAt: number } } = {};

const SESSION_ENV = /^(CLAUDE(?!_CONFIG_DIR$)|ANTHROPIC_BASE_URL$|MCP_)/i;
const running = new Set<ChildProcess>();

const kill = (child: ChildProcess): void => {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
  else child.kill('SIGKILL');
};
/** 이 프로그램이 켠 것만 끈다. */
export const stopAll = (): void => { for (const child of running) kill(child); };

interface Line {
  type?: string;
  message?: { content?: { type?: string; name?: string; input?: Record<string, unknown> }[] };
  event?: { type?: string; delta?: { type?: string; partial_json?: string }; content_block?: { type?: string; name?: string } };
  rate_limit_info?: { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number } | undefined> };
}

/** 파일 이름 대신 무엇인지 말한다. 문서는 기능 이름이 파일 이름에 들어 있다. */
function what(path: unknown): string {
  const file = String(path ?? '').replaceAll('\\', '/');
  const doc = /F\d+(?:-\d+)?_(.+)\.md$/.exec(file)?.[1].replaceAll('_', ' ');
  if (doc) return `"${doc}" 문서를`;
  if (/\.md$/.test(file)) return '문서를';
  if (/test/i.test(file)) return '테스트를';
  if (/\.css$/.test(file)) return '화면 모양을';
  if (/\.html$/.test(file)) return '게임 화면을';
  return '게임 코드를';
}

/** 도구 이름 대신 하는 일을 적는다. */
export function describeTool(tool: string, input: Record<string, unknown> = {}): string | undefined {
  switch (tool) {
    case 'Read': return /\.(png|jpe?g)$/i.test(String(input.file_path)) ? '찍은 화면을 보는 중' : `${what(input.file_path)} 읽는 중`;
    case 'Grep': return '관련 있는 코드를 찾는 중';
    case 'Glob': return '파일을 찾는 중';
    case 'Edit': case 'Write': return `${what(input.file_path)} 고치는 중`;
    case 'Bash': {
      const command = String(input.command ?? '');
      if (/screen\.ts/.test(command)) return '게임을 띄워 화면을 보는 중';
      if (/test/.test(command)) return '테스트를 돌려 보는 중';
      return '명령으로 확인하는 중';
    }
    case 'StructuredOutput': return '정리하는 중';
    default: return undefined;
  }
}

/** 다 쓰지 않은 JSON에서 지금까지 쓴 say만 꺼낸다. */
export function sayOf(json: string): string {
  const start = /"say"\s*:\s*"/.exec(json);
  if (!start) return '';
  const rest = json.slice(start.index + start[0].length);
  const text = /^(?:[^"\\]|\\(?:u[\da-fA-F]{4}|[^u]))*/.exec(rest)![0];
  try { return JSON.parse(`"${text}"`) as string; } catch { return ''; }
}

function readPlan(line: Line): void {
  const windows = line.rate_limit_info?.unifiedWindows;
  const read = (key: string) => {
    const item = windows?.[key];
    return item?.resetsAt ? { used: item.utilization ?? 0, resetsAt: item.resetsAt * 1000 } : undefined;
  };
  plan.fiveHour = read('five_hour') ?? plan.fiveHour;
  plan.week = read('seven_day') ?? plan.week;
}

export function ask<T>(request: Ask): { done: Promise<Reply<T>>; stop: () => void } {
  const { model, effort, cwd, prompt, schema, access, resume, timeoutMinutes = 20, onProgress, onSay } = request;
  const args = [
    '-p', '--model', model, ...(effort ? ['--effort', effort] : []), ...(resume ? ['--resume', resume] : []),
    '--strict-mcp-config', '--setting-sources', 'project', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--json-schema', JSON.stringify(schema),
    ...(access === 'write' ? ['--permission-mode', 'acceptEdits', '--tools', 'Read,Write,Edit,Glob,Grep'] : ['--tools', 'Read,Glob,Grep']),
  ];
  const startedAt = Date.now();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !SESSION_ENV.test(key)));
  const child = spawn(process.env.ATELIO_CLAUDE ?? 'claude', args, { cwd, env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, windowsHide: true });
  running.add(child);
  let stopped = false;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; kill(child); }, timeoutMinutes * 60_000);

  let left = '';
  let stderr = '';
  let failed = '';
  let written = 0;
  let writing = false;
  let answer: string | undefined; // 쓰는 중인 답
  let toldAt = 0;
  const kept: string[] = []; // 결과를 읽는 데 필요한 줄만 남긴다. 조각난 글자까지 쌓으면 몇십 MB가 된다.
  const onLine = (text: string): void => {
    let line: Line;
    try {
      line = JSON.parse(text) as Line;
    } catch {
      if (text.trim()) kept.push(text);
      return;
    }
    if (line.type === 'rate_limit_event') readPlan(line);
    if (line.type === 'rate_limit_event' || line.type === 'result') kept.push(text);
    if (line.type === 'assistant') {
      for (const block of line.message?.content ?? []) {
        const said = block.type === 'tool_use' ? describeTool(block.name ?? '', block.input) : undefined;
        if (said) onProgress?.(said);
      }
    }
    const { event } = line;
    if (event?.type === 'content_block_start') {
      writing = ['Write', 'Edit', 'StructuredOutput'].includes(event.content_block?.name ?? '');
      written = 0;
      answer = event.content_block?.name === 'StructuredOutput' ? '' : undefined;
      if (event.content_block?.type === 'thinking') onProgress?.('생각하는 중');
    }
    if (onSay && answer !== undefined && event?.delta?.partial_json) {
      answer += event.delta.partial_json;
      const said = Date.now() - toldAt > 400 ? sayOf(answer) : '';
      if (said) { toldAt = Date.now(); onSay(said); }
    }
    if (writing && event?.delta?.partial_json) {
      const before = Math.floor(written / 20);
      written += event.delta.partial_json.split('\\n').length - 1;
      if (Math.floor(written / 20) > before) onProgress?.(`${written}줄째 쓰는 중`);
    }
  };
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (left + chunk).split('\n');
    left = lines.pop() ?? '';
    lines.forEach(onLine);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on('error', () => {});
  child.on('error', (error) => { failed = error.message; });
  child.stdin.end(prompt);

  const done = new Promise<Reply<T>>((finish) => {
    child.on('close', (code) => {
      clearTimeout(timer);
      running.delete(child);
      if (left) onLine(left);
      const { session, tokens, data, error, resetsAt } = parseClaude({ code: code ?? -1, stdout: kept.join('\n'), stderr: stderr + failed, timedOut });
      const usage: Usage = { model, ...(effort ? { effort } : {}), ...(session ? { session } : {}), ...(tokens ? { tokens } : {}), durationMs: Date.now() - startedAt };
      if (stopped) finish({ usage, result: 'stopped', message: '멈춤' });
      else if (timedOut) finish({ usage, result: 'error', message: `${timeoutMinutes}분이 지나도 끝나지 않아 멈춤` });
      else if (error === undefined) finish({ usage, result: 'ok', data: data as T });
      else {
        const kind = /ENOENT/.test(failed) ? 'error' : classifyError('claude', error);
        const until = kind === 'limit' ? resetsAt ?? resetTime(error) : undefined;
        finish({ usage, result: kind, message: /ENOENT/.test(failed) ? 'Claude Code가 설치되어 있지 않거나 찾을 수 없음' : error.slice(0, 600), ...(until ? { resetsAt: until } : {}) });
      }
    });
  });
  return { done, stop: () => { stopped = true; kill(child); } };
}
