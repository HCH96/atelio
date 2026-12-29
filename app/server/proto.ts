// 아이디어를 HTML 하나로 바로 만들어 본다. 명세, 등급, 루프를 거치지 않는다.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { capture, SCREEN_FILE, SHOTS_FOLDER, startScreen } from '../../kit/loop/screen.ts';
import { ask, type Usage } from './claude.ts';
import { features, listOf, object, textType } from './docs.ts';
import { git, Problem, readJson, writeJson, writeText } from './files.ts';
import { explain, marksText, type Feedback } from './fix.ts';
import { configOf, engineOf, playCopy, protoUrl, ratioOf, setUp, stopCopy } from './games.ts';
import { sizeOf, USUAL, type Ratio } from '../../engines/ratio.ts';
import { ratioText } from '../../kit/loop/prompts.ts';
import { createProject, defaults, findGame, freeName, type Game } from './projects.ts';
import { settings } from './settings.ts';
import { moveProto, newProtoFolder, protoFolder, protoFolders } from './shelf.ts';
import { startTalk, type Talk } from './talk.ts';

export interface Decision { what: string; why: string }
export interface Proto {
  id: string;
  title: string;
  /** 새 기능이면 그 게임. 새 게임이면 비운다. */
  game?: string;
  /** 회의에서 만들었으면 그 회의 */
  meet?: string;
  /** 기획에서 만들었으면 그 기획 */
  plan?: string;
  /** page: HTML 하나, copy: 웹 게임의 사본에 기능을 붙인 것. 사본은 game/, 판마다의 모습은 v1/, v2/ … 원래 게임은 바뀌지 않는다. */
  kind?: 'page' | 'copy';
  /** 이어서 만들었으면 바탕이 된 것과 그 판. 바탕의 HTML은 base.html로 복사해 둔다. */
  base?: { id: string; title: string; version: number };
  /** 게임이 아직 없어 게임의 흐름 전체를 보는 것 */
  whole?: boolean;
  /** 명세에 반영한 판 */
  applied?: number;
  /** 처음에 만든 바탕이 된 글 전체. 화면에는 사람이 한 말만 보인다. */
  idea?: string;
  startedAt: number;
  status: 'thinking' | 'ready' | 'failed' | 'dropped' | 'real';
  progress?: string;
  said: { who: 'me' | 'ai'; at: number; text: string; version?: number; image?: string }[];
  how: string;
  decided: Decision[];
  open: string[];
  version: number;
  /** 그림을 찍어 둔 판 */
  cover?: number;
  session?: string;
  error?: string;
  retryAt?: number;
  pending?: string;
  usage: (Usage & { at: number })[];
  /** 진짜로 만들기로 넘어간 기획 */
  talk?: { game: string; id: string };
}
interface Made { title: string; say: string; how: string; decided: Decision[]; open: string[] }
const SCHEMA = object({ title: textType, say: textType, how: textType, decided: listOf(object({ what: textType, why: textType })), open: listOf(textType) });

const folder = protoFolder;
const fileOf = (id: string): string => join(folder(id), 'proto.json');
const save = (item: Proto): void => writeJson(fileOf(item.id), item);

/** 게임 폴더에 있으면 그 게임의 것이다. 폴더를 옮겨 번호가 바뀌어도 따라간다. */
const readAt = ({ folder: at, game }: { folder: string; game?: string }): Proto | undefined => { const item = readJson<Proto>(join(at, 'proto.json')); return item && { ...item, ...(game ? { game } : {}) }; };
const known = (id: string): Proto | undefined => { const found = protoFolders().find((one) => one.id === id); return found && readAt(found); };

export function protos(): Proto[] {
  return protoFolders().map(readAt).filter((item) => item !== undefined).sort((a, b) => b.startedAt - a.startedAt);
}
export function proto(id: string): Proto {
  const item = known(id);
  if (!item) throw new Problem('프로토타입 없음. 삭제됐거나 주소가 다름');
  return item;
}

/** 들어갈 게임과 같은 비율로 본다. */
export function protoRatio({ game }: Pick<Proto, 'game'>): Ratio { try { return game ? ratioOf(findGame(game)).ratio : USUAL; } catch { return USUAL; } }

const jobs = new Map<string, () => void>();

const ANSWER = `# 응답
쉬운 말로 쓴다. 화면에 그대로 나오므로 짧은 메모체로 쓴다. "~해요", "~예요", "~할까요?", "~하세요"로 끝내지 않고 명사나 "~함", "~됨"으로 끝낸다. 말을 걸지 않는다. 예: "있는 적을 다시 씀. 새 그림 없음", "의뢰 보상 기름 양". 코드 이야기는 하지 않는다.
- \`title\`: 짧은 이름. \`say\`: 무엇을 만들었는지 한두 문장. \`how\`: 조작만 짧게. 예: "WASD 이동 · 마우스 사격 · Space 대시". 파일을 여는 방법은 적지 않는다. 사람이 바로 해 보며 확인하므로 실행해 봤는지도 적지 않는다
- \`decided\`: 이 프로토타입에서 정해진 것 전부와 이유. 사람이 말해서 정해진 것이면 이유에 그 말을 적는다. 진짜로 만들 때 기획으로 넘어간다
- \`open\`: 아직 정해지지 않아 진짜로 만들 때 정해야 하는 것 3개까지`;

/** 있는 웹 게임의 사본에 기능을 붙인다. */
function copyPrompt(idea: string, game: Game): string {
  return `혼자 게임을 만드는 사람이 기획 중인 기능을 승인하기 전에 자기 게임 안에서 해 보려고 한다. 현재 폴더는 그 게임(${game.name})의 사본이다. 마음껏 고쳐도 되고 원래 게임은 바뀌지 않는다. 해 보고 버리는 것이니 빨리 만든다.

# 기획
${idea}

# 만드는 법
- 있는 게임에 이 기능을 붙인다. 이 기능과 상관없는 것은 바꾸지 않는다. 있는 그림, 소리, 조작을 그대로 쓴다.
- 켜고 10초 안에 이 기능을 만나게 한다. 원래 한참 뒤에 나오는 것이면 시작하는 곳이나 처음 값을 바꾸고 \`say\`에 그렇게 적는다.
- 구조, 테스트, 문서는 신경 쓰지 않는다. 테스트를 쓰거나 고치지 않는다. 새 라이브러리를 더하지 않는다.
- 저장된 판이 있어도 켜지게 한다. 관련 있는 파일만 읽고, 다 쓰면 문법이 틀린 곳이 없는지만 확인하고 답한다.
- 느낌을 정하는 숫자는 이름을 붙여 둔다. 기획에 정해지지 않은 것은 재미있을 쪽으로 정하고 \`decided\`에 적는다.
- ${ratioText(protoRatio({ game: game.id }))}

${ANSWER}`;
}

function firstPrompt(idea: string, game: Game | undefined, whole = false): string {
  return `혼자 게임을 만드는 사람의 아이디어를 바로 해 볼 수 있는 HTML 프로토타입으로 만든다. 재미있는지 확인하고 버릴 수도 있는 것이라, 빨리 만들고 ${whole ? '게임의 흐름이 처음부터 끝까지 한 번 이어지게 한다. 시작해서 놀고, 이기거나 지고, 다시 시작하는 것까지' : '핵심 하나만 제대로 느껴지게 한다'}.

# 아이디어
${idea}
${game && !whole ? `\n# 들어갈 게임: ${game.name}\n이 게임에 넣을 새 기능을 따로 떼어 해 보는 것이다. 지금 있는 기능: ${features(game).map(({ name }) => name).join(', ') || '문서 없음'}\n분위기, 색, 조작을 맞춘다. \`game/\` 폴더에 그 게임의 사본이 있으니 필요한 곳만 조금 읽는다. 완성된 HTML은 이 폴더를 쓰지 않는다.\n` : ''}
# 만드는 법
- 현재 폴더의 \`index.html\` 파일 하나에 모두 넣는다. 다른 파일, 외부 주소, 라이브러리를 쓰지 않는다.
- 열자마자 바로 할 수 있게 한다. 긴 설명, 메뉴, 설정은 만들지 않는다. 조작은 화면에 한 줄로만 적는다.
- 누른 것이 바로 느껴지게 반응(움직임, 번쩍임, 짧은 소리)을 넣는다. 지고 다시 하는 데 1초가 넘지 않게 한다.
- ${ratioText(protoRatio({ game: game?.id }))} 창 크기가 바뀌어도 깨지지 않게 한다. 화면에 나오는 글은 한국어다.
- 느낌을 정하는 숫자는 코드 맨 위에 모아 둔다. 정해지지 않은 것은 재미있을 쪽으로 정하고 \`decided\`에 적는다.
- 300줄 안팎으로 끝낸다. 다 쓰면 다시 읽어 확인하지 말고 바로 답한다.

${ANSWER}`;
}

/** 이미 만든 프로토타입에 회의에서 정한 것만 더한다. 바탕을 다시 만들지 않는다. */
function growPrompt(idea: string, base: Proto['base'], decided: Decision[], ratio: Ratio): string {
  return `혼자 게임을 만드는 사람이 이미 해 본 HTML 프로토타입에 기능을 더해 보려고 한다. 현재 폴더의 \`index.html\`이 그 프로토타입(${base!.title})이다. 처음부터 다시 만들지 않고 이 파일을 고친다.

# 더할 것
${idea}

# 지금까지 정해진 것
${decided.map(({ what, why }) => `- ${what}${why ? ` (${why})` : ''}`).join('\n') || '- 적어 둔 것 없음'}

# 만드는 법
- 더하기로 한 것만 붙인다. 말하지 않은 조작, 느낌, 숫자, 그림은 그대로 둔다. 파일을 통째로 새로 쓰지 말고 필요한 곳만 고친다.
- \`index.html\` 파일 하나에 모두 넣는다. 다른 파일, 외부 주소, 라이브러리를 쓰지 않는다.
- 켜고 10초 안에 더한 것을 만나게 한다. 느낌을 정하는 숫자는 코드 맨 위에 모아 둔다.
- ${ratioText(ratio)} 화면에 나오는 글은 한국어다.
- 다 고치면 문법이 틀린 곳이 없는지만 확인하고 답한다. \`decided\`에는 앞에서 정해진 것까지 전부 적는다.

${ANSWER}`;
}

async function think(id: string, message: string): Promise<void> {
  const change = (values: Partial<Proto>): void => save({ ...proto(id), ...values });
  const start = proto(id);
  const game = start.game ? findGame(start.game) : undefined;
  change({ status: 'thinking', progress: '준비 중', error: undefined, retryAt: undefined, pending: message });
  const { model, effort } = settings().proto;
  if (start.base && !start.session) copyFileSync(join(folder(id), 'base.html'), join(folder(id), 'index.html'));
  const work = ask<Made>({
    model, effort, cwd: start.kind === 'copy' ? copyOf(id) : folder(id), ...(start.kind === 'copy' ? { timeoutMinutes: 30 } : {}), prompt: start.session ? message : start.kind === 'copy' ? copyPrompt(message, game!) : start.base ? growPrompt(message, start.base, start.decided, protoRatio(start)) : firstPrompt(message, game, start.whole), schema: SCHEMA, access: 'write', ...(start.session ? { resume: start.session } : {}),
    onProgress: (progress) => { if (known(id)?.status === 'thinking') change({ progress }); },
  });
  jobs.set(id, work.stop);
  const reply = await work.done;
  jobs.delete(id);
  const now = proto(id);
  if (now.status !== 'thinking') return;
  const base = { progress: undefined, usage: [...now.usage, { ...reply.usage, at: Date.now() }], ...(reply.usage.session ? { session: reply.usage.session } : {}) };
  if (reply.result !== 'ok') return change({ ...base, status: 'failed', ...explain(reply) });
  const version = now.version + 1;
  if (now.kind === 'copy') {
    if (version === 1 && !git(copyOf(id), 'status', '--porcelain').trim()) return change({ ...base, status: 'failed', error: '게임 사본에 바뀐 것 없음. ‘재시도’로 다시 생성' });
    keepCopy(id, version);
  } else {
    if (!existsSync(join(folder(id), 'index.html'))) return change({ ...base, status: 'failed', error: 'HTML 생성 안 됨. ‘재시도’로 다시 생성' });
    if (version === 1 && now.base && readFileSync(join(folder(id), 'index.html')).equals(readFileSync(join(folder(id), 'base.html')))) return change({ ...base, status: 'failed', error: '바탕에서 바뀐 것 없음. ‘재시도’로 다시 생성' });
    copyFileSync(join(folder(id), 'index.html'), join(folder(id), `v${version}.html`));
  }
  const { title, say, how, decided, open } = reply.data;
  change({ ...base, status: 'ready', title: title || now.title, how, decided, open, version, pending: undefined, said: [...now.said, { who: 'ai', at: Date.now(), text: say, version }] });
}

const run = (id: string, message: string): void => {
  think(id, message).catch((error: Error) => {
    const now = known(id);
    if (now) save({ ...now, status: 'failed', progress: undefined, error: error.message });
  });
};

/** 게임을 참고할 수 있게 글로 된 파일만 복사해 둔다. 원래 게임은 건드릴 수 없다. */
function copyGame({ root }: Game, to: string): void {
  for (const file of git(root, 'ls-files', '-z').split('\0').filter((name) => /\.(js|mjs|ts|css|html)$/.test(name) && !/^(tests|tools|checks|docs)\//.test(name))) {
    mkdirSync(dirname(join(to, file)), { recursive: true });
    copyFileSync(join(root, file), join(to, file));
  }
}

// ---- 게임의 사본 ----

const copyOf = (id: string): string => join(folder(id), 'game');
const versionOf = (id: string, version: number): string => join(folder(id), `v${version}`);
/** 커밋된 게임을 통째로 따로 복제한다. 원래 저장소와 이어진 길은 끊는다. */
function cloneGame({ root }: Game, id: string): void {
  git(folder(id), 'clone', '-q', '--no-hardlinks', root, 'game');
  git(copyOf(id), 'remote', 'remove', 'origin');
  appendFileSync(join(copyOf(id), '.git/info/exclude'), '\n.workflow/\nnode_modules/\n');
  git(copyOf(id), 'tag', 'v0');
}
/** 이번 판의 모습을 따로 꺼내 둔다. 고치는 동안에도 전 판을 할 수 있다. */
function keepCopy(id: string, version: number): void {
  const copy = copyOf(id);
  git(copy, 'add', '-A');
  git(copy, '-c', 'user.name=Atelio', '-c', 'user.email=atelio@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '--no-verify', '-m', `${version}판`);
  git(copy, 'tag', '-f', `v${version}`);
  rmSync(versionOf(id, version), { recursive: true, force: true });
  git(copy, 'worktree', 'prune');
  git(copy, 'worktree', 'add', '-q', '--detach', versionOf(id, version), `v${version}`);
}
/** 사본에서 바뀐 코드. 기획하는 AI가 정한 값을 읽는다. */
export const copyDiff = (id: string): string => git(copyOf(id), 'diff', 'v0', `v${proto(id).version}`);

export async function playProto(id: string, asked?: number): Promise<string> {
  const item = proto(id);
  if (item.kind !== 'copy') return protoUrl(id, asked);
  const version = asked ?? item.version;
  if (!existsSync(versionOf(id, version))) throw new Problem('없는 판');
  return `${await playCopy(findGame(item.game!), id, versionOf(id, version))}?atelio=v${version}`;
}

/** 이어서 만들 수 있는 것. 같은 게임에서 만든 HTML이거나, 게임이 없으면 프로젝트 없이 만든 것 */
export const growable = (game?: string): Proto[] => protos().filter((item) => item.game === game && item.kind !== 'copy' && item.version > 0 && ['ready', 'failed', 'real'].includes(item.status));

/** shown은 대화에 보일 한마디. 회의에서 만들면 바탕이 되는 글이 길어서 따로 둔다. */
export function startProto(idea: string, game?: string, from?: { meet?: string; plan?: string; kind?: 'copy'; whole?: boolean; base?: string; title: string; shown: string }): Proto {
  if (!idea.trim()) throw new Problem('내용이 비어 있음');
  const owner = game ? findGame(game) : undefined;
  const base = from?.base ? growable(owner?.id).find(({ id }) => id === from.base) : undefined;
  if (from?.base && !base) throw new Problem('이어서 만들 수 없는 프로토타입');
  const id = `p${Date.now().toString(36)}`;
  const at = newProtoFolder(id, owner);
  if (base) copyFileSync(join(folder(base.id), `v${base.version}.html`), join(at, 'base.html'));
  const item: Proto = {
    id, title: (from?.title ?? idea.trim().split('\n')[0]).slice(0, 40), ...(game ? { game } : {}), ...(from ? { ...(from.meet ? { meet: from.meet } : {}), ...(from.plan ? { plan: from.plan } : {}), ...(from.kind ? { kind: from.kind } : {}), ...(from.whole ? { whole: true } : {}), ...(base ? { base: { id: base.id, title: base.title, version: base.version } } : {}), idea: idea.trim() } : {}), startedAt: Date.now(), status: 'thinking', progress: '준비 중',
    said: [{ who: 'me', at: Date.now(), text: from?.shown ?? idea.trim() }], how: base?.how ?? '', decided: base?.decided ?? [], open: [], version: 0, usage: [],
  };
  if (game && from?.kind === 'copy') cloneGame(findGame(game), id);
  else if (game && !from?.whole && !base) copyGame(findGame(game), join(folder(id), 'game'));
  save(item);
  run(id, idea.trim());
  return item;
}

export function sayProto(id: string, text: string, image?: Buffer, context?: Feedback['context']): void {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  const item = proto(id);
  if (item.status === 'thinking') throw new Problem('생성 중. 끝난 뒤 전송 가능');
  if (item.status === 'real') throw new Problem('이미 새 기능으로 전달됨. 변경은 기획에서');
  let shot: string | undefined;
  if (image) {
    shot = `shot-${item.said.length}.png`;
    writeText(join(folder(id), shot), image);
    if (item.kind === 'copy') writeText(join(copyOf(id), '.workflow', shot), image);
  }
  save({ ...item, said: [...item.said, { who: 'me', at: Date.now(), text: text.trim(), ...(shot ? { image: shot } : {}) }] });
  run(id, item.session ? `해 보고 이렇게 말했다. ${item.kind === 'copy' ? '이 폴더의 게임 사본을' : '\`index.html\`을'} 바로 고친다. 말한 것만 바꾸고 나머지 느낌은 그대로 둔다. \`decided\`는 지금까지 정해진 것 전부를 다시 적는다.${shot ? ` 찍은 화면은 \`${item.kind === 'copy' ? '.workflow/' : ''}${shot}\`이다.${context ? ` ${marksText(context)}` : ''}` : ''}\n\n${text.trim()}` : [item.idea ?? '', ...item.said.filter(({ who }) => who === 'me').map((line) => line.text), text.trim()].join('\n'));
}

export function retryProto(id: string): void {
  const item = proto(id);
  run(id, item.pending ?? item.idea ?? item.said.findLast(({ who }) => who === 'me')!.text);
}

/** 예전 판으로 되돌린다. 다음 말부터는 그 판을 고친다. */
export function restoreProto(id: string, version: number): void {
  const item = proto(id);
  if (item.status === 'thinking') throw new Problem('생성 중. 끝난 뒤 복원 가능');
  const from = item.kind === 'copy' ? versionOf(id, version) : join(folder(id), `v${version}.html`);
  if (!Number.isInteger(version) || !existsSync(from)) throw new Problem('없는 판');
  if (item.kind === 'copy') git(copyOf(id), 'read-tree', '-u', '--reset', `v${version}`);
  else copyFileSync(from, join(folder(id), 'index.html'));
  save({ ...item, said: [...item.said, { who: 'me', at: Date.now(), text: `${version}판으로 복원`, version }] });
}

export function dropProto(id: string): void {
  jobs.get(id)?.();
  const item = proto(id);
  // 고치다가 멈추면 전 판은 그대로 해 볼 수 있다.
  const kept = item.status === 'thinking' && item.version > 0;
  if (item.kind === 'copy') {
    if (kept) { git(copyOf(id), 'reset', '-q', '--hard', `v${item.version}`); git(copyOf(id), 'clean', '-fdq'); } else stopCopy(id).catch(() => {});
  } else if (kept) copyFileSync(join(folder(id), `v${item.version}.html`), join(folder(id), 'index.html'));
  save({ ...item, status: kept ? 'ready' : 'dropped', progress: undefined, ...(kept ? { pending: undefined, said: [...item.said, { who: 'me', at: Date.now(), text: '수정 중지' }] } : {}) });
}
export function deleteProto(id: string): void {
  if (proto(id).status !== 'dropped') throw new Problem('삭제하지 않은 프로토타입은 파일 제거 불가');
  rmSync(folder(id), { recursive: true, force: true });
}

/** 이 기획에서 만든 것. 지운 것은 뺀다. */
export const planProtos = (plan: string): Proto[] => protos().filter((item) => item.plan === plan && item.status !== 'dropped');
export const markApplied = (id: string): void => save({ ...proto(id), applied: proto(id).version });

/** 판마다 무슨 말을 듣고 무엇이 달라졌는지 */
export function changesOf({ said }: Proto): { version: number; asked: string; made: string }[] {
  return said.flatMap((line, index) => {
    if (line.who !== 'ai' || !line.version) return [];
    const last = said.slice(0, index).findLastIndex(({ who }) => who === 'ai');
    return [{ version: line.version, asked: said.slice(last + 1, index).map(({ text }) => text.replace(/\s+/g, ' ')).join(' / '), made: line.text.replace(/\s+/g, ' ') }];
  });
}

/** 정해진 것과 이유를 기획으로 넘긴다. 새 게임이면 고른 엔진으로 빈 게임부터 만든다. */
export function makeReal(id: string, name: string, made: { engine?: string; version?: string; split?: boolean } = {}, background?: string): { game: string; talk: Talk } {
  const item = proto(id);
  if (item.status !== 'ready') throw new Problem('아직 실행할 수 없음');
  const game = item.game ? findGame(item.game) : createProject({ name: freeName(defaults().location, name || item.title), ...made });
  const summary = `해 보며 고친 내용:\n${changesOf(item).map(({ version, asked, made }) => `- ${version}번째 판: ${asked} → ${made}`).join('\n')}\n\n프로토타입에서 정해진 것과 이유:\n${item.decided.map(({ what, why }) => `- ${what} (이유: ${why})`).join('\n')}\n\n아직 정하지 않은 것:\n${item.open.map((line) => `- ${line}`).join('\n') || '- 없음'}`;
  const talk = startTalk(game, `${item.title}: 프로토타입을 해 보니 괜찮아서 진짜로 만들고 싶다.${item.game ? '' : ` 이 게임의 첫 기능이다. 지금 게임은 빈 화면뿐이다. 프로토타입은 HTML이지만 진짜 게임은 ${engineOf(game).name}로 만든다. 느낌과 규칙을 옮기고 코드는 옮기지 않는다.`}`, { id, html: readFileSync(join(folder(id), 'index.html'), 'utf8'), summary }, background);
  if (!item.game) moveProto(id, game);
  save({ ...item, game: game.id, status: 'real', talk: { game: game.id, id: talk.id } });
  return { game: game.id, talk };
}

const shooting = new Set<string>();
/** 목록에 보일 그림을 찍는다. 키트의 화면 도구를 그대로 쓴다. */
export async function shootProtos(): Promise<boolean> {
  const item = protos().find(({ id, version, cover, status }) => status !== 'thinking' && version > 0 && cover !== version && !shooting.has(`${id} ${version}`));
  if (!item || shooting.size > 50) return false;
  const { id, version } = item;
  shooting.add(`${id} ${version}`);
  mkdirSync(join(folder(id), SHOTS_FOLDER), { recursive: true });
  if (item.kind === 'copy') {
    const game = findGame(item.game!);
    const at = versionOf(id, version);
    await setUp(game, at);
    const opened = await startScreen({ ...configOf(game), ratio: protoRatio(item) }, at, join(folder(id), 'screen.log'));
    try {
      const { file } = await capture(at, 'cover', ['wait:1500']);
      copyFileSync(join(at, SHOTS_FOLDER, file), join(folder(id), SHOTS_FOLDER, 'cover.png'));
    } finally { await opened.stop(); }
    save({ ...proto(id), cover: version });
    return true;
  }
  writeJson(join(folder(id), SCREEN_FILE), { url: await protoUrl(id, version), size: sizeOf(protoRatio(item)) });
  await capture(folder(id), 'cover', ['wait:1500']);
  save({ ...proto(id), cover: version });
  return true;
}

export function resumeProtos(starting: boolean): void {
  for (const item of protos()) {
    if (jobs.has(item.id)) continue;
    if ((starting && item.status === 'thinking') || (item.status === 'failed' && item.retryAt && Date.now() > item.retryAt)) retryProto(item.id);
  }
}
