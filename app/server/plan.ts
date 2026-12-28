// 기획 화면. 새 기능(talk)과 회의에서 넘어온 수정(feedback)을 같은 모양으로 보여 주고, 문서와 트랙을 고치고, 한 번에 승인한다.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { checkDraft, features } from './docs.ts';
import { Problem, writeJson } from './files.ts';
import { approveFeedback, documents, dropFeedback, feedback, feedbacks, retryFeedback, sayFeedback, type Feedback } from './fix.ts';
import { engineIdOf, type Game } from './games.ts';
import { paperOf, regrade, type Paper } from './paper.ts';
import { changesOf, copyDiff, dropProto, markApplied, planProtos, proto, startProto, type Proto } from './proto.ts';
import { approveTalk, draftFiles, dropTalk, holdProto, retryTalk, sayTalk, talk, talks, type Talk } from './talk.ts';
import { headStamp, remember } from './view.ts';

export type PlanStatus = Talk['status'];
const isFix = (id: string): boolean => id.startsWith('n');
const fileOf = (game: Game, id: string): string => join(game.root, '.workflow', isFix(id) ? 'feedback' : 'talks', `${id}.json`);

function fix(game: Game, id: string): Feedback {
  const item = feedback(game, id);
  if (item.from !== 'meet') throw new Problem('기획 없음. 삭제됐거나 주소가 다름');
  return item;
}
/** 회의에서 넘긴 수정이 새 기능만큼 크다는 답이 오면, 기획이 아니라 사람이 다시 정할 일이다. */
const fixStatus = ({ status, proposal }: Feedback): PlanStatus => (status !== 'ready' ? status : proposal?.kind === 'question' ? 'asking' : proposal?.kind === 'feature' ? 'failed' : 'ready');
const TOO_BIG = '수정보다 새 기능에 해당. 회의에서 새 기능으로 넘기거나 수정할 범위만 입력';

export interface PlanItem {
  id: string; kind: 'feature' | 'fix'; title: string; status: PlanStatus; at: number; retryAt?: number;
  /** 중심 기능의 카테고리. 초안이 나오기 전에는 빈 글자 */
  category: string;
  /** 승인하며 만든 작업. 작업 화면이 기획끼리 묶을 때 쓴다. */
  tasks: string[];
}

export const plans = (game: Game): PlanItem[] => {
  const known = new Map(features(game).map(({ id, category }) => [id, category]));
  return [
    ...talks(game).map((item): PlanItem => ({ id: item.id, kind: 'feature', title: titleOf(item), status: item.status, at: item.said.at(-1)?.at ?? item.startedAt, category: item.draft?.features.find(({ id }) => id === item.feature)?.category ?? known.get(item.feature) ?? '', tasks: item.tasks ?? [], ...(item.retryAt ? { retryAt: item.retryAt } : {}) })),
    ...feedbacks(game).filter(({ from }) => from === 'meet').map((item): PlanItem => ({ id: item.id, kind: 'fix', title: fixTitle(item), status: fixStatus(item), at: item.talked?.at(-1)?.at ?? item.at, category: item.proposal?.kind === 'fix' ? known.get(item.proposal.feature) ?? item.proposal.category : '', tasks: item.task ? [item.task] : [], ...(item.retryAt ? { retryAt: item.retryAt } : {}) })),
  ].filter(({ status }) => status !== 'dropped').sort((a, b) => b.at - a.at);
};

/** 새로 만드는 기능이면 그 이름. 있는 기능에 더하는 것이면 기능 이름만으로는 무엇인지 알 수 없어 작업의 제목을 쓴다. */
const titleOf = ({ draft, feature, title }: Talk): string => draft?.features.find(({ id }) => id === feature)?.name ?? (title.length > 30 ? draft?.tasks[0]?.title : undefined) ?? title; // 회의 이름은 짧다. 말을 그대로 옮긴 긴 이름일 때만 작업 이름을 쓴다.
const fixTitle = ({ proposal, text }: Feedback): string => (proposal?.kind === 'fix' && proposal.task.title ? proposal.task.title : text.split('\n')[0].slice(0, 60));

const filesOf = (game: Game, id: string): Record<string, string> => {
  if (!isFix(id)) { const item = talk(game, id); return item.draft ? draftFiles(game, item) : {}; }
  const item = fix(game, id);
  return item.proposal?.kind === 'fix' ? documents(game, item).files : {};
};

/** 문서와, 그 문서를 키트로 읽은 작업. 키트의 검사는 사본을 만드므로 바뀌었을 때만 한다. */
function papers(game: Game, id: string): { docs: Paper[]; tasks: { id: string; title: string; grade: string; gradeReason: string; depends: string[]; files: string[] }[] } {
  const { mtimeMs } = statSync(fileOf(game, id));
  return remember(`plan ${game.root} ${id}`, `${mtimeMs}${headStamp(game)}`, () => {
    const files = filesOf(game, id);
    const docs = paperOf(game, files);
    const ids = new Set(docs.filter(({ kind }) => kind === 'task').map(({ text }) => /^id: (\S+)/m.exec(text)?.[1]));
    const { tasks } = docs.length > 0 ? checkDraft(game, files) : { tasks: [] };
    return { docs, tasks: tasks.filter((task) => ids.has(task.id)).map(({ id: own, title, grade, gradeReason, depends, files: touched }) => ({ id: own, title, grade, gradeReason, depends, files: touched })) };
  });
}

/** 넘기기 전에 해 본 프로토타입과 판마다 고친 내용 */
function protoOf({ proto: from }: Talk) {
  if (!from) return undefined;
  try { const { id, title, version, cover, meet, plan } = proto(from.id); return { id, title, version, cover, meet, plan, changes: changesOf(proto(from.id)) }; } catch { return undefined; } // 폴더를 지웠을 수 있다. 문서에는 HTML이 남아 있다.
}

export function planDetail(game: Game, id: string) {
  const done = (item: { status: string; paper?: Paper[] }): { docs: Paper[]; tasks: ReturnType<typeof papers>['tasks'] } | undefined => (item.status !== 'approved' ? undefined : { docs: item.paper ?? paperOf(game, filesOf(game, id)).map((paper) => ({ ...paper, old: '' })), tasks: [] }); // 예전에 승인한 것은 고치기 전 글이 남아 있지 않다.
  if (!isFix(id)) {
    const item = talk(game, id);
    const { draft } = item;
    return {
      id, kind: 'feature', title: titleOf(item), status: item.status, at: item.startedAt, said: item.said, progress: item.progress, error: item.error, retryAt: item.retryAt, reviewed: item.reviewed,
      review: draft?.review, changes: [], ...(done(item) ?? papers(game, id)), decided: draft?.decided ?? [], leftOut: draft?.leftOut ?? [], playCheck: draft?.playCheck ?? [], made: item.tasks, proto: protoOf(item), protos: planProtos(id).map(({ id: own, title, status, version }) => ({ id: own, title, status, version })), way: item.status === 'ready' ? wayOf(game) : undefined,
    };
  }
  const item = fix(game, id);
  const { proposal } = item;
  const real = proposal?.kind === 'fix' ? proposal : undefined;
  const status = fixStatus(item);
  return {
    id, kind: 'fix', title: fixTitle(item), status, at: item.at, said: item.talked ?? [], progress: item.progress, error: item.error ?? (status === 'failed' ? TOO_BIG : undefined), retryAt: item.retryAt,
    review: real?.verdict ? { verdict: real.verdict, points: [`원인: ${real.cause}. ${real.why}`, ...real.points ?? []] } : undefined, changes: real?.changes ?? [], ...(done(item) ?? papers(game, id)),
    decided: real?.guess ? ['변경 값은 AI 추정. 플레이 후 재조정 가능'] : [], leftOut: real?.others.map((line) => `보다가 찾은 다른 문제: ${line}`) ?? [], playCheck: real?.check ? [real.check] : [], made: item.task ? [item.task] : undefined,
  };
}

export const sayPlan = (game: Game, id: string, text: string): void => {
  if (!isFix(id)) return sayTalk(game, id, text);
  if (fix(game, id).status === 'thinking') throw new Problem('작성 중. 끝난 뒤 전송 가능');
  sayFeedback(game, id, text);
};
export const retryPlan = (game: Game, id: string): void => (isFix(id) ? retryFeedback(game, fix(game, id).id) : retryTalk(game, id));
export const dropPlan = (game: Game, id: string): void => (isFix(id) ? dropFeedback(game, fix(game, id).id) : dropOwn(game, id));
function dropOwn(game: Game, id: string): void { dropTalk(game, id); for (const one of planProtos(id)) dropProto(one.id); }
export const approvePlanItem = (game: Game, id: string): Promise<string[]> => (isFix(id) ? approveFeedback(game, [fix(game, id).id]) : approveTalk(game, id));

// ---- 승인하기 전에 해 보기 ----

/** 아직 빈 프로젝트인지. 적힌 기능이 없고 처음 받은 빈 화면이 그대로다. */
const isEmpty = (game: Game): boolean => features(game).length === 0 && spawnSync('git', ['grep', '-q', '-e', '빈 프로젝트', '-e', '여기서 시작해', '--', '*.js', '*.cs', '*.cpp'], { cwd: game.root, windowsHide: true }).status === 0;
/** whole: 게임이 없어 흐름 전체를 HTML로, copy: 웹 게임의 사본에 붙임, page: 새 기능만 HTML로 */
const wayOf = (game: Game): 'whole' | 'copy' | 'page' => (isEmpty(game) ? 'whole' : engineIdOf(game) === 'web' ? 'copy' : 'page');

export function protoPlan(game: Game, id: string): Proto {
  if (isFix(id)) throw new Problem('새 기능 기획에서만 생성 가능');
  const item = talk(game, id);
  const { draft } = item;
  if (item.status !== 'ready' || !draft) throw new Problem('초안이 나온 뒤 생성 가능');
  if (planProtos(id).length > 0) throw new Problem('이 기획에 프로토타입이 있음. 수정하거나 삭제 후 새로 생성');
  const files = Object.entries(draftFiles(game, item)).filter(([file]) => !file.includes('/tasks/')).map(([, text]) => text.trim());
  const mine = item.said.filter(({ who }) => who === 'me').map(({ text }) => `- ${text.replace(/\s+/g, ' ')}`).join('\n');
  const idea = `${titleOf(item)}\n\n하고 싶다고 한 말:\n${mine}\n\n기획과 명세:\n${files.join('\n\n')}\n\n묻지 않고 정한 것:\n${draft.decided.map((line) => `- ${line}`).join('\n') || '- 없음'}\n\n해 보며 확인할 것:\n${draft.playCheck.map((line) => `- ${line}`).join('\n') || '- 없음'}`;
  const way = wayOf(game);
  return startProto(idea, game.id, { plan: id, title: titleOf(item), shown: '기획 내용으로 만들어 보기', ...(way === 'copy' ? { kind: 'copy' } : way === 'whole' ? { whole: true } : {}) });
}

/** 해 보며 바뀐 것을 명세와 작업에 옮긴다. 승인은 그다음에 사람이 한다. */
export function applyProto(game: Game, id: string, which: string): void {
  const item = proto(which);
  if (item.plan !== id) throw new Problem('다른 기획의 프로토타입');
  if (item.status !== 'ready') throw new Problem('아직 실행할 수 없음');
  const plan = talk(game, id);
  if (plan.status !== 'ready') throw new Problem('기획 작성 중이거나 이미 승인됨');
  const changes = changesOf(item).filter(({ version }) => version > 1).map(({ version, asked, made }) => `- ${version}판: ${asked} → ${made}`);
  const text = `프로토타입을 해 보고 정한 것을 명세에 반영\n${changes.join('\n')}`.trim();
  const kept = holdProto(game, id, item.kind === 'copy' ? { id: which, diff: copyDiff(which) } : { id: which });
  markApplied(which);
  sayTalk(game, id, text, `\n\n프로토타입에서 정해진 것과 이유:\n${item.decided.map(({ what, why }) => `- ${what} (이유: ${why})`).join('\n') || '- 없음'}\n\n${kept}\n지금 초안과 다른 것은 프로토타입 쪽으로 명세, 작업, \`decided\`, \`playCheck\`를 고치고 전체를 다시 답한다. 이미 정해진 것은 다시 묻지 않는다.`);
}

/** 문서 하나를 고친다. 키트의 검사에 떨어지면 넣지 않는다. */
export function editPlan(game: Game, id: string, path: string, text: string, was: string): void {
  const item = isFix(id) ? fix(game, id) : talk(game, id);
  if (item.status !== 'ready') throw new Problem('승인 전 문서만 수정 가능');
  const files = filesOf(game, id);
  if (files[path] === undefined) throw new Problem('문서 이름이 바뀜. 새로고침 후 수정');
  if (files[path] !== was) throw new Problem('문서가 다른 곳에서 변경됨. 수정한 내용을 복사한 뒤 다시 열기');
  const next = `${text.replaceAll('\r\n', '\n').trimEnd()}\n`;
  const { problem } = checkDraft(game, { ...files, [path]: next });
  if (problem) throw new Problem(problem);
  if (existsSync(fileOf(game, id))) writeJson(fileOf(game, id), { ...item, edits: { ...item.edits, [path]: next } });
}

export function trackPlan(game: Game, id: string, task: string, grade: string): void {
  if (!['가벼움', '보통', '무거움'].includes(grade)) throw new Problem('가벼움, 보통, 무거움 중에서만 선택 가능');
  const [path, text] = Object.entries(filesOf(game, id)).find(([, one]) => new RegExp(`^id: ${task}$`, 'm').test(one)) ?? [];
  if (!path || !text) throw new Problem('없는 작업');
  editPlan(game, id, path, regrade(text, grade), text);
}
