// 프로젝트의 workflow.config.json을 읽고 검사한다. 틀린 곳은 한 번에 모두 알린다.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { RATIO_NAMES, type Ratio } from '../../engines/ratio.ts';
import { pathProblem } from './paths.ts';

export const CONFIG_FILE = 'workflow.config.json';
export const PROVIDERS = ['claude', 'codex'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const ROLES = ['implement', 'writeTests', 'checkTests', 'review', 'answer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_NAMES: Record<Role, string> = {
  implement: '구현', writeTests: '테스트 작성', checkTests: '테스트 검사', review: '리뷰', answer: '질문에 답하기',
};

export interface ModelChoice {
  provider: Provider;
  model: string;
  /** 비우면 CLI의 기본값을 쓴다. */
  effort?: string;
}

export interface RoleConfig extends ModelChoice {
  /** 사용 한도에 걸렸을 때 차례로 이어받을 모델 */
  fallback: ModelChoice[];
}

/** 검사가 막는 것 하나. rule은 이것이 지켜 주는 규칙의 글이다. */
export interface Stop { text: string; rule?: string }

export interface Command {
  name: string;
  run: string;
  timeoutMinutes: number;
  /** 무엇을 보는 검사인지 짧게. 화면에만 쓴다. */
  about?: string;
  /** 막는 것의 목록. 화면에만 쓴다. */
  stops?: Stop[];
}

/** 기본 기준 말고 이 게임에서 더 볼 것을 적을 수 있는 단계 */
export const CRITERIA = ['writeTests', 'checkTests', 'review'] as const;
export type Criteria = Partial<Record<(typeof CRITERIA)[number], string[]>>;

export interface NotifyConfig { type: 'none' | 'windows' }

export interface Config {
  version: 1;
  /** engines/ 아래의 폴더 이름. 비우면 웹 */
  engine?: string;
  /** 게임 화면의 비율. 비우면 게임의 설정에서 찾고, 못 찾으면 16:9 */
  ratio?: Ratio;
  mainBranch: string;
  docs: { design: string; specs: string; tasks: string };
  paths: {
    /** 구현 AI가 고쳐도 되는 경로 */
    editable: string[];
    /** editable 안에 있어도 고치면 안 되는 경로 */
    protected: string[];
    /** 테스트 작성 AI만 고치는 경로 */
    tests: string[];
    /** 건드리면 무거움이 되는 경로 */
    heavy: string[];
    /** 두 갈래를 합칠 수 없어 에디터로만 바꾸는 파일. 파일마다 잠그고, 잠근 작업만 바꾼다. */
    exclusive?: string[];
  };
  commands: {
    /** 새 워크트리에서 한 번 실행한다. */
    setup?: Command;
    /** 먼저 쓴 테스트만 골라 실행한다. {files}에 파일 경로가 들어간다. */
    runTests?: Command;
    /** 적힌 순서대로 실행한다. 싼 것부터 적는다. */
    checks: Command[];
  };
  /** 화면이 없는 프로젝트는 비운다. start와 url의 {port}에는 슬롯마다 다른 포트가 들어간다. */
  screen?: { start: string; url: string; guide: string };
  roles: Record<Role, RoleConfig>;
  /** 이 게임에서만 더 보는 기준. 그 단계의 AI에게 기본 기준과 함께 준다. */
  criteria?: Criteria;
  slots: number;
  maxAttempts: number;
  notify: NotifyConfig;
}

/** 설정이나 폴더 상태가 맞지 않아 시작할 수 없음 */
export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(problems.join('\n'));
    this.problems = problems;
  }
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 값을 하나씩 꺼내며 틀린 곳을 모은다. 틀리면 임시값을 돌려주므로 problems가 비었을 때만 결과를 쓴다. */
class Reader {
  readonly problems: string[] = [];

  add(at: string, message: string): void {
    this.problems.push(`${at}: ${message}`);
  }

  /** 오타를 놓치지 않게 모르는 이름도 알린다. */
  object(value: unknown, at: string, keys: string[]): Json {
    if (!isObject(value)) {
      this.add(at, value === undefined ? '없음' : '{ } 형식이어야 함');
      return {};
    }
    for (const key of Object.keys(value)) if (!keys.includes(key)) this.add(at === CONFIG_FILE ? key : `${at}.${key}`, '모르는 항목');
    return value;
  }

  text(value: unknown, at: string): string {
    if (typeof value === 'string' && value.trim()) return value;
    this.add(at, value === undefined ? '없음' : '빈칸이 아닌 글자여야 함');
    return '';
  }

  oneOf<T extends string>(value: unknown, at: string, choices: readonly T[]): T {
    if (choices.includes(value as T)) return value as T;
    this.add(at, `${choices.join(', ')} 중 하나여야 함`);
    return choices[0];
  }

  count(value: unknown, at: string, max: number): number {
    if (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max) return value as number;
    this.add(at, `1~${max} 사이의 정수여야 함`);
    return 1;
  }

  list(value: unknown, at: string): unknown[] {
    if (Array.isArray(value)) return value;
    this.add(at, value === undefined ? '없음' : '[ ] 목록이어야 함');
    return [];
  }

  path(value: unknown, at: string): string {
    const path = this.text(value, at);
    const problem = path && pathProblem(path);
    if (problem) this.add(at, `${problem} (${path})`);
    return path;
  }

  paths(value: unknown, at: string): string[] {
    return this.list(value, at).map((item, index) => this.path(item, `${at}[${index}]`));
  }
}

function readModel(reader: Reader, value: Json, at: string): ModelChoice {
  return {
    provider: reader.oneOf(value.provider, `${at}.provider`, PROVIDERS),
    model: reader.text(value.model, `${at}.model`),
    ...(value.effort === undefined ? {} : { effort: reader.text(value.effort, `${at}.effort`) }),
  };
}

function readRole(reader: Reader, value: unknown, at: string): RoleConfig {
  const role = reader.object(value, at, ['provider', 'model', 'effort', 'fallback']);
  const fallback = role.fallback === undefined ? [] : reader.list(role.fallback, `${at}.fallback`);
  return {
    ...readModel(reader, role, at),
    fallback: fallback.map((item, index) => {
      const place = `${at}.fallback[${index}]`;
      return readModel(reader, reader.object(item, place, ['provider', 'model', 'effort']), place);
    }),
  };
}

function readStop(reader: Reader, value: unknown, at: string): Stop {
  const stop = reader.object(value, at, ['text', 'rule']);
  return { text: reader.text(stop.text, `${at}.text`), ...(stop.rule === undefined ? {} : { rule: reader.text(stop.rule, `${at}.rule`) }) };
}

function readCriteria(reader: Reader, value: unknown): Criteria {
  const criteria = reader.object(value, 'criteria', [...CRITERIA]);
  return Object.fromEntries(CRITERIA.filter((step) => criteria[step] !== undefined).map((step) => (
    [step, reader.list(criteria[step], `criteria.${step}`).map((item, index) => reader.text(item, `criteria.${step}[${index}]`))]
  )));
}

function readCommand(reader: Reader, value: unknown, at: string): Command {
  const command = reader.object(value, at, ['name', 'run', 'timeoutMinutes', 'about', 'stops']);
  return {
    name: reader.text(command.name, `${at}.name`),
    run: reader.text(command.run, `${at}.run`),
    timeoutMinutes: command.timeoutMinutes === undefined ? 10 : reader.count(command.timeoutMinutes, `${at}.timeoutMinutes`, 120),
    ...(command.about === undefined ? {} : { about: reader.text(command.about, `${at}.about`) }),
    ...(command.stops === undefined ? {} : { stops: reader.list(command.stops, `${at}.stops`).map((item, index) => readStop(reader, item, `${at}.stops[${index}]`)) }),
  };
}

function readNotify(reader: Reader, value: unknown): NotifyConfig {
  // 디스코드 알림은 없앴다. 예전 설정도 열리게 윈도우 알림으로 읽는다.
  const old = (value as { type?: unknown } | undefined)?.type === 'discord';
  const notify = reader.object(value, 'notify', old ? ['type', 'webhookEnv'] : ['type']);
  return { type: old ? 'windows' : reader.oneOf(notify.type, 'notify.type', ['none', 'windows']) };
}

const ENGINES = join(dirname(dirname(import.meta.dirname)), 'engines');
/** 명령에 적은 {engine}은 그 엔진의 폴더다. 컴퓨터마다 다른 경로를 설정에 남기지 않는다. */
const inEngine = (command: Command, engine = 'web'): Command => ({ ...command, run: command.run.replaceAll('{engine}', join(ENGINES, engine).replaceAll('\\', '/')) });

export function parseConfig(text: string): Config {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    // JSON.parse의 메시지는 파일 내용을 담을 수 있어 위치만 남긴다.
    const place = /line \d+ column \d+/.exec(String(error))?.[0];
    throw new ConfigError([`JSON 형식이 아님${place ? ` (${place})` : ''}`]);
  }
  const reader = new Reader();
  const root = reader.object(json, CONFIG_FILE, ['version', 'engine', 'ratio', 'mainBranch', 'docs', 'paths', 'commands', 'screen', 'roles', 'criteria', 'slots', 'maxAttempts', 'notify']);
  if (root.version !== 1) reader.add('version', '1이어야 함');
  const docs = reader.object(root.docs, 'docs', ['design', 'specs', 'tasks']);
  const paths = reader.object(root.paths, 'paths', ['editable', 'protected', 'tests', 'heavy', 'exclusive']);
  const commands = reader.object(root.commands, 'commands', ['setup', 'runTests', 'checks']);
  const roles = reader.object(root.roles, 'roles', [...ROLES]);

  const engine = root.engine === undefined ? undefined : reader.text(root.engine, 'engine');
  if (engine && !(/^\w+$/.test(engine) && existsSync(join(ENGINES, engine)))) reader.add('engine', '모르는 엔진임');

  const config: Config = {
    version: 1,
    ...(engine === undefined ? {} : { engine }),
    ...(root.ratio === undefined ? {} : { ratio: reader.oneOf(root.ratio, 'ratio', RATIO_NAMES) }),
    mainBranch: reader.text(root.mainBranch, 'mainBranch'),
    docs: {
      design: reader.path(docs.design, 'docs.design'),
      specs: reader.path(docs.specs, 'docs.specs'),
      tasks: reader.path(docs.tasks, 'docs.tasks'),
    },
    paths: {
      editable: reader.paths(paths.editable, 'paths.editable'),
      protected: reader.paths(paths.protected, 'paths.protected'),
      tests: reader.paths(paths.tests, 'paths.tests'),
      heavy: reader.paths(paths.heavy, 'paths.heavy'),
      ...(paths.exclusive === undefined ? {} : { exclusive: reader.paths(paths.exclusive, 'paths.exclusive') }),
    },
    commands: {
      ...(commands.setup === undefined ? {} : { setup: readCommand(reader, commands.setup, 'commands.setup') }),
      ...(commands.runTests === undefined ? {} : { runTests: readCommand(reader, commands.runTests, 'commands.runTests') }),
      checks: reader.list(commands.checks, 'commands.checks').map((item, index) => readCommand(reader, item, `commands.checks[${index}]`)),
    },
    roles: Object.fromEntries(ROLES.map((role) => {
      const source = role === 'answer' && roles.answer === undefined ? 'review' : role; // 예전 설정에는 answer가 없다.
      return [role, readRole(reader, roles[source], `roles.${source}`)];
    })) as Record<Role, RoleConfig>,
    ...(root.criteria === undefined ? {} : { criteria: readCriteria(reader, root.criteria) }),
    slots: reader.count(root.slots, 'slots', 8),
    maxAttempts: reader.count(root.maxAttempts, 'maxAttempts', 10),
    notify: readNotify(reader, root.notify),
  };
  if (root.screen !== undefined) {
    const screen = reader.object(root.screen, 'screen', ['start', 'url', 'guide']);
    config.screen = {
      // 켜는 방법을 엔진이 아는 게임은 적지 않는다.
      start: engine && screen.start === undefined ? '' : reader.text(screen.start, 'screen.start'),
      url: engine && screen.url === undefined ? '' : reader.text(screen.url, 'screen.url'),
      guide: reader.text(screen.guide, 'screen.guide'),
    };
    const { start, url } = config.screen;
    if (url && !URL.canParse(url.replaceAll('{port}', '80'))) reader.add('screen.url', '주소 형식이 아님');
    if (config.slots > 1 && start && url && !(start.includes('{port}') && url.includes('{port}'))) {
      reader.add('screen', '슬롯이 2개 이상이면 start와 url에 {port}를 넣어야 함. 동시에 도는 작업끼리 포트가 겹친다');
    }
  }
  if (config.commands.runTests?.run && !config.commands.runTests.run.includes('{files}')) reader.add('commands.runTests.run', '{files}가 있어야 함');
  if (Array.isArray(paths.editable) && paths.editable.length === 0) reader.add('paths.editable', '하나 이상 필요함');
  if (Array.isArray(commands.checks) && commands.checks.length === 0) reader.add('commands.checks', '하나 이상 필요함. 검사 없이 합치지 않는다');
  if (reader.problems.length > 0) throw new ConfigError(reader.problems);
  const { setup, runTests, checks } = config.commands;
  config.commands = { ...(setup ? { setup: inEngine(setup, engine) } : {}), ...(runTests ? { runTests: inEngine(runTests, engine) } : {}), checks: checks.map((check) => inEngine(check, engine)) };
  return config;
}

/** 설정에 적은 폴더와 깃 상태가 실제와 맞는지 본다. */
function projectProblems(root: string, config: Config): string[] {
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const problems: string[] = [];
  for (const [name, path] of Object.entries(config.docs)) {
    if (!existsSync(join(root, path)) || !statSync(join(root, path)).isDirectory()) problems.push(`docs.${name}: 폴더가 없음 (${path})`);
  }
  const top = git('rev-parse', '--show-prefix');
  if (top.error) return [...problems, `git을 실행할 수 없음: ${top.error.message}`];
  if (top.status !== 0) return [...problems, '깃 저장소가 아님'];
  if (top.stdout.trim()) problems.push('깃 저장소의 맨 위 폴더가 아님');
  if (git('rev-parse', '--verify', '--quiet', `refs/heads/${config.mainBranch}`).status !== 0) {
    problems.push(`mainBranch: ${config.mainBranch} 브랜치가 없거나 커밋이 없음`);
  }
  if (git('check-ignore', '-q', '.workflow/events.jsonl').status !== 0) problems.push('.gitignore에 .workflow/가 없음. 루프 기록이 커밋에 섞인다');
  return problems;
}

export function loadConfig(root: string, file = CONFIG_FILE): Config {
  const path = resolve(root, file);
  if (!existsSync(path)) throw new ConfigError([`설정 파일이 없음: ${path}`]);
  const config = parseConfig(readFileSync(path, 'utf8'));
  const problems = projectProblems(root, config);
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

/** 만드는 쪽과 검사하는 쪽이 얼마나 다른지. 같은 모델이어도 세션은 항상 나눈다. */
export function crossCheck(maker: ModelChoice, checker: ModelChoice): '다른 AI' | '다른 모델' | '같은 모델, 다른 세션' {
  if (maker.provider !== checker.provider) return '다른 AI';
  return maker.model === checker.model ? '같은 모델, 다른 세션' : '다른 모델';
}
