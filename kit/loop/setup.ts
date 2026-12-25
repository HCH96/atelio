// 새 프로젝트에 템플릿을 깔고, 키트의 스킬을 Claude Code에 연결한다.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { StartError } from './loop.ts';

const KIT = join(import.meta.dirname, '..');
const IGNORED = '.workflow/';

export interface SetupResult { done: string[]; skipped: string[] }

const git = (root: string, ...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });

/**
 * 이미 있는 파일은 건드리지 않는다. 커밋은 설정을 채운 뒤 사용자가 확인하고 한다.
 * skip: 넣지 않을 템플릿 파일. dry: 무엇이 생길지만 알려 준다. exclude: .gitignore 대신 .git 안에만 적어, 있던 파일을 하나도 바꾸지 않는다.
 */
export function initProject(root: string, { dry = false, exclude = false, skip = [] as string[] } = {}): SetupResult {
  const inside = git(root, 'rev-parse', '--show-prefix');
  if (inside.error) throw new StartError(`Git을 실행할 수 없음: ${inside.error.message}`);
  if (!dry && inside.status === 0 && inside.stdout.trim()) throw new StartError('다른 저장소의 안쪽 폴더임. 프로젝트의 맨 위 폴더에서 실행한다');
  if (!dry && inside.status !== 0) {
    const made = git(root, 'init', '-q', '-b', 'main');
    if (made.status !== 0) throw new StartError(`git init 실패: ${made.stderr}`);
  }
  // 줄바꿈 설정을 나중에 넣으면 기존 파일이 모두 바뀐 것으로 나온다.
  const hasCommits = git(root, 'rev-parse', '-q', '--verify', 'HEAD').status === 0;
  const result: SetupResult = { done: [], skipped: [] };
  const template = join(KIT, 'template');
  for (const entry of readdirSync(template, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const from = join(entry.parentPath, entry.name);
    const file = from.slice(template.length + 1).replaceAll('\\', '/');
    if (skip.includes(file) || file === 'gitignore' || (file === '.gitattributes' && hasCommits)) continue;
    if (existsSync(join(root, file))) {
      result.skipped.push(file);
      continue;
    }
    result.done.push(file);
    if (dry) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(from, join(root, file));
  }
  if (dry) return result;
  if (exclude) {
    if (git(root, 'check-ignore', '-q', `${IGNORED}x`).status !== 0) {
      const file = join(root, git(root, 'rev-parse', '--git-path', 'info/exclude').stdout.trim());
      mkdirSync(dirname(file), { recursive: true });
      const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${IGNORED}\n`);
    }
    return result;
  }
  const ignore = join(root, '.gitignore');
  const before = existsSync(ignore) ? readFileSync(ignore, 'utf8') : undefined;
  if (before === undefined) cpSync(join(template, 'gitignore'), ignore);
  else if (!before.split(/\r?\n/).includes(IGNORED)) writeFileSync(ignore, `${before}${before && !before.endsWith('\n') ? '\n' : ''}${IGNORED}\n`);
  else return result;
  result.done.push('.gitignore');
  return result;
}

const present = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/** 본문을 복사하지 않고 폴더를 연결한다. 키트를 고치면 바로 반영된다. */
export function linkSkills(target = join(homedir(), '.claude', 'skills')): SetupResult {
  mkdirSync(target, { recursive: true });
  const result: SetupResult = { done: [], skipped: [] };
  for (const name of readdirSync(join(KIT, 'skills'))) {
    const [from, to] = [join(KIT, 'skills', name), join(target, name)];
    if (!present(to)) {
      symlinkSync(from, to, 'junction');
      result.done.push(name);
    } else if (!existsSync(to) || realpathSync(to) !== realpathSync(from)) result.skipped.push(name);
  }
  return result;
}
