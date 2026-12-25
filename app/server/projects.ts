// 프로젝트 목록, 새로 만들기, 있던 게임을 제자리에서 열기, 제대로 됐는지 확인하기, 설정 바꾸기
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { CONFIG_FILE, loadConfig, ROLES, type Config, type ModelChoice, type Role } from '../../kit/loop/config.ts';
import { capture, SHOTS_FOLDER, startScreen } from '../../kit/loop/screen.ts';
import { initProject } from '../../kit/loop/setup.ts';
import { runningLoop } from '../../kit/loop/store.ts';
import { commitFiles, GAMES, git, HOME, Problem, readJson, readText, ROOT, writeJson, writeText } from './files.ts';

export interface Game { id: string; name: string; root: string }
interface Entry { id: string; root: string; openedAt: number }

const TEMPLATES = join(ROOT, 'app/templates');
const LIST = join(HOME, 'projects.json');
const NOTES = '.workflow/atelio.json';

// ---- 목록 ----

const same = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase();

function entries(): Entry[] {
  const list = readJson<Entry[]>(LIST) ?? [];
  // 기본 위치에 있는 것은 목록 파일이 없어져도 다시 찾는다.
  const near = existsSync(GAMES) ? readdirSync(GAMES).map((id) => join(GAMES, id)).filter((root) => existsSync(join(root, CONFIG_FILE)) && !list.some((item) => same(item.root, root))) : [];
  if (near.length > 0) {
    for (const root of near) list.push({ id: freeId(basename(root), list), root, openedAt: statSync(join(root, CONFIG_FILE)).mtimeMs });
    writeJson(LIST, list);
  }
  return list;
}

function freeId(name: string, list: Entry[]): string {
  const base = name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 30) || 'game';
  let id = base;
  for (let index = 2; list.some((item) => item.id === id); index += 1) id = `${base}-${index}`;
  return id;
}

const titleOf = (root: string): string | undefined => /<title>([^<]+)<\/title>/.exec(readText(join(root, 'index.html')) ?? '')?.[1].trim();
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
  const list = entries();
  const item = list.find((one) => one.id === id);
  if (item) writeJson(LIST, list.map((one) => (one === item ? { ...one, openedAt: Date.now() } : one)));
}

/** 목록에서만 뺀다. 폴더는 그대로 둔다. 기본 위치에 있는 것은 다시 찾아지므로 폴더가 없을 때만 뺄 수 있다. */
export const forget = (id: string): void => writeJson(LIST, entries().filter((item) => item.id !== id));

function register(root: string, name: string): Game {
  const list = entries();
  const known = list.find((item) => same(item.root, root));
  const entry = known ?? { id: freeId(basename(root), list), root, openedAt: 0 };
  writeJson(LIST, [...list.filter((item) => item !== known), { ...entry, openedAt: Date.now() }]);
  if (name) writeJson(join(root, NOTES), { ...readJson<object>(join(root, NOTES)), name });
  return { id: entry.id, root, name: nameOf(entry) };
}

export function saveCover(game: Game, image: Buffer): void {
  writeText(join(game.root, '.workflow/cover.png'), image);
}

// ---- 템플릿과 설정 ----

export const templates = () => readdirSync(TEMPLATES, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name: engine }) => ({
  id: engine, name: readJson<{ name: string }>(join(TEMPLATES, engine, 'engine.json'))?.name ?? engine,
  templates: readdirSync(join(TEMPLATES, engine)).flatMap((id) => {
    const about = readJson<{ name: string; about: string; how: string; order: number }>(join(TEMPLATES, engine, id, 'template.json'));
    return about ? [{ id, ...about, cover: existsSync(join(TEMPLATES, engine, id, 'cover.png')) }] : [];
  }).sort((a, b) => a.order - b.order),
}));

export interface Options { slots?: number; roles?: Partial<Record<Role, ModelChoice>>; heavy?: string[]; notify?: 'windows' | 'none' }

export const optionsOf = (config: Config): Required<Options> => ({
  slots: config.slots, roles: Object.fromEntries(ROLES.map((role) => [role, { provider: config.roles[role].provider, model: config.roles[role].model, ...(config.roles[role].effort ? { effort: config.roles[role].effort } : {}) }])) as Record<Role, ModelChoice>,
  heavy: config.paths.heavy, notify: config.notify.type === 'none' ? 'none' : 'windows',
});

/** 설정 파일에서 고른 것만 바꾼다. 모르는 항목은 그대로 둔다. */
function applyOptions(root: string, options: Options): void {
  const file = join(root, CONFIG_FILE);
  const config = JSON.parse(readFileSync(file, 'utf8')) as { slots: number; roles: Record<string, object>; paths: { heavy: string[] }; notify: { type: string } };
  if (options.slots !== undefined) config.slots = options.slots;
  for (const [role, choice] of Object.entries(options.roles ?? {})) config.roles[role] = { ...config.roles[role], ...choice };
  if (options.heavy) config.paths.heavy = options.heavy.map((line) => line.trim().replaceAll('\\', '/')).filter(Boolean);
  if (options.notify && (options.notify === 'none' || config.notify.type === 'none')) config.notify = { type: options.notify };
  writeJson(file, config);
}

/** 기본값. 새 프로젝트 화면의 "자세히"에 채워 둔다. */
export const defaults = () => ({ location: readJson<{ location?: string }>(join(HOME, 'last.json'))?.location ?? GAMES, options: optionsOf(readJson<Config>(join(TEMPLATES, 'web/_common', CONFIG_FILE))!) });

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

export function createProject({ name, location = defaults().location, engine = 'web', template = 'empty', options = {} }: { name: string; location?: string; engine?: string; template?: string; options?: Options }): Game {
  const folder = folderName(name);
  if (!folder || RESERVED.test(folder)) throw new Problem('프로젝트 이름을 적어 주세요');
  if (!isAbsolute(location)) throw new Problem('만들 위치를 전체 경로로 적어 주세요. 예: C:\\게임');
  const from = join(TEMPLATES, engine, template);
  if (!/^\w+$/.test(engine) || !/^\w+$/.test(template) || !existsSync(join(from, 'template.json'))) throw new Problem('고른 템플릿이 없어요');
  const root = join(location, folder);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Problem(`"${folder}" 폴더가 이미 있어요. 이름을 바꾸거나 "기존 게임 열기"로 열어 주세요`);
  const parent = existsSync(root);
  try {
    mkdirSync(root, { recursive: true });
  } catch (error) {
    throw new Problem(`그 위치에 폴더를 만들 수 없어요. ${(error as Error).message}`);
  }
  try {
    cpSync(join(TEMPLATES, engine, '_common'), root, { recursive: true });
    cpSync(from, root, { recursive: true, filter: (path) => !['template.json', 'cover.png'].includes(basename(path)) });
    const title = name.trim().replace(/[<>&]/g, '');
    for (const file of ['index.html', 'AGENTS.md']) if (existsSync(join(root, file))) writeText(join(root, file), readFileSync(join(root, file), 'utf8').replaceAll('{{이름}}', title));
    // 다른 저장소 안의 위치를 골랐어도 이 게임은 자기 기록을 따로 가진다.
    if (run(root, 'init', '-q', '-b', 'main').status !== 0) throw new Problem('깃을 실행할 수 없어요. git-scm.com에서 깃을 설치한 뒤 다시 해 주세요');
    initProject(root);
    applyOptions(root, options);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', `${name.trim()} 시작`);
    loadConfig(root);
  } catch (error) {
    // 만들다 만 폴더를 남기지 않는다. 이 함수가 만든 것만 지운다.
    if (parent) for (const item of readdirSync(root)) rmSync(join(root, item), { recursive: true, force: true });
    else rmSync(root, { recursive: true, force: true });
    const text = (error as Error).message;
    if (/user\.(name|email)|tell me who you are/i.test(text)) throw new Problem('깃에 이름이 없어 첫 기록을 남길 수 없어요. 터미널에서 git config --global user.name "이름"과 user.email "메일"을 한 번 실행해 주세요');
    throw error;
  }
  writeJson(join(HOME, 'last.json'), { location });
  const game = register(root, name.trim());
  if (existsSync(join(from, 'cover.png'))) cpSync(join(from, 'cover.png'), join(root, '.workflow/cover.png'));
  verify(game);
  return game;
}

// ---- 있던 게임을 제자리에서 열기 ----

/** 있던 게임에는 구조를 가정하지 않는 검사(atelio-check)를 쓴다. */
const SKIP = ['checks/rules.mjs'];

interface Way { how: string; screen: NonNullable<Config['screen']>; setup?: string; test?: string; serve: boolean }

/** 이 게임을 어떻게 띄우는지 알아낸다. */
function wayOf(root: string): Way | undefined {
  const pack = readJson<{ scripts?: Record<string, string>; devDependencies?: object; dependencies?: object }>(join(root, 'package.json'));
  const guide = '첫 화면을 열고 `wait:1500` 뒤에 찍는다. `press`, `hold`, `click`, `point`로 조작하고, 보기 힘든 장면은 `run:`으로 만든다.';
  const url = 'http://127.0.0.1:{port}/';
  const test = pack?.scripts?.test && !/no test specified/.test(pack.scripts.test) ? 'npm test' : undefined;
  const needs = Object.keys({ ...pack?.dependencies, ...pack?.devDependencies }).length > 0;
  const setup = needs ? (existsSync(join(root, 'package-lock.json')) ? 'npm ci' : 'npm install') : undefined;
  const dev = pack?.scripts?.dev ?? '';
  if (/\bvite\b/.test(dev)) return { how: 'npm run dev (Vite)', screen: { start: 'npm run dev -- --port {port} --strictPort --host 127.0.0.1', url, guide }, setup, test, serve: false };
  if (existsSync(join(root, 'index.html'))) return { how: 'index.html을 그대로 열기', screen: { start: 'node tools/atelio-serve.mjs {port}', url, guide }, ...(test ? { setup } : {}), test, serve: true };
  return undefined;
}

/** 폴더를 열면 무엇이 더해지는지. 아무것도 바꾸지 않는다. */
export function inspect(path: string) {
  const root = resolve(path.trim().replace(/^"|"$/g, ''));
  if (!path.trim() || !statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Problem('그 폴더를 찾을 수 없어요');
  if (existsSync(join(root, CONFIG_FILE))) return { root, name: titleOf(root) ?? basename(root), ready: true as const };
  const way = wayOf(root);
  if (!way) {
    const inside = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, 'index.html'))).map(({ name }) => name);
    throw new Problem(inside.length > 0 ? `여기에는 index.html이 없어요. 안에 있는 "${inside[0]}" 폴더를 골라 주세요` : '웹 게임을 찾지 못했어요. index.html이 있는 폴더를 골라 주세요');
  }
  const prefix = run(root, 'rev-parse', '--show-prefix');
  if (prefix.error) throw new Problem('깃을 실행할 수 없어요. git-scm.com에서 깃을 설치한 뒤 다시 해 주세요');
  let repository = prefix.status === 0;
  if (repository && prefix.stdout.trim()) {
    // 바깥 저장소가 이 폴더를 빼 두었으면 따로 기록해도 섞이지 않는다.
    if (run(root, 'check-ignore', '-q', '.').status !== 0) throw new Problem(`이 폴더는 더 큰 깃 저장소의 일부예요. 맨 위 폴더(${run(root, 'rev-parse', '--show-toplevel').stdout.trim()})를 열어 주세요`);
    repository = false;
  }
  const branch = repository ? run(root, 'symbolic-ref', '--short', '-q', 'HEAD').stdout.trim() : 'main';
  if (repository && !branch) throw new Problem('깃이 브랜치 위에 있지 않아요. 쓰던 브랜치로 옮긴 뒤 다시 열어 주세요');
  const commits = repository && run(root, 'rev-parse', '-q', '--verify', 'HEAD').status === 0;
  const changed = commits ? run(root, '-c', 'core.quotepath=off', 'status', '--porcelain').stdout.split('\n').filter(Boolean).length : 0;
  const add = ownFiles(way).concat(initProject(root, { dry: true, skip: SKIP }).done.map((file) => ({ file, why: whyOf(file) }))).filter(({ file }, index, all) => all.findIndex((other) => other.file === file) === index);
  return {
    root, name: titleOf(root) ?? basename(root), ready: false as const, how: way.how, branch, repository, commits, changed, big: !commits && existsSync(join(root, 'node_modules')) && !existsSync(join(root, '.gitignore')),
    add: add.filter(({ file }) => !existsSync(join(root, file))), kept: add.filter(({ file }) => existsSync(join(root, file))).map(({ file }) => file).concat(initProject(root, { dry: true, skip: SKIP }).skipped),
    checks: ['고친 코드가 읽히는지', ...(way.test ? ['이 게임의 npm test'] : [])],
  };
}

const whyOf = (file: string): string => (file.startsWith('docs/') ? '기획, 명세, 작업을 적는 곳' : file === CONFIG_FILE ? '루프 설정' : file.startsWith('checks/') ? '자동 검사' : /\.md$/.test(file) ? 'AI가 지킬 규칙' : '도구');
const ownFiles = (way: Way) => [...(way.serve ? ['tools/atelio-serve.mjs'] : []), 'checks/atelio-check.mjs', CONFIG_FILE, 'AGENTS.md'].map((file) => ({ file, why: file.startsWith('tools/') ? '게임을 띄우는 도구' : whyOf(file) }));

const CHECK = `// 자바스크립트가 모두 읽히는지 본다. 실행하지는 않는다.
import { spawnSync } from 'node:child_process';

const files = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).stdout.split('\\0').filter((file) => /\\.(js|mjs)$/.test(file) && !/(^|\\/)(node_modules|dist|build|vendor|lib)\\/|\\.min\\.js$/.test(file));
const wrong = files.flatMap((file) => {
  const { status, stderr } = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return status === 0 ? [] : [\`\${file}\\n\${stderr.split('\\n').slice(0, 5).join('\\n')}\`];
});
if (wrong.length > 0) {
  console.error(\`읽을 수 없는 코드\\n\${wrong.join('\\n')}\`);
  process.exitCode = 1;
}
`;

/** 제자리에서 연다. 있던 파일은 하나도 바꾸지 않고, 커밋도 새로 넣은 파일만 한다. */
export function openProject(path: string, options: Options = {}): Game {
  const plan = inspect(path);
  const { root } = plan;
  if (plan.ready) {
    loadConfig(root);
    const game = register(root, '');
    verify(game);
    return game;
  }
  const way = wayOf(root)!;
  const common = join(TEMPLATES, 'web/_common');
  if (!plan.repository && run(root, 'init', '-q', '-b', 'main').status !== 0) throw new Problem('깃을 시작하지 못했어요');
  const added: string[] = [];
  const put = (file: string, text: string): void => {
    if (existsSync(join(root, file))) return;
    writeText(join(root, file), text);
    added.push(file);
  };
  if (!plan.commits) {
    // 첫 기록에는 지금 있는 게임만 넣는다. 그래야 무엇이 더해졌는지 나중에도 보인다.
    if (plan.big) put('.gitignore', 'node_modules/\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--allow-empty', '-m', `${plan.name}: Atelio로 열기 전 모습`);
  }
  if (way.serve) put('tools/atelio-serve.mjs', readFileSync(join(common, 'tools/serve.mjs'), 'utf8'));
  put('checks/atelio-check.mjs', CHECK);
  put('AGENTS.md', `# 프로젝트 규칙\n\n무엇을 만드는지: ${plan.name}. 이미 있던 웹 게임이다. 띄우는 방법: ${way.how}\n\n- 지금 코드의 구조와 쓰던 방식을 따른다. 새 라이브러리나 도구를 더하지 않는다.\n- 문서에 없는 기능은 만들지 않는다. 필요해 보이면 묻는다.\n- 요청과 관계없는 정리는 하지 않는다.\n\n기획, 명세, 작업 문서의 위치는 \`docs/README.md\`에 있다.\n`);
  const base = readJson<Config>(join(common, CONFIG_FILE))!;
  put(CONFIG_FILE, `${JSON.stringify({
    ...base, mainBranch: plan.branch,
    paths: { editable: ['**'], protected: ['docs/**', 'tools/**', 'checks/**', CONFIG_FILE, '*.md', '.github/**'], tests: ['tests/**', 'test/**'], heavy: ['**/save*/**', '**/save*.js', '**/*storage*.js', 'package.json'] },
    commands: { ...(way.setup ? { setup: { name: '설치', run: way.setup, timeoutMinutes: 10 } } : {}), runTests: base.commands.runTests, checks: [{ name: '코드 읽기', run: 'node checks/atelio-check.mjs' }, ...(way.test ? [{ name: '테스트', run: way.test }] : [])] },
    screen: way.screen,
  }, null, 2)}\n`);
  added.push(...initProject(root, { exclude: true, skip: SKIP }).done);
  applyOptions(root, options);
  commitFiles(root, [...new Set(added)], `Atelio로 열기: 워크플로우 키트의 문서, 설정, 검사 ${added.length}개를 더함\n\n있던 파일은 바꾸지 않았다.`);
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
  { name: '폴더와 깃', run: ({ root }) => (same(realpathSync(root), realpathSync(git(root, 'rev-parse', '--show-toplevel').trim())) && git(root, 'log', '-1', '--format=%h').trim() ? '' : '이 폴더의 깃 기록을 읽을 수 없어요') },
  {
    name: '키트 설정과 문서 폴더', run: ({ root }) => {
      const config = loadConfig(root);
      const branch = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
      if (branch !== config.mainBranch) return `지금 브랜치(${branch})가 설정의 브랜치(${config.mainBranch})와 달라요. 루프는 ${config.mainBranch}에 합쳐요`;
      const missing = Object.values(config.docs).filter((folder) => !existsSync(join(root, folder)));
      for (const folder of missing) mkdirSync(join(root, folder), { recursive: true });
      return run(root, 'check-ignore', '-q', '.workflow/x').status === 0 ? '' : '작업 기록 폴더(.workflow)가 깃에 들어갈 수 있어요. .gitignore에 .workflow/ 를 한 줄 넣어 주세요';
    },
  },
  {
    name: '자동 검사', run: async ({ root }) => {
      const { commands } = loadConfig(root);
      if (commands.setup && !existsSync(join(root, 'node_modules'))) {
        const { ok, text } = await shell(commands.setup.run, root, 10);
        if (!ok) return `게임에 필요한 것을 설치하지 못했어요.\n${tail(text)}`;
      }
      for (const { name, run: command } of commands.checks) {
        const { ok, text } = await shell(command, root);
        if (!ok) return `"${name}" 검사가 지금 게임에서 이미 실패해요. 이대로면 고친 것도 합쳐지지 못해요. 플레이 화면에서 "검사가 실패하는 것을 고쳐 줘"라고 말해 보세요.\n${tail(text)}`;
      }
      return '';
    },
  },
  {
    name: '화면 확인', run: async (game) => {
      const { screen } = loadConfig(game.root);
      if (!screen) return '화면을 띄우는 방법이 설정에 없어요';
      const opened = await startScreen(screen, game.root, join(game.root, '.workflow/logs/setup-screen.log'));
      try {
        const { file, errors } = await capture(game.root, 'setup', ['wait:1500']);
        const cover = join(game.root, '.workflow/cover.png');
        if (!existsSync(cover)) cpSync(join(game.root, SHOTS_FOLDER, file), cover);
        return errors.length > 0 ? `게임은 켜지는데 오류가 나요.\n${errors.slice(0, 3).join('\n')}` : '';
      } finally {
        await opened.stop();
      }
    },
  },
  {
    name: 'Claude 연결', run: async ({ root }) => {
      const { ok, text } = await shell('claude auth status', root, 1);
      const loggedIn = /"loggedIn":\s*true/.test(text);
      if (loggedIn) return '';
      return ok || /loggedIn/.test(text) ? 'Claude Code에 로그인되어 있지 않아요. 터미널에서 claude를 실행해 로그인해 주세요' : 'Claude Code를 찾지 못했어요. claude.com/claude-code에서 설치한 뒤 로그인해 주세요';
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
        problem = `${{ '화면 확인': '게임 화면을 띄우지 못했어요.', '키트 설정과 문서 폴더': '설정 파일에 틀린 곳이 있어요.' }[step.name] ?? '확인하다가 오류가 났어요.'}\n${(error as Error).message.slice(0, 500)}`;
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
