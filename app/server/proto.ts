// 아이디어를 HTML 하나로 바로 만들어 본다. 명세, 등급, 루프를 거치지 않는다.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { capture, SCREEN_FILE, SHOTS_FOLDER } from '../../kit/loop/screen.ts';
import { ask, type Usage } from './claude.ts';
import { features, listOf, object, textType } from './docs.ts';
import { git, Problem, PROTOS, readJson, writeJson, writeText } from './files.ts';
import { explain } from './fix.ts';
import { engineOf, protoUrl } from './games.ts';
import { createProject, defaults, findGame, freeName, type Game } from './projects.ts';
import { settings } from './settings.ts';
import { startTalk, type Talk } from './talk.ts';

export interface Decision { what: string; why: string }
export interface Proto {
  id: string;
  title: string;
  /** 새 기능이면 그 게임. 새 게임이면 비운다. */
  game?: string;
  /** 회의에서 만들었으면 그 회의 */
  meet?: string;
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

const folder = (id: string): string => join(PROTOS, id);
const fileOf = (id: string): string => join(folder(id), 'proto.json');
const save = (item: Proto): void => writeJson(fileOf(item.id), item);

export function protos(): Proto[] {
  if (!existsSync(PROTOS)) return [];
  return readdirSync(PROTOS).map((id) => readJson<Proto>(fileOf(id))).filter((item) => item !== undefined).sort((a, b) => b.startedAt - a.startedAt);
}
export function proto(id: string): Proto {
  const item = /^\w+$/.test(id) ? readJson<Proto>(fileOf(id)) : undefined;
  if (!item) throw new Problem('프로토타입 없음. 삭제됐거나 주소가 다름');
  return item;
}

const jobs = new Map<string, () => void>();

function firstPrompt(idea: string, game: Game | undefined): string {
  return `혼자 게임을 만드는 사람의 아이디어를 바로 해 볼 수 있는 HTML 프로토타입으로 만든다. 재미있는지 확인하고 버릴 수도 있는 것이라, 빨리 만들고 핵심 하나만 제대로 느껴지게 한다.

# 아이디어
${idea}
${game ? `\n# 들어갈 게임: ${game.name}\n이 게임에 넣을 새 기능을 따로 떼어 해 보는 것이다. 지금 있는 기능: ${features(game).map(({ name }) => name).join(', ') || '문서 없음'}\n분위기, 색, 조작을 맞춘다. \`game/\` 폴더에 그 게임의 사본이 있으니 필요한 곳만 조금 읽는다. 완성된 HTML은 이 폴더를 쓰지 않는다.\n` : ''}
# 만드는 법
- 현재 폴더의 \`index.html\` 파일 하나에 모두 넣는다. 다른 파일, 외부 주소, 라이브러리를 쓰지 않는다.
- 열자마자 바로 할 수 있게 한다. 긴 설명, 메뉴, 설정은 만들지 않는다. 조작은 화면에 한 줄로만 적는다.
- 누른 것이 바로 느껴지게 반응(움직임, 번쩍임, 짧은 소리)을 넣는다. 지고 다시 하는 데 1초가 넘지 않게 한다.
- 창 크기가 바뀌어도 깨지지 않게 한다. 화면에 나오는 글은 한국어다.
- 느낌을 정하는 숫자는 코드 맨 위에 모아 둔다. 정해지지 않은 것은 재미있을 쪽으로 정하고 \`decided\`에 적는다.
- 300줄 안팎으로 끝낸다. 다 쓰면 다시 읽어 확인하지 말고 바로 답한다.

# 응답
쉬운 말로 쓴다. 화면에 그대로 나오므로 짧은 메모체로 쓴다. "~해요", "~예요", "~할까요?", "~하세요"로 끝내지 않고 명사나 "~함", "~됨"으로 끝낸다. 말을 걸지 않는다. 예: "있는 적을 다시 씀. 새 그림 없음", "의뢰 보상 기름 양". 코드 이야기는 하지 않는다.
- \`title\`: 짧은 이름. \`say\`: 무엇을 만들었는지 한두 문장. \`how\`: 조작만 짧게. 예: "WASD 이동 · 마우스 사격 · Space 대시". 파일을 여는 방법은 적지 않는다. 사람이 바로 해 보며 확인하므로 실행해 봤는지도 적지 않는다
- \`decided\`: 이 프로토타입에서 정해진 것 전부와 이유. 사람이 말해서 정해진 것이면 이유에 그 말을 적는다. 진짜로 만들 때 기획으로 넘어간다
- \`open\`: 아직 정해지지 않아 진짜로 만들 때 정해야 하는 것 3개까지`;
}

async function think(id: string, message: string): Promise<void> {
  const change = (values: Partial<Proto>): void => save({ ...proto(id), ...values });
  const start = proto(id);
  const game = start.game ? findGame(start.game) : undefined;
  change({ status: 'thinking', progress: '준비 중', error: undefined, retryAt: undefined, pending: message });
  const { model, effort } = settings().proto;
  const work = ask<Made>({
    model, effort, cwd: folder(id), prompt: start.session ? message : firstPrompt(message, game), schema: SCHEMA, access: 'write', ...(start.session ? { resume: start.session } : {}),
    onProgress: (progress) => { if (readJson<Proto>(fileOf(id))?.status === 'thinking') change({ progress }); },
  });
  jobs.set(id, work.stop);
  const reply = await work.done;
  jobs.delete(id);
  const now = proto(id);
  if (now.status !== 'thinking') return;
  const base = { progress: undefined, usage: [...now.usage, { ...reply.usage, at: Date.now() }], ...(reply.usage.session ? { session: reply.usage.session } : {}) };
  if (reply.result !== 'ok') return change({ ...base, status: 'failed', ...explain(reply) });
  if (!existsSync(join(folder(id), 'index.html'))) return change({ ...base, status: 'failed', error: 'HTML 생성 안 됨. ‘재시도’로 다시 생성' });
  const version = now.version + 1;
  copyFileSync(join(folder(id), 'index.html'), join(folder(id), `v${version}.html`));
  const { title, say, how, decided, open } = reply.data;
  change({ ...base, status: 'ready', title: title || now.title, how, decided, open, version, pending: undefined, said: [...now.said, { who: 'ai', at: Date.now(), text: say, version }] });
}

const run = (id: string, message: string): void => {
  think(id, message).catch((error: Error) => {
    const now = readJson<Proto>(fileOf(id));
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

/** shown은 대화에 보일 한마디. 회의에서 만들면 바탕이 되는 글이 길어서 따로 둔다. */
export function startProto(idea: string, game?: string, from?: { meet: string; title: string; shown: string }): Proto {
  if (!idea.trim()) throw new Problem('내용이 비어 있음');
  if (game) findGame(game);
  const id = `p${Date.now().toString(36)}`;
  mkdirSync(folder(id), { recursive: true });
  const item: Proto = {
    id, title: (from?.title ?? idea.trim().split('\n')[0]).slice(0, 40), ...(game ? { game } : {}), ...(from ? { meet: from.meet, idea: idea.trim() } : {}), startedAt: Date.now(), status: 'thinking', progress: '준비 중',
    said: [{ who: 'me', at: Date.now(), text: from?.shown ?? idea.trim() }], how: '', decided: [], open: [], version: 0, usage: [],
  };
  if (game) copyGame(findGame(game), join(folder(id), 'game'));
  save(item);
  run(id, idea.trim());
  return item;
}

export function sayProto(id: string, text: string, image?: Buffer): void {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  const item = proto(id);
  if (item.status === 'thinking') throw new Problem('생성 중. 끝난 뒤 전송 가능');
  if (item.status === 'real') throw new Problem('이미 새 기능으로 전달됨. 변경은 기획에서');
  let shot: string | undefined;
  if (image) {
    shot = `shot-${item.said.length}.png`;
    writeText(join(folder(id), shot), image);
  }
  save({ ...item, said: [...item.said, { who: 'me', at: Date.now(), text: text.trim(), ...(shot ? { image: shot } : {}) }] });
  run(id, item.session ? `해 보고 이렇게 말했다. \`index.html\`을 바로 고친다. 말한 것만 바꾸고 나머지 느낌은 그대로 둔다. \`decided\`는 지금까지 정해진 것 전부를 다시 적는다.${shot ? ` 찍은 화면은 \`${shot}\`이고 빨간 표시가 말하는 곳이다.` : ''}\n\n${text.trim()}` : [item.idea ?? '', ...item.said.filter(({ who }) => who === 'me').map((line) => line.text), text.trim()].join('\n'));
}

export function retryProto(id: string): void {
  const item = proto(id);
  run(id, item.pending ?? item.idea ?? item.said.findLast(({ who }) => who === 'me')!.text);
}

/** 예전 판으로 되돌린다. 다음 말부터는 그 판을 고친다. */
export function restoreProto(id: string, version: number): void {
  const from = join(folder(id), `v${version}.html`);
  if (!existsSync(from)) throw new Problem('없는 판');
  copyFileSync(from, join(folder(id), 'index.html'));
  const item = proto(id);
  save({ ...item, said: [...item.said, { who: 'me', at: Date.now(), text: `${version}판으로 복원`, version }] });
}

export function dropProto(id: string): void {
  jobs.get(id)?.();
  const item = proto(id);
  // 고치다가 멈추면 전 판은 그대로 해 볼 수 있다.
  const kept = item.status === 'thinking' && item.version > 0;
  if (kept) copyFileSync(join(folder(id), `v${item.version}.html`), join(folder(id), 'index.html'));
  save({ ...item, status: kept ? 'ready' : 'dropped', progress: undefined, ...(kept ? { pending: undefined, said: [...item.said, { who: 'me', at: Date.now(), text: '수정 중지' }] } : {}) });
}
export function deleteProto(id: string): void {
  if (proto(id).status !== 'dropped') throw new Problem('삭제하지 않은 프로토타입은 파일 제거 불가');
  rmSync(folder(id), { recursive: true, force: true });
}

/** 판마다 무슨 말을 듣고 무엇이 달라졌는지 */
export function changesOf({ said }: Proto): { version: number; asked: string; made: string }[] {
  return said.flatMap((line, index) => {
    if (line.who !== 'ai' || !line.version) return [];
    const last = said.slice(0, index).findLastIndex(({ who }) => who === 'ai');
    return [{ version: line.version, asked: said.slice(last + 1, index).map(({ text }) => text.replace(/\s+/g, ' ')).join(' / '), made: line.text.replace(/\s+/g, ' ') }];
  });
}

/** 정해진 것과 이유를 기획으로 넘긴다. 새 게임이면 고른 엔진으로 빈 게임부터 만든다. */
export function makeReal(id: string, name: string, made: { engine?: string; version?: string } = {}, background?: string): { game: string; talk: Talk } {
  const item = proto(id);
  if (item.status !== 'ready') throw new Problem('아직 실행할 수 없음');
  const game = item.game ? findGame(item.game) : createProject({ name: freeName(defaults().location, name || item.title), ...made });
  const summary = `해 보며 고친 내용:\n${changesOf(item).map(({ version, asked, made }) => `- ${version}번째 판: ${asked} → ${made}`).join('\n')}\n\n프로토타입에서 정해진 것과 이유:\n${item.decided.map(({ what, why }) => `- ${what} (이유: ${why})`).join('\n')}\n\n아직 정하지 않은 것:\n${item.open.map((line) => `- ${line}`).join('\n') || '- 없음'}`;
  const talk = startTalk(game, `${item.title}: 프로토타입을 해 보니 괜찮아서 진짜로 만들고 싶다.${item.game ? '' : ` 이 게임의 첫 기능이다. 지금 게임은 빈 화면뿐이다. 프로토타입은 HTML이지만 진짜 게임은 ${engineOf(game).name}로 만든다. 느낌과 규칙을 옮기고 코드는 옮기지 않는다.`}`, { id, html: readFileSync(join(folder(id), 'index.html'), 'utf8'), summary }, background);
  save({ ...item, status: 'real', talk: { game: game.id, id: talk.id } });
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
  writeJson(join(folder(id), SCREEN_FILE), { url: await protoUrl(id, version) });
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
