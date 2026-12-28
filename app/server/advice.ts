// 프로파일링의 개선할 것. 고치거나 넘긴 것을 적어 두고, 틀린 테스트는 AI에게 한 번만 쉬운 설명을 받는다.
import { join } from 'node:path';
import { callAi } from '../../kit/loop/ai.ts';
import { eventWriter } from '../../kit/loop/events.ts';
import { object, textType } from './docs.ts';
import { Problem, readJson, writeJson } from './files.ts';
import { configOf, type Game } from './games.ts';
import { applyChanges, readChange } from './rules.ts';

/** 고치는 방법. 규칙과 기준은 글을 고쳐 바로 넣고, 게임 코드를 바꿔야 하는 것은 회의를 연다. */
export interface Fix { kind: 'rule' | 'criteria' | 'meet'; text: string; draft: string; step?: 'writeTests' | 'checkTests' | 'review'; about?: 'rules' }
export interface Table { head: string[]; rows: { cells: string[]; hot: number[]; dim?: boolean; id?: string }[] }
export interface Note { key: string; where: '병목' | '토큰' | '검증'; title: string; note: string; value: string; what: string[]; why: string[]; table?: Table; cost?: string; fix?: Fix; task?: string; page?: { to: string; act: string }; /** AI가 쉽게 풀어 쓸 원래 기록 */ source?: string }
export interface Told { at: number; running?: boolean; problem?: string; what?: string; why?: string; before?: string; after?: string; rule?: string }
export interface Settled { key: string; at: number; how: 'fixed' | 'skipped' | 'met'; where: string; title: string; note: string; value: string; text?: string }
interface Kept { told?: Record<string, Told>; settled?: Settled[] }

const file = ({ root }: Game): string => join(root, '.workflow/advice.json');
const kept = (game: Game): Kept => readJson<Kept>(file(game)) ?? {};
const working = new Set<string>();

/** 이름표는 '종류|무엇,무엇'이다. 그 종류로 적어 둔 것에 모두 들어 있으면 이미 본 것이고, 새것이 하나라도 있으면 다시 보인다. */
export function covered(key: string, settled: { key: string }[]): boolean {
  const [kind, ids = ''] = key.split('|');
  const seen = new Set(settled.flatMap((one) => { const [own, list = ''] = one.key.split('|'); return own === kind ? list.split(',') : []; }));
  return ids.split(',').every((id) => seen.has(id));
}

export function adviceOf(game: Game, notes: Note[]): { todo: (Omit<Note, 'source'> & { told?: Told; ask?: boolean })[]; past: Settled[] } {
  const { told = {}, settled = [] } = kept(game);
  return {
    todo: notes.filter(({ key }) => !covered(key, settled)).map(({ source, ...note }) => {
      const found = told[note.key];
      // 앱을 껐다 켜면 쓰다 만 것은 없는 것으로 본다.
      const mine = found && (!found.running || working.has(`${game.id} ${note.key}`)) ? found : undefined;
      return { ...note, ...(source ? { ask: true } : {}), ...(mine ? { told: mine } : {}) };
    }),
    past: [...settled].sort((a, b) => b.at - a.at),
  };
}

const settle = (game: Game, { key, where, title, note, value }: Note, how: Settled['how'], text?: string): void => {
  const now = kept(game);
  writeJson(file(game), { ...now, settled: [...(now.settled ?? []).filter((one) => one.key !== key), { key, at: Date.now(), how, where, title, note, value, ...(text ? { text } : {}) }] });
};
export const closeNote = (game: Game, note: Note, how: 'skipped' | 'met'): void => settle(game, note, how);
export function backNote(game: Game, key: string): void {
  const now = kept(game);
  writeJson(file(game), { ...now, settled: (now.settled ?? []).filter((one) => one.key !== key) });
}

/** 고친 글을 규칙이나 기준에 넣고 커밋한 뒤 고친 것으로 적는다. */
export async function fixNote(game: Game, note: Note, text: string): Promise<void> {
  if (!note.fix || note.fix.kind === 'meet') throw new Problem('바로 추가할 수 없는 항목');
  if (!text.trim()) throw new Problem('추가할 내용이 비어 있음');
  await applyChanges(game, [readChange({ kind: note.fix.kind, action: 'add', text, step: note.fix.step ?? '' })], undefined, '프로파일링의 개선할 것에서 추가함');
  settle(game, note, 'fixed', text.trim());
}

const SCHEMA = object({ what: textType, why: textType, before: textType, after: textType, rule: textType });
const prompt = (source: string): string => `게임을 만들던 중 테스트가 잘못된 것이 늦게 발견되어 다시 작업했다. 테스트는 다른 AI의 점검을 이미 통과한 것이었다. 코드를 잘 모르는 사람이 읽을 설명을 쓴다. 아래 기록만으로 쓰고 파일은 읽지 않는다.

- what: 무엇을 확인하는 테스트가 어떻게 잘못되었는지. 두 문장 안쪽
- why: 왜 잘못되었는지. 한두 문장
- before, after: 고친 코드에서 달라진 부분만 한 줄씩. 기록에 없으면 빈 글자
- rule: 앞으로 테스트를 점검하는 AI가 같은 종류의 실수를 걸러낼 기준 한 문장. 이 일에만 맞는 이름과 숫자는 빼고, 무엇을 확인할지 적는다. '~한다'로 끝낸다

what과 why는 메모처럼 명사나 '~함', '~됨'으로 끝낸다. 파일 이름, 줄 번호, 함수 이름은 쓰지 않고 게임에서 보이는 말로 쓴다.

# 기록
${source}`;

/** 설명을 한 번만 받아 둔다. 기다리지 않는다. */
export function tellNote(game: Game, { key, source, task }: Note, call: typeof callAi = callAi): Promise<void> {
  const id = `${game.id} ${key}`;
  const old = kept(game).told?.[key];
  if (!source || !task || working.has(id) || (old && !old.running && !old.problem)) return Promise.resolve();
  working.add(id);
  const save = (told: Told): void => { const now = kept(game); writeJson(file(game), { ...now, told: { ...now.told, [key]: told } }); };
  const at = Date.now();
  return (async () => {
    save({ at, running: true });
    const { fallback: _, ...choice } = configOf(game).roles.checkTests;
    const result = await call({ choice, role: 'review', access: 'read', prompt: prompt(source), schema: SCHEMA, cwd: game.root, commands: [], logFile: join(game.root, '.workflow/logs', `${task}-advice.log`) });
    eventWriter(game.root, `advice-${new Date().toISOString()}`)({
      type: 'ai', feature: task.split('-')[0], step: 'plan', role: 'review', attempt: 1, provider: choice.provider, model: choice.model, ...(result.session ? { session: result.session } : {}), durationMs: Date.now() - at, result: result.result, ...(result.tokens ? { tokens: result.tokens } : {}),
    });
    const data = result.result === 'ok' ? result.data as Record<string, unknown> | undefined : undefined;
    if (!data || ['what', 'why', 'rule'].some((name) => typeof data[name] !== 'string' || !data[name])) throw new Problem(result.result === 'limit' ? 'AI 사용 한도 도달' : 'AI 답을 받지 못함');
    const word = (name: string): string => (typeof data[name] === 'string' ? data[name].trim() : '');
    save({ at: Date.now(), what: word('what'), why: word('why'), rule: word('rule').replace(/\s+/g, ' ').replace(/^(?:rule|기준|규칙)\s*:\s*/i, ''), ...(word('before') && word('after') ? { before: word('before'), after: word('after') } : {}) });
  })().catch((error: Error) => save({ at: Date.now(), problem: error.message })).finally(() => working.delete(id));
}
