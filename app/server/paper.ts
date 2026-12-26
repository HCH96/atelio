// 승인하기 전의 문서. 사람이 화면에서 직접 고친 것을 초안 위에 덮고, 트랙을 바꾼다.
import { join } from 'node:path';
import { GRADES } from '../../kit/loop/tasks.ts';
import { readText } from './files.ts';
import { configOf, type Game } from './games.ts';

export interface Paper {
  path: string;
  kind: 'spec' | 'design' | 'task';
  title: string;
  text: string;
  /** 고치기 전. 새 문서면 빈 글자 */
  old: string;
}

export const titleOf = (path: string, text: string): string => (
  /^title: (.+)$/m.exec(text.split('\n---\n')[0])?.[1] ?? /^# (?:F\d+(?:-\d+)?[\s_.:-]*)?(.+)$/m.exec(text)?.[1] ?? path.split('/').at(-1)!.replace(/^F[\d-]+_|\.md$/g, '').replaceAll('_', ' ')
).trim();

export const kindOf = (game: Game, path: string): Paper['kind'] | undefined => {
  const { docs } = configOf(game);
  return path.startsWith(`${docs.specs}/`) ? 'spec' : path.startsWith(`${docs.tasks}/`) ? 'task' : path.startsWith(`${docs.design}/`) ? 'design' : undefined;
};

export const paperOf = (game: Game, files: Record<string, string>): Paper[] => Object.entries(files).map(([path, text]) => ({
  path, kind: kindOf(game, path) ?? 'design', title: titleOf(path, text), text, old: readText(join(game.root, path)) ?? '',
}));

const taskId = (path: string): string => /\/(F\d+-\d+)[^/]*$/.exec(path)?.[1] ?? '';

/** 직접 고친 글을 초안에 덮는다. 그사이 다른 작업이 생겨 작업 하나의 번호가 밀렸으면 고친 글도 새 번호로 옮긴다. */
export function edited(files: Record<string, string>, edits: Record<string, string> = {}, tasks: string): Record<string, string> {
  const left = Object.entries(edits).filter(([path]) => files[path] === undefined && path.startsWith(`${tasks}/`));
  const own = Object.keys(files).filter((path) => path.startsWith(`${tasks}/`));
  return Object.fromEntries(Object.entries(files).map(([path, text]) => {
    if (edits[path] !== undefined) return [path, edits[path]];
    if (left.length === 1 && own.length === 1 && own[0] === path) return [path, left[0][1].replaceAll(taskId(left[0][0]), taskId(path))];
    return [path, text];
  }));
}

/** 다시 쓸 때 직접 고친 것을 잃지 않게 AI에게 알린다. */
export const editsText = (edits: Record<string, string> = {}): string => (Object.keys(edits).length === 0 ? ''
  : `사용자가 초안의 문서를 직접 고쳤다. 고친 뒤의 글은 아래와 같다. 등급, 규칙, 조건을 이대로 살려서 답한다.\n\n${Object.entries(edits).map(([path, text]) => `## ${path}\n${text.trim()}`).join('\n\n')}\n\n`);

/** 작업 문서의 트랙을 바꾼다. 트랙마다 쓸 수 있는 완료 조건이 달라서 함께 맞춘다. */
export function regrade(source: string, grade: string): string {
  if (!Object.hasOwn(GRADES, grade)) throw new Error(`모르는 트랙: ${grade}`);
  let text = source.replace(/^grade: .*$/m, `grade: ${grade}`).replace(/^grade_reason:.*$/m, 'grade_reason: 사용자가 고름');
  if (grade === '가벼움') text = text.replace(/^(- C\d+ )\[(?:테스트|유지)\]/gm, '$1[코드]').replace(/\n## 바뀌는 기존 테스트\n[\s\S]*?(?=\n## |$)/, '');
  if (grade !== '무거움') text = text.replace(/\n## 구현 계획\n[\s\S]*?(?=\n## |$)/, '');
  // 무거움은 테스트로 지킬 조건이 하나는 있어야 한다.
  if (grade === '무거움' && !/^- C\d+ \[(?:테스트|유지)\]/m.test(text)) {
    const last = [...text.matchAll(/^- C(\d+) .*(?:\n(?!- C\d|## ).+)*/gm)].at(-1);
    if (last) text = `${text.slice(0, last.index + last[0].length)}\n- C${Number(last[1]) + 1} [유지] 이 작업이 바꾸지 않는 전부터 되던 동작은 그대로다${text.slice(last.index + last[0].length)}`;
  }
  return `${text.trimEnd()}\n`;
}
