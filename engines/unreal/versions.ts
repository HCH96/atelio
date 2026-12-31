// 깔린 언리얼과 버전마다 다른 것. 버전 차이는 이 파일과 bridge의 Versions.h에만 둔다.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Version } from '../common.ts';

const json = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T; } catch { return undefined; } };
const tested = json<string[]>(join(import.meta.dirname, 'tested.json')) ?? [];
const registry = (key: string): string => spawnSync('reg', ['query', key, '/s'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';

export interface Unreal extends Version { major: number; minor: number; /** 같은 폴더가 등록된 다른 이름. 런처로 받은 것도 처음 켤 때 긴 번호로 한 번 더 등록될 수 있다. */ also: string[] }

/** 런처가 받은 것마다 하나씩 남기는 기록. 새로 받은 엔진은 다른 목록보다 여기에 먼저 적힌다. */
function manifests(): { AppName?: string; InstallLocation?: string; bIsIncompleteInstall?: boolean }[] {
  const folder = join(process.env.ProgramData ?? 'C:/ProgramData', 'Epic/EpicGamesLauncher/Data/Manifests');
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.item')).flatMap((name) => json<{ AppName?: string }>(join(folder, name)) ?? []) : [];
}

let found: { at: number; list: Unreal[] } | undefined;
/** 에픽 게임즈 런처로 받은 것과 직접 빌드해 등록한 것. 새 버전이 앞에 온다. */
export function unreals(): Unreal[] {
  if (found && Date.now() - found.at < 30_000) return found.list;
  const places = new Map<string, string>();
  for (const [, id, path] of registry('HKLM\\SOFTWARE\\EpicGames\\Unreal Engine').matchAll(/Unreal Engine\\([^\s\\]+)\s+InstalledDirectory\s+REG_SZ\s+(.+)/g)) places.set(id, path.trim());
  for (const { AppName, InstallLocation } of json<{ InstallationList: { AppName: string; InstallLocation: string }[] }>(join(process.env.ProgramData ?? 'C:/ProgramData', 'Epic/UnrealEngineLauncher/LauncherInstalled.dat'))?.InstallationList ?? []) {
    const id = /^UE_(\d+\.\d+)$/.exec(AppName)?.[1];
    if (id && !places.has(id)) places.set(id, InstallLocation);
  }
  for (const { AppName, InstallLocation, bIsIncompleteInstall } of manifests()) {
    const id = /^UE_(\d+\.\d+)$/.exec(AppName ?? '')?.[1];
    if (id && InstallLocation && !bIsIncompleteInstall && !places.has(id)) places.set(id, InstallLocation);
  }
  const also = new Map<string, string[]>();
  for (const [, id, path] of registry('HKCU\\SOFTWARE\\Epic Games\\Unreal Engine\\Builds').matchAll(/^\s+(\S+)\s+REG_SZ\s+(.+)$/gm)) {
    const same = [...places].find(([, known]) => resolve(known).toLowerCase() === resolve(path.trim()).toLowerCase())?.[0];
    if (same) also.set(same, [...also.get(same) ?? [], id]); else places.set(id, path.trim());
  }
  const list = [...places].flatMap(([id, path]) => {
    const version = json<{ MajorVersion: number; MinorVersion: number; PatchVersion: number }>(join(path, 'Engine/Build/Build.version'));
    if (!version || !existsSync(join(path, 'Engine/Binaries/Win64/UnrealEditor.exe'))) return [];
    const { MajorVersion: major, MinorVersion: minor, PatchVersion: patch } = version;
    return [{ id, name: `${major}.${minor}.${patch}${/^\d+\.\d+$/.test(id) ? '' : ' (직접 빌드)'}`, path: resolve(path), tested: tested.includes(`${major}.${minor}`), major, minor, also: also.get(id) ?? [] }];
  }).sort((a, b) => b.major - a.major || b.minor - a.minor);
  found = { at: Date.now(), list };
  return list;
}

/** AI가 에디터를 조종하는 공식 MCP 서버가 들어 있는지 */
export const hasMcp = ({ path }: Unreal): boolean => existsSync(join(path, 'Engine/Plugins/Experimental/ModelContextProtocol/ModelContextProtocol.uplugin'));

// ---- C++ 컴파일러 ----

const parts = (version: string): number[] => version.split('.').map(Number);
const compare = (a: string, b: string): number => { const [one, other] = [parts(a), parts(b)]; return one[0] - other[0] || one[1] - other[1] || (one[2] ?? 0) - (other[2] ?? 0); };

/** 비주얼 스튜디오에 깔린 C++ 도구의 버전들 */
export function toolsets(): string[] {
  const where = join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft Visual Studio/Installer/vswhere.exe');
  const roots = existsSync(where) ? spawnSync(where, ['-all', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8', windowsHide: true }).stdout.split(/\r?\n/).filter(Boolean) : [];
  return [...new Set(roots.flatMap((root) => { const folder = join(root, 'VC/Tools/MSVC'); return existsSync(folder) ? readdirSync(folder).filter((name) => /^\d+\.\d+\.\d+$/.test(name) && existsSync(join(folder, name, 'bin/Hostx64/x64/cl.exe'))) : []; }))].sort(compare);
}

/** 엔진이 스스로 좋다고 적어 둔 범위. 앞에 있는 것이 더 좋다. */
function preferred(path: string): [string, string][] {
  const read = (file: string): string => { try { return readFileSync(join(path, 'Engine', file), 'utf8'); } catch { return ''; } };
  const list = /"PreferredVisualCppVersions"\s*:\s*\[([\s\S]*?)\]/.exec(read('Config/Windows/Windows_SDK.json'))?.[1];
  if (list) return [...list.matchAll(/"([\d.]+)-([\d.]+)"/g)].map(([, from, to]) => [from, to]);
  const code = /PreferredVisualCppVersions = [\s\S]*?\{([\s\S]*?)\};/.exec(read('Source/Programs/UnrealBuildTool/Platform/Windows/MicrosoftPlatformSDK.Versions.cs'))?.[1] ?? '';
  return [...code.matchAll(/Parse\("([\d.]+)", "([\d.]+)"\)/g)].map(([, from, to]) => [from, to]);
}

/** 이 엔진에 쓸 컴파일러. 좋다고 적힌 것이 없으면 그 시절에 가장 가까운 것. 새 컴파일러일수록 옛 엔진의 코드를 못 읽는다. */
export function compilerFor({ path }: Unreal): string | undefined {
  const installed = toolsets();
  const wanted = preferred(path);
  for (const [from, to] of wanted) { const fit = installed.findLast((version) => compare(version, from) >= 0 && compare(version, to) <= 0); if (fit) return fit; }
  const newest = wanted.map(([from]) => from).sort(compare).at(-1);
  return installed.find((version) => !newest || compare(version, newest) >= 0) ?? installed.at(-1);
}
