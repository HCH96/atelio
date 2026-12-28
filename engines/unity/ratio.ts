import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nearest, type Ratio } from '../ratio.ts';

/** 유니티의 플레이어 설정에 적힌 창 크기. 글자로 저장하지 않은 프로젝트에서는 찾지 못한다. */
export function ratioOf(root: string): Ratio | undefined {
  const file = join(root, 'ProjectSettings/ProjectSettings.asset');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const value = (name: string): number => Number(new RegExp(`^\\s*${name}:\\s*(\\d+)`, 'm').exec(text)?.[1]);
  return nearest(value('defaultScreenWidth'), value('defaultScreenHeight'));
}
