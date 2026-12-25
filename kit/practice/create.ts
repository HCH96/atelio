// 연습 프로젝트를 새 폴더에 만든다. 루프가 워크트리를 만들 수 있게 따로 깃 저장소로 둔다.
// 사용법: node practice/create.ts <새 폴더>
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';

const TEMPLATE = join(import.meta.dirname, 'template');
/** 스킬이 쓰는 양식과 문서 폴더는 새 프로젝트에 까는 것과 같다. */
const KIT_TEMPLATE = join(import.meta.dirname, '../template');

export function createPractice(folder: string): string {
  const root = resolve(folder);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`비어 있지 않은 폴더: ${root}`);
  cpSync(TEMPLATE, root, { recursive: true });
  for (const name of ['docs', 'CLAUDE.md']) cpSync(join(KIT_TEMPLATE, name), join(root, name), { recursive: true });
  // 키트 저장소에서는 .gitignore로 동작하지 않게 다른 이름으로 둔다.
  renameSync(join(root, 'gitignore'), join(root, '.gitignore'));
  const git = (...args: string[]): void => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(`git ${args[0]} 실패: ${result.error?.message ?? result.stderr}`);
  };
  git('init', '-q', '-b', 'main');
  // 이 폴더에서만 쓰는 이름이라 사용자의 깃 설정은 바뀌지 않는다.
  git('config', 'user.name', 'practice');
  git('config', 'user.email', 'practice@example.invalid');
  git('add', '-A');
  git('commit', '-q', '-m', '연습 프로젝트');
  return root;
}

if (import.meta.main) {
  const folder = process.argv[2];
  try {
    if (!folder) throw new Error('사용법: node practice/create.ts <새 폴더>');
    console.log(`연습 프로젝트를 만듦: ${createPractice(folder)}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
