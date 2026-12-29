// 게임이 인터넷이나 외부 파일 없이 열리는지 본다.
import { readFileSync } from 'node:fs';

if (/(src|href)="(https?:)?\/\//.test(readFileSync('index.html', 'utf8'))) {
  console.error('규칙 위반\nindex.html: 외부 파일을 불러옴');
  process.exitCode = 1;
}
