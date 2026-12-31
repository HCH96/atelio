// 언리얼 게임. 엔진은 깔린 것을 쓰고, 게임은 따로 뜨는 창을 앱의 게임 자리에 맞춰 붙인다.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { knobsFor, numberAt } from '../../app/server/tune.ts';
import { EngineProblem, unprotect, type Engine, type Guard, type Way } from '../common.ts';
import { ask, call, launch } from '../native.ts';
import { sizeOf } from '../ratio.ts';
import { ratioOf } from './ratio.ts';
import { bridgeFor, build, codeStamp, editor, gameArgs, keepConfig, projectFile, projectOf, why } from './build.ts';
import { hasMcp, unreals } from './versions.ts';

const titleOf = (root: string): string | undefined => {
  const config = join(root, 'Config/DefaultGame.ini');
  const name = existsSync(config) ? /^ProjectName=(.+)$/m.exec(readFileSync(config, 'utf8'))?.[1].trim() : undefined;
  return name || projectFile(root)?.replace(/\.uproject$/, '');
};
const IGNORE = '.workflow/\n.vs/\nBinaries/\nDerivedDataCache/\nIntermediate/\nSaved/\n*.sln\n*.suo\n*.VC.db\n*.VC.opendb\n';

/** 글자로 고칠 수 없고, 둘이 함께 고치면 합칠 수 없는 파일 */
const LOCKED = ['**/*.uasset', '**/*.umap'];

/** `float Jump = 1800.f`에서 Jump */
const nameOf = (code: string, now: number): string | undefined => { const found = numberAt(code, now); return found && /([A-Za-z_]\w*)\s*[={(]\s*$/.exec(code.slice(0, found.index))?.[1]; };

function detect(root: string): Way | undefined {
  if (!projectFile(root)) return undefined;
  const project = projectOf(root); // 그 버전이 깔려 있지 않으면 여기서 이유를 던진다.
  const { engine, target } = project;
  const sources = target ? readdirSync(join(root, 'Source'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name) : [];
  const command = (what: string): string => `node "{engine}/run.ts" ${what}`;
  return {
    how: `언리얼 ${engine.name}로 켜기`, name: titleOf(root), version: engine.name, files: [], ignore: IGNORE,
    rules: `이미 있던 언리얼 ${engine.id} 게임이다.${target ? ` C++ 코드는 \`Source/\`의 ${sources.join(', ')}에 있다.` : ' C++ 코드가 없고 블루프린트로만 되어 있다.'} \`.uasset\`과 \`.umap\`은 글자로 고칠 수 없는 파일이다. 만들거나 바꾸지 않는다. 꼭 필요하면 무엇을 에디터에서 바꿔야 하는지 묻는다. 언리얼 버전을 바꾸지 않는다`,
    config: {
      engine: 'unreal', slots: 1,
      paths: { editable: ['Source/**', 'Config/**', 'Plugins/**/Source/**'], protected: [...LOCKED, 'docs/**', 'checks/**', 'workflow.config.json', '*.md'], tests: ['Source/**/Tests/**', 'Source/**/Test/**'], heavy: ['Source/**/*Save*', 'Source/**/*.Build.cs', 'Source/**/*.Target.cs', '*.uproject'], exclusive: LOCKED },
      commands: { setup: { name: '언리얼 준비', run: command('build'), timeoutMinutes: 60 }, runTests: { name: '새 테스트', run: `${command('test')} {files}`, timeoutMinutes: 30 }, checks: [{ name: '빌드', run: command('build'), timeoutMinutes: 60 }, { name: '켜지는지', run: command('smoke'), timeoutMinutes: 30 }, ...(target ? [{ name: '테스트', run: command('test'), timeoutMinutes: 30 }] : [])] },
      screen: { guide: '`wait:2000` 뒤에 찍는다. `hold:W=>800`, `press:SpaceBar`처럼 언리얼의 키 이름으로 조작한다.' },
    },
    checks: ['빌드가 되는지', '켜졌다가 오류 없이 꺼지는지', ...(target ? ['Source 안의 자동화 테스트'] : [])],
  };
}

const LOGIC = 'Source/MyGameLogic/MyGameLogic.Build.cs';
const SCREEN = /"(?:Engine|Slate|SlateCore|UMG|InputCore|EnhancedInput)"/;
/** 모듈의 설정과 먼저 읽는 헤더를 그대로 읽는다. */
function guards(root: string): Guard[] {
  const source = join(root, 'Source');
  if (!existsSync(source)) return [];
  const modules = readdirSync(source, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name);
  const has = (file: string, sign: RegExp): boolean => existsSync(join(root, file)) && sign.test(readFileSync(join(root, file), 'utf8'));
  const lint = modules.map((name) => `Source/${name}/${name}.h`).filter((file) => has(file, /#pragma warning\(error:[^)]*\b4189\b/));
  const split = modules.map((name) => `Source/${name}/${name}.Build.cs`).filter((file) => /Logic\.Build\.cs$/.test(file) && existsSync(join(root, file)) && !has(file, SCREEN));
  return [
    ...(lint.length > 0 ? [{ name: '린터' as const, text: '미사용 변수, 선언하지 않은 이름', rule: '안 쓰는 변수를 남기지 않는다.', files: lint }] : []),
    ...(split.length > 0 ? [{ name: '화면 분리' as const, text: '로직 모듈의 엔진, UI 모듈 참조', rule: '게임 규칙 코드는 액터, 입력, 화면을 쓰지 않는다.', files: split }] : []),
  ];
}

export const engine: Engine = {
  name: '언리얼', order: 3, latin: 'unreal-game',
  can: { numbers: true, scene: false, past: false },
  code: /^Source[\\/].+\.(?:h|cpp)$/,
  knob: {
    guide: '이 게임은 언리얼이다. 켜진 게임에서 바꿀 수 있는 것은 `UPROPERTY`가 붙은 숫자(`UPROPERTY(EditAnywhere) float Speed = 600.f;`)와, 생성자에서 엔진의 속성에 넣은 숫자(`GetCharacterMovement()->JumpZVelocity = 700.f;`)뿐이다. 그런 것만 고른다. `code`는 `Speed = 600.f`처럼 이름부터 숫자까지 담는다',
    fits: (root, { file, code, now }) => {
      const name = nameOf(code, now);
      if (!name) return false;
      const text = readFileSync(join(root, file), 'utf8');
      const at = text.indexOf(code);
      // 선언이면 바로 앞이나 같은 줄에 UPROPERTY가 있어야 엔진이 이름으로 찾을 수 있다.
      const before = text.slice(0, at + code.indexOf(name)).split(/[;{}]/).at(-1)!;
      return at >= 0 && (/UPROPERTY\s*\(/.test(before) || (file.endsWith('.cpp') && !/\b(?:float|double|int32|int|auto|const|constexpr)\s+$/.test(before)));
    },
  },
  versions: unreals,
  missing: '언리얼 설치 안 됨. 에픽 게임즈 런처에서 설치하면 목록에 표시',
  note: '첫 실행은 빌드로 1~2분 걸림. 게임 창은 플레이 화면 안에 표시. 한글 경로 빌드가 안 되어 폴더 이름만 영문으로 생성',
  ratioOf,
  fill: (root, title, version, ratio) => {
    const { w, h } = sizeOf(ratio);
    writeFileSync(join(root, 'Config/DefaultGameUserSettings.ini'), `[/Script/Engine.GameUserSettings]\nResolutionSizeX=${w}\nResolutionSizeY=${h}\nFullscreenMode=2\n`);
    for (const file of ['MyGame.uproject', 'Config/DefaultGame.ini', 'AGENTS.md']) writeFileSync(join(root, file), readFileSync(join(root, file), 'utf8').replaceAll('{{이름}}', title.replace(/["\\]/g, '')).replaceAll('{{버전}}', version ?? ''));
  },
  unsplit: (root) => { writeFileSync(join(root, LOGIC), readFileSync(join(root, LOGIC), 'utf8').replace('"Core", "CoreUObject"', '"Core", "CoreUObject", "Engine", "InputCore", "Slate", "SlateCore"')); unprotect(root, [LOGIC]); },
  editing: {
    can: (root) => hasMcp(projectOf(root).engine),
    files: LOCKED, editable: ['Content/**'],
    lines: [
      ['만들거나 바꾸지 않는다. 꼭 필요하면 무엇을 에디터에서 바꿔야 하는지 묻는다.', '작업이 잠가 둔 파일만 `editor` 도구로 만들고 바꾼다.'],
      ['에디터에서 만든 에셋 없이 코드만으로 켜진다', '처음에는 에디터에서 만든 에셋 없이 코드만으로 켜진다'],
    ],
  },
  guards,
  detect, looks: (root) => projectFile(root) !== undefined, hint: '.uproject 파일', titleOf,
  prepared: () => false, // 빌드는 바뀐 것이 없으면 몇 초 만에 끝난다.
  skip: ['checks/rules.mjs'],
  open: async ({ game, root, port, log, say, size }) => {
    const project = projectOf(root);
    const stamp = codeStamp(root);
    await build(project, say);
    const plugin = await bridgeFor(project.engine, say);
    say('언리얼 시작 중');
    const file = log.replace(/\.log$/, '-unreal.log');
    const restore = keepConfig(root);
    const { url, stop } = await launch({
      exe: editor(project), args: gameArgs(project, plugin, file, [`-ResX=${size.w}`, `-ResY=${size.h}`, '-ForceRes', '-WinX=-20000', '-WinY=0']), cwd: root, log, port, minutes: 30, why: () => why(file),
      waiting: (seconds) => { if (seconds > 25) say(`언리얼 셰이더 준비 중 (${seconds}초). 첫 실행만 오래 걸림`); },
    }).catch((error: Error) => { throw new EngineProblem(error.message); }).finally(restore);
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
      ask: async (name, query) => (name === 'tune' ? tune(JSON.parse(String(query.values)) as number[]) : name === 'shot' ? { image: `data:image/jpeg;base64,${Buffer.from(await (await call(url, 'shot', { quick: 1 })).arrayBuffer()).toString('base64')}` } : name === 'restart' ? ask(url, 'exec', { line: 'RestartLevel' }) : ask<unknown>(url, name, query)),
    };
  },
};
