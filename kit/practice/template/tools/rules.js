// 이 프로젝트만의 규칙 검사: 게임 규칙은 화면, 저장, 시각, 난수를 직접 쓰지 않는다.
import { readdirSync, readFileSync } from 'node:fs';

const FORBIDDEN = /\b(document|window|localStorage)\b|Math\.random|Date\.now|from '\.\.\/(ui|save)\//;
const found = readdirSync('src/logic', { recursive: true }).filter((name) => name.endsWith('.js')).flatMap((name) => (
  readFileSync(`src/logic/${name}`, 'utf8').split('\n')
    .flatMap((line, index) => (FORBIDDEN.test(line) ? [`src/logic/${name}:${index + 1} ${line.trim()}`] : []))
));
if (found.length > 0) {
  console.error(`규칙 위반\n${found.join('\n')}`);
  process.exitCode = 1;
}
