// 엔진을 폴더에서 찾는다. 폴더 하나가 엔진 하나다.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Engine, ScreenDriver } from './common.ts';

export const ENGINES = import.meta.dirname;
const ids = readdirSync(ENGINES, { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(join(ENGINES, entry.name, 'engine.ts'))).map(({ name }) => name);

/** 설정에 엔진이 적혀 있지 않으면 웹 게임이다. 엔진을 나누기 전의 프로젝트가 그렇다. */
export const DEFAULT = 'web';

const drivers = new Map<string, Promise<ScreenDriver>>();
export function driverOf(id = DEFAULT): Promise<ScreenDriver> {
  if (!ids.includes(id)) return Promise.reject(new Error(`모르는 엔진: ${id}`));
  if (!drivers.has(id)) drivers.set(id, import(pathToFileURL(join(ENGINES, id, 'screen.ts')).href).then(({ driver }: { driver: ScreenDriver }) => driver));
  return drivers.get(id)!;
}

let loaded: Promise<Map<string, Engine>> | undefined;
/** 앱이 쓰는 쪽. 고를 때 보일 차례대로 */
export const loadEngines = (): Promise<Map<string, Engine>> => (loaded ??= Promise.all(ids.map(async (id) => [id, ((await import(pathToFileURL(join(ENGINES, id, 'engine.ts')).href)) as { engine: Engine }).engine] as const))
  .then((all) => new Map(all.sort((a, b) => a[1].order - b[1].order))));
