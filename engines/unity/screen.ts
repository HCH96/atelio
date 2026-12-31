// 루프가 유니티 게임의 화면을 확인한다. 찍을 때마다 지금 코드로 빌드하고, 화면 밖에 켜서 조작한 뒤 찍고 끈다.
import { join } from 'node:path';
import { leavePort, takePort, type ScreenDriver } from '../common.ts';
import { ACTIONS, GUIDE, ask, rest, shoot } from '../native.ts';
import { editor } from './editor.ts';
import { ratioOf } from './ratio.ts';
import { build, pairUp, projectOf, start } from './build.ts';

export const driver: ScreenDriver = {
  actions: ACTIONS.replace(' [run:콘솔 명령]', ''),
  guide: [...GUIDE.map((line) => line.replaceAll('SpaceBar', 'Space')), '키 이름: A, D, Left, Right, Up, Down, Space, Enter, Escape, LeftShift. 새 파일의 `.meta`는 저절로 생기므로 쓰지 않는다.'],
  // 켜 두면 빌드한 파일이 잠겨 다시 빌드할 수 없다. 그래서 미리 켜지 않고 찍을 때 켠다.
  start: async () => ({ url: 'unity:', stop: async () => {} }),
  settle: pairUp, ratioOf, editor,
  capture: async (folder, name, actions, steady, size) => {
    const project = projectOf(folder);
    await build(project);
    const port = await takePort();
    const opened = await start(project, { log: join(folder, '.workflow/logs/unity-screen.log'), port, more: ['-atelioSteady', '-atelioAway'], size });
    try {
      for (let waited = 0; waited < 50 && !(await ask(opened.url, 'state')).frozen; waited += 1) await rest(100);
      return await shoot(opened.url, folder, name, actions, steady, size);
    } finally {
      await opened.stop();
      leavePort(port);
    }
  },
};
