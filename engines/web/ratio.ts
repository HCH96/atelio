import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { nearest, type Ratio } from '../ratio.ts';

/** 캔버스의 크기를 정한 곳을 찾는다. index.html, 그 안의 코드, index.html이 부르는 파일만 본다. */
export function ratioOf(root: string): Ratio | undefined {
  const page = join(root, 'index.html');
  if (!existsSync(page)) return undefined;
  const html = readFileSync(page, 'utf8');
  const tag = /<canvas\b[^>]*>/i.exec(html)?.[0] ?? '';
  const attribute = (name: string): number => Number(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, 'i').exec(tag)?.[1]);
  const own = nearest(attribute('width'), attribute('height'));
  if (own) return own;
  const called = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"':?#]+\.[cm]?[jt]s)["']/gi)].map(([, src]) => resolve(root, src.replace(/^\//, ''))).filter((file) => file.startsWith(resolve(root) + sep) && !/\.min\.js$/.test(file) && existsSync(file));
  for (const text of [html, ...called.map((file) => readFileSync(file, 'utf8').slice(0, 200_000))]) {
    const pair = /\bcanvas\.width\s*=\s*(\d{3,4})\b[\s\S]{0,60}?\bcanvas\.height\s*=\s*(\d{3,4})\b/.exec(text) ?? /\bwidth\s*:\s*(\d{3,4})\s*,\s*height\s*:\s*(\d{3,4})\b/.exec(text) ?? /\b(?:W|WIDTH|GAME_WIDTH)\s*=\s*(\d{3,4})\b[\s\S]{0,40}?\b(?:H|HEIGHT|GAME_HEIGHT)\s*=\s*(\d{3,4})\b/.exec(text);
    const found = pair && nearest(Number(pair[1]), Number(pair[2]));
    if (found) return found;
  }
  return undefined;
}
