// 유니티 게임. 에디터를 켜지 않고 개발용으로 빌드한 게임을 켜서, 그 창을 앱의 게임 자리에 맞춰 붙인다.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { knobsFor, numberAt } from '../../app/server/tune.ts';
import { EngineProblem, unprotect, type Engine, type Guard, type Way } from '../common.ts';
import { ask, call } from '../native.ts';
import { sizeOf, type Size } from '../ratio.ts';
import { build, codeStamp, isProject, LICENSE, pairUp, projectOf, start } from './build.ts';
import { ratioOf } from './ratio.ts';
import { canPipeline, cli, json, seenLicense, unities, type Unity } from './versions.ts';

const SETTINGS = 'ProjectSettings/ProjectSettings.asset';
const titleOf = (root: string): string | undefined => {
  const name = existsSync(join(root, SETTINGS)) ? /^\s*productName:\s*(.+)$/m.exec(readFileSync(join(root, SETTINGS), 'utf8'))?.[1].trim() : undefined;
  if (!name) return undefined;
  try { return name.startsWith('"') ? JSON.parse(name) as string : name; } catch { return name; } // 한글은 "\uXXXX"로 적힌다.
};
const IGNORE = '.workflow/\n.vs/\n[Bb]uild/\n[Bb]uilds/\n[Ll]ibrary/\n[Ll]ogs/\n[Oo]bj/\n[Tt]emp/\n[Uu]ser[Ss]ettings/\n*.csproj\n*.sln\n*.slnx\n*.user\n';
/** 글자로는 안전하게 고칠 수 없고, 둘이 함께 고치면 합칠 수 없는 파일 */
const LOCKED = ['**/*.unity', '**/*.prefab', '**/*.asset', '**/*.controller', '**/*.anim', '**/*.mat'];

const UNTOUCHED = '씬(`.unity`), 프리팹(`.prefab`), `.asset`은 만들거나 바꾸지 않는다. 꼭 필요하면 무엇을 에디터에서 바꿔야 하는지 묻는다.';

/** `public float jump = 18f`에서 jump */
const nameOf = (code: string, now: number): string | undefined => { const found = numberAt(code, now); return found && /([\p{L}_][\p{L}\p{N}_]*)\s*=\s*$/u.exec(code.slice(0, found.index))?.[1]; };

function detect(root: string): Way | undefined {
  if (!isProject(root)) return undefined;
  const { engine } = projectOf(root); // 그 버전이 깔려 있지 않으면 여기서 이유를 던진다.
  const command = (what: string): string => `node "{engine}/run.ts" ${what}`;
  const tests = /com\.unity\.test-framework/.test(existsSync(join(root, 'Packages/manifest.json')) ? readFileSync(join(root, 'Packages/manifest.json'), 'utf8') : '');
  return {
    how: `유니티 ${engine.name}로 빌드해서 켜기`, name: titleOf(root), version: engine.name, files: [], ignore: IGNORE,
    rules: `이미 있던 유니티 ${engine.id} 게임이다. C# 코드는 \`Assets/\`에 있다. ${UNTOUCHED} 인스펙터에서 정한 값은 씬과 프리팹에 저장되어 코드의 처음 값보다 앞선다. 코드의 숫자를 바꿔도 게임이 달라지지 않으면 이것 때문이므로 그대로 알린다. 새 파일의 \`.meta\`는 저절로 생기므로 쓰거나 지우지 않는다. 유니티 버전과 패키지를 바꾸지 않는다`,
    config: {
      engine: 'unity', slots: 1,
      paths: { editable: ['Assets/**'], protected: [...LOCKED, 'docs/**', 'checks/**', 'workflow.config.json', '*.md'], tests: ['Assets/**/Tests/**', 'Assets/**/Test/**'], heavy: ['Assets/**/*Save*', 'Assets/**/*.asmdef'], exclusive: [...LOCKED, 'ProjectSettings/**', 'Packages/**'] },
      commands: { setup: { name: '유니티 준비', run: command('build'), timeoutMinutes: 60 }, runTests: { name: '새 테스트', run: `${command('test')} {files}`, timeoutMinutes: 30 }, checks: [{ name: '빌드', run: command('build'), timeoutMinutes: 60 }, { name: '켜지는지', run: command('smoke'), timeoutMinutes: 30 }, ...(tests ? [{ name: '테스트', run: command('test'), timeoutMinutes: 30 }] : [])] },
      screen: { guide: '`wait:1000` 뒤에 찍는다. `hold:D=>800`, `press:Space`처럼 키 이름으로 조작한다.' },
    },
    checks: ['빌드가 되는지', '켜졌다가 오류 없이 꺼지는지', ...(tests ? ['EditMode 테스트'] : [])],
  };
}

/** 설정 파일의 모양은 버전마다 다르다. 그래서 깔린 유니티에 든 새 프로젝트 견본에서 가져온다. 견본이 없으면 유니티가 켜질 때 스스로 만든다. */
function takeSettings(root: string, title: string, { data }: Unity, { w, h }: Size): void {
  const folder = join(data, 'Resources/PackageManager/ProjectTemplates');
  const sample = existsSync(folder) ? readdirSync(folder).find((name) => /urp-blank|3d|2d/.test(name) && name.endsWith('.tgz')) : undefined;
  if (!sample) return;
  const into = mkdtempSync(join(tmpdir(), 'atelio-unity-'));
  try {
    const inside = 'package/ProjectData~/ProjectSettings';
    // 렌더링과 품질 설정은 견본에만 있는 에셋을 가리켜서 가져오지 않는다.
    const names = ['ProjectSettings', 'EditorSettings', 'InputManager', 'TagManager', 'TimeManager', 'Physics2DSettings', 'AudioManager'].map((name) => `${name}.asset`);
    spawnSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-xzf', join(folder, sample), '-C', into, ...names.map((name) => `${inside}/${name}`)], { windowsHide: true });
    for (const name of names) {
      const file = join(into, inside, name);
      if (!existsSync(file)) continue;
      let text = readFileSync(file, 'utf8');
      const set = (key: string, value: string): void => { text = text.replace(new RegExp(`^(  ${key}:).*$`, 'm'), `$1 ${value}`); };
      if (name === 'ProjectSettings.asset') {
        for (const [key, value] of Object.entries({ productGUID: randomBytes(16).toString('hex'), companyName: 'Atelio', productName: JSON.stringify(title), defaultScreenWidth: String(w), defaultScreenHeight: String(h), runInBackground: '1', resizableWindow: '1', fullscreenMode: '3', activeInputHandler: '0', templateDefaultScene: 'Assets/Scenes/Main.unity' })) set(key, value);
      }
      if (name === 'EditorSettings.asset') set('m_LineEndingsForNewScripts', '1');
      writeFileSync(join(root, 'ProjectSettings', name), text);
    }
  } finally { rmSync(into, { recursive: true, force: true }); }
}

const LOGIC = 'Assets/Logic/Game.Logic.asmdef';
/** `csc.rsp`와 어셈블리 정의는 어느 폴더에 있어도 된다. */
function guards(root: string): Guard[] {
  const files = readdirSync(join(root, 'Assets'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /^csc\.rsp$|\.asmdef$/.test(entry.name)).map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  const lint = files.filter((file) => file.endsWith('csc.rsp') && /^-warnaserror\+?(?:$|:.*CS0219)/m.test(readFileSync(join(root, file), 'utf8')));
  const split = files.filter((file) => file.endsWith('.asmdef') && json<{ noEngineReferences?: boolean }>(join(root, file))?.noEngineReferences === true);
  return [
    ...(lint.length > 0 ? [{ name: '린터' as const, text: '미사용 변수, 선언하지 않은 이름', rule: '안 쓰는 변수를 남기지 않는다.', files: lint }] : []),
    ...(split.length > 0 ? [{ name: '화면 분리' as const, text: '로직 코드의 유니티 엔진 참조', rule: '게임 규칙 코드는 `UnityEngine`을 쓰지 않는다.', files: split }] : []),
  ];
}

export const engine: Engine = {
  name: '유니티', order: 2,
  can: { numbers: true, scene: false, past: false },
  code: /^Assets[\\/](?!.*[\\/](?:Tests?|Editor)[\\/]).+\.cs$/,
  knob: {
    guide: '이 게임은 유니티다. 켜진 게임에서 바꿀 수 있는 것은 클래스의 필드에 적힌 숫자(`public float speed = 6f;`)뿐이다. `const`, `readonly`, 함수 안의 숫자, 속성(`=>`)은 고르지 않는다. `code`는 `speed = 6f`처럼 이름부터 숫자까지 담는다',
    fits: (root, { file, code, now }) => {
      const name = nameOf(code, now);
      const text = readFileSync(join(root, file), 'utf8');
      const at = text.indexOf(code);
      if (!name || at < 0) return false;
      const before = text.slice(0, at + code.indexOf(name)).split(/[;{}]/).at(-1)!;
      return /(?:float|double|int)\s+$/.test(before) && /\b(?:public|private|protected|internal|static)\b|\[SerializeField/.test(before) && !/\b(?:const|readonly)\b/.test(before);
    },
  },
  versions: unities,
  missing: '유니티 설치 안 됨. 유니티 허브에서 설치하면 목록에 표시',
  get note() { return `${seenLicense() === false ? `지난번에 켤 때 ${LICENSE}. ` : seenLicense() ? '' : '유니티 허브 라이선스 있어야 실행 가능. '}첫 실행은 에셋 임포트와 빌드로 몇 분 걸림. 게임 창은 플레이 화면 안에 표시`; },
  ratioOf,
  fill: (root, title, version, ratio) => {
    for (const file of ['ProjectSettings/ProjectVersion.txt', 'AGENTS.md']) writeFileSync(join(root, file), readFileSync(join(root, file), 'utf8').replaceAll('{{이름}}', title).replaceAll('{{버전}}', version ?? ''));
    const picked = unities().find(({ id }) => id === version);
    if (picked) {
      takeSettings(root, title, picked, sizeOf(ratio));
      // 엔진에 함께 든 패키지는 그 버전에 맞는 것을 적는다.
      const file = join(root, 'Packages/manifest.json');
      const { dependencies } = json<{ dependencies: Record<string, string> }>(file)!;
      for (const name of Object.keys(dependencies)) dependencies[name] = json<{ version: string }>(join(picked.data, 'Resources/PackageManager/BuiltInPackages', name, 'package.json'))?.version ?? dependencies[name];
      writeFileSync(file, `${JSON.stringify({ dependencies }, null, 2)}\n`);
    }
    pairUp(root);
  },
  unsplit: (root) => { writeFileSync(join(root, LOGIC), readFileSync(join(root, LOGIC), 'utf8').replace('"noEngineReferences": true', '"noEngineReferences": false')); unprotect(root, [LOGIC]); },
  editing: {
    can: (root) => canPipeline(projectOf(root).engine) && cli() !== undefined,
    files: LOCKED, editable: ['ProjectSettings/EditorBuildSettings.asset'], // 새 씬을 게임에 넣는 목록
    lines: [
      [UNTOUCHED, '씬(`.unity`), 프리팹(`.prefab`), `.asset`은 글자로 고치지 않는다. 작업이 잠가 둔 파일만 `editor` 도구로 만들고 바꾼다.'],
      ['씬과 프리팹에 손대지 않고 코드만으로 켜진다', '처음에는 씬과 프리팹을 쓰지 않고 코드만으로 켜진다'],
    ],
  },
  guards,
  detect, looks: isProject, hint: 'ProjectSettings 폴더', titleOf,
  prepared: () => false, // 바뀐 것이 없으면 다시 빌드하지 않는다.
  skip: ['checks/rules.mjs'],
  ahead: async (root) => { await build(projectOf(root)); },
  open: async ({ game, root, port, log, say, size }) => {
    const project = projectOf(root);
    const stamp = codeStamp(root);
    await build(project, say);
    say('게임 시작 중');
    const { url, stop } = await start(project, { log: log.replace(/\.log$/, '-unity.log'), port, more: ['-atelioAway'], say, size }).catch((error: Error) => { throw new EngineProblem(error.message); });
    /** 이 게임에서 바꿔 본 숫자. 맞추기를 끝내면 원래 값으로 돌려놓을 때도 쓴다. */
    let knobs: { code: string; now: number }[] = [];
    const tune = async (values: number[]): Promise<{ applied: number }> => {
      const tuning = knobsFor(game.id);
      if (tuning) knobs = tuning.knobs;
      for (const [index, { code, now }] of knobs.entries()) {
        const name = nameOf(code, now);
        if (!name || !Number.isFinite(values[index])) continue;
        const { found } = await ask<{ found: number }>(url, 'tune', { name, now, value: values[index] });
        if (found > 0) tuning?.applied.add(index);
      }
      return { applied: tuning?.applied.size ?? 0 };
    };
    return {
      url, stop, stale: () => codeStamp(root) > stamp,
      ask: async (name, query) => (name === 'tune' ? tune(JSON.parse(String(query.values)) as number[]) : name === 'shot' ? { image: `data:image/jpeg;base64,${Buffer.from(await (await call(url, 'shot', { quick: 1 })).arrayBuffer()).toString('base64')}` } : ask<unknown>(url, name, query)),
    };
  },
};
