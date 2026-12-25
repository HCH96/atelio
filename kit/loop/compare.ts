// 합쳐진 작업의 고치기 전과 뒤를 같은 조작으로 다시 찍는다. 결과는 .workflow/screens/<작업>/before-*.png, after-*.png
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.ts';
import { execShell, outputText, tail } from './exec.ts';
import { StartError } from './loop.ts';
import { mergeCommit } from './revert.ts';
import { capture, SHOTS_FOLDER, startScreen } from './screen.ts';

export interface Compared { name: string; before: string; after: string }

const git = (root: string, ...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });

export async function compareTask(root: string, config: Config, id: string): Promise<Compared[]> {
  if (!config.screen) throw new StartError('설정에 screen이 없어 화면을 띄울 수 없음');
  const commit = mergeCommit(root, config.mainBranch, id);
  if (!commit) throw new StartError(`${id}는 아직 합쳐지지 않음`);
  const folder = join(root, SHOTS_FOLDER, id);
  const shots = existsSync(folder) ? readdirSync(folder).filter((file) => /^C\d+-.+\.json$/.test(file)) : [];
  if (shots.length === 0) return [];
  const made = new Map<string, Partial<Compared>>();
  // 폴더 하나에서 앞뒤를 차례로 꺼낸다. 따로 두면 빌드가 있는 게임은 처음부터 두 번 빌드한다.
  const copy = join(root, '.workflow/compare', id);
  const clear = (): void => {
    git(root, 'worktree', 'remove', '--force', copy);
    rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    git(root, 'worktree', 'prune');
  };
  clear();
  try {
    for (const [side, revision] of [['before', `${commit}^`], ['after', commit]] as const) {
      const taken = side === 'before' ? git(root, 'worktree', 'add', '-q', '--detach', copy, revision) : git(copy, 'checkout', '-q', '--force', '--detach', revision);
      if (taken.status !== 0) throw new Error(`비교할 폴더를 만들지 못함: ${taken.stderr}`);
      const { setup } = config.commands;
      if (setup) {
        const result = await execShell(setup.run, { cwd: copy, timeoutMs: setup.timeoutMinutes * 60_000 });
        if (result.code !== 0) throw new Error(`준비 명령 실패: ${tail(outputText(result), 10)}`);
      }
      const screen = await startScreen(config, copy, join(root, '.workflow/logs', `${id}-비교-${side}.log`));
      try {
        for (const file of shots) {
          const name = file.replace(/\.json$/, '');
          const actions = JSON.parse(readFileSync(join(folder, file), 'utf8')) as string[];
          const shot = await capture(copy, `${side}-shot`, actions, { steady: true });
          mkdirSync(folder, { recursive: true });
          const target = `${side}-${name}.png`;
          copyFileSync(join(copy, SHOTS_FOLDER, shot.file), join(folder, target));
          made.set(name, { ...made.get(name), name, [side]: target });
        }
      } finally {
        await screen.stop();
      }
    }
  } finally {
    clear();
  }
  return [...made.values()].filter((item): item is Compared => Boolean(item.before && item.after));
}
