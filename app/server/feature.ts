// 기능 화면. 카테고리별로 어디까지 됐는지 모으고, 문서를 그 자리에서 고쳐 메인에 커밋한다.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkDraft } from './docs.ts';
import { commitFiles, git, Problem, readText, writeText } from './files.ts';
import { configOf, type Game } from './games.ts';
import { NOTES } from './meet.ts';
import { kindOf, titleOf } from './paper.ts';
import { featureDetail, headStamp, remember, taskViews, tree, type TreeFeature } from './view.ts';

export type FeatureState = 'planned' | 'making' | 'done';

/** 이미 있던 게임을 읽어 적은 명세. 작업이 없어도 벌써 만들어져 있다. */
const mapped = (game: Game): Set<string> => remember(`mapped ${game.root}`, headStamp(game), () => {
  const { docs, mainBranch } = configOf(game);
  const log = git(game.root, 'log', '--diff-filter=A', '--format=%x01%s', '--name-only', `refs/heads/${mainBranch}`, '--', docs.specs);
  return new Set(log.split('\x01').slice(1).filter((part) => part.startsWith('기능 지도')).flatMap((part) => part.split('\n').flatMap((file) => /\/(F\d+)[^/]*$/.exec(file)?.[1] ?? [])));
});

/** 만들 작업이 남았으면 구현 중, 다 됐으면 완료, 아직 하나도 시작하지 않았으면 기획됨 */
function stateOf({ id, total }: TreeFeature, tasks: ReturnType<typeof taskViews>, built: Set<string>): FeatureState {
  const own = tasks.filter(({ feature }) => feature === id);
  if (total === 0) return built.has(id) ? 'done' : 'planned';
  if (own.every(({ status }) => status === 'done' || status === 'reverted')) return own.some(({ status }) => status === 'done') || built.has(id) ? 'done' : 'planned';
  return built.has(id) || own.some(({ status, from, attempts }) => status !== 'queued' || from || attempts > 0) ? 'making' : 'planned';
}

const notesFile = (game: Game): string => `${configOf(game).docs.design}/${NOTES}`;

export function featureGroups(game: Game) {
  const tasks = taskViews(game);
  const built = mapped(game);
  const groups = new Map<string, object[]>();
  const add = (category: string, item: object): void => { groups.set(category, [...groups.get(category) ?? [], item]); };
  for (const one of tree(game)) add(one.category || '분류 없음', { id: one.id, name: one.name, category: one.category || '분류 없음', state: stateOf(one, tasks, built), done: one.done, total: one.total, needs: one.needs });
  if (existsSync(join(game.root, notesFile(game)))) add('기록', { id: 'notes', name: '회의 기록', category: '기록', state: 'done', done: 0, total: 0, needs: 0 });
  return { groups: [...groups].map(([category, list]) => ({ category, features: list })) };
}

const docOf = (game: Game, path: string) => { const text = readText(join(game.root, path)) ?? ''; return { path, kind: kindOf(game, path) ?? 'design', title: titleOf(path, text), text }; };

export function featurePage(game: Game, id: string) {
  if (id === 'notes') {
    const path = notesFile(game);
    return existsSync(join(game.root, path)) ? { id, name: '회의 기록', category: '기록', state: 'done', done: 0, total: 0, docs: [docOf(game, path)], tasks: [], changes: [] } : { missing: true };
  }
  const detail = featureDetail(game, id);
  if (!detail) return { missing: true };
  const { name, category, done, total, tasks, changes, spec, design } = detail;
  return { id, name, category: category || '분류 없음', state: stateOf(detail, taskViews(game), mapped(game)), done, total, docs: [...(spec ? [spec] : []), ...design].map((path) => docOf(game, path)), tasks, changes };
}

/** 문서 하나를 고쳐 메인에 커밋한다. 도는 작업의 명세면 그 작업은 키트의 규칙대로 처음부터 다시 한다. */
export function saveDoc(game: Game, path: string, text: string, was: string): void {
  if (!kindOf(game, path) || path.includes('..') || !path.endsWith('.md')) throw new Problem('고칠 수 있는 문서가 아니에요');
  const file = join(game.root, path);
  const now = readText(file);
  if (now === undefined) throw new Problem('그사이 문서가 없어졌어요');
  if (now !== was) throw new Problem('그사이 문서가 바뀌었어요. 고친 글을 복사해 두고 다시 열어 주세요');
  if (!text.trim()) throw new Problem('문서를 비울 수 없어요');
  const next = `${text.replaceAll('\r\n', '\n').trimEnd()}\n`;
  if (next === now) return;
  if (kindOf(game, path) !== 'design') { const { problem } = checkDraft(game, { [path]: next }); if (problem) throw new Problem(problem); }
  writeText(file, next);
  try {
    commitFiles(game.root, [path], `${/\/(F\d+(?:-\d+)?)[^/]*$/.exec(path)?.[1] ?? '회의 기록'} 문서 고침: ${titleOf(path, next)}\n\n화면에서 직접 고침`);
  } catch (error) {
    writeText(file, now);
    throw error;
  }
}
