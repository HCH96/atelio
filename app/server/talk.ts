// 대화로 기획하고, 명세와 작업까지 나오면 한 번에 승인한다. 기준은 키트의 atelio-plan, atelio-tasks 스킬에서 가져온다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callAi } from '../../kit/loop/ai.ts';
import { eventWriter, type Step } from '../../kit/loop/events.ts';
import { isPlanReview, PLAN_REVIEW_SCHEMA, planReviewPrompt } from '../../kit/loop/prompts.ts';
import type { Task } from '../../kit/loop/tasks.ts';
import { ask, type Reply, type Usage } from './claude.ts';
import { checkDraft, cleanCategory, features, fileName, gameBrief, listOf, nextFeature, object, SPEC_RULES, TASK_FIELDS, TASK_RULES, taskText, textType, type TaskDraft } from './docs.ts';
import { commitFiles, Problem, readJson, writeJson, writeText } from './files.ts';
import { explain } from './fix.ts';
import { configOf, type Game } from './games.ts';
import { ensureLoop } from './loop.ts';
import { settings } from './settings.ts';
import { protoFolder } from './shelf.ts';
import { edited, editsText, paperOf, type Paper } from './paper.ts';
import { hasReadyWork } from './view.ts';

export interface Choice { label: string; result: string }
export interface Question { question: string; why: string; options: Choice[]; recommended: number }
export interface DraftFeature { id: string; name: string; category: string; design: string; spec: string }
export interface Draft {
  features: DraftFeature[];
  tasks: (Omit<TaskDraft, 'cause'>)[];
  /** AI가 정한 것과 임시로 둔 값 */
  decided: string[];
  leftOut: string[];
  /** 넣을 만한지 한 줄 평가와 살핀 것 */
  review?: { verdict: string; points: string[] };
  playCheck: string[];
}
interface Turn { say: string; questions: Question[]; draft: Draft | null }

export type Said =
  | { who: 'me'; at: number; text: string }
  | { who: 'ai'; at: number; text: string; questions: Question[]; drafted: boolean };

export interface Talk {
  id: string;
  title: string;
  startedAt: number;
  status: 'thinking' | 'asking' | 'ready' | 'approved' | 'failed' | 'dropped';
  progress?: string;
  said: Said[];
  draft?: Draft;
  /** 이 기획이 쓰는 기능 번호. 처음 승인할 때 문서가 된다. */
  feature: string;
  /** 다른 AI가 무거운 작업의 계획을 검토했는지 */
  reviewed?: boolean;
  session?: string;
  error?: string;
  retryAt?: number;
  /** 한도나 오류로 못 보낸 말. 다시 할 때 쓴다. */
  pending?: string;
  /** 프로토타입에서 넘어왔으면 그 번호와 HTML */
  proto?: { id: string; file: string; html: string; summary?: string };
  usage: (Usage & { at: number })[];
  waits: { from: number; to: number; reason: string }[];
  waitingSince?: number;
  tasks?: string[];
  /** 다 만든 뒤 해 본 것. playCheck의 차례마다 좋았는지, 아쉽다고 말했는지 */
  /** 회의에서 나눈 말. 왜 만드는지 알려 준다. */
  background?: string;
  /** 문서를 직접 고친 것 */
  edits?: Record<string, string>;
  /** 승인할 때의 문서 */
  paper?: Paper[];
  tried?: ('good' | 'said' | null)[];
}

const DRAFT = object({
  features: listOf(object({ id: textType, name: textType, category: textType, design: textType, spec: textType })),
  tasks: listOf(object({ id: textType, depends: listOf(textType), ...TASK_FIELDS })), decided: listOf(textType), leftOut: listOf(textType), playCheck: listOf(textType), review: object({ verdict: textType, points: listOf(textType) }),
});
const SCHEMA = object({
  say: textType, questions: listOf(object({ question: textType, why: textType, options: listOf(object({ label: textType, result: textType })), recommended: { type: 'integer' } })),
  draft: { anyOf: [DRAFT, { type: 'null' }] },
});

const folder = (game: Game): string => join(game.root, '.workflow/talks');
const fileOf = (game: Game, id: string): string => join(folder(game), `${id}.json`);
const save = (game: Game, talk: Talk): void => writeJson(fileOf(game, talk.id), talk);

export function talks(game: Game): Talk[] {
  if (!existsSync(folder(game))) return [];
  return readdirSync(folder(game)).filter((name) => name.endsWith('.json')).map((name) => readJson<Talk>(join(folder(game), name))).filter((item) => item !== undefined).sort((a, b) => b.startedAt - a.startedAt);
}
export function talk(game: Game, id: string): Talk {
  const item = /^\w+$/.test(id) ? readJson<Talk>(fileOf(game, id)) : undefined;
  if (!item) throw new Problem('기획 없음. 삭제됐거나 주소가 다름');
  return item;
}

const jobs = new Map<string, () => void>();
const key = (game: Game, id: string): string => `${game.id}/${id}`;

function firstPrompt(game: Game, item: Talk, idea: string): string {
  return `혼자 게임을 만드는 사람과 대화하며 기능 하나를 기획하고, 명세와 루프가 돌릴 작업까지 만든다. 코드와 문서는 읽기만 하고 고치지 않는다. 구현은 나중에 다른 AI가 작업 문서만 보고 한다.

# 하고 싶은 말
${idea}
${item.background ? `\n# 회의에서 여기까지 나눈 말\n${item.background}\n` : ''}${item.proto ? `\n# 해 본 프로토타입\n\`${item.proto.html}\` 에 있다. 꼭 읽는다. 여기서 이미 정해진 것은 다시 묻지 않고, 정해진 것과 이유를 기획 문서에 옮긴다. 이 파일은 승인하면 \`${item.proto.file}\` 로 커밋되므로, 작업의 범위에서 이 경로를 가리켜 구현하는 AI가 느낌과 값을 따라 하게 한다. 프로토타입 코드를 그대로 옮기라고 하지는 않는다.\n${item.proto.summary ? `\n${item.proto.summary}\n` : ''}` : ''}
${gameBrief(game)}

새 기능이면 번호는 ${item.feature}부터 이어서 쓴다. 이미 있는 기능을 고치는 것이면 그 번호를 쓰고, 끝난 작업 다음 번호로 작업을 만든다.

# 순서
1. 관련 있는 기획, 명세, 코드를 찾아 읽는다. 이미 정한 것은 다시 묻지 않는다. 이 게임에 넣을 만한지, 지금 규칙과 부딪치지 않는지, 무엇이 위험한지 평가한다.
2. **답에 따라 플레이어가 느끼는 결과가 달라지는 것만** 묻는다. 한 번에 5개까지, 중요한 것부터. 보기마다 고르면 게임이 어떻게 되는지를 적고 추천을 하나 정한다. 기술, 파일, 작은 수치는 묻지 않고 스스로 정한 뒤 \`decided\`에 적는다. 루프가 도중에 물을 만한 것도 지금 몰아서 묻는다. 물을 것이 없으면 바로 초안을 쓴다.
3. 답을 받으면 초안을 쓴다. 질문과 초안을 한 번에 같이 내지 않는다. 물을 것이 남았으면 \`draft\`는 null이다.

${SPEC_RULES()}

${TASK_RULES()}

| 등급 | 기준 |
| --- | --- |
| 가벼움 | 화면이나 플레이로 바로 확인된다 |
| 보통 | 테스트나 리뷰가 있어야 확인된다 |
| 무거움 | 저장 데이터 구조, 되돌리기 어려운 것, 공용 인터페이스, 위의 무거움 경로 |

등급이 애매하면 낮은 쪽으로 한다. 작업은 되도록 적게, 하나가 끝날 때마다 플레이해 볼 것이 늘어나게 나눈다. 동시에 돌 수 있으면 파일이 겹치지 않게 한다.

# 응답
쉬운 말로 쓴다. 화면에 그대로 나오므로 짧은 메모체로 쓴다. "~해요", "~예요", "~할까요?", "~하세요"로 끝내지 않고 명사나 "~함", "~됨"으로 끝낸다. 말을 걸지 않는다. 예: "있는 적을 다시 씀. 새 그림 없음", "의뢰 보상 기름 양". \`say\`, \`questions\`, \`decided\`에는 파일과 함수 이름을 쓰지 않는다.
- \`say\`: 지금 무엇을 이해했고 무엇이 필요한지 두 문장까지
- \`questions\`: \`why\`는 이 답으로 무엇이 달라지는지 한 문장. \`options\`는 2~4개, \`label\`은 짧게, \`result\`는 고르면 게임이 어떻게 되는지 한 문장. \`recommended\`는 추천하는 보기의 순서(0부터)
- \`draft.features\`: 이번에 새로 쓰거나 고친 기능만. \`category\`는 큰 기능의 이름(예: 전투, 성장, 화면)이고 이미 있는 것이면 똑같이 쓴다. \`design\`은 고른 것과 이유만 몇 줄, \`spec\`은 아래 양식의 문서 전체
\`\`\`
# F01 동전 줍기

버튼을 누르면 동전이 늘어난다.

## 규칙

- R1 줍기를 하면 동전이 1개 늘어난다.

## 하지 않을 것

- 동전을 쓰는 상점

## 플레이 확인

- P1 연달아 눌렀을 때 답답하지 않다.
\`\`\`
- \`draft.tasks\`: \`id\`는 F01-01 형식. 범위에는 하지 않을 일도 적는다
- \`draft.review\`: \`verdict\`는 첫 문장에 결론만 20자 안으로 쓰고, 다음 문장에 까닭을 짧게 쓴다. 예: "추가할 만함. 있는 적과 날씨를 다시 씀", "조건부로 추가. 쉬운 전투가 최고 기록으로 뽑힐 위험". 문제가 있으면 좋게 말하지 않고 그대로 적는다. \`points\`는 살핀 것 4개까지. 부딪치는 명세의 규칙, 위험과 막은 방법, 무거움으로 정한 까닭
- \`draft.decided\`: 내가 묻지 않고 정한 것과 \`(임시)\` 값. 하나에 한 문장. 앞의 다섯 개만 바로 보이므로, 플레이 느낌이 많이 달라지는 것부터 쓴다. \`draft.leftOut\`: 뺀 것과 이유. \`draft.playCheck\`: 다 되면 플레이하며 확인할 것 3개까지. 하나에 한 줄, 25자 안팎. 무엇을 볼지만 적고, 하는 순서와 이유는 적지 않는다. 묻는 말이나 "~는지"로 끝내지 않는다. 예: "기록실 숫자만으로 전투 구분 가능", "빛 10개에 목숨 1 회복"`;
}

export function draftFiles(game: Game, item: Talk): Record<string, string> {
  const { docs } = configOf(game);
  const draft = item.draft!;
  const known = features(game);
  const files: Record<string, string> = {};
  const specOf = new Map<string, string>();
  const placeOf = new Map<string, string>();
  for (const feature of draft.features) {
    const old = known.find(({ id }) => id === feature.id);
    const place = old?.category ?? cleanCategory(feature.category);
    const at = place ? `${place}/` : '';
    placeOf.set(feature.id, at);
    const spec = old?.spec ?? `${docs.specs}/${at}${fileName(feature.id, feature.name)}`;
    specOf.set(feature.id, spec);
    files[spec] = `${feature.spec.trim()}\n`;
    if (feature.design.trim()) {
      const text = feature.design.trim();
      files[old?.design[0] ?? `${docs.design}/${at}${fileName(feature.id, feature.name)}`] = `${text.startsWith('# ') ? text : `# ${feature.id} ${feature.name}\n\n${text}`}\n`;
    }
  }
  for (const task of draft.tasks) {
    const feature = task.id.split('-')[0];
    const old = known.find(({ id }) => id === feature);
    const spec = specOf.get(feature) ?? old?.spec;
    const at = placeOf.get(feature) ?? (old?.category ? `${old.category}/` : '');
    files[`${docs.tasks}/${at}${fileName(task.id, task.title)}`] = taskText(task, spec ? [spec] : []);
  }
  return edited(files, item.edits, docs.tasks);
}

/** 무거운 작업이 있으면, 승인받기 전에 다른 세션이 초안을 한 번 본다. 키트의 review와 같은 검토다. */
async function review(game: Game, item: Talk, tasks: Task[]): Promise<string | undefined> {
  const own = tasks.filter(({ id }) => item.draft!.tasks.some((task) => task.id === id));
  if (!own.some(({ grade }) => grade === 'heavy')) return undefined;
  const { fallback, ...choice } = configOf(game).roles.review;
  const startedAt = Date.now();
  const specs = item.draft!.features.map(({ id, name, spec }) => ({ path: `${id} ${name}`, text: spec }));
  const result = await callAi({
    choice, role: 'review', access: 'read', prompt: planReviewPrompt(own, specs), schema: PLAN_REVIEW_SCHEMA, cwd: game.root, commands: [], logFile: join(game.root, '.workflow/logs', `${item.feature}-review-plan.log`),
  });
  eventWriter(game.root, `review-${new Date().toISOString()}`)({
    type: 'ai', feature: item.feature, step: 'plan', role: 'review', attempt: 1, provider: choice.provider, model: choice.model, ...(result.session ? { session: result.session } : {}), durationMs: Date.now() - startedAt, result: result.result, ...(result.tokens ? { tokens: result.tokens } : {}),
  });
  if (result.result !== 'ok' || !isPlanReview(result.data)) return undefined; // 검토하지 못해도 사람이 볼 수 있다. reviewed가 비어 화면에 나온다.
  const { problems, questions } = result.data;
  if (problems.length === 0 && questions.length === 0) return '';
  return `다른 AI가 초안을 검토했다. 맞는 지적인지 확인해 반영하고 전체를 다시 답한다. 플레이어가 느끼는 결과가 달라지는 질문만 남기고 나머지는 스스로 정한다.\n\n고칠 것\n${problems.map(({ task, detail }) => `- ${task}: ${detail}`).join('\n') || '- 없음'}\n\n미리 물을 것\n${questions.map(({ content, recommendation }) => `- ${content} (추천: ${recommendation})`).join('\n') || '- 없음'}`;
}

function checkTurn(game: Game, item: Talk, draft: Draft): { problem: string; tasks: Task[] } {
  const bad = draft.tasks.filter(({ id }) => !/^F\d{2,}-\d{2,}$/.test(id)).map(({ id }) => `작업 번호가 F01-01 형식이 아님: ${id}`);
  const wrong = draft.features.filter(({ id }) => !/^F\d{2,}$/.test(id)).map(({ id }) => `기능 번호가 F01 형식이 아님: ${id}`);
  if (draft.tasks.length === 0) bad.push('작업이 하나도 없음');
  if (bad.length + wrong.length > 0) return { problem: [...bad, ...wrong].join('\n'), tasks: [] };
  return checkDraft(game, draftFiles(game, { ...item, draft }));
}

async function think(game: Game, id: string, message: string): Promise<void> {
  const change = (values: Partial<Talk>): Talk => {
    const next = { ...talk(game, id), ...values };
    save(game, next);
    return next;
  };
  const start = talk(game, id);
  const waited = start.waitingSince ? [...start.waits, { from: start.waitingSince, to: Date.now(), reason: start.draft ? '기획 승인' : '기획 질문에 답' }] : start.waits;
  change({ status: 'thinking', progress: '문서 읽는 중', error: undefined, retryAt: undefined, pending: message, waits: waited, waitingSince: undefined });
  const { model, effort } = settings().plan;
  let text = message;
  let fixes = 0;
  for (;;) {
    const before = talk(game, id);
    const work = ask<Turn>({
      model, effort, cwd: game.root, prompt: text, schema: SCHEMA, access: 'read', ...(before.session ? { resume: before.session } : {}), timeoutMinutes: 30,
      onProgress: (progress) => { if (readJson<Talk>(fileOf(game, id))?.status === 'thinking') change({ progress }); },
    });
    jobs.set(key(game, id), work.stop);
    const reply: Reply<Turn> = await work.done;
    jobs.delete(key(game, id));
    if (talk(game, id).status === 'dropped') return;
    const usage = [...before.usage, { ...reply.usage, at: Date.now() }];
    if (reply.result !== 'ok') return void change({ status: 'failed', progress: undefined, usage, ...explain(reply) });
    const { say, questions, draft } = reply.data;
    change({ usage, ...(reply.usage.session ? { session: reply.usage.session } : {}) });
    const said = (drafted: boolean): Said[] => [...before.said, { who: 'ai', at: Date.now(), text: say, questions: drafted ? [] : questions, drafted }];
    if (!draft || questions.length > 0) {
      return void change({ status: 'asking', progress: undefined, said: said(false), pending: undefined, waitingSince: Date.now() });
    }
    const { problem, tasks } = checkTurn(game, { ...before, edits: undefined }, draft);
    if (problem) {
      fixes += 1;
      if (fixes > 2) return void change({ status: 'failed', progress: undefined, error: `작업 문서 생성 실패.  ${problem}` });
      change({ progress: '작업 문서 수정 중' });
      text = `초안이 키트의 검사에서 떨어졌다. 아래를 고쳐 전체를 다시 답한다.\n${problem}`;
      continue;
    }
    if (!before.reviewed) {
      change({ draft, edits: undefined, progress: '계획 리뷰 중' });
      const notes = await review(game, { ...before, draft }, tasks);
      if (notes !== undefined) change({ reviewed: true });
      if (talk(game, id).status === 'dropped') return;
      if (notes) {
        text = notes;
        continue;
      }
    }
    return void change({ status: 'ready', progress: undefined, draft, edits: undefined, said: said(true), pending: undefined, waitingSince: Date.now() });
  }
}

const run = (game: Game, id: string, message: string): void => {
  think(game, id, message).catch((error: Error) => {
    const now = readJson<Talk>(fileOf(game, id));
    if (now) save(game, { ...now, status: 'failed', progress: undefined, error: error.message });
  });
};

export function startTalk(game: Game, idea: string, proto?: { id: string; html: string; summary: string }, background?: string, title = idea): Talk {
  if (!idea.trim()) throw new Problem('내용이 비어 있음');
  const open = talks(game).filter(({ status }) => !['approved', 'dropped'].includes(status)).map(({ feature }) => feature);
  const id = `t${Date.now().toString(36)}`;
  const feature = nextFeature(game, open);
  const item: Talk = {
    id, title: title.trim().split('\n')[0].slice(0, 60), startedAt: Date.now(), status: 'thinking', progress: '문서 읽는 중', said: [{ who: 'me', at: Date.now(), text: idea.trim() }], feature, usage: [], waits: [], ...(background ? { background } : {}),
    ...(proto ? { proto: { id: proto.id, file: `${configOf(game).docs.design}/prototypes/${proto.id}.html`, html: `.workflow/talks/${id}.html`, summary: proto.summary } } : {}),
  };
  if (proto) writeText(join(folder(game), `${id}.html`), proto.html);
  save(game, item);
  run(game, id, firstPrompt(game, item, idea.trim()));
  return item;
}

/** 승인하기 전에 해 본 프로토타입을 이 기획에 붙이고, 어디에 있는지 AI에게 알릴 말을 돌려준다. */
export function holdProto(game: Game, id: string, { id: which, diff }: { id: string; diff?: string }): string {
  if (diff !== undefined) {
    writeText(join(folder(game), `${id}.diff`), diff);
    return `프로토타입은 게임의 사본에 만들었고 바뀐 코드는 \`.workflow/talks/${id}.diff\`에 있다. 읽고 정해진 값과 규칙을 명세와 작업에 글로 옮긴다. 구현하는 AI는 이 파일을 볼 수 없고, 코드를 그대로 옮기라고 하지 않는다.`;
  }
  const file = `${configOf(game).docs.design}/prototypes/${which}.html`;
  const html = `.workflow/talks/${id}.html`;
  writeText(join(game.root, html), readFileSync(join(protoFolder(which), 'index.html')));
  save(game, { ...talk(game, id), proto: { id: which, file, html } });
  return `프로토타입은 \`${html}\`에 있다. 꼭 읽는다. 승인하면 \`${file}\`로 커밋되므로, 작업의 범위에서 이 경로를 가리켜 구현하는 AI가 느낌과 값을 따라 하게 한다. 코드를 그대로 옮기라고 하지 않는다.`;
}

/** more는 AI에게만 보낼 자세한 내용 */
export function sayTalk(game: Game, id: string, text: string, more = ''): void {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  const item = talk(game, id);
  if (item.status === 'thinking') throw new Problem('작성 중. 끝난 뒤 전송 가능');
  save(game, { ...item, said: [...item.said, { who: 'me', at: Date.now(), text: text.trim() }] });
  if (item.session) run(game, id, `${editsText(item.edits)}${text.trim()}${more}`);
  else retryTalk(game, id, more);
}

export function retryTalk(game: Game, id: string, more = ''): void {
  const item = talk(game, id);
  if (item.session && item.pending) return run(game, id, item.pending);
  const words = item.said.map((line) => (line.who === 'me' ? line.text : `(AI: ${line.text}${line.questions.map(({ question }) => ` / ${question}`).join('')})`)).join('\n\n');
  run(game, id, `${firstPrompt(game, { ...item, session: undefined }, words)}${more}`);
}

/** 다 만들어졌는데 아직 해 보지 않은 것. 새 기능이 바란 대로인지 확인하는 목록이다. */
export function toTry(game: Game, tasks: { id: string; status: string }[]): { id: string; name: string; tasks: string[]; items: { text: string; state: 'good' | 'said' | null }[] }[] {
  const states = new Map(tasks.map(({ id, status }) => [id, status]));
  const names = (item: Talk): string => (item.draft!.features.find((one) => one.id === item.feature) ?? item.draft!.features[0]).name;
  const found = talks(game).filter(({ status, tasks: made = [], draft, tried = [] }) => status === 'approved' && draft && made.length > 0 && draft.playCheck.some((_, index) => !tried[index]) && made.every((id) => states.get(id) === 'done'));
  // 같은 기능을 두 번 고쳤으면 이름이 겹친다. 무엇을 한 것인지 붙여 나눈다.
  const twin = (item: Talk): boolean => found.filter((one) => names(one) === names(item)).length > 1;
  return found.map((item) => ({ item, ...item })).map(({ item, id, draft, tasks: made = [], tried = [] }) => ({ id, tasks: made, name: twin(item) ? `${names(item)}: ${draft!.tasks[0].title}` : names(item), items: draft!.playCheck.map((text, index) => ({ text, state: tried[index] ?? null })) }));
}
/** index가 없으면 남은 것을 모두 본 것으로 한다. */
export function tryDone(game: Game, id: string, index: number | undefined, state: 'good' | 'said'): void {
  const item = talk(game, id);
  const count = item.draft?.playCheck.length ?? 0;
  if (index !== undefined && !(Number.isInteger(index) && index >= 0 && index < count)) throw new Problem('목록에 없는 항목');
  save(game, { ...item, tried: Array.from({ length: count }, (_, at) => (index === undefined ? item.tried?.[at] ?? 'good' : at === index ? state : item.tried?.[at] ?? null)) });
}

export function dropTalk(game: Game, id: string): void {
  jobs.get(key(game, id))?.();
  save(game, { ...talk(game, id), status: 'dropped', progress: undefined });
}

/** 명세, 작업, 구현 계획, 바뀌는 기존 테스트를 한 번에 승인한다. */
export async function approveTalk(game: Game, id: string): Promise<string[]> {
  const item = talk(game, id);
  if (item.status !== 'ready' || !item.draft) throw new Problem('승인할 초안 없음');
  const { problem } = checkTurn(game, item, item.draft);
  if (problem) throw new Problem(`작업 번호나 문서가 다른 작업과 충돌. "다시 맞춰 줘" 입력.  ${problem}`);
  const files = draftFiles(game, item);
  const paper = paperOf(game, files);
  for (const [file, text] of Object.entries(files)) writeText(join(game.root, file), text);
  if (item.proto) writeText(join(game.root, item.proto.file), readFileSync(join(game.root, item.proto.html)));
  const [feature] = item.draft.features;
  const mine = item.said.filter(({ who }) => who === 'me').map(({ text }) => `- ${text.replace(/\s+/g, ' ')}`).join('\n');
  commitFiles(game.root, [...Object.keys(files), ...(item.proto ? [item.proto.file] : [])], `${feature?.id ?? item.feature} 기획: ${feature?.name ?? item.title}\n\n한 말\n${mine}`);
  record(game, { ...item, waits: [...item.waits, ...(item.waitingSince ? [{ from: item.waitingSince, to: Date.now(), reason: '기획 승인' }] : [])] }, feature?.id ?? item.feature);
  const tasks = item.draft.tasks.map((task) => task.id);
  save(game, { ...item, status: 'approved', tasks, paper, edits: undefined, waitingSince: undefined });
  await ensureLoop(game, () => hasReadyWork(game));
  return tasks;
}

/** 질문하며 나눈 시간은 기획, 초안을 쓴 시간은 작업 쪼개기로 남긴다. */
function record(game: Game, item: Talk, feature: string): void {
  const run = `talk-${new Date().toISOString()}`;
  const at = (time: number): ReturnType<typeof eventWriter> => eventWriter(game.root, run, () => new Date(time));
  const lastMine = item.said.findLast(({ who }) => who === 'me')?.at ?? item.startedAt;
  const step = (time: number): Step => (time >= lastMine ? 'split' : 'design');
  const lines = [
    ...item.usage.map((use) => ({ time: use.at - use.durationMs, write: { type: 'state', feature, state: 'running', step: step(use.at - use.durationMs + 1000) } as const })),
    ...item.waits.map(({ from, reason }) => ({ time: from, write: { type: 'state', feature, state: 'human', reason } as const })),
  ].sort((a, b) => a.time - b.time);
  for (const { time, write } of lines) at(time)(write);
  item.usage.forEach((use, index) => at(use.at)({
    type: 'ai', feature, step: step(use.at - use.durationMs + 1000), role: 'talk', attempt: index + 1, provider: 'claude', model: use.model, ...(use.effort ? { effort: use.effort } : {}), ...(use.session ? { session: use.session } : {}),
    durationMs: use.durationMs, result: use.tokens ? 'ok' : 'error', ...(use.tokens ? { tokens: use.tokens } : {}),
  }));
  at(Date.now())({ type: 'state', feature, state: 'done' });
}

export function resumeTalks(game: Game, starting: boolean): void {
  for (const item of talks(game)) {
    if (jobs.has(key(game, item.id))) continue;
    if ((starting && item.status === 'thinking') || (item.status === 'failed' && item.retryAt && Date.now() > item.retryAt)) retryTalk(game, item.id);
  }
}
