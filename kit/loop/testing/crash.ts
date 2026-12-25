// 정해진 순간에 프로세스를 끝내는 루프. 중간에 꺼졌을 때를 시험한다.
// 사용법: node crash.ts <프로젝트> implement|checkTests|review|<이 글자가 로그에 나올 때>
import { loadConfig } from '../config.ts';
import { runLoop } from '../loop.ts';
import { codeFile, fakeAi, write } from './helper.ts';

const [root, point] = process.argv.slice(2);
const ai = fakeAi((request, id) => {
  if (request.role !== point) return undefined;
  if (point === 'implement') write(request.cwd, codeFile(id), '쓰다 만 코드');
  process.exit(9);
});
await runLoop(root, loadConfig(root), {
  callAi: ai.call, notify: async () => {}, log: (message) => { if (message.includes(point)) process.exit(9); },
});
