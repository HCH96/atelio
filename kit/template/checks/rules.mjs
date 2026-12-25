// 이 프로젝트에서 쓰면 안 되는 코드를 찾는다. 규칙이 없으면 그대로 둔다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

/** 예: { folder: 'src/logic', pattern: /Math\.random/, reason: '난수는 시드를 받아 쓴다' } */
const RULES = [];

const found = RULES.flatMap(({ folder, pattern, reason }) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }) : [])
  .filter((entry) => entry.isFile()).map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')).flatMap((file) => (
    readFileSync(file, 'utf8').split('\n').flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1} ${reason}`] : []))
  )));
if (found.length > 0) {
  console.error(`규칙 위반\n${found.join('\n')}`);
  process.exitCode = 1;
}
