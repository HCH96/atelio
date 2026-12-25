// 루프가 게임 폴더에서 부르는 명령. 사용법: node run.ts build | test [파일]... | smoke
import type { Ran } from '../native.ts';
import { build, projectOf, smoke, test } from './build.ts';

const [what, ...files] = process.argv.slice(2);
const report = ({ ok, text }: Ran): void => { (ok ? console.log : console.error)(text); if (!ok) process.exitCode = 1; };
try {
  const project = projectOf(process.cwd());
  await build(project);
  if (what === 'test') report(await test(project, files));
  else if (what === 'smoke') report(await smoke(project));
  else console.log(project.target ? '빌드됨' : 'C++ 코드가 없어 빌드할 것이 없음');
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
