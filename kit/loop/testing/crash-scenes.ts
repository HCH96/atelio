// 씬을 잠근 작업이 있는 채로 정한 순간에 프로세스를 끝낸다.
// 사용법: node crash-scenes.ts <프로젝트> <이 글자가 로그에 나올 때>
import { loadConfig } from '../config.ts';
import { runLoop } from '../loop.ts';
import { fakeAi } from './helper.ts';
import { crossed, fakeEditor } from './scenes.ts';

const [root, point] = process.argv.slice(2);
await runLoop(root, loadConfig(root), {
  callAi: fakeAi(crossed()).call, notify: async () => {}, editor: fakeEditor(), log: (message) => { if (message.includes(point)) process.exit(9); },
});
