// 첫 작업이 둘째 작업의 파일을 바꾸고 합치기 줄에서 기다릴 때 프로세스를 끝낸다.
// 사용법: node crash-slots.ts <프로젝트> <둘째 작업의 파일>
import { loadConfig } from '../config.ts';
import { runLoop } from '../loop.ts';
import { fakeAi, implemented, write } from './helper.ts';

const [root, file] = process.argv.slice(2);
const ai = fakeAi((request, id) => {
  if (request.role !== 'implement') return undefined;
  if (id === 'F01-02') return new Promise(() => {}); // 꺼질 때까지 끝나지 않는다.
  write(request.cwd, file, "export const by = 'F01-01';\n");
  return implemented();
});
await runLoop(root, loadConfig(root), {
  callAi: ai.call, notify: async () => {}, log: (message) => { if (message.startsWith('F01-01 합치기 전에')) process.exit(9); },
});
