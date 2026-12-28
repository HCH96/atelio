// 화면을 띄우고 확인한다. 루프는 게임을 켜고 끄고, 구현 AI는 이 파일을 명령으로 실행해 화면을 찍는다.
// 켜고 찍는 방법은 엔진마다 달라 engines/<엔진>/screen.ts에 있다.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCREEN_FILE, SHOTS_FOLDER, type Opened, type Shot } from '../../engines/common.ts';
import { driverOf } from '../../engines/index.ts';
import { sizeOf, USUAL, type Ratio, type Size } from '../../engines/ratio.ts';
import type { Config } from './config.ts';

export { SCREEN_FILE, SHOTS_FOLDER };

/** 구현 AI에게 알려 줄 명령의 앞부분 */
export const screenCommand = `node "${join(import.meta.dirname, 'screen.ts').replaceAll('\\', '/')}"`;

/** 설정에 적은 비율, 없으면 게임의 설정에서 찾은 비율 */
export const ratioFor = async ({ engine, ratio }: Pick<Config, 'engine' | 'ratio'>, folder: string): Promise<Ratio> => ratio ?? (await driverOf(engine)).ratioOf(folder) ?? USUAL;

/** 워크트리의 화면을 띄운다. 뜨지 않으면 오류를 낸다. */
export async function startScreen({ engine, ratio, screen }: Pick<Config, 'engine' | 'ratio' | 'screen'>, folder: string, logFile: string): Promise<Opened> {
  const driver = await driverOf(engine);
  rmSync(join(folder, SCREEN_FILE), { force: true });
  const opened = await driver.start(screen!, folder, logFile);
  mkdirSync(join(folder, SHOTS_FOLDER), { recursive: true });
  writeFileSync(join(folder, SCREEN_FILE), JSON.stringify({ engine, url: opened.url, size: sizeOf(await ratioFor({ engine, ratio }, folder)) }));
  return opened;
}

/** 첫 화면에서 조작한 뒤 화면을 찍는다. */
export async function capture(folder: string, name: string, actions: string[], { steady = false } = {}): Promise<Shot> {
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) throw new Error('화면 이름은 글자, 숫자, -, _만 쓴다');
  const setting = join(folder, SCREEN_FILE);
  if (!existsSync(setting)) throw new Error('루프가 화면을 띄워 두지 않았음');
  const { engine, size = sizeOf() } = JSON.parse(readFileSync(setting, 'utf8')) as { engine?: string; size?: Size };
  const shot = await (await driverOf(engine)).capture(folder, name, actions, steady, size);
  writeFileSync(join(folder, SHOTS_FOLDER, `${name}.json`), JSON.stringify(actions)); // 같은 조작으로 고치기 전 화면도 찍을 수 있게 남긴다.
  return shot;
}

if (import.meta.main) {
  const [name, ...actions] = process.argv.slice(2);
  try {
    if (!name) throw new Error('사용법: node screen.ts <화면 이름> [조작]...');
    const { file, errors, text } = await capture(process.cwd(), name, actions);
    console.log(`찍음: ${SHOTS_FOLDER}/${file}\n화면 오류: ${errors.join(' / ') || '없음'}\n화면의 글자:\n${text}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
