// 깔린 유니티와 버전마다 다른 것. 버전 차이는 이 파일과 bridge의 Versions.cs에만 둔다.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Version } from '../common.ts';
import { STORE } from '../native.ts';

export const json = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T; } catch { return undefined; } };
const tested = (): string[] => json<string[]>(join(import.meta.dirname, 'tested.json')) ?? [];

export interface Unity extends Version { exe: string; data: string }

const number = (id: string): number[] => (/^(\d+)\.(\d+)\.(\d+)[a-z](\d+)/.exec(id) ?? []).slice(1).map(Number);
const newer = (a: string, b: string): number => { const [one, other] = [number(a), number(b)]; for (let at = 0; at < 4; at += 1) if (one[at] !== other[at]) return (other[at] ?? 0) - (one[at] ?? 0); return 0; };

let found: { at: number; list: Unity[] } | undefined;
/** 유니티 허브로 깐 것과 따로 깐 것. 새 버전이 앞에 온다. */
export function unities(): Unity[] {
  if (found && Date.now() - found.at < 30_000) return found.list;
  const places = new Map<string, string>();
  // 허브에서 까는 위치를 바꿨으면 그 위치가 여기에 적힌다.
  const other = json<string>(join(process.env.APPDATA ?? '', 'UnityHub/secondaryInstallPath.json'));
  for (const folder of [join(process.env.ProgramFiles ?? 'C:/Program Files', 'Unity/Hub/Editor'), other].filter((one): one is string => Boolean(one))) {
    if (existsSync(folder)) for (const id of readdirSync(folder)) if (number(id).length > 0) places.set(id, join(folder, id));
  }
  const listed = spawnSync('reg', ['query', 'HKCU\\Software\\Unity Technologies\\Installer', '/s'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
  for (const [, id, path] of listed.matchAll(/Installer\\Unity (\S+)[\s\S]*?Location x64\s+REG_SZ\s+(.+)/g)) if (!places.has(id)) places.set(id, path.trim());
  const list = [...places].filter(([, path]) => existsSync(join(path, 'Editor/Unity.exe')))
    .map(([id, path]) => ({ id, name: id, path: resolve(path), tested: tested().includes(id), exe: join(path, 'Editor/Unity.exe'), data: join(path, 'Editor/Data') })).sort((a, b) => newer(a.id, b.id));
  found = { at: Date.now(), list };
  return list;
}

// ---- 에디터를 조종하는 도구 ----

/** 에디터 안에서 AI의 요청을 받는 공식 패키지. 켜 둔 동안만 게임에 넣는다. */
export const PIPELINE = { name: 'com.unity.pipeline', version: '1.2.0' };
export const canPipeline = ({ id }: Unity): boolean => (number(id)[0] ?? 0) >= 6000;
/** 유니티 CLI. 스토어로 깔면 이 폴더에 바로 가기가 생긴다. */
export const cli = (): string | undefined => [process.env.ATELIO_UNITY_CLI, join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WindowsApps/unity.exe')].find((file): file is string => { try { return Boolean(file) && Boolean(lstatSync(file!)); } catch { return false; } });

// ---- 라이선스 ----

const SEEN = join(STORE, 'unity/license.json');
/** 유니티를 켜 본 결과를 적어 둔다. 라이선스가 있는지는 켜 봐야만 알 수 있다. 파일이 없어도 허브에 로그인해 있으면 켜진다. */
export function noteLicense(ok: boolean): void {
  if (json<{ ok: boolean }>(SEEN)?.ok === ok) return;
  mkdirSync(dirname(SEEN), { recursive: true });
  writeFileSync(SEEN, JSON.stringify({ ok, at: new Date().toISOString() }));
}
/** 지난번에 켰을 때 라이선스가 있었는지. 켜 본 적이 없으면 undefined */
export const seenLicense = (): boolean | undefined => json<{ ok: boolean }>(SEEN)?.ok;
