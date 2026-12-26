// 깃 화면. 커밋을 해시가 아니라 어떤 작업인지로 보여 주고, 되돌린다. 작업은 키트의 되돌리기를 쓴다.
import { spawnSync } from 'node:child_process';
import { features } from './docs.ts';
import { git, Problem } from './files.ts';
import { configOf, type Game } from './games.ts';
import { eventsOf, headStamp, remember, taskViews } from './view.ts';

const UNDO = 'Atelio-Undo';
export interface CommitView {
  hash: string; short: string; at: number; kind: 'task' | 'revert' | 'doc' | 'other'; task?: string; title: string; subject: string; feature?: string; featureName?: string;
  can?: boolean; cannot?: string; undone?: boolean;
  /** 바뀐 파일 수 */
  files: number;
  /** 이 작업의 브랜치가 갈라진 메인의 커밋 */
  from?: string;
}

export function branches(game: Game) {
  const { mainBranch } = configOf(game);
  const tasks = new Map(taskViews(game).map((task) => [task.id, task]));
  const names = git(game.root, 'for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads').split('\n').filter((name) => name && name !== mainBranch);
  return {
    branches: [{ name: mainBranch, main: true, title: game.name }, ...names.map((name) => {
      const task = tasks.get(/^atelio\/(F\d+-\d+)$/.exec(name)?.[1] ?? '');
      const base = git(game.root, 'merge-base', `refs/heads/${mainBranch}`, `refs/heads/${name}`).trim();
      return { name, title: task?.title ?? name, base, ahead: Number(git(game.root, 'rev-list', '--count', `${base}..refs/heads/${name}`)), ...(task ? { task: task.id, status: task.status } : {}) };
    })],
  };
}

interface Raw { hash: string; at: number; subject: string; task: string; revert: string; undo: string; parents: number; files: string[] }
function read(game: Game, range: string): Raw[] {
  const log = git(game.root, 'log', '-n', '1000', '--name-only', '--first-parent', `--format=%x01%H%x02%ct%x02%s%x02%(trailers:key=Atelio-Task,valueonly,separator=%x2C)%x02%(trailers:key=Atelio-Revert,valueonly,separator=%x2C)%x02%(trailers:key=${UNDO},valueonly,separator=%x2C)%x02%p%x02`, range, '--');
  return log.split('\x01').slice(1).map((part) => {
    const [hash, at, subject, task, revert, undo, parents, files] = part.split('\x02');
    return { hash, at: Number(at) * 1000, subject, task: task.trim(), revert: revert.trim(), undo: undo.trim(), parents: parents.split(' ').filter(Boolean).length, files: files.split('\n').filter(Boolean) };
  });
}

/** 문서만 바꾼 커밋이고 작업을 새로 만들지 않았으면 여기서 되돌릴 수 있다. */
function docOnly(game: Game, files: string[]): { doc: boolean; tasks: boolean } {
  const { docs } = configOf(game);
  const folders = [docs.specs, docs.tasks, docs.design].map((folder) => `${folder}/`);
  return { doc: files.length > 0 && files.every((file) => folders.some((folder) => file.startsWith(folder))), tasks: files.some((file) => file.startsWith(`${docs.tasks}/`)) };
}

/** 작업마다 브랜치를 만든 때. 합치면 브랜치가 지워지고 커밋은 하나로 모여서, 루프의 기록에서 찾는다. */
function begun(game: Game): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const open = new Set<string>();
  for (const event of eventsOf(game)) {
    if (event.type !== 'state' || !event.task) continue;
    if (event.state === 'done') open.delete(event.task);
    // 처음 도는 때에 브랜치를 만든다. 답을 기다렸다가 이어서 도는 것은 같은 브랜치다.
    else if (event.state === 'running' && !['design', 'spec', 'split'].includes(event.step ?? '') && !open.has(event.task)) { open.add(event.task); found.set(event.task, [...found.get(event.task) ?? [], Date.parse(event.at)]); }
  }
  return found;
}

export function commits(game: Game, branch: string): { commits: CommitView[] } {
  const { mainBranch } = configOf(game);
  const known = git(game.root, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads').split('\n').map((line) => line.split(' ')).find(([name]) => name === branch);
  if (!known) throw new Problem('지금은 없는 브랜치예요. 합쳐졌으면 메인에 있어요');
  const views = taskViews(game);
  const raw = remember(`git ${game.root} ${branch}`, `${headStamp(game)}${known[1]}`, () => read(game, branch === mainBranch ? `refs/heads/${mainBranch}` : `refs/heads/${mainBranch}..refs/heads/${branch}`));
  const tasks = new Map(views.map((task) => [task.id, task]));
  const names = new Map(features(game).map(({ id, name }) => [id, name]));
  const undone = new Set(raw.map(({ undo }) => undo).filter(Boolean));
  const seen = new Set<string>();
  const starts = begun(game);
  // 커밋 시각은 초 단위라, 같은 초에 시작한 것은 그 커밋에서 갈라진 것으로 본다.
  const baseOf = (task: string, index: number): string | undefined => { const start = starts.get(task)?.findLast((at) => at < raw[index].at + 1000); return start === undefined ? undefined : raw.slice(index + 1).find(({ at }) => at <= start)?.hash; };
  return {
    commits: raw.map(({ hash, at, subject, task, revert, undo, parents, files }, index) => {
      const { doc, tasks: makes } = docOnly(game, files);
      const id = task || revert;
      const feature = id.split('-')[0] || (/^(F\d+)\b/.exec(subject)?.[1] ?? '');
      const base = { hash, short: hash.slice(0, 7), at, subject, files: files.length, ...(id ? { task: id } : {}), ...(names.has(feature) ? { feature, featureName: names.get(feature)! } : {}) };
      if (branch !== mainBranch) return { ...base, kind: 'other', title: subject, cannot: '아직 메인에 합쳐지지 않은 커밋이에요. 그만두려면 작업에서 해요' };
      if (revert || undo) return { ...base, kind: 'revert', title: subject.replace(/^되돌림: (?:F\d+-\d+ )?/, ''), cannot: undo ? '문서를 되돌린 커밋이에요. 다시 고치려면 기능에서 문서를 열어요' : '되돌린 커밋이에요. 다시 넣으려면 작업을 열어 다시 넣기를 눌러요' };
      if (task) {
        const again = seen.has(task); // 한 작업이 두 번 합쳐졌으면 마지막 것만 되돌린다.
        seen.add(task);
        const off = tasks.get(task)?.status === 'reverted';
        const from = baseOf(task, index);
        return { ...base, kind: 'task', ...(from ? { from } : {}), title: tasks.get(task)?.title ?? subject.replace(/^F\d+-\d+ /, ''), ...(off ? { undone: true } : again ? { cannot: '같은 작업의 더 새로운 커밋이 있어요' } : { can: true }) };
      }
      const title = subject.replace(/^F\d+(?:-\d+)? (기획|고치기로 함|기록): (.+)$/, (_, kind: string, rest: string) => `${rest} ${kind === '고치기로 함' ? '수정 승인' : kind}`);
      if (!doc) return { ...base, kind: 'other', title, cannot: 'Atelio 작업이 아닌 커밋이라 여기서 되돌리지 않아요' };
      if (undone.has(hash)) return { ...base, kind: 'doc', title, undone: true };
      return { ...base, kind: 'doc', title, ...(makes ? { cannot: '작업을 만든 문서예요. 작업마다 그만두거나 되돌려요' } : parents === 0 ? { cannot: '첫 커밋이에요' } : { can: true }) };
    }),
  };
}

const LINES = 400;
export function commit(game: Game, hash: string) {
  if (!/^[\da-f]{7,40}$/.test(hash)) throw new Problem('커밋을 찾을 수 없어요');
  const [body, patch = ''] = git(game.root, 'show', '--first-parent', '-m', '--no-color', '--no-ext-diff', '-M', '--format=%b%x01', '--patch', hash, '--').split('\x01');
  const files = patch.split(/^diff --git /m).slice(1).map((part) => {
    const lines = part.split('\n');
    const start = lines.findIndex((line) => line.startsWith('@@'));
    const name = (key: string): string | undefined => { const line = lines.find((one) => one.startsWith(`${key} `))?.slice(key.length + 1).trim().replace(/^"|"$/g, '').replace(/^[ab]\//, ''); return line === '/dev/null' ? undefined : line; };
    const path = name('+++') ?? name('---') ?? name('rename to') ?? /^"?a\/(.+?)"? "?b\//.exec(lines[0])?.[1] ?? lines[0];
    const all = start < 0 ? [] : lines.slice(start).filter((line, index, list) => !(index === list.length - 1 && line === '') && !line.startsWith('\\'));
    return { path, added: all.filter((line) => line.startsWith('+')).length, cut: all.filter((line) => line.startsWith('-')).length, lines: all.slice(0, LINES).map((line) => line.slice(0, 400)), more: Math.max(0, all.length - LINES) };
  });
  return { body: body.split('\n').filter((line) => !/^(?:Atelio-\w+|Co-Authored-By):/i.test(line)).join('\n').trim(), files };
}

/** 문서 커밋을 되돌리는 커밋을 하나 더한다. 고치고 있는 파일은 건드리지 않는다. */
export function undoDoc(game: Game, hash: string, reason: string): void {
  const { mainBranch } = configOf(game);
  const found = commits(game, mainBranch).commits.find((one) => one.hash === hash);
  if (!found?.can || found.kind !== 'doc') throw new Problem(found?.cannot ?? '여기서 되돌릴 수 없는 커밋이에요');
  const main = `refs/heads/${mainBranch}`;
  const head = git(game.root, 'rev-parse', main).trim();
  const merged = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${hash}`, head, `${hash}^`], { cwd: game.root, encoding: 'utf8', windowsHide: true });
  if (merged.status !== 0) throw new Problem('뒤에 같은 문서를 또 고쳐서 그냥 되돌릴 수 없어요. 기능에서 문서를 직접 고쳐 주세요');
  const made = git(game.root, 'commit-tree', merged.stdout.split('\n')[0].trim(), '-p', head, '-m', `되돌림: ${found.subject}${reason.trim() ? `\n\n${reason.trim()}` : ''}\n\n${UNDO}: ${hash}`).trim();
  const onMain = spawnSync('git', ['symbolic-ref', '-q', 'HEAD'], { cwd: game.root, encoding: 'utf8', windowsHide: true }).stdout.trim() === main;
  if (onMain) git(game.root, 'merge', '--ff-only', '-q', made); else git(game.root, 'update-ref', main, made, head);
}
