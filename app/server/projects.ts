// 프로젝트 목록, 새로 만들기, 있던 게임을 제자리에서 열기, 제대로 됐는지 확인하기, 설정 바꾸기
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { CONFIG_FILE, loadConfig, ROLES, type Config, type ModelChoice, type NotifyConfig, type Role } from '../../kit/loop/config.ts';
import { capture, SHOTS_FOLDER, startScreen } from '../../kit/loop/screen.ts';
import { allowEditing, EngineProblem, type Can, type Engine, type Version, type Way } from '../../engines/common.ts';
import { DEFAULT, ENGINES, loadEngines } from '../../engines/index.ts';
import { USUAL, type Ratio } from '../../engines/ratio.ts';
import { initProject } from '../../kit/loop/setup.ts';
import { runningLoop } from '../../kit/loop/store.ts';
import { commitFiles, GAMES, git, HOME, Problem, readJson, writeJson, writeText } from './files.ts';

export interface Game { id: string; name: string; root: string }
interface Entry { id: string; root: string; openedAt: number; hidden?: boolean }

const engines = await loadEngines();
const templatesOf = (engine: string): string => join(ENGINES, engine, 'templates');
const LIST = join(HOME, 'projects.json');
const NOTES = '.workflow/atelio.json';

// ---- 목록 ----

const same = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** 목록에서 제거한 것까지 */
function every(): Entry[] {
  const list = readJson<Entry[]>(LIST) ?? [];
  // 기본 위치에 있는 것은 목록 파일이 없어져도 다시 찾는다.
  const near = existsSync(GAMES) ? readdirSync(GAMES).map((id) => join(GAMES, id)).filter((root) => existsSync(join(root, CONFIG_FILE)) && !list.some((item) => same(item.root, root))) : [];
  if (near.length > 0) {
    for (const root of near) list.push({ id: freeId(basename(root), list), root, openedAt: statSync(join(root, CONFIG_FILE)).mtimeMs });
    writeJson(LIST, list);
  }
  return list;
}
const entries = (): Entry[] => every().filter(({ hidden }) => !hidden);

function freeId(name: string, list: Entry[]): string {
  const base = name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 30) || 'game';
  let id = base;
  for (let index = 2; list.some((item) => item.id === id); index += 1) id = `${base}-${index}`;
  return id;
}

/** 설정에 적힌 엔진. 준비되지 않은 폴더면 이 폴더를 알아보는 엔진 */
const engineFor = (root: string): Engine | undefined => { const config = readJson<Config>(join(root, CONFIG_FILE)); return config ? engines.get(config.engine ?? DEFAULT) : [...engines.values()].find((engine) => engine.looks(root)); };
const titleOf = (root: string): string | undefined => engineFor(root)?.titleOf(root);
const nameOf = ({ root, id }: Entry): string => readJson<{ name?: string }>(join(root, NOTES))?.name ?? titleOf(root) ?? id;

export const listGames = (): Game[] => entries().filter(({ root }) => existsSync(join(root, CONFIG_FILE))).map((item) => ({ id: item.id, root: item.root, name: nameOf(item) }));

export function findGame(id: string): Game {
  const game = listGames().find((item) => item.id === id);
  if (!game) throw new Problem('게임을 찾을 수 없음');
  return game;
}

/** 최근에 연 것부터. 폴더가 없어진 것도 알려 준다. */
export const recent = () => entries().sort((a, b) => b.openedAt - a.openedAt).map((item) => {
  const found = existsSync(join(item.root, CONFIG_FILE));
  const cover = statSync(join(item.root, '.workflow/cover.png'), { throwIfNoEntry: false });
  return { id: item.id, root: item.root, openedAt: item.openedAt, name: found ? nameOf(item) : basename(item.root), found, ...(cover ? { cover: Math.round(cover.mtimeMs) } : {}) };
});

export function touch(id: string): void {
  const list = every();
  const item = list.find((one) => one.id === id);
  if (item) letEdit(item.root);
  if (item) writeJson(LIST, list.map((one) => (one === item ? { ...one, openedAt: Date.now() } : one)));
}

/** 전에 만든 게임에는 씬이나 블루프린트를 바꾸지 말라고 적혀 있다. 열 때 풀고 커밋한다. 다른 갈래에 있거나 그 파일을 고치는 중이면 다음에 한다. */
function letEdit(root: string): void {
  try {
    const { engine, mainBranch } = loadConfig(root);
    const editing = engines.get(engine ?? DEFAULT)?.editing;
    if (!editing || git(root, 'branch', '--show-current').trim() !== mainBranch || git(root, 'status', '--porcelain', '--', CONFIG_FILE, 'AGENTS.md').trim()) return;
    const files = allowEditing(root, editing);
    if (files.length > 0) commitFiles(root, files, 'AI가 에디터로 씬과 에셋을 바꿀 수 있게 함');
  } catch { /* 설정이나 엔진에 문제가 있으면 게임을 열 때 알린다. */ }
}

/** 목록에서만 뺀다. 폴더는 그대로 둔다. 기본 위치에 있는 것이 다시 찾아지지 않게 지우지 않고 숨긴다. 폴더를 다시 열면 돌아온다. */
export function forget(id: string, hidden = true): void {
  const item = every().find((one) => one.id === id);
  if (hidden && item && runningLoop(item.root) !== undefined) throw new Problem('루프 실행 중. 중지 후 제거 가능');
  writeJson(LIST, every().map(({ hidden: was, ...one }) => ((one.id === id ? hidden : was) ? { ...one, hidden: true } : one)));
}

function register(root: string, name: string): Game {
  const list = every();
  const known = list.find((item) => same(item.root, root));
  const entry = known ?? { id: freeId(basename(root), list), root, openedAt: 0 };
  writeJson(LIST, [...list.filter((item) => item !== known), { id: entry.id, root: entry.root, openedAt: Date.now() }]);
  if (name) writeJson(join(root, NOTES), { ...readJson<object>(join(root, NOTES)), name });
  return { id: entry.id, root, name: nameOf(entry) };
}

export function saveCover(game: Game, image: Buffer): void {
  writeText(join(game.root, '.workflow/cover.png'), image);
}

// ---- 템플릿과 설정 ----

export interface EngineView { id: string; name: string; hint: string; can: Can; versions: Version[]; missing?: string; note?: string; options: ReturnType<typeof optionsOf>; templates: { id: string; name: string; about: string; how: string; order: number; cover: boolean }[] }
export const templates = (): EngineView[] => [...engines].map(([id, engine]) => ({
  id, name: engine.name, hint: engine.hint, can: engine.can, versions: engine.versions(), ...(engine.missing ? { missing: engine.missing } : {}), ...(engine.note ? { note: engine.note } : {}), options: optionsOf(commonConfig(id)),
  templates: readdirSync(templatesOf(id)).flatMap((template) => {
    const about = readJson<{ name: string; about: string; how: string; order: number }>(join(templatesOf(id), template, 'template.json'));
    return about ? [{ id: template, ...about, cover: existsSync(join(templatesOf(id), template, 'cover.png')) }] : [];
  }).sort((one, other) => one.order - other.order),
}));
const commonConfig = (engine: string): Config => readJson<Config>(join(templatesOf(engine), '_common', CONFIG_FILE))!;

export interface Options { slots?: number; roles?: Partial<Record<Role, ModelChoice>>; heavy?: string[]; notify?: NotifyConfig['type']; ratio?: Ratio }

export const optionsOf = (config: Config): Required<Omit<Options, 'ratio'>> & Pick<Options, 'ratio'> => ({
  ...(config.ratio ? { ratio: config.ratio } : {}),
  slots: config.slots, roles: Object.fromEntries(ROLES.map((role) => [role, { provider: config.roles[role].provider, model: config.roles[role].model, ...(config.roles[role].effort ? { effort: config.roles[role].effort } : {}) }])) as Record<Role, ModelChoice>,
  heavy: config.paths.heavy, notify: config.notify.type,
});

/** 설정 파일에서 고른 것만 바꾼다. 모르는 항목은 그대로 둔다. */
function applyOptions(root: string, options: Options): void {
  const file = join(root, CONFIG_FILE);
  const config = JSON.parse(readFileSync(file, 'utf8')) as { slots: number; roles: Record<string, object>; paths: { heavy: string[] }; notify: { type: string }; ratio?: string };
  if (options.slots !== undefined) config.slots = options.slots;
  for (const [role, choice] of Object.entries(options.roles ?? {})) config.roles[role] = { ...config.roles[role], ...choice };
  if (options.heavy) config.paths.heavy = options.heavy.map((line) => line.trim().replaceAll('\\', '/')).filter(Boolean);
  if (options.notify && options.notify !== config.notify.type) config.notify = { type: options.notify };
  if (options.ratio) config.ratio = options.ratio;
  writeJson(file, config);
}

/** 기본값. 새 프로젝트 화면의 "자세히"에 채워 둔다. */
export const defaults = () => ({ location: readJson<{ location?: string }>(join(HOME, 'last.json'))?.location ?? GAMES, options: optionsOf(commonConfig(DEFAULT)) });

export function changeSettings(game: Game, name: string, options: Options): void {
  const file = join(game.root, CONFIG_FILE);
  const before = readFileSync(file, 'utf8');
  applyOptions(game.root, options);
  try {
    loadConfig(game.root);
  } catch (error) {
    writeText(file, before);
    throw error;
  }
  if (name.trim()) writeJson(join(game.root, NOTES), { ...readJson<object>(join(game.root, NOTES)), name: name.trim() });
  if (git(game.root, 'status', '--porcelain', '--', CONFIG_FILE).trim()) commitFiles(game.root, [CONFIG_FILE], '프로젝트 설정 바꿈');
}

// ---- 새로 만들기 ----

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const folderName = (name: string): string => name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 60);
const run = (root: string, ...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });

/** 이미 있는 이름이면 뒤에 번호를 붙인다. */
export function freeName(location: string, name: string): string {
  const base = folderName(name) || '새 게임';
  let free = base;
  for (let index = 2; existsSync(join(location, free)); index += 1) free = `${base} ${index}`;
  return free;
}

const ASCII = /^[\x20-\x7e]*$/;

export function createProject({ name, location = defaults().location, engine: engineId = DEFAULT, version, template = 'empty', split = true, options = {} }: { name: string; location?: string; engine?: string; version?: string; template?: string; /** 화면 분리 */ split?: boolean; options?: Options }): Game {
  let folder = folderName(name);
  if (!folder || RESERVED.test(folder)) throw new Problem('프로젝트 이름이 비어 있음');
  if (!isAbsolute(location)) throw new Problem('위치는 전체 경로로 입력. 예: C:\\게임');
  const engine = engines.get(engineId);
  if (!engine) throw new Problem('지원하지 않는 엔진');
  if (engine.latin && !ASCII.test(location)) throw new Problem(`${engine.name} 빌드는 한글 경로를 지원하지 않음. 영문 경로로 변경. 예: C:\\Games`);
  if (engine.latin && !ASCII.test(folder)) {
    folder = engine.latin;
    for (let count = 2; existsSync(join(location, folder)); count += 1) folder = `${engine.latin}-${count}`;
  }
  const known = engine.versions();
  if (engine.missing && known.length === 0) throw new Problem(engine.missing);
  const picked = known.find(({ id }) => id === version) ?? known.at(0);
  if (version && known.length > 0 && picked?.id !== version) throw new Problem(`${engine.name} ${version} 설치 안 됨`);
  const from = join(templatesOf(engineId), template);
  if ( !/^\w+$/.test(template) || !existsSync(join(from, 'template.json'))) throw new Problem('없는 템플릿');
  const root = join(location, folder);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Problem(`"${folder}" 폴더가 이미 있음. 이름을 바꾸거나 "프로젝트 열기" 사용`);
  const parent = existsSync(root);
  try {
    mkdirSync(root, { recursive: true });
  } catch (error) {
    throw new Problem(`폴더 생성 실패.  ${(error as Error).message}`);
  }
  try {
    cpSync(join(templatesOf(engineId), '_common'), root, { recursive: true });
    cpSync(from, root, { recursive: true, filter: (path) => !['template.json', 'cover.png'].includes(basename(path)) });
    const title = name.trim().replace(/[<>&]/g, '');
    const ratio = options.ratio ?? USUAL;
    engine.fill(root, title, picked?.id, ratio);
    if (!split) engine.unsplit(root);
    allowEditing(root, engine.editing);
    // {{분리}}로 시작하는 줄은 화면 분리를 쓸 때만 남긴다.
    writeText(join(root, 'AGENTS.md'), readFileSync(join(root, 'AGENTS.md'), 'utf8').split('\n').filter((line) => split || !line.startsWith('{{분리}}')).map((line) => line.replace('{{분리}}', '')).join('\n'));
    // 다른 저장소 안의 위치를 골랐어도 이 게임은 자기 기록을 따로 가진다.
    if (run(root, 'init', '-q', '-b', 'main').status !== 0) throw new Problem('깃 실행 실패. git-scm.com에서 설치 후 재시도');
    initProject(root, { skip: engine.skip });
    applyOptions(root, { ...options, ratio });
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', `${name.trim()} 시작`);
    loadConfig(root);
  } catch (error) {
    // 만들다 만 폴더를 남기지 않는다. 이 함수가 만든 것만 지운다.
    if (parent) for (const item of readdirSync(root)) rmSync(join(root, item), { recursive: true, force: true });
    else rmSync(root, { recursive: true, force: true });
    const text = (error as Error).message;
    if (/user\.(name|email)|tell me who you are/i.test(text)) throw new Problem('깃 사용자 정보 없음. 터미널에서 git config --global user.name "이름"과 user.email "메일" 실행 후 재시도');
    throw error;
  }
  writeJson(join(HOME, 'last.json'), { location });
  const game = register(root, name.trim());
  if (existsSync(join(from, 'cover.png'))) cpSync(join(from, 'cover.png'), join(root, '.workflow/cover.png'));
  verify(game);
  return game;
}

// ---- 있던 게임을 제자리에서 열기 ----

/** 있던 게임에는 구조를 가정하지 않는 검사를 쓴다. */
const SKIP = ['checks/rules.mjs'];

/** 이 폴더의 게임을 켤 줄 아는 엔진과 켜는 방법 */
function wayOf(root: string): [string, Way] | [] {
  for (const [id, engine] of engines) {
    try {
      const way = engine.detect(root);
      if (way) return [id, way];
    } catch (error) {
      throw error instanceof EngineProblem ? new Problem(error.message) : error;
    }
  }
  return [];
}

/** 폴더를 열면 무엇이 더해지는지. 아무것도 바꾸지 않는다. */
export function inspect(path: string) {
  const root = resolve(path.trim().replace(/^"|"$/g, ''));
  if (!path.trim() || !statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Problem('폴더 없음. 경로를 확인하거나 폴더 다시 선택');
  if (existsSync(join(root, CONFIG_FILE))) return { root, name: titleOf(root) ?? basename(root), ready: true as const };
  const [engineId, way] = wayOf(root);
  if (!engineId || !way) {
    const looks = (folder: string): boolean => [...engines.values()].some((engine) => engine.looks(folder));
    const inside = readdirSync(root, { withFileTypes: true }).find((entry) => entry.isDirectory() && looks(join(root, entry.name)));
    throw new Problem(inside ? `게임 폴더의 상위 폴더. 안에 있는 "${inside.name}" 폴더 선택` : `게임 없음. ${[...engines.values()].map(({ name, hint }) => `${name}은 ${hint}`).join(', ')}이 있는 폴더 선택`);
  }
  const prefix = run(root, 'rev-parse', '--show-prefix');
  if (prefix.error) throw new Problem('깃 실행 실패. git-scm.com에서 설치 후 재시도');
  let repository = prefix.status === 0;
  if (repository && prefix.stdout.trim()) {
    // 바깥 저장소가 이 폴더를 빼 두었으면 따로 기록해도 섞이지 않는다.
    if (run(root, 'check-ignore', '-q', '.').status !== 0) throw new Problem(`상위 깃 저장소의 일부인 폴더. 최상위 폴더(${run(root, 'rev-parse', '--show-toplevel').stdout.trim()}) 열기`);
    repository = false;
  }
  const branch = repository ? run(root, 'symbolic-ref', '--short', '-q', 'HEAD').stdout.trim() : 'main';
  if (repository && !branch) throw new Problem('detached HEAD 상태. 브랜치로 체크아웃한 뒤 다시 열기');
  const commits = repository && run(root, 'rev-parse', '-q', '--verify', 'HEAD').status === 0;
  const changed = commits ? run(root, '-c', 'core.quotepath=off', 'status', '--porcelain').stdout.split('\n').filter(Boolean).length : 0;
  const ignore = !commits && way.ignore ? [{ file: '.gitignore', why: '기록에 남기지 않을 것(만들어진 파일)' }] : [];
  const add = ignore.concat(ownFiles(way), initProject(root, { dry: true, skip: SKIP }).done.map((file) => ({ file, why: whyOf(file) }))).filter(({ file }, index, all) => all.findIndex((other) => other.file === file) === index);
  return {
    root, name: titleOf(root) ?? basename(root), ready: false as const, how: way.how, engine: engines.get(engineId)!.name, version: way.version, ratio: engines.get(engineId)!.ratioOf(root), branch, repository, commits, changed,
    add: add.filter(({ file }) => !existsSync(join(root, file))), kept: add.filter(({ file }) => existsSync(join(root, file))).map(({ file }) => file).concat(initProject(root, { dry: true, skip: SKIP }).skipped),
    checks: way.checks,
  };
}

const whyOf = (file: string): string => (file.startsWith('docs/') ? '기획, 명세, 작업을 적는 곳' : file === CONFIG_FILE ? '루프 설정' : file.startsWith('checks/') ? '자동 검사' : /\.md$/.test(file) ? 'AI가 지킬 규칙' : '도구');
const ownFiles = (way: Way) => [...way.files.map(({ file, why }) => ({ file, why })), ...[CONFIG_FILE, 'AGENTS.md'].map((file) => ({ file, why: whyOf(file) }))];

/** 제자리에서 연다. 있던 파일은 하나도 바꾸지 않고, 커밋도 새로 넣은 파일만 한다. */
export function openProject(path: string, options: Options = {}): Game {
  const plan = inspect(path);
  const { root } = plan;
  if (plan.ready) {
    loadConfig(root);
    letEdit(root);
    const game = register(root, '');
    verify(game);
    return game;
  }
  const [engineId, way] = wayOf(root) as [string, Way];
  if (!plan.repository && run(root, 'init', '-q', '-b', 'main').status !== 0) throw new Problem('깃 초기화 실패');
  const added: string[] = [];
  const put = (file: string, text: string): void => {
    if (existsSync(join(root, file))) return;
    writeText(join(root, file), text);
    added.push(file);
  };
  if (!plan.commits) {
    // 첫 기록에는 지금 있는 게임만 넣는다. 그래야 무엇이 더해졌는지 나중에도 보인다.
    if (way.ignore) put('.gitignore', way.ignore);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--allow-empty', '-m', `${plan.name}: Atelio로 열기 전 모습`);
  }
  for (const { file, text } of way.files) put(file, text);
  put('AGENTS.md', `# 프로젝트 규칙\n\n무엇을 만드는지: ${plan.name}. ${way.rules}\n\n- 지금 코드의 구조와 쓰던 방식을 따른다. 새 라이브러리나 도구를 더하지 않는다.\n- 문서에 없는 기능은 만들지 않는다. 필요해 보이면 묻는다.\n- 요청과 관계없는 정리는 하지 않는다.\n\n기획, 명세, 작업 문서의 위치는 \`docs/README.md\`에 있다.\n`);
  const base = commonConfig(engineId);
  const ratio = engines.get(engineId)!.ratioOf(root);
  put(CONFIG_FILE, `${JSON.stringify({
    ...base, ...way.config, ...(ratio ? { ratio } : {}), mainBranch: plan.branch,
  }, null, 2)}\n`);
  added.push(...initProject(root, { exclude: true, skip: SKIP }).done);
  allowEditing(root, engines.get(engineId)!.editing);
  applyOptions(root, options);
  commitFiles(root, [...new Set(added)], `Atelio로 열기: 워크플로우 키트의 문서, 설정, 검사 ${new Set(added).size}개를 더함\n\n있던 파일은 바꾸지 않았다.`);
  loadConfig(root);
  const game = register(root, plan.name);
  verify(game);
  return game;
}

// ---- 제대로 됐는지 확인하기 ----

export interface Check { name: string; state: 'wait' | 'now' | 'ok' | 'bad'; problem?: string }
export interface Setup { at: number; done: boolean; checks: Check[] }

const setupFile = (root: string): string => join(root, '.workflow/setup.json');
export const setupOf = (game: Game): Setup | undefined => readJson<Setup>(setupFile(game.root));
const checking = new Set<string>();

function shell(command: string, cwd: string, minutes = 3): Promise<{ ok: boolean; text: string }> {
  return new Promise((done) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true, timeout: minutes * 60_000 });
    let text = '';
    const read = (chunk: string): void => { text = (text + chunk).slice(-4000); };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    child.on('error', (error) => done({ ok: false, text: error.message }));
    child.on('close', (code) => done({ ok: code === 0, text: text.trim() }));
  });
}
const tail = (text: string): string => text.split('\n').filter(Boolean).slice(-6).join('\n');

const STEPS: { name: string; run: (game: Game) => Promise<string> | string }[] = [
  { name: '폴더와 깃 기록', run: ({ root }) => (same(realpathSync(root), realpathSync(git(root, 'rev-parse', '--show-toplevel').trim())) && git(root, 'log', '-1', '--format=%h').trim() ? '' : '깃 기록을 읽을 수 없음') },
  {
    name: '설정과 문서', run: ({ root }) => {
      const config = loadConfig(root);
      const branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
      if (branch !== config.mainBranch) return `지금 브랜치(${branch})가 설정의 브랜치(${config.mainBranch})와 다름. 루프는 ${config.mainBranch}에 합침`;
      const missing = Object.values(config.docs).filter((folder) => !existsSync(join(root, folder)));
      for (const folder of missing) mkdirSync(join(root, folder), { recursive: true });
      return run(root, 'check-ignore', '-q', '.workflow/x').status === 0 ? '' : '작업 기록 폴더(.workflow)가 커밋될 수 있음. .gitignore에 .workflow/ 추가';
    },
  },
  {
    name: '자동 검사', run: async ({ root }) => {
      const { commands } = loadConfig(root);
      if (commands.setup && !engineFor(root)!.prepared(root)) {
        const { ok, text } = await shell(commands.setup.run, root, commands.setup.timeoutMinutes);
        if (!ok) return `게임 준비 실패. \n${tail(text)}`;
      }
      for (const { name, run: command, timeoutMinutes } of commands.checks) {
        const { ok, text } = await shell(command, root, timeoutMinutes);
        if (!ok) return `"${name}" 검사가 현재 게임에서 실패. 합치기 불가. 플레이 화면에 "검사가 실패하는 것을 고쳐 줘" 입력\n${tail(text)}`;
      }
      return '';
    },
  },
  {
    name: '화면 캡처', run: async (game) => {
      const config = loadConfig(game.root);
      if (!config.screen) return '화면 실행 설정 없음';
      const opened = await startScreen(config, game.root, join(game.root, '.workflow/logs/setup-screen.log'));
      try {
        const { file, errors } = await capture(game.root, 'setup', ['wait:1500']);
        const cover = join(game.root, '.workflow/cover.png');
        if (!existsSync(cover)) cpSync(join(game.root, SHOTS_FOLDER, file), cover);
        return errors.length > 0 ? `게임 실행 중 오류. \n${errors.slice(0, 3).join('\n')}` : '';
      } finally {
        await opened.stop();
      }
    },
  },
  {
    name: 'Claude 로그인', run: async ({ root }) => {
      const { ok, text } = await shell('claude auth status', root, 1);
      const loggedIn = /"loggedIn":\s*true/.test(text);
      if (loggedIn) return '';
      return ok || /loggedIn/.test(text) ? 'Claude Code 로그인 안 됨.  터미널에서 claude 실행 후 로그인' : 'Claude Code 없음. claude.com/claude-code에서 설치 후 로그인';
    },
  },
];

/** 하나씩 확인하며 적는다. 플레이는 기다리지 않고 바로 할 수 있다. */
export function verify(game: Game): void {
  if (checking.has(game.root)) return;
  checking.add(game.root);
  const setup: Setup = { at: Date.now(), done: false, checks: STEPS.map(({ name }) => ({ name, state: 'wait' })) };
  const save = (): void => writeJson(setupFile(game.root), setup);
  (async () => {
    for (const [index, step] of STEPS.entries()) {
      setup.checks[index].state = 'now';
      save();
      let problem = '';
      try {
        problem = await step.run(game);
      } catch (error) {
        problem = `${{ '화면 캡처': '게임 화면 실행 실패. ', '설정과 문서': '설정 파일 오류. ' }[step.name] ?? '점검 중 오류. '}\n${(error as Error).message.slice(0, 500)}`;
      }
      setup.checks[index] = { name: step.name, state: problem ? 'bad' : 'ok', ...(problem ? { problem } : {}) };
      save();
    }
    setup.done = true;
    save();
  })().catch((error: Error) => console.error(error)).finally(() => checking.delete(game.root));
}

/** 확인하다가 꺼졌으면 다시 한다. */
export function resumeSetup(game: Game): void {
  const setup = setupOf(game);
  if (setup && !setup.done) verify(game);
}

export const settingsOf = (game: Game) => ({ name: game.name, root: game.root, options: optionsOf(loadConfig(game.root)), running: runningLoop(game.root) !== undefined, setup: setupOf(game) });
