// 화면 분리. src/logic/의 게임 규칙 코드가 화면, 입력, 저장소를 직접 쓰거나 그쪽 코드를 불러오는지 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const NAMES = /(?<![\w$.])(?:document|window|localStorage|sessionStorage|navigator|requestAnimationFrame|addEventListener)\b(?!\s*:)/;
const IMPORTS = /(?:from|import)\s*\(?\s*['"][^'"]*\/(?:ui|save)\//;
/** 글자로만 적은 것은 쓰는 것이 아니다. */
const bare = (line) => line.replace(/'[^'\n]*'|"[^"\n]*"/g, "''");
/** 주석을 지운다. 줄 번호가 밀리지 않게 줄바꿈은 남긴다. */
const codeOf = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (whole) => whole.replace(/[^\n]/g, '')).replace(/(^|\s)\/\/.*$/gm, '$1');
const files = existsSync('src/logic') ? readdirSync('src/logic', { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')) : [];
const found = files.flatMap((file) => codeOf(readFileSync(file, 'utf8')).split('\n').flatMap((line, index) => (NAMES.test(bare(line)) || IMPORTS.test(line) ? [`${file}:${index + 1} ${line.trim().slice(0, 120)}`] : [])));
if (found.length > 0) {
  console.error(`게임 규칙 코드가 화면, 입력, 저장소를 직접 씀\n${found.join('\n')}`);
  process.exitCode = 1;
}
