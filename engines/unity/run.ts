// 루프가 게임 폴더에서 부르는 명령. 사용법: node run.ts build | test [파일]... | smoke
import { leavePort, takePort } from '../common.ts';
import type { Ran } from '../native.ts';
import { build, projectOf, smoke, test } from './build.ts';

const [what, ...files] = process.argv.slice(2);
const report = ({ ok, text }: Ran): void => { (ok ? console.log : console.error)(text); if (!ok) process.exitCode = 1; };
try {
  const project = projectOf(process.cwd());
  if (what === 'test') report(await test(project, files));
  else {
    await build(project);
    if (what === 'smoke') { const port = await takePort(); report(await smoke(project, port)); leavePort(port); } else console.log('빌드됨');
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
