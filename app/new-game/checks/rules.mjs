// 게임이 인터넷이나 외부 파일 없이 열리는지, 규칙 코드가 화면에 기대지 않는지 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const found = [];
if (/(src|href)="(https?:)?\/\//.test(readFileSync('index.html', 'utf8'))) found.push('index.html: 외부 파일을 불러옴');
const logic = existsSync('src/logic') ? readdirSync('src/logic', { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()) : [];
for (const entry of logic) {
  const file = `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/');
  readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
    if (/\b(document|window|localStorage)\b/.test(line.replace(/\/\/.*/, ''))) found.push(`${file}:${index + 1} 규칙 코드는 화면과 저장소를 직접 쓰지 않는다`);
  });
}
if (found.length > 0) {
  console.error(`규칙 위반\n${found.join('\n')}`);
  process.exitCode = 1;
}
