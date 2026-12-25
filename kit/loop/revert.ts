// 합쳐진 작업 하나만 되돌린다. 그 뒤에 합쳐진 다른 작업은 그대로 둔다.
// 메인에 되돌리는 커밋을 하나 더 올리므로 기록은 지워지지 않고, 되돌린 작업을 루프가 다시 하지도 않는다.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { eventWriter } from './events.ts';
import { Git } from './git.ts';
import { StartError } from './loop.ts';
import { readTasks } from './tasks.ts';

const TRAILER = 'Atelio-Revert';

function git(root: string, args: string[], input?: string): { ok: boolean; out: string; error: string } {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  return { ok: result.status === 0, out: (result.stdout ?? '').trim(), error: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

function must(root: string, args: string[], input?: string): string {
  const result = git(root, args, input);
  if (!result.ok) throw new Error(`git ${args[0]} 실패: ${result.error}`);
  return result.out;
}

/** 작업이 메인에 합쳐진 커밋 */
export function mergeCommit(root: string, branch: string, id: string): string | undefined {
  const lines = must(root, ['log', '--format=%H %(trailers:key=Atelio-Task,valueonly,separator=%x2C)', `refs/heads/${branch}`]).split('\n');
  return lines.map((line) => line.split(' ')).find(([, ...rest]) => rest.join(' ').split(',').map((item) => item.trim()).includes(id))?.[0];
}

/** 되돌린 작업의 번호 */
export function revertedTasks(root: string, branch: string): Set<string> {
  return new Set(must(root, ['log', `--format=%(trailers:key=${TRAILER},valueonly)`, `refs/heads/${branch}`]).split('\n').map((line) => line.trim()).filter(Boolean));
}

/** 이 작업만 추가한 문서 커밋에서 함께 바꾼 명세. 그 뒤로 바뀌지 않은 것만 예전 내용으로 돌릴 수 있다. */
function specsOf(root: string, main: string, config: Config, id: string): { restore: { file: string; blob: string | undefined }[]; kept: string[] } {
  const none = { restore: [], kept: [] };
  const added = must(root, ['log', '--diff-filter=A', '--format=%x00%H', '--name-only', main, '--', config.docs.tasks]).split('\0').filter((part) => part.trim());
  const part = added.find((text) => text.split('\n').some((file) => file.split('/').at(-1)?.startsWith(id)));
  if (!part) return none;
  const [commit, ...files] = part.split('\n').filter((line) => line.trim());
  if (files.length !== 1 || !git(root, ['rev-parse', '-q', '--verify', `${commit}^`]).ok) return none; // 여러 작업이 함께 쓰는 명세는 하나만 되돌린다고 바꾸지 않는다.
  const changed = must(root, ['diff', '--name-only', `${commit}^`, commit, '--', config.docs.specs]).split('\n').filter(Boolean);
  const blob = (revision: string, file: string): string | undefined => {
    const found = git(root, ['rev-parse', '-q', '--verify', `${revision}:${file}`]);
    return found.ok ? found.out : undefined;
  };
  const same = changed.filter((file) => blob(main, file) === blob(commit, file));
  return { restore: same.map((file) => ({ file, blob: blob(`${commit}^`, file) })), kept: changed.filter((file) => !same.includes(file)) };
}

export interface Reverted {
  commit: string;
  /** 함께 예전으로 돌린 명세 */
  specs: string[];
  /** 그 뒤에 또 바뀌어 그대로 둔 명세 */
  kept: string[];
}

export function revertTask(root: string, config: Config, id: string, reason = ''): Reverted {
  const main = `refs/heads/${config.mainBranch}`;
  const commit = mergeCommit(root, config.mainBranch, id);
  if (!commit) throw new StartError(`${id}는 아직 합쳐지지 않아 되돌릴 것이 없음`);
  if (revertedTasks(root, config.mainBranch).has(id)) throw new StartError(`${id}는 이미 되돌렸음`);
  const head = must(root, ['rev-parse', main]);
  const merged = git(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${commit}`, head, `${commit}^`]);
  const [tree, ...conflicts] = merged.out.split('\n');
  if (!merged.ok) throw new StartError(`${id} 뒤에 합쳐진 다른 작업이 같은 곳을 고쳐서 이 작업만 되돌릴 수 없음: ${conflicts.join(', ')}`);
  const { restore, kept } = specsOf(root, main, config, id);
  const made = restore.length === 0 ? tree : withFiles(root, tree, restore);
  const title = must(root, ['log', '-1', '--format=%s', commit]);
  const message = `되돌림: ${title}${reason ? `\n\n${reason}` : ''}\n\n${TRAILER}: ${id}\n`;
  const result = must(root, ['commit-tree', made, '-p', head, '-F', '-'], message);
  putOnMain(root, main, head, result);
  eventWriter(root, `revert-${new Date().toISOString()}`)({ type: 'revert', feature: id.split('-')[0], task: id, reason });
  return { commit: result, specs: restore.map(({ file }) => file), kept };
}

/** 아직 합쳐지지 않은 작업을 그만둔다. 작업 문서를 지우고, 이 작업 때문에 바꾼 명세도 예전으로 돌린다. */
export function cancelTask(root: string, config: Config, id: string): void {
  const main = `refs/heads/${config.mainBranch}`;
  if (mergeCommit(root, config.mainBranch, id)) throw new StartError(`${id}는 이미 합쳐졌음. 되돌리기를 쓴다`);
  const tasks = readTasks(new Git(root, config.mainBranch), config);
  const task = tasks.find((item) => item.id === id);
  if (!task) throw new StartError(`${id} 작업이 없음`);
  const after = tasks.filter(({ depends }) => depends.includes(id));
  if (after.length > 0) throw new StartError(`이 작업 다음에 하기로 한 작업이 있음: ${after.map(({ title }) => title).join(', ')}`);
  const head = must(root, ['rev-parse', main]);
  const file = must(root, ['ls-tree', '-r', '--name-only', head, '--', config.docs.tasks]).split('\n').find((name) => name.split('/').at(-1)!.startsWith(id))!;
  const { restore } = specsOf(root, main, config, id);
  const tree = withFiles(root, `${head}^{tree}`, [{ file, blob: undefined }, ...restore]);
  putOnMain(root, main, head, must(root, ['commit-tree', tree, '-p', head, '-F', '-'], `그만둠: ${id} ${task.title}\n`));
  rmSync(join(root, '.workflow/tasks', `${id}.json`), { force: true });
  eventWriter(root, `cancel-${new Date().toISOString()}`)({ type: 'state', feature: task.feature, task: id, state: 'done', reason: '사람이 그만둠' });
}

function putOnMain(root: string, main: string, head: string, commit: string): void {
  const onMain = git(root, ['symbolic-ref', '-q', 'HEAD']).out === main;
  const moved = onMain ? git(root, ['merge', '--ff-only', '-q', commit]) : git(root, ['update-ref', main, commit, head]);
  if (!moved.ok) throw new StartError(`메인에 올릴 수 없음. 고치는 중인 파일과 겹치면 커밋한 뒤 다시 한다: ${moved.error}`);
}

/** 지금 폴더의 스테이지를 건드리지 않게 임시 색인에서 파일을 바꿔 트리를 만든다. */
function withFiles(root: string, tree: string, files: { file: string; blob: string | undefined }[]): string {
  const index = `${must(root, ['rev-parse', '--absolute-git-dir'])}/atelio-revert-index`;
  const run = (args: string[]): string => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_INDEX_FILE: index } });
    if (result.status !== 0) throw new Error(`git ${args[0]} 실패: ${result.stderr}`);
    return result.stdout.trim();
  };
  run(['read-tree', tree]);
  for (const { file, blob } of files) {
    if (blob) run(['update-index', '--add', '--cacheinfo', `100644,${blob},${file}`]);
    else run(['update-index', '--force-remove', file]);
  }
  return run(['write-tree']);
}
