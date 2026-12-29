// 플러그인, 외부 라이브러리를 더하지 않았는지 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const project = readdirSync('.').find((name) => name.endsWith('.uproject'));
const plugins = (JSON.parse(readFileSync(project, 'utf8').replace(/^\uFEFF/, '')).Plugins ?? []).filter(({ Enabled }) => Enabled).map(({ Name }) => `${project}: 추가한 플러그인 ${Name}`);
const own = existsSync('Plugins') ? readdirSync('Plugins').map((name) => `Plugins/${name}: 추가한 플러그인`) : [];
const libraries = readdirSync('Source', { recursive: true }).filter((file) => /\.(?:lib|dll|a|so)$/i.test(file)).map((file) => `Source/${file.replaceAll('\\', '/')}: 외부 라이브러리`);
const found = [...plugins, ...own, ...libraries];
if (found.length > 0) {
  console.error(`규칙 위반\n${found.join('\n')}`);
  process.exitCode = 1;
}
