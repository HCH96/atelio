// 작은 파일 도구. 쓰는 도중에 꺼져도 이전 내용이 남게 새 파일을 만든 뒤 바꿔 끼운다.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

export const ROOT = join(import.meta.dirname, '../..');
export const KIT = join(ROOT, 'kit');
export const GAMES = resolve(process.env.ATELIO_GAMES ?? join(ROOT, 'games'));
export const PROTOS = resolve(process.env.ATELIO_PROTOS ?? join(ROOT, 'prototypes'));
export const HOME = resolve(process.env.ATELIO_HOME ?? join(ROOT, '.atelio'));

/** 사용자에게 그대로 보여 줄 수 있는 오류 */
export class Problem extends Error {}

export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

export function writeText(file: string, text: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}
export const writeJson = (file: string, value: unknown): void => writeText(file, `${JSON.stringify(value, null, 2)}\n`);

export const readText = (file: string): string | undefined => (existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : undefined);

export function git(root: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', '-c', 'core.safecrlf=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, ATELIO_COMMIT: '1' } });
  if (result.status !== 0) throw new Problem(`git ${args[0]} 실패: ${(result.stderr || result.stdout || String(result.error ?? '')).trim()}`);
  return result.stdout;
}

/** 이 파일들만 커밋한다. 고치고 있는 다른 파일은 섞이지 않는다. */
export function commitFiles(root: string, files: string[], message: string): void {
  git(root, 'add', '-A', '--', ...files);
  git(root, 'commit', '-q', '-m', message, '--', ...files);
}
