// 웹 게임: 브라우저에서 도는 HTML과 자바스크립트. 앱 안의 틀에서 바로 켠다.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Engine, Way } from '../common.ts';
import type { Ratio } from '../ratio.ts';
import { ratioOf } from './ratio.ts';
import { openGame } from './serve.ts';

/** 탑다운 템플릿은 판의 크기가 곧 화면이다. 넓이는 비슷하게 두고 비율만 맞춘다. */
const FIELD: Record<Ratio, string> = { '16:9': 'width: 1008, height: 567', '16:10': 'width: 960, height: 600', '4:3': 'width: 880, height: 660', '9:16': 'width: 567, height: 1008' };

const textOf = (file: string): string | undefined => (existsSync(file) ? readFileSync(file, 'utf8') : undefined);
const titleOf = (root: string): string | undefined => /<title>([^<]+)<\/title>/.exec(textOf(join(root, 'index.html')) ?? '')?.[1].trim();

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

/** 이 게임을 어떻게 띄우는지 알아낸다. */
function detect(root: string): Way | undefined {
  const pack = JSON.parse(textOf(join(root, 'package.json')) ?? 'null') as { scripts?: Record<string, string>; devDependencies?: object; dependencies?: object } | null;
  const guide = '첫 화면을 열고 `wait:1500` 뒤에 찍는다. `press`, `hold`, `click`, `point`로 조작하고, 보기 힘든 장면은 `run:`으로 만든다.';
  const url = 'http://127.0.0.1:{port}/';
  const test = pack?.scripts?.test && !/no test specified/.test(pack.scripts.test) ? 'npm test' : undefined;
  const needs = Object.keys({ ...pack?.dependencies, ...pack?.devDependencies }).length > 0;
  const install = needs ? (existsSync(join(root, 'package-lock.json')) ? 'npm ci' : 'npm install') : undefined;
  const vite = /\bvite\b/.test(pack?.scripts?.dev ?? '');
  if (!vite && !existsSync(join(root, 'index.html'))) return undefined;
  const setup = vite || test ? install : undefined;
  const how = vite ? 'npm run dev (Vite)' : 'index.html을 그대로 열기';
  return {
    how, name: titleOf(root),
    files: [
      ...(vite ? [] : [{ file: 'tools/atelio-serve.mjs', why: '게임을 띄우는 도구', text: readFileSync(join(import.meta.dirname, 'templates/_common/tools/serve.mjs'), 'utf8') }]),
      { file: 'checks/atelio-check.mjs', why: '자동 검사', text: CHECK },
    ],
    rules: `이미 있던 웹 게임이다. 띄우는 방법: ${how}`,
    config: {
      paths: { editable: ['**'], protected: ['docs/**', 'tools/**', 'checks/**', 'workflow.config.json', '*.md', '.github/**'], tests: ['tests/**', 'test/**'], heavy: ['**/save*/**', '**/save*.js', '**/*storage*.js', 'package.json'] },
      commands: { ...(setup ? { setup: { name: '설치', run: setup, timeoutMinutes: 10 } } : {}), runTests: { name: '새 테스트', run: 'node --test {files}', timeoutMinutes: 10 }, checks: [{ name: '코드 읽기', run: 'node checks/atelio-check.mjs', timeoutMinutes: 10 }, ...(test ? [{ name: '테스트', run: test, timeoutMinutes: 10 }] : [])] },
      screen: { start: vite ? 'npm run dev -- --port {port} --strictPort --host 127.0.0.1' : 'node tools/atelio-serve.mjs {port}', url, guide },
    },
    checks: ['고친 코드가 읽히는지', ...(test ? ['이 게임의 npm test'] : [])],
    ...(existsSync(join(root, 'node_modules')) ? { ignore: 'node_modules/\n' } : {}),
  };
}

export const engine: Engine = {
  name: '웹', order: 1,
  can: { numbers: true, scene: true, past: true },
  code: /\.(?:[cm]?[jt]sx?|html?)$/,
  versions: () => [],
  ratioOf,
  fill: (root, title, _, ratio) => {
    const world = join(root, 'src/logic/world.js');
    const rules = textOf(world);
    if (rules) writeFileSync(world, rules.replace('width: 960, height: 600', FIELD[ratio]));
    for (const file of ['index.html', 'AGENTS.md']) { const text = textOf(join(root, file)); if (text) writeFileSync(join(root, file), text.replaceAll('{{이름}}', title)); }
  },
  unsplit: (root) => {
    const file = join(root, 'workflow.config.json');
    const config = JSON.parse(readFileSync(file, 'utf8')) as { commands: { checks: { run: string }[] } };
    config.commands.checks = config.commands.checks.filter(({ run }) => !run.includes('checks/split.mjs'));
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    rmSync(join(root, 'checks/split.mjs'));
  },
  detect, looks: (root) => existsSync(join(root, 'index.html')), hint: 'index.html', prepared: (root) => existsSync(join(root, 'node_modules')), titleOf, open: openGame,
};
