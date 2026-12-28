import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nearest, type Ratio } from '../ratio.ts';

/** 언리얼의 처음 창 크기. 프로젝트가 따로 정했을 때만 있다. */
export function ratioOf(root: string): Ratio | undefined {
  for (const name of ['DefaultGameUserSettings.ini', 'DefaultEngine.ini', 'DefaultGame.ini']) {
    const file = join(root, 'Config', name);
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const value = (key: string): number => Number(new RegExp(`^\\s*(?:r\\.)?${key}\\s*=\\s*(\\d+)`, 'm').exec(text)?.[1]);
    const found = nearest(value('ResolutionSizeX'), value('ResolutionSizeY'));
    if (found) return found;
  }
  return undefined;
}
