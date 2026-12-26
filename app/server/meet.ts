// 회의. 게임의 문서와 코드를 읽고 자유롭게 이야기한다. 아무것도 고치지 않고, 정해진 것을 모아 두었다가 사람이 고른 것만 기획으로 넘긴다.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ask } from './claude.ts';
import { features, fileName, gameBrief, listOf, object, textType } from './docs.ts';
import { commitFiles, Problem, readJson, readText, writeJson, writeText } from './files.ts';
import { addFeedback, explain, recordTalk } from './fix.ts';
import { configOf, type Game } from './games.ts';
import { makeReal, proto, sayProto, startProto, type Proto } from './proto.ts';
import { settings } from './settings.ts';
import { startTalk, type Question, type Said } from './talk.ts';
import { taskDetail } from './view.ts';

export type To = 'feature' | 'fix' | 'note';
export interface Decided {
  id: string;
  text: string;
  why: string;
  /** AI가 고른 갈래 */
  hint: To;
  /** 관련 있는 기능 번호. 기록을 어디에 남길지 정한다. */
  feature: string;
  /** 사람이 넘긴 곳. 넘기면 더는 바뀌지 않는다. */
  to?: To;
  /** 넘긴 기획의 번호나, 기록한 기능의 번호 */
  target?: string;
}
export interface About { kind: 'feature' | 'task'; id: string; title: string }
export interface Meet {
  id: string;
  title: string;
  startedAt: number;
  status: 'thinking' | 'asking' | 'ready' | 'failed';
  said: Said[];
  decided: Decided[];
  /** 사람이 뺀 것. 다시 올리지 않는다. */
  removed: string[];
  about?: About;
  /** 이 회의에서 만든 프로토타입. 마지막이 지금 것 */
  protos?: string[];
  progress?: string;
  /** 쓰고 있는 답 */
  live?: string;
  session?: string;
  error?: string;
  retryAt?: number;
  pending?: string;
}
interface Turn { say: string; title: string; prototype: 'none' | 'make' | 'change'; prototypeWords: string; questions: Question[]; decided: Omit<Decided, 'to' | 'target'>[] }

const SCHEMA = object({
  say: textType, title: textType, prototype: { type: 'string', enum: ['none', 'make', 'change'] }, prototypeWords: textType,
  questions: listOf(object({ question: textType, why: textType, options: listOf(object({ label: textType, result: textType })), recommended: { type: 'integer' } })),
  decided: listOf(object({ id: textType, text: textType, why: textType, hint: { type: 'string', enum: ['feature', 'fix', 'note'] }, feature: textType })),
});
export const NOTES = '회의_기록.md';

const folder = (game: Game): string => join(game.root, '.workflow/meets');
const fileOf = (game: Game, id: string): string => join(folder(game), `${id}.json`);
const save = (game: Game, item: Meet): void => writeJson(fileOf(game, item.id), item);

export function meets(game: Game): Meet[] {
  if (!existsSync(folder(game))) return [];
  return readdirSync(folder(game)).filter((name) => name.endsWith('.json')).map((name) => readJson<Meet>(join(folder(game), name))).filter((item) => item !== undefined).sort((a, b) => (b.said.at(-1)?.at ?? 0) - (a.said.at(-1)?.at ?? 0));
}
export function meet(game: Game, id: string): Meet {
  const item = /^\w+$/.test(id) ? readJson<Meet>(fileOf(game, id)) : undefined;
  if (!item) throw new Problem('회의 없음. 삭제됐거나 주소가 다름');
  return item;
}

const jobs = new Set<string>();
const key = (game: Game, id: string): string => `${game.id}/${id}`;

/** 옆에서 연 대화면 무엇을 보고 있었는지 알려 준다. */
function aboutText(game: Game, about: About | undefined): string {
  if (!about) return '';
  if (about.kind === 'feature') {
    const doc = features(game).find(({ id }) => id === about.id);
    return `# 보고 있는 기능: ${about.id} ${about.title}\n먼저 읽는다: ${[doc?.spec, ...doc?.design ?? []].filter(Boolean).map((file) => `\`${file}\``).join(', ') || '아직 문서가 없다'}. 작업 문서는 \`${configOf(game).docs.tasks}\` 아래에서 ${about.id}로 시작한다.\n\n`;
  }
  const task = taskDetail(game, about.id);
  return `# 보고 있는 작업: ${about.id} ${about.title}\n지금 상태: ${task?.line ?? '알 수 없음'}. 명세: ${task?.specs.map((file) => `\`${file}\``).join(', ') || '없음'}. 진행 기록은 \`.workflow/tasks/${about.id}.json\`, 에이전트가 한 일은 \`.workflow/logs/${about.id}-*.log\`, 고치는 중인 코드는 \`../${game.root.replaceAll('\\', '/').split('/').at(-1)}-worktrees/${about.id}\`에 있다. 기록은 크니 찾아서 필요한 곳만 읽는다.\n\n`;
}

const prompt = (game: Game, item: Meet, words: string): string => `혼자 게임을 만드는 개발자와 회의한다. 자유롭게 이야기하는 자리다. 게임의 문서와 코드를 읽고 근거를 대며 대답한다. 읽기만 하고 아무것도 고치지 않는다. 고치거나 만드는 일은 정해진 것을 넘긴 뒤 다른 AI가 한다.

${aboutText(game, item.about)}# 하는 말
${words}

${gameBrief(game)}

# 이야기하는 법
- 물은 것에 바로 답한다. 짧은 잡담이면 읽지 않고 짧게 답한다. 게임에 대한 말이면 관련 있는 명세와 코드를 찾아 읽고, 실제 값과 규칙 번호를 댄다.
- 생각이 다르면 다르다고 말하고 까닭을 댄다. 맞장구치지 않는다.
- 트랙, 슬롯, 브랜치, 파일 이름 같은 말은 그대로 써도 된다.
- 고를 것이 있을 때만 \`questions\`로 묻는다. 한 번에 3개까지. 이야기만 해도 되면 묻지 않는다.

# 응답
\`say\`만 말하듯이 쓴다. \`title\`, \`questions\`, \`decided\`는 화면에 그대로 나오므로 짧은 메모체로 쓴다. "~해요", "~예요", "~할까요?", "~하세요"로 끝내지 않고 명사나 "~함", "~됨"으로 끝낸다. 말을 걸지 않는다. 예: "있는 적을 다시 씀. 새 그림 없음", "의뢰 보상 기름 양". \`say\`에는 필요하면 \`-\` 목록, **굵게**, \`코드\`를 쓴다.
- \`say\`: 대답. 길어도 열 줄 안팎. 물을 것은 여기 적지 말고 \`questions\`에 적는다
- \`title\`: 이 회의가 무엇에 대한 것인지 20자 안쪽
- \`questions\`: \`why\`는 이 답으로 무엇이 달라지는지 한 문장. \`options\`는 2~4개, \`label\`은 짧게, \`result\`는 고르면 어떻게 되는지 한 문장. \`recommended\`는 추천하는 것의 순서(0부터)
- \`decided\`: 지금까지 이야기해서 **사용자가 그러기로 한 것** 전체. 네가 권하기만 한 것이나 아직 묻고 있는 것은 넣지 않는다. 넘기면 하나마다 기획이 따로 생기므로, 함께 만들어야 쓸모가 있는 것은 하나로 묶는다. 이 회의를 못 본 사람도 알 수 있게 값과 조건까지 한두 문장으로 쓴다. 이미 있는 것의 범위나 값을 정한 것이면 새로 만들지 말고 그것을 고쳐 적는다. 이미 있는 것은 \`id\`를 그대로 두고, 새것은 d1, d2처럼 이어서 붙인다. \`why\`는 그렇게 정한 까닭. \`hint\`는 없던 것을 새로 만들면 feature, 있는 것을 고치면 fix, 만들 것이 없고 남겨만 두면 note. \`feature\`는 관련 있는 기능 번호, 없으면 빈 글자
- \`prototype\`: 해 볼 수 있는 HTML 프로토타입을 **사용자가 만들어 보라고 했을 때만** make, 이미 있는 프로토타입을 고치라고 했을 때만 change, 나머지는 none. 만드는 것은 다른 AI가 바로 한다. make나 change면 \`say\`에는 무엇을 해 볼 수 있게 되는지 한두 문장만 적고 묻지 않는다
- \`prototypeWords\`: make면 이번에 꼭 느껴 봐야 할 것 한두 문장, change면 바꿀 것. none이면 빈 글자`;

/** 지금 프로토타입이 어디까지 왔는지. 회의가 해 본 것을 알고 이야기한다. */
function protoText(item: Meet): string {
  const now = current(item);
  if (!now) return '';
  return `\n\n(프로토타입 「${now.title}」: ${now.status === 'thinking' ? '만드는 중' : now.status === 'real' ? '새 기능으로 넘김' : now.version > 0 ? `${now.version}번째 판을 해 볼 수 있음` : '아직 못 만듦'}.${now.decided.length > 0 ? ` 거기서 정해진 것:\n${now.decided.map(({ what }) => `- ${what}`).join('\n')}` : ''})`;
}

/** 그사이 사람이 고치거나 넘기거나 뺀 것을 알려 준다. */
const standing = ({ decided, removed }: Meet): string => (decided.length + removed.length === 0 ? '' : `\n\n(지금 정해진 것 목록. 사용자가 고쳤을 수 있으니 이 글을 따른다. 넘긴 것은 바꾸지 않는다.\n${decided.map(({ id, text, to }) => `- ${id}${to ? ' [넘김]' : ''} ${text}`).join('\n') || '- 없음'}${removed.length > 0 ? `\n사용자가 뺀 것. 다시 넣지 않는다.\n${removed.map((line) => `- ${line}`).join('\n')}` : ''})`);

/** AI가 돌려준 목록을 지금 목록에 맞춘다. 넘긴 것은 그대로 두고, 뺀 것은 되살리지 않는다. */
export function mergeDecided(now: Decided[], next: Turn['decided'], removed: string[]): Decided[] {
  const sent = now.filter(({ to }) => to);
  const same = (a: string, b: string): boolean => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
  const used = new Set(sent.map(({ id }) => id));
  const open: Decided[] = [];
  for (const item of next) {
    if (!item.text.trim() || sent.some((one) => one.id === item.id || same(one.text, item.text)) || removed.some((text) => same(text, item.text))) continue;
    let { id } = item;
    for (let number = 1; !/^\w+$/.test(id) || used.has(id); number += 1) id = `d${number}`;
    used.add(id);
    open.push({ id, text: item.text.trim(), why: item.why.trim(), hint: item.hint, feature: item.feature });
  }
  return [...now.filter(({ to }) => to), ...open];
}

async function think(game: Game, id: string, message: string): Promise<void> {
  const change = (values: Partial<Meet>): void => save(game, { ...meet(game, id), ...values });
  jobs.add(key(game, id));
  try {
    change({ status: 'thinking', progress: '답변 준비 중', live: undefined, error: undefined, retryAt: undefined, pending: message });
    const { model, effort } = settings().meet;
    const { session } = meet(game, id);
    const reply = await ask<Turn>({
      model, effort, cwd: game.root, prompt: message, schema: SCHEMA, access: 'read', ...(session ? { resume: session } : {}),
      onProgress: (progress) => change({ progress }), onSay: (live) => change({ live, progress: '답변 작성 중' }),
    }).done;
    const now = meet(game, id);
    const about = now.about?.id.split('-')[0] ?? 'F00';
    recordTalk(game, { feature: about }, 'design', [{ ...reply.usage, at: Date.now() }]);
    if (reply.result !== 'ok') return change({ status: 'failed', progress: undefined, live: undefined, ...explain(reply) });
    const { say, title, questions, decided } = reply.data;
    change({
      status: questions.length > 0 ? 'asking' : 'ready', progress: undefined, live: undefined, pending: undefined, ...(reply.usage.session ? { session: reply.usage.session } : {}), ...(title.trim() ? { title: title.trim().slice(0, 40) } : {}),
      said: [...now.said, { who: 'ai', at: Date.now(), text: say, questions, drafted: false }], decided: mergeDecided(now.decided, decided, now.removed),
    });
    if (reply.data.prototype === 'make' || reply.data.prototype === 'change') build(game, id, reply.data.prototypeWords);
  } catch (error) {
    const now = readJson<Meet>(fileOf(game, id));
    if (now) save(game, { ...now, status: 'failed', progress: undefined, live: undefined, error: (error as Error).message });
  } finally {
    jobs.delete(key(game, id));
  }
}

export function startMeet(game: Game, text: string, about?: About): Meet {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  if (about && !(['feature', 'task'].includes(about.kind) && /^F\d+(-\d+)?$/.test(about.id))) throw new Problem('대상을 찾을 수 없음');
  const item: Meet = { id: `m${Date.now().toString(36)}`, title: text.trim().split('\n')[0].slice(0, 40), startedAt: Date.now(), status: 'thinking', said: [{ who: 'me', at: Date.now(), text: text.trim() }], decided: [], removed: [], ...(about ? { about: { kind: about.kind, id: about.id, title: String(about.title).slice(0, 80) } } : {}) };
  save(game, item);
  void think(game, item.id, prompt(game, item, text.trim()));
  return item;
}

export function sayMeet(game: Game, id: string, text: string): void {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  const item = meet(game, id);
  if (item.status === 'thinking') throw new Problem('답변 중. 끝난 뒤 전송 가능');
  save(game, { ...item, said: [...item.said, { who: 'me', at: Date.now(), text: text.trim() }] });
  if (item.session) void think(game, id, `${text.trim()}${standing(item)}${protoText(item)}`);
  else retryMeet(game, id);
}

const wordsOf = (item: Meet): string => item.said.map((line) => (line.who === 'me' ? `나: ${line.text}` : `AI: ${line.text}${line.questions.map(({ question }) => `\n(물음: ${question})`).join('')}`)).join('\n\n');

export function retryMeet(game: Game, id: string): void {
  const item = meet(game, id);
  void think(game, id, item.session && item.pending ? item.pending : prompt(game, item, `${wordsOf(item)}${standing(item)}${protoText(item)}`));
}

// ---- 프로토타입 ----

function current(item: Meet): Proto | undefined {
  const id = item.protos?.at(-1);
  if (!id) return undefined;
  try { return proto(id); } catch { return undefined; }
}
/** 이 회의의 프로토타입. 버린 것은 뺀다. */
export const meetProtos = (item: Meet): Proto[] => (item.protos ?? []).flatMap((id) => { try { const one = proto(id); return one.status === 'dropped' ? [] : [one]; } catch { return []; } });

/** 지금까지 얘기한 것으로 HTML 하나를 만든다. */
export function protoMeet(game: Game, id: string, words = ''): Proto {
  const item = meet(game, id);
  const now = current(item);
  if (now?.status === 'thinking') throw new Problem('이미 생성 중');
  if (now && ['ready', 'failed'].includes(now.status)) throw new Problem('이 회의에 프로토타입이 있음. 수정하거나 삭제 후 새로 생성');
  const open = item.decided.map(({ text, why }) => `- ${text}${why ? ` (${why})` : ''}`).join('\n');
  const idea = `회의에서 나눈 말이다. 여기서 해 보면 답이 나올 핵심 하나를 골라 만든다.\n\n${wordsOf(item).slice(-10_000)}${open ? `\n\n정해진 것:\n${open}` : ''}${words.trim() ? `\n\n이번에 꼭 느껴 볼 것: ${words.trim()}` : ''}`;
  const made = startProto(idea, game.id, { meet: id, title: item.title, shown: words.trim() || '지금까지 얘기한 것으로 만들어 보기' });
  save(game, { ...meet(game, id), protos: [...item.protos ?? [], made.id] });
  return made;
}

/** 말로 만들거나 고치라고 했을 때. 있으면 고치고 없으면 새로 만든다. */
function build(game: Game, id: string, words: string): void {
  const now = current(meet(game, id));
  try {
    if (now?.status === 'ready' || now?.status === 'failed') sayProto(now.id, words.trim() || '방금 이야기한 대로 고친다'); else protoMeet(game, id, words);
  } catch (error) {
    const item = meet(game, id);
    save(game, { ...item, said: [...item.said, { who: 'ai', at: Date.now(), text: `프로토타입 생성 실패.  ${(error as Error).message}`, questions: [], drafted: false }] });
  }
}

/** 해 본 것을 새 기능으로 넘긴다. HTML과 고친 내용, 회의에서 나눈 말이 함께 간다. */
export function handProto(game: Game, id: string, which: string): { to: To; target: string } {
  const item = meet(game, id);
  if (!item.protos?.includes(which)) throw new Problem('다른 회의의 프로토타입');
  const { title } = proto(which);
  const target = makeReal(which, '', {}, wordsOf(item).slice(-8000)).talk.id;
  save(game, { ...meet(game, id), decided: [...meet(game, id).decided, { id: which, text: `${title}: 프로토타입을 해 보고 만들기로 함`, why: '', hint: 'feature', feature: '', to: 'feature', target }] });
  return { to: 'feature', target };
}

// ---- 정해진 것 ----

function one(game: Game, id: string, which: string): { item: Meet; decided: Decided } {
  const item = meet(game, id);
  const decided = item.decided.find((entry) => entry.id === which);
  if (!decided) throw new Problem('목록에 없는 항목');
  if (decided.to) throw new Problem('이미 전달한 항목');
  return { item, decided };
}
const put = (game: Game, item: Meet, which: string, values: Partial<Decided>): void => save(game, { ...item, decided: item.decided.map((entry) => (entry.id === which ? { ...entry, ...values } : entry)) });

export function editDecided(game: Game, id: string, which: string, text: string): void {
  if (!text.trim()) throw new Problem('빈 내용으로 저장할 수 없음. 지우려면 × 사용');
  put(game, one(game, id, which).item, which, { text: text.trim() });
}
export function dropDecided(game: Game, id: string, which: string): void {
  const { item, decided } = one(game, id, which);
  save(game, { ...item, decided: item.decided.filter((entry) => entry !== decided), removed: [...item.removed, decided.text] });
}

export function handDecided(game: Game, id: string, which: string, to: To): { to: To; target: string } {
  const { item, decided } = one(game, id, which);
  if (!['feature', 'fix', 'note'].includes(to)) throw new Problem('새 기능, 수정, 기록 중에서만 선택 가능');
  const words = `${decided.text}${decided.why ? `\n이유: ${decided.why}` : ''}`;
  const background = wordsOf(item).slice(-8000);
  const target = to === 'feature' ? startTalk(game, words, undefined, background, item.decided.length === 1 ? item.title : decided.text).id : to === 'fix' ? addFeedback(game, words, undefined, undefined, { from: 'meet', background }).id : note(game, item, decided);
  put(game, meet(game, id), which, { to, target });
  return { to, target };
}

const day = (): string => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };

/** 만들 것은 없고 남기기만 한다. 기능에 대한 것이면 그 기획 문서에, 아니면 회의 기록에 한 줄 더한다. */
function note(game: Game, item: Meet, { text, why, feature }: Decided): string {
  const { docs } = configOf(game);
  const known = features(game).find(({ id }) => id === (item.about?.id.split('-')[0] ?? feature)) ?? features(game).find(({ id }) => id === feature);
  const path = known ? known.design[0] ?? `${docs.design}/${known.category ? `${known.category}/` : ''}${fileName(known.id, known.name)}` : `${docs.design}/${NOTES}`;
  const before = readText(join(game.root, path))?.trimEnd() ?? (known ? `# ${known.id} ${known.name}` : '# 회의 기록');
  const line = `- ${day()} ${text.replace(/\s+/g, ' ')}${why ? ` (${why.replace(/\s+/g, ' ')})` : ''}`;
  const title = '## 회의에서 정한 것';
  // 그 절이 문서 중간에 있어도 절의 끝에 붙인다.
  const start = before.indexOf(`${title}\n`);
  const end = start < 0 ? -1 : before.indexOf('\n## ', start + title.length);
  const next = start < 0 ? `${before}\n\n${title}\n\n${line}\n` : end < 0 ? `${before}\n${line}\n` : `${before.slice(0, end).trimEnd()}\n${line}\n${before.slice(end)}\n`;
  writeText(join(game.root, path), next);
  commitFiles(game.root, [path], `${known ? `${known.id} ` : ''}기록: ${text.replace(/\s+/g, ' ').slice(0, 60)}\n\n회의 "${item.title}"에서 정함${why ? `\n${why}` : ''}`);
  return known?.id ?? 'notes';
}

export function resumeMeets(game: Game, starting: boolean): void {
  for (const item of meets(game)) {
    if (jobs.has(key(game, item.id))) continue;
    if ((starting && item.status === 'thinking') || (item.status === 'failed' && item.retryAt && Date.now() > item.retryAt)) retryMeet(game, item.id);
  }
}
