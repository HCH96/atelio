// Codex와 Claude를 명령줄로 부른다. 부를 때마다 새 세션으로 시작하고, 이전 세션을 이어받지 않는다.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { ModelChoice, Provider, Role } from './config.ts';
import { exec, outputText, type ExecResult } from './exec.ts';

export interface AiRequest {
  choice: ModelChoice;
  role: Role;
  /** write: 폴더의 파일을 고침, read: 읽기만 함, isolated: 폴더를 아예 받지 못함 */
  access: 'write' | 'read' | 'isolated';
  prompt: string;
  schema: object;
  /** 일할 폴더. isolated면 이 폴더 대신 빈 폴더에서 돈다. */
  cwd: string;
  /** 실행해도 되는 명령. *는 그 자리에 무엇이든 올 수 있다. */
  commands: string[];
  /** 원래 출력을 남길 파일 */
  logFile: string;
  /** 켜 둔 에디터를 조종하는 MCP 서버. 에디터로만 바꾸는 파일을 잠갔을 때만 있다. */
  editor?: { command: string; args: string[] };
}

export interface Tokens {
  input: number;
  cached: number;
  output: number;
}

export type AiResult = {
  session?: string;
  tokens?: Tokens;
  /** 권한이 없어 거부된 도구 호출 수 */
  denied?: number;
  /** 사용 한도가 풀리는 시각. 한도에 걸렸고 CLI가 알려 줬을 때만 있다. */
  resetsAt?: number;
} & (
  | { result: 'ok'; data: unknown }
  | { result: 'limit' | 'auth' | 'error'; message: string }
);

export type CallAi = (request: AiRequest) => Promise<AiResult>;

const TIMEOUT_MINUTES: Record<Role, number> = { implement: 40, writeTests: 20, checkTests: 15, review: 15, answer: 15 };

// 명령이 실패했을 때의 문구로만 구분한다.
const PATTERNS: Record<Provider, { limit: RegExp; auth: RegExp }> = {
  codex: {
    limit: /usage limit|usage_limit_reached|rate limit reached|rate_limit_exceeded|quota exceeded/i,
    auth: /not logged in|401 unauthorized|codex login/i,
  },
  claude: {
    limit: /usage limit reached|you've (hit|reached) your|out of extra usage|rate_limit_error/i,
    auth: /failed to authenticate|claude auth login|\/login/i,
  },
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

type Parsed = { session?: string; tokens?: Tokens; denied?: number; resetsAt?: number; data?: unknown; error?: string };

export function parseCodex(result: ExecResult): Parsed {
  interface Event {
    type?: string;
    thread_id?: string;
    message?: string;
    error?: { message?: string };
    item?: { type?: string; text?: string };
    usage?: { input_tokens: number; cached_input_tokens?: number; output_tokens: number };
  }
  const parsed: Parsed = {};
  let answer = '';
  const errors: string[] = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    const event = parseJson(line) as Event | undefined;
    if (!event) continue;
    if (event.thread_id) parsed.session = event.thread_id;
    if (event.item?.type === 'agent_message') answer = event.item.text ?? '';
    if (event.usage) parsed.tokens = { input: event.usage.input_tokens, cached: event.usage.cached_input_tokens ?? 0, output: event.usage.output_tokens };
    if (event.type === 'error') errors.push(event.message ?? '');
    if (event.type === 'turn.failed') errors.push(event.error?.message ?? '');
  }
  const data = parseJson(answer);
  if (result.code === 0 && data !== undefined) return { ...parsed, data };
  return { ...parsed, error: [...errors, result.stderr].join('\n').trim() || '응답이 정해진 형식이 아님' };
}

export function parseClaude(result: ExecResult): Parsed {
  interface Output {
    is_error?: boolean;
    result?: string;
    session_id?: string;
    structured_output?: unknown;
    permission_denials?: unknown[];
    type?: string;
    rate_limit_info?: { status?: string; resetsAt?: number };
    usage?: { input_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens: number };
  }
  // 한 줄에 하나씩 나오는 기록이면 마지막 결과 줄을 쓴다. 예전처럼 결과 하나만 나와도 읽는다.
  const lines = result.stdout.split(/\r?\n/).filter((line) => line.trim()).map((line) => parseJson(line) as Output | undefined);
  const output = lines.findLast((line) => line?.type === 'result') ?? parseJson(result.stdout) as Output | undefined;
  const blocked = lines.findLast((line) => line?.type === 'rate_limit_event' && line.rate_limit_info?.status === 'rejected')?.rate_limit_info?.resetsAt;
  const usage = output?.usage;
  const cached = usage?.cache_read_input_tokens ?? 0;
  const parsed: Parsed = {
    ...(output?.session_id ? { session: output.session_id } : {}),
    ...(usage ? { tokens: { input: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + cached, cached, output: usage.output_tokens } } : {}),
    ...(output?.permission_denials?.length ? { denied: output.permission_denials.length } : {}),
    ...(blocked ? { resetsAt: blocked * 1000 } : {}),
  };
  if (result.code === 0 && output && !output.is_error && output.structured_output !== undefined) return { ...parsed, data: output.structured_output };
  return { ...parsed, error: `${output?.result ?? result.stdout}\n${result.stderr}`.trim() || '응답이 정해진 형식이 아님' };
}

export function claudeArgs({ choice, access, schema, commands, editor }: AiRequest): string[] {
  const args = [
    '-p', '--model', choice.model, ...(choice.effort ? ['--effort', choice.effort] : []),
    '--strict-mcp-config', '--setting-sources', 'project', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(schema),
  ];
  if (access === 'isolated') return [...args, '--no-session-persistence', '--tools', ''];
  if (access === 'read') return [...args, '--tools', 'Read,Glob,Grep'];
  return [
    ...args, ...(editor ? ['--mcp-config', JSON.stringify({ mcpServers: { editor } })] : []),
    '--permission-mode', 'acceptEdits', '--tools', 'Read,Edit,Write,Glob,Grep,Bash',
    '--allowedTools', ...commands.map((command) => `Bash(${command})`), ...(editor ? ['mcp__editor'] : []),
    '--disallowedTools', 'Bash(git *)',
  ];
}

export function codexArgs({ choice, access, editor }: AiRequest, schemaFile: string, cwd: string): string[] {
  return [
    'exec', '--ignore-user-config', '--json', '--output-schema', schemaFile, '-m', choice.model,
    ...(choice.effort ? ['-c', `model_reasoning_effort="${choice.effort}"`] : []),
    '-c', 'windows.sandbox="elevated"',
    // 플러그인과 앱은 --ignore-user-config로 빠지지 않는다. 호출마다 토큰이 들고 작업에 필요 없어 끈다.
    '--disable', 'plugins', '--disable', 'apps',
    // 웹 검색은 샌드박스가 막지 않으므로 따로 끈다.
    '-c', 'web_search="disabled"',
    ...(editor ? ['-c', `mcp_servers.editor={command=${JSON.stringify(editor.command)},args=${JSON.stringify(editor.args)},startup_timeout_sec=60,tool_timeout_sec=600,default_tools_approval_mode="approve"}`] : []),
    // 도구를 끄는 옵션이 없으므로, 판정만 하는 역할은 빈 폴더에서 읽기 전용으로 실행한다.
    ...(access === 'isolated' ? ['--ephemeral', '--skip-git-repo-check'] : []),
    '--sandbox', access === 'write' ? 'workspace-write' : 'read-only',
    '-C', cwd, '-',
  ];
}

/** Windows에서 npm으로 설치한 codex는 .cmd라 바로 실행할 수 없다. 안에 있는 JS 파일을 Node로 실행한다. */
function codexCommand(): [string, string[]] {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    const script = join(folder, 'node_modules/@openai/codex/bin/codex.js');
    if (folder && existsSync(script)) return [process.execPath, [script]];
  }
  return ['codex', []];
}

export function classifyError(provider: Provider, message: string): 'limit' | 'auth' | 'error' {
  const text = message.replaceAll('’', "'");
  if (PATTERNS[provider].limit.test(text)) return 'limit';
  return PATTERNS[provider].auth.test(text) ? 'auth' : 'error';
}

/** 한도 문구에 적힌 풀리는 시각. "resets 3am", "resets 7:30pm", "reached|1766600000"을 읽는다. 날짜가 적혔거나 모르면 undefined */
export function resetTime(message: string, now = new Date()): number | undefined {
  const epoch = /\|(\d{10})\b/.exec(message);
  if (epoch) return Number(epoch[1]) * 1000;
  const [, hour, minute, half] = /resets (?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(message) ?? [];
  if (!hour) return undefined;
  const time = new Date(now);
  time.setHours((Number(hour) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0), Number(minute ?? 0), 0, 0);
  if (time <= now) time.setDate(time.getDate() + 1);
  return time.getTime();
}

export const callAi: CallAi = async (request) => {
  const { choice: { provider }, role, prompt } = request;
  const work = mkdtempSync(join(tmpdir(), 'atelio-ai-'));
  try {
    const empty = join(work, 'empty');
    mkdirSync(empty);
    const cwd = request.access === 'isolated' ? empty : request.cwd;
    mkdirSync(dirname(request.logFile), { recursive: true });
    writeFileSync(request.logFile, '');
    const options = {
      cwd, input: prompt, timeoutMs: TIMEOUT_MINUTES[role] * 60_000,
      // 자동 메모리는 같은 저장소의 세션끼리 공유되므로, 구현한 쪽의 내용이 리뷰로 넘어가지 않게 끈다.
      // 에디터를 다시 켜는 데 몇 분 걸릴 수 있어 오래 기다린다. 도구는 처음부터 모두 보여 준다.
      env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ...(request.editor ? { MCP_TIMEOUT: '60000', MCP_TOOL_TIMEOUT: '600000', ENABLE_TOOL_SEARCH: 'false' } : {}) },
      // 도는 동안에도 무엇을 하는지 볼 수 있게 바로 적는다. 끝나면 종료 코드와 함께 다시 쓴다.
      onOutput: (chunk: Buffer) => appendFileSync(request.logFile, chunk),
    };
    let result: ExecResult;
    if (provider === 'codex') {
      const schemaFile = join(work, 'schema.json');
      writeFileSync(schemaFile, JSON.stringify(request.schema));
      const [command, first] = codexCommand();
      result = await exec(command, [...first, ...codexArgs(request, schemaFile, cwd)], options);
    } else result = await exec('claude', claudeArgs(request), options);

    writeFileSync(request.logFile, `종료 코드 ${result.code}\n${outputText(result)}\n`);
    const { session, tokens, denied, resetsAt, data, error } = provider === 'codex' ? parseCodex(result) : parseClaude(result);
    const meta = { ...(session ? { session } : {}), ...(tokens ? { tokens } : {}), ...(denied ? { denied } : {}) };
    if (result.timedOut) return { ...meta, result: 'error', message: '제한 시간 초과' };
    if (error === undefined) return { ...meta, result: 'ok', data };
    const kind = classifyError(provider, error);
    const until = kind === 'limit' ? resetsAt ?? resetTime(error) : undefined;
    return { ...meta, ...(until ? { resetsAt: until } : {}), result: kind, message: error.slice(0, 1000) };
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
};
