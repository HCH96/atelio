// 패키지, 외부 라이브러리를 더하지 않았는지 본다. 유니티에 든 모듈과 테스트 도구만 쓴다.
import { readdirSync, readFileSync } from 'node:fs';

const USED = /^com\.unity\.(?:modules\.[\w-]+|test-framework|ugui|pipeline)$/; // pipeline은 AI가 에디터를 쓰는 동안만 들어 있다.
const packages = Object.keys(JSON.parse(readFileSync('Packages/manifest.json', 'utf8')).dependencies ?? {}).filter((name) => !USED.test(name)).map((name) => `Packages/manifest.json: 추가한 패키지 ${name}`);
const libraries = readdirSync('Assets', { recursive: true }).filter((file) => /\.(?:dll|so|dylib|unitypackage)$/i.test(file)).map((file) => `Assets/${file.replaceAll('\\', '/')}: 외부 라이브러리`);
const found = [...packages, ...libraries];
if (found.length > 0) {
  console.error(`규칙 위반\n${found.join('\n')}`);
  process.exitCode = 1;
}
