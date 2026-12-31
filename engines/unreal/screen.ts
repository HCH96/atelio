// 루프가 언리얼 게임의 화면을 확인한다. 찍을 때마다 지금 코드로 빌드하고, 보이지 않게 켜서 조작한 뒤 찍고 끈다.
import { join } from 'node:path';
import { leavePort, takePort, type ScreenDriver } from '../common.ts';
import { ACTIONS, GUIDE, launch, shoot } from '../native.ts';
import { editor as lent } from './editor.ts';
import { ratioOf } from './ratio.ts';
import { bridgeFor, build, editor, gameArgs, keepConfig, projectOf, why } from './build.ts';

export const driver: ScreenDriver = {
  actions: ACTIONS, ratioOf, editor: lent,
  guide: [...GUIDE, '키 이름은 언리얼의 것이다: A, D, Left, Right, Up, Down, SpaceBar, Enter, Escape, LeftShift, One.'],
  // 켜 두면 빌드한 파일이 잠겨 다시 빌드할 수 없다. 그래서 미리 켜지 않고 찍을 때 켠다.
  start: async () => ({ url: 'unreal:', stop: async () => {} }),
  capture: async (folder, name, actions, steady, size) => {
    const project = projectOf(folder);
    await build(project);
    const plugin = await bridgeFor(project.engine);
    const port = await takePort();
    const log = join(folder, '.workflow/logs/unreal-screen.log');
    const restore = keepConfig(folder);
    const opened = await launch({ exe: editor(project), args: gameArgs(project, plugin, log, ['-RenderOffscreen', `-ResX=${size.w}`, `-ResY=${size.h}`, '-ForceRes', '-NoSound', '-AtelioSteady', '-FixedSeed']), cwd: folder, log: join(folder, '.workflow/logs/unreal-screen-out.log'), port, minutes: 20, why: () => why(log) }).catch((error: Error) => { restore(); leavePort(port); throw error; });
    try {
      return await shoot(opened.url, folder, name, actions, steady, size);
    } finally {
      await opened.stop();
      restore();
      leavePort(port);
    }
  },
};
