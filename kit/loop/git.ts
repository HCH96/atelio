// 루프가 쓰는 Git 명령. 구현 AI는 Git을 바꾸지 않고, 커밋과 합치기는 모두 여기서 한다.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const TRAILER = 'Atelio-Task';

interface GitResult {
  ok: boolean;
  out: string;
  error: string;
}

function run(cwd: string, args: string[], input?: string): GitResult {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', '-c', 'core.longpaths=true', ...args], {
    cwd, input, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, windowsHide: true, env: { ...process.env, ATELIO_COMMIT: '1' }, // 검사는 루프가 이미 했다. 앱이 건 커밋 훅이 또 하지 않게 한다.
  });
  const error = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error?.message ?? ''}`.trim();
  return { ok: result.status === 0, out: result.stdout ?? '', error };
}

function must(cwd: string, args: string[], input?: string): string {
  const result = run(cwd, args, input);
  if (!result.ok) throw new Error(`git ${args.join(' ')} 실패: ${result.error}`);
  return result.out;
}

const split = (text: string): string[] => text.split('\0').filter(Boolean);

/** 사용자의 프로젝트 폴더. 파일은 합칠 때만 바뀐다. */
export class Git {
  readonly root: string;
  private readonly main: string;

  constructor(root: string, mainBranch: string) {
    this.root = root;
    this.main = `refs/heads/${mainBranch}`;
  }

  /** 커밋할 이름이 정해져 있는지. 없으면 이유를 돌려준다. */
  identityProblem(): string | undefined {
    const result = run(this.root, ['var', 'GIT_COMMITTER_IDENT']);
    return result.ok ? undefined : `커밋할 이름과 이메일이 Git에 설정돼 있지 않음: ${result.error}`;
  }

  mainHead(): string {
    return must(this.root, ['rev-parse', this.main]).trim();
  }

  /** 메인에 커밋된 폴더의 내용이 바뀌었는지 비교할 값 */
  folderHash(folder: string): string {
    return run(this.root, ['rev-parse', '-q', '--verify', `${this.main}:${folder}`]).out.trim();
  }

  filesAt(revision: string, folder: string): string[] {
    return split(must(this.root, ['ls-tree', '-r', '-z', '--name-only', revision, '--', `${folder}/`]));
  }

  /** 그 커밋에 파일이 없으면 undefined */
  show(revision: string, file: string): string | undefined {
    const result = run(this.root, ['show', `${revision}:${file}`]);
    return result.ok ? result.out : undefined;
  }

  /** 여러 파일을 Git을 한 번만 불러 읽는다. 문서가 많으면 하나씩 읽는 것보다 훨씬 빠르다. 없는 파일은 빠진다. */
  showAll(revision: string, files: string[]): Map<string, string> {
    const found = new Map<string, string>();
    if (files.length === 0) return found;
    const result = spawnSync('git', ['cat-file', '--batch'], { cwd: this.root, input: files.map((file) => `${revision}:${file}\n`).join(''), maxBuffer: 512 * 1024 * 1024, windowsHide: true });
    if (result.status !== 0) throw new Error(`git cat-file 실패: ${result.stderr}`);
    const out = result.stdout;
    let at = 0;
    for (const file of files) {
      const end = out.indexOf(0x0a, at);
      const size = Number(/ blob (\d+)$/.exec(out.subarray(at, end).toString('utf8'))?.[1] ?? NaN);
      at = end + 1;
      if (Number.isNaN(size)) continue; // "이름 missing" 한 줄뿐이다.
      found.set(file, out.subarray(at, at + size).toString('utf8'));
      at += size + 1;
    }
    return found;
  }

  uncommitted(folder: string): string[] {
    return split(must(this.root, ['status', '--porcelain', '-z', '--no-renames', '-uall', '--', folder])).map((entry) => entry.slice(3));
  }

  /** 메인에 합쳐진 작업. 커밋 메시지 끝에 적은 작업 번호로 안다. */
  mergedTasks(): Set<string> {
    const out = must(this.root, ['log', `--format=%(trailers:key=${TRAILER},valueonly)`, this.main]);
    return new Set(out.split('\n').map((line) => line.trim()).filter(Boolean));
  }

  /**
   * 검사를 마친 커밋을 메인에 올린다. 메인이 그 커밋의 조상일 때만 되고, 실패하면 메인은 그대로다.
   * 메인을 열어 둔 폴더가 있으면 거기서 합쳐 파일도 함께 바꾼다. 고치는 중인 파일과 겹치면 Git이 거절한다.
   */
  advanceMain(commit: string, before: string): string | undefined {
    const folder = this.folderOnMain();
    const result = folder
      ? run(folder, ['merge', '--ff-only', '-q', commit])
      : run(this.root, ['update-ref', this.main, commit, before]);
    return result.ok ? undefined : result.error;
  }

  private folderOnMain(): string | undefined {
    const entries = must(this.root, ['worktree', 'list', '--porcelain']).split('\n\n');
    const entry = entries.find((text) => text.split('\n').includes(`branch ${this.main}`));
    return entry?.split('\n')[0].replace(/^worktree /, '');
  }

  removeWorktree(path: string, branch: string): void {
    if (existsSync(path)) {
      unlinkLinks(path);
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      const parent = dirname(path);
      if (readdirSync(parent).length === 0) rmdirSync(parent);
    }
    must(this.root, ['worktree', 'prune']);
    if (run(this.root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]).ok) must(this.root, ['branch', '-q', '-D', branch]);
  }

  /** 최신 메인에서 새 브랜치와 워크트리를 만든다. */
  addWorktree(path: string, branch: string): Worktree {
    mkdirSync(dirname(path), { recursive: true });
    must(this.root, ['worktree', 'add', '-q', '-b', branch, path, this.main]);
    return new Worktree(path, branch, this.main);
  }

  /** 이전 실행이 남긴 워크트리. 온전하지 않으면 undefined */
  openWorktree(path: string, branch: string): Worktree | undefined {
    if (!existsSync(join(path, '.git'))) return undefined;
    const top = run(path, ['rev-parse', '--show-toplevel']);
    if (!top.ok || resolve(top.out.trim()).toLowerCase() !== resolve(path).toLowerCase()) return undefined;
    const current = run(path, ['symbolic-ref', '-q', 'HEAD']).out.trim();
    return current === `refs/heads/${branch}` ? new Worktree(path, branch, this.main) : undefined;
  }
}

/** 연결된 폴더를 따라가 원본을 지우지 않게, 지우기 전에 연결만 끊는다. */
function unlinkLinks(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      try {
        unlinkSync(path);
      } catch {
        rmdirSync(path);
      }
    } else if (entry.isDirectory()) unlinkLinks(path);
  }
}

/** 작업 하나가 쓰는 폴더 */
export class Worktree {
  readonly path: string;
  private readonly branch: string;
  private readonly main: string;

  constructor(path: string, branch: string, main: string) {
    this.path = path;
    this.branch = branch;
    this.main = main;
  }

  private git(...args: string[]): string {
    return must(this.path, args);
  }

  head(): string {
    return this.git('rev-parse', 'HEAD').trim();
  }

  /** 구현 AI가 커밋하거나 브랜치를 옮겼으면 파일은 두고 위치만 되돌린다. */
  restorePosition(head: string): boolean {
    const branch = `refs/heads/${this.branch}`;
    if (run(this.path, ['symbolic-ref', '-q', 'HEAD']).out.trim() === branch && this.head() === head) return false;
    this.git('symbolic-ref', 'HEAD', branch);
    this.git('reset', '-q', '--mixed', head);
    return true;
  }

  /** 마지막 커밋 뒤에 바뀐 파일. 새 파일과 지운 파일도 포함한다. */
  changedFiles(): string[] {
    this.git('add', '-A');
    return split(this.git('diff', '--cached', '--no-renames', '--name-only', '-z', 'HEAD'));
  }

  /** 이 작업이 메인에서 갈라진 뒤 바꾼 파일 */
  taskFiles(): string[] {
    return split(this.git('diff', '--no-renames', '--name-only', '-z', this.forkPoint(), 'HEAD'));
  }

  taskDiff(files: string[] = []): string {
    return this.git('diff', '--no-renames', '-U10', this.forkPoint(), 'HEAD', '--', ...files.map((file) => `:(literal)${file}`));
  }

  /** 갈라질 때 이미 있던 파일인지 */
  hadFile(file: string): boolean {
    return this.git('ls-tree', '--name-only', this.forkPoint(), '--', file).trim() !== '';
  }

  private forkPoint(): string {
    return this.git('merge-base', this.main, 'HEAD').trim();
  }

  /** 파일을 마지막 커밋의 내용으로 되돌린다. */
  restore(files: string[]): void {
    for (const file of files) {
      this.git('reset', '-q', 'HEAD', '--', `:(literal)${file}`);
      if (run(this.path, ['cat-file', '-e', `HEAD:${file}`]).ok) this.git('checkout', '-q', 'HEAD', '--', `:(literal)${file}`);
      else rmSync(join(this.path, file), { force: true });
    }
  }

  /** 커밋하지 않은 변경을 버린다. 무시되는 파일(설치된 패키지 등)은 남는다. */
  discard(): void {
    this.git('reset', '-q', '--hard', 'HEAD');
    this.git('clean', '-fdq');
  }

  /** 끊겨도 이어 갈 수 있게 중간 결과를 이 브랜치에만 남긴다. 메인에는 올라가지 않으므로 훅은 돌리지 않는다. */
  saveProgress(message: string): void {
    this.git('add', '-A');
    if (!run(this.path, ['diff', '--cached', '--quiet', 'HEAD']).ok) {
      this.git('-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', message);
    }
  }

  /** 버릴 코드를 나중에 볼 수 있게 남긴다. 커밋하지 않은 변경도 포함한다. */
  savePatch(file: string): void {
    this.git('add', '-A');
    const patch = this.git('diff', '--cached', '--binary', '--no-renames', this.forkPoint());
    if (!patch) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, patch);
  }

  /**
   * 작업의 변경을 최신 메인 위에 커밋 하나로 만든다. 여러 번 불러도 결과가 같다.
   * 프로젝트의 커밋 훅은 이 커밋에서 돈다.
   */
  combine(verified: string, message: string, task: string): { commit: string; base: string; moved: boolean } | { problem: string; conflicts?: string[] } {
    const base = this.git('rev-parse', this.main).trim();
    const moved = this.git('merge-base', base, verified).trim() !== base;
    const merged = run(this.path, ['merge-tree', '--write-tree', '--name-only', '--no-messages', base, verified]);
    const [tree, ...files] = merged.out.trim().split('\n');
    if (!merged.ok) return { problem: files.length > 0 ? `최신 메인과 충돌: ${files.join(', ')}` : merged.error, conflicts: files };
    this.git('reset', '-q', '--hard', base);
    this.git('clean', '-fdq');
    this.git('read-tree', '-u', '--reset', tree);
    const committed = run(this.path, ['commit', '-q', '-F', '-'], `${message.trim()}\n\n${TRAILER}: ${task}\n`);
    if (!committed.ok) return { problem: `커밋 실패: ${committed.error}` };
    return { commit: this.head(), base, moved };
  }

  /** 작업의 변경을 모두 버리고 최신 메인에서 다시 시작한다. */
  resetToMain(): void {
    this.git('reset', '-q', '--hard', this.main);
    this.git('clean', '-fdq');
  }

  /** 하던 코드에 최신 메인을 합친다. 부딪히면 하던 코드를 그대로 두고 부딪힌 파일을 돌려준다. */
  takeMain(message: string): string[] {
    const merged = run(this.path, ['-c', 'commit.gpgsign=false', 'merge', '-q', '--no-edit', '--no-verify', '-m', message, this.main]);
    if (merged.ok) return [];
    const conflicts = split(this.git('diff', '--name-only', '--diff-filter=U', '-z'));
    if (conflicts.length === 0) throw new Error(`git merge 실패: ${merged.error}`);
    this.git('merge', '--abort');
    return conflicts;
  }

  /** 이 작업이 바꾼 파일 가운데 고른 것만 갈라질 때의 내용으로 되돌린다. */
  undo(files: string[]): void {
    this.takeFiles(this.forkPoint(), files);
  }

  /** 이 작업이 바꾼 것을 모두 되돌린다. 갈라진 뒤에 바뀐 메인은 가져오지 않는다. */
  resetToFork(): void {
    this.git('reset', '-q', '--hard', this.forkPoint());
    this.git('clean', '-fdq');
  }

  /** 다른 커밋에 있는 파일을 그대로 가져온다. 그 커밋에서 지운 파일은 지운다. */
  takeFiles(commit: string, files: string[]): void {
    for (const file of files) {
      if (run(this.path, ['cat-file', '-e', `${commit}:${file}`]).ok) this.git('checkout', '-q', commit, '--', `:(literal)${file}`);
      else rmSync(join(this.path, file), { force: true });
    }
  }

  fileAt(file: string): string | undefined {
    const result = run(this.path, ['show', `HEAD:${file}`]);
    return result.ok ? result.out : undefined;
  }
}
