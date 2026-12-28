// 플레이하다가 찍고 한 말을 원인과 등급이 붙은 수정 작업으로 바꾼다. 기준은 키트의 atelio-fix, atelio-tasks 스킬에서 가져온다.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { eventWriter, type Step } from '../../kit/loop/events.ts';
import { matchesAny } from '../../kit/loop/paths.ts';
import { mergeCommit, revertTask } from '../../kit/loop/revert.ts';
import type { FixedValue } from '../../kit/loop/tasks.ts';
import { ask, type Reply, type Usage } from './claude.ts';
import { CAUSE_RULES, checkDraft, cleanCategory, features, fileName, gameBrief, listOf, mdFiles, nextFeature, nextTask, object, SPEC_RULES, splitSpecs, TASK_FIELDS, TASK_RULES, taskText, textType, type TaskDraft } from './docs.ts';
import { commitFiles, Problem, readJson, readText, writeJson, writeText } from './files.ts';
import { configOf, engineOf, type Game } from './games.ts';
import { ensureLoop } from './loop.ts';
import { settings } from './settings.ts';
import { edited, editsText, type Paper, paperOf } from './paper.ts';
import type { Said } from './talk.ts';
import { changed, clamp, respec, setTuning, settled, startTuning, stopTuning, usable, type Knob } from './tune.ts';
import { hasReadyWork, headStamp, helpers } from './view.ts';

export interface Proposal {
  kind: 'fix' | 'feature' | 'question';
  understood: string;
  cause: string;
  why: string;
  guess: boolean;
  changes: { what: string; before: string; after: string }[];
  feature: string;
  featureName: string;
  category: string;
  task: Omit<TaskDraft, 'id' | 'depends' | 'cause'>;
  spec: string;
  others: string[];
  question: string;
  /** 고를 수 있는 답. kind가 question일 때 */
  options?: { label: string; result: string }[];
  recommended?: number;
  /** 고칠 만한지 한 줄 평가와 살핀 것 */
  verdict?: string;
  points?: string[];
  /** 다 고친 뒤 달라진 것을 보려면 게임에서 무엇을 하면 되는지 */
  check?: string;
  /** 플레이하며 직접 맞춰 볼 수 있는 숫자 */
  knobs?: Knob[];
}

/** 멈춘 화면에 그린 표시 하나. 자리는 화면 크기(w×h) 안의 값 */
export interface Marked { color: string; name?: string; shape: string; box: [number, number, number, number]; from?: [number, number]; to?: [number, number]; elements?: string[] }
/** 그림만 보고는 헷갈릴 수 있어, 색마다 붙인 이름과 자리를 글로도 알려 준다. */
export function marksText({ marks = [], w, h }: { marks?: Marked[]; w: number; h: number }): string {
  if (marks.length === 0) return '';
  return `화면에 그린 표시 (화면 크기 ${w}x${h}, 왼쪽 위가 0,0). 말에 색이나 이름이 나오면 그 표시를 가리킨다:\n${marks.map(({ color, name, shape, box: [x, y, wide, high], from, to, elements }) => `- ${color} ${shape}${name ? ` "${name}"` : ''}: ${from && to ? `(${from.join(', ')})에서 (${to.join(', ')})${shape === '화살표' ? '를 가리킴' : '까지'}` : `(${x}, ${y})부터 가로 ${wide}, 세로 ${high}`}${elements?.length ? `. 그 자리의 요소: ${elements.join(' > ')}` : ''}`).join('\n')}`;
}
export interface Feedback {
  id: string;
  /** 회의에서 넘어왔으면 기획 화면에서 다룬다. */
  from?: 'meet';
  /** 회의에서 나눈 말. 왜 고치는지 알려 준다. */
  background?: string;
  /** 기획 화면에 보여 줄, 주고받은 말 */
  talked?: Said[];
  /** 문서를 직접 고친 것 */
  edits?: Record<string, string>;
  /** 승인할 때의 문서 */
  paper?: Paper[];
  /** 합쳐진 뒤 해 봤는지. null이면 아직이다. */
  tried?: 'good' | 'said' | null;
  at: number;
  text: string;
  /** 찍은 화면. 없으면 말로만 한 것이다. */
  image?: string;
  /** 찍은 자리와 그때의 게임 상태 */
  context?: { w: number; h: number; marks?: Marked[]; errors: string[]; url: string };
  /** 찍은 화면이 멈추기 몇 초 전인지. 없으면 멈춘 순간이다. */
  ago?: number;
  /** 켠 뒤 멈출 때까지의 한 판. 같은 조작을 다시 흘려 그 장면으로 돌아간다. */
  tape?: string;
  /** 빼거나 다시 넣을 작업이 바꾼 내용 */
  diff?: string;
  way?: 'out' | 'in';
  target?: string;
  /** 숫자 판에서 맞춘 값. 그대로 따른다. */
  exact?: string;
  /** 숫자 판에서 맞춘 값을 코드에 넣는 방법. 루프가 AI 없이 그대로 바꾼다. */
  fixed?: FixedValue[];
  /** 사람을 기다린 시간. 걸린 시간에서 AI가 일한 것과 나눠 적는다. */
  waited?: { from: number; to: number; reason: string }[];
  /** 멈추기 전 4초를 차례로 늘어놓은 그림 */
  film?: string;
  status: 'thinking' | 'ready' | 'approved' | 'failed' | 'dropped';
  progress?: string;
  proposal?: Proposal;
  said: string[];
  session?: string;
  error?: string;
  /** 한도에 걸렸으면 풀리는 시각. 그때 알아서 다시 한다. */
  retryAt?: number;
  readyAt?: number;
  task?: string;
  droppedAt?: number;
  /** 안 하기로 했을 때의 게임 */
  head?: string;
  /** 직접 맞춘 값으로 문서를 고치는 중이면 다 되는 대로 승인한다. */
  auto?: boolean;
  usage: (Usage & { at: number })[];
}

const SCHEMA = object({
  kind: { type: 'string', enum: ['fix', 'feature', 'question'] }, understood: textType, cause: { type: 'string', enum: ['모호한 명세', '구현 실수', '테스트가 못 잡음', '처음에 생각하지 못함', '실제 환경 문제'] },
  why: textType, guess: { type: 'boolean' }, changes: listOf(object({ what: textType, before: textType, after: textType })), feature: textType, featureName: textType, category: textType,
  task: object(TASK_FIELDS), spec: textType, others: listOf(textType), question: textType, options: listOf(object({ label: textType, result: textType })), recommended: { type: 'integer' }, verdict: textType, points: listOf(textType), check: textType,
  knobs: listOf(object({ name: textType, unit: textType, file: textType, code: textType, now: { type: 'number' }, next: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' }, step: { type: 'number' } })),
});

const folder = (game: Game): string => join(game.root, '.workflow/feedback');
const fileOf = (game: Game, id: string): string => join(folder(game), `${id}.json`);
const save = (game: Game, item: Feedback): void => writeJson(fileOf(game, item.id), item);

export function feedbacks(game: Game): Feedback[] {
  if (!existsSync(folder(game))) return [];
  return readdirSync(folder(game)).filter((name) => name.endsWith('.json') && !name.endsWith('-tape.json')).map((name) => readJson<Feedback>(join(folder(game), name))).filter((item) => item !== undefined).sort((a, b) => b.at - a.at);
}
export function feedback(game: Game, id: string): Feedback {
  const item = /^\w+$/.test(id) ? readJson<Feedback>(fileOf(game, id)) : undefined;
  if (!item) throw new Problem('수정 요청 없음. 삭제됐거나 주소가 다름');
  return item;
}

const jobs = new Map<string, () => void>();
const key = (game: Game, id: string): string => `${game.id}/${id}`;

function prompt(game: Game, item: Feedback): string {
  const { context } = item;
  const met = item.from === 'meet';
  return `혼자 게임을 만드는 사람이 ${met ? '회의에서 고치기로 정한 것이 있다' : '자기 게임을 플레이하다가 한마디 했다'}. 원인을 코드에서 찾아 수정 작업 하나로 만든다. 코드는 읽기만 하고 고치지 않는다. 고치는 것은 다른 AI가 이 작업 문서만 보고 한다.

# ${met ? '고치기로 정한 것' : '플레이하다가 한 말'}
${item.text}${item.background ? `\n\n# 정하기까지 나눈 말\n${item.background}` : ''}
${item.image ? `\n찍은 화면: \`${item.image}\` 를 먼저 연다.${context?.marks?.length ? ' 색으로 표시한 곳이 말하는 곳이다.' : ''}${item.ago ? ` 게임을 멈추기 ${item.ago.toFixed(1)}초 전의 순간을 골라 찍었다.` : ''}` : ''}
${item.film ? `그 순간 앞뒤 몇 초의 흐름: \`${item.film}\` 에 차례로 있다. 움직임, 타이밍, 잠깐 나타난 것에 대한 말이면 꼭 연다. 값이나 글자에 대한 말이면 열지 않아도 된다.` : ''}
${context ? marksText(context) : ''}
${context?.errors.length ? `그때까지 난 오류:\n${context.errors.map((line) => `- ${line}`).join('\n')}` : ''}
${item.diff ? `\n그 작업이 바꾼 내용: \`${item.diff}\` 를 먼저 읽는다. ${item.way === 'out' ? '그 뒤에 다른 작업이 같은 곳을 또 고쳤을 수 있다. 이 작업이 만든 결과만 없애고 나중에 한 것은 모두 그대로 살린다.' : '한 번 넣었다가 되돌린 것이다. 지금 코드에 맞게 같은 결과를 다시 만든다.'} 종류는 반드시 fix로 하고 되묻지 않는다. \`knobs\`는 비운다.\n` : ''}${item.exact ? `\n${item.exact}\n` : ''}
${gameBrief(game)}

# 하는 일
1. 어느 기능의 이야기인지 고르고, 그 명세와 코드를 읽어 원인을 찾는다. 관련 있는 곳만 읽는다. 넓게 훑지 않는다.
2. "답답하다" 같은 느낌은 되묻지 말고 지금 값과 바꿀 값을 정한다. 근거가 없으면 \`guess\`를 true로 한다.
3. 원인을 하나 고른다.
${CAUSE_RULES()}
4. 등급은 애매하면 낮은 쪽으로 한다. 가벼움은 화면이나 플레이로 바로 확인되는 것, 보통은 테스트나 리뷰가 있어야 확인되는 것, 무거움은 저장 데이터처럼 되돌리기 어려운 것이나 위의 무거움 경로다. 규칙이 잘못된 버그면 다시 생기지 않게 \`[테스트]\` 조건을 넣고 보통으로 한다. 값이나 그림만 바꾸면 가벼움이다.
5. 화면에서 달라지는 것이면 \`[화면]\` 조건을 하나 넣는다. 고치기 전과 뒤를 같은 조작으로 찍어 보여 줄 때도 이 조건을 쓴다.

${TASK_RULES()}

${SPEC_RULES()}

# 응답
코드를 모르는 사람도 바로 알 수 있는 쉬운 말로 쓴다. 화면에 그대로 나오므로 짧은 메모체로 쓴다. "~해요", "~예요", "~할까요?", "~하세요"로 끝내지 않고 명사나 "~함", "~됨"으로 끝낸다. 말을 걸지 않는다. 예: "있는 적을 다시 씀. 새 그림 없음", "의뢰 보상 기름 양". \`task\` 말고는 파일 이름과 함수 이름을 쓰지 않는다.
- \`kind\`: 고칠 것이면 fix. 지금 게임에 없는 큰 것을 새로 만들어 달라는 말이면 feature. 무엇을 말하는지 도저히 알 수 없을 때만 question이고, 이때 \`question\`에 물을 것을 적는다. fix와 feature는 \`question\`을 비운다.${met ? ' 회의에서 이미 정한 것이므로 feature는 고르지 않는다. 답에 따라 게임이 달라지는데 정한 말과 명세로 고를 수 없으면 question으로 묻는다.' : ''}
- \`options\`: question일 때 고를 수 있는 답 2~4개. \`label\`은 짧게, \`result\`는 고르면 게임이 어떻게 되는지 한 문장. \`recommended\`는 추천하는 것의 순서(0부터). question이 아니면 빈 목록과 0
- \`verdict\`: 첫 문장에 고칠 만한지 결론만 20자 안으로, 다음 문장에 지금 규칙과 부딪치는지를 짧게 쓴다. 예: "고칠 만함. 규칙과 부딪치는 것 없음". \`points\`: 평가하며 살핀 것 3개까지. 부딪치는 명세의 규칙, 위험, 다른 기능에 미치는 영향
- \`understood\`: 무엇이 문제인지 한 문장
- \`check\`: 다 고친 뒤 플레이하며 확인할 것 하나. 한 줄, 25자 안팎. 무엇을 볼지만 적는다. 묻는 말이나 "~는지"로 끝내지 않는다. 예: "빛을 주운 자리에 노란 +1 표시"
- \`why\`: 왜 그런지 두 문장까지
- \`changes\`: 플레이어가 느끼는 것이 무엇에서 무엇으로 바뀌는지. 숫자가 있으면 숫자로, 색이면 진한 빨간색 (#8B0000)처럼 색 값을 함께. 3개까지. 한눈에 견주는 값이라 \`what\`은 12자, \`before\`와 \`after\`는 저마다 10자 안팎으로 짧게(예: 26칸, 46칸). 바뀌지 않는 것과 설명은 여기 적지 않고 \`why\`에 적는다
- \`feature\`: 위 목록의 기능 번호. 맞는 것이 없으면 비우고 \`featureName\`과 \`category\`를 적는다. 있으면 둘은 비운다
- \`task.title\`: 결과를 말하는 짧은 제목. 예: 대시 뒤에 바로 움직일 수 있게 하기
- \`task.scope\`: 구현하는 AI가 볼 범위. 원인이 있는 파일과 줄, 바꿀 값, 하지 않을 일을 적는다
- \`task.plan\`: 무거움일 때만. \`task.testChanges\`: 기대값이 바뀌는 기존 테스트가 있을 때만
- \`spec\`: 명세에 적힌 규칙이나 숫자가 바뀌거나, 명세가 없는 새 기능이면 그 명세 문서 전체를 고친 내용. 기능 여러 개의 명세가 바뀌면 \`# F01 이름\`으로 시작하는 문서를 차례로 이어 적는다. 바뀌지 않으면 빈 글자
- \`others\`: 말하지 않은 다른 문제를 봤으면 한 줄씩. 고치지는 않는다. 없으면 빈 목록
- \`knobs\`: 바꿀 것이 코드의 숫자 하나로 정해지고, 그 숫자를 움직이면 플레이 느낌이 바로 달라질 때만. 사람이 게임을 하면서 막대로 직접 맞춰 본다. 3개까지, 없으면 빈 목록${engineOf(game).knob ? `. ${engineOf(game).knob!.guide}` : ''}
  - \`name\`은 쉬운 말로 짧게, \`unit\`은 초나 칸처럼 숫자 뒤에 괄호 없이 붙일 짧은 말(없으면 빈 글자). \`file\`은 그 숫자가 있는 파일
  - \`code\`는 파일에서 그대로 옮긴, 파일 전체에 딱 한 번만 나오는 짧은 조각이고 그 안에 \`now\`가 한 번만 있다. 예: \`speed: 260\`
  - \`now\`는 코드에 적힌 지금 숫자, \`next\`는 네가 권하는 숫자. \`min\`과 \`max\`는 확실히 작다, 확실히 크다고 느낄 만큼 넓게, \`step\`은 달라진 것을 느낄 만한 작은 단위`;
}

/** 새로 정한 번호와 파일 이름으로 문서를 만든다. */
export function documents(game: Game, item: Feedback): { id: string; files: Record<string, string> } {
  const { docs } = configOf(game);
  const { feature, featureName, category, task, cause, understood, changes } = item.proposal!;
  let { spec } = item.proposal!;
  const all = features(game);
  const known = all.find(({ id }) => id === feature);
  const id = known?.id ?? nextFeature(game);
  // 새 기능인데 명세를 쓰지 않았으면, 이번에 정한 것만이라도 적어 이름 없는 기능이 생기지 않게 한다.
  if (!known && !spec.trim()) spec = `# ${id} ${featureName || task.title}\n\n${understood}\n\n## 규칙\n\n${changes.map(({ what, after }, index) => `- R${index + 1} ${what}: ${after}`).join('\n')}`;
  const place = known ? known.category : cleanCategory(category);
  const at = place ? `${place}/` : '';
  const files: Record<string, string> = {};
  const specFile = known?.spec ?? (spec.trim() ? `${docs.specs}/${at}${fileName(id, known?.name ?? (featureName || task.title))}` : undefined);
  // 작업 하나가 여러 기능의 명세를 고칠 수 있다. 저마다 제 파일에 적는다.
  const specs = new Set(specFile ? [specFile] : []);
  for (const [owner, text] of splitSpecs(spec, id, all.map((one) => one.id))) {
    const file = owner === id ? specFile : all.find((one) => one.id === owner)?.spec;
    if (file) { files[file] = `${text}\n`; specs.add(file); }
  }
  const number = nextTask(game, id);
  files[`${docs.tasks}/${at}${fileName(number, task.title)}`] = taskText({ ...task, id: number, depends: [], cause }, [...specs], item.fixed?.every(({ file }) => task.files.includes(file)) ? item.fixed : []);
  return { id: number, files: edited(files, item.edits, docs.tasks) };
}

async function think(game: Game, id: string, message: string): Promise<void> {
  const first = feedback(game, id);
  const again = first.session !== undefined;
  save(game, { ...first, status: 'thinking', progress: '요청 확인 중', error: undefined, retryAt: undefined });
  const { model, effort } = settings().fix;
  let session = first.session;
  let text = message;
  let reply: Reply<Proposal>;
  const usage = [...first.usage];
  let problem = '';
  for (let tries = 0; ; tries += 1) {
    const work = ask<Proposal>({
      model, effort, cwd: game.root, prompt: text, schema: SCHEMA, access: 'read', ...(session ? { resume: session } : {}),
      onProgress: (progress) => { const now = readJson<Feedback>(fileOf(game, id)); if (now?.status === 'thinking') save(game, { ...now, progress }); },
    });
    jobs.set(key(game, id), work.stop);
    reply = await work.done;
    jobs.delete(key(game, id));
    usage.push({ ...reply.usage, at: Date.now() });
    if (reply.result !== 'ok') break;
    session = reply.usage.session ?? session;
    const proposal = reply.data;
    if (proposal.kind !== 'fix') break;
    problem = checkDraft(game, documents(game, { ...first, proposal, edits: undefined }).files).problem;
    if (!problem || tries >= 1) break;
    text = `만든 작업 문서가 키트의 검사에서 떨어졌다. 아래를 고쳐 전체를 다시 답한다.\n${problem}`;
  }
  const now = feedback(game, id);
  if (now.status === 'dropped') return;
  const base = { ...now, progress: undefined, usage, ...(session ? { session } : {}) };
  if (reply.result === 'ok' && !problem) {
    const { understood, why, question, options = [], recommended = 0, kind } = reply.data;
    const talked: Said[] = [...now.talked ?? [], { who: 'ai', at: Date.now(), text: [understood, why].filter(Boolean).join(' '), drafted: kind === 'fix', questions: kind === 'question' ? [{ question, why: '', options, recommended }] : [] }];
    save(game, { ...base, talked, edits: undefined, status: 'ready', proposal: { ...reply.data, knobs: usable(game, (reply.data.knobs ?? []).filter((item) => engineOf(game).knob?.fits(game.root, item) ?? true), engineOf(game).code) }, readyAt: Date.now(), auto: undefined });
    if (now.auto) await approveFeedback(game, [id]);
  }
  else {
    const failure = reply.result === 'ok' ? { error: `작업 문서 생성 실패.  ${problem}` } : explain(reply);
    save(game, { ...base, status: again && now.proposal ? 'ready' : 'failed', ...failure });
  }
}

/** 오류를 할 일이 보이게 바꾼다. */
export function explain(reply: Exclude<Reply<unknown>, { result: 'ok' }>): { error: string; retryAt?: number } {
  if (reply.result === 'limit') return { error: '사용 한도 도달. 해제되면 자동 재시도', retryAt: (reply.resetsAt ?? Date.now() + 15 * 60_000) + 20_000 };
  if (reply.result === 'auth') return { error: 'Claude Code 로그인 안 됨.  터미널에서 claude 실행 후 로그인하고 재시도' };
  if (reply.result === 'stopped') return { error: '중단됨' };
  return { error: `Claude 오류.  ${reply.message.slice(0, 200)}` };
}

const run = (game: Game, id: string, message: string): void => {
  think(game, id, message).catch((error: Error) => {
    const now = readJson<Feedback>(fileOf(game, id));
    if (now) save(game, { ...now, status: 'failed', progress: undefined, error: error.message });
  });
};

export function addFeedback(game: Game, text: string, image: Buffer | undefined, context: Feedback['context'], more: { ago?: number; film?: Buffer; tape?: unknown; exact?: string; fixed?: FixedValue[]; from?: 'meet'; background?: string } = {}): Feedback {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  const id = `n${Date.now().toString(36)}`;
  if (image) writeText(join(folder(game), `${id}.png`), image);
  if (more.film) writeText(join(folder(game), `${id}-film.jpg`), more.film);
  if (more.tape) writeText(join(folder(game), `${id}-tape.json`), JSON.stringify(more.tape));
  const item: Feedback = {
    id, at: Date.now(), text: text.trim(), ...(more.from ? { from: more.from } : {}), ...(more.background ? { background: more.background } : {}), talked: [{ who: 'me', at: Date.now(), text: text.trim() }], ...(image ? { image: `.workflow/feedback/${id}.png` } : {}), ...(context ? { context } : {}), ...(more.ago ? { ago: more.ago } : {}), ...(more.film ? { film: `.workflow/feedback/${id}-film.jpg` } : {}), ...(more.tape ? { tape: `.workflow/feedback/${id}-tape.json` } : {}), status: 'thinking', progress: '요청 확인 중', said: [], usage: [], ...(more.exact ? { auto: true, exact: more.exact } : {}), ...(more.fixed ? { fixed: more.fixed } : {}),
  };
  save(game, item);
  run(game, id, prompt(game, item));
  return item;
}

interface Exact { name: string; unit: string; file: string; code: string; now: number; value: number }
/** 그 숫자를 마지막으로 다룬 기능. 알 수 없으면 undefined */
function ownerOf(game: Game, files: string[]): string | undefined {
  const known = features(game);
  const { docs } = configOf(game);
  for (const { id } of known.toReversed()) {
    const texts = mdFiles(game.root, docs.tasks).filter((file) => file.includes(`/${id}-`)).map((file) => readText(join(game.root, file)) ?? '');
    if (texts.some((text) => files.every((file) => /^files:(.*)$/m.exec(text)?.[1].includes(file)))) return id;
  }
  return known.length === 1 ? known[0].id : undefined;
}
/** 값까지 사람이 정했으면 AI에게 물을 것이 없다. 물어야 하면 undefined */
function exactProposal(game: Game, moved: Exact[]): Proposal | undefined {
  const { editable, protected: locked, tests, heavy } = configOf(game).paths;
  const files = [...new Set(moved.map(({ file }) => file.replaceAll('\\', '/')))];
  if (files.some((file) => !matchesAny(file, editable) || matchesAny(file, [...locked, ...tests, ...heavy]))) return undefined;
  const known = features(game);
  const specs = new Map(known.flatMap(({ spec }) => (spec ? [[spec, readText(join(game.root, spec)) ?? ''] as const] : [])));
  const written = respec(specs, moved);
  if (!written) return undefined; // 명세의 숫자도 고쳐야 하는데 어느 것인지 확실하지 않다.
  const words = moved.flatMap(({ name }) => name.split(/\s+/)).filter((word) => word.length > 1);
  const feature = known.find(({ spec }) => spec && written.has(spec))?.id ?? ownerOf(game, files) ?? known.find(({ spec }) => spec && words.some((word) => specs.get(spec)!.includes(word)))?.id;
  if (!feature) return undefined;
  const first = moved[0];
  const title = moved.length === 1 ? `${first.name} ${first.now} → ${first.value}${first.unit}` : `${first.name} 등 숫자 ${moved.length}개를 맞춘 값으로`;
  return {
    kind: 'fix', understood: '플레이하며 직접 조정한 값. ', cause: '처음에 생각하지 못함', why: '직접 고른 값이라 원인 분석 없이 적용', guess: false,
    changes: moved.map(({ name, unit, now, value }) => ({ what: name, before: `${now}${unit}`, after: `${value}${unit}` })), feature, featureName: '', category: '', spec: [...written.values()].join('\n'), others: [], question: '', check: '', knobs: [],
    task: {
      title, grade: '가벼움', gradeReason: '사람이 게임을 하면서 값을 직접 정했다', files, plan: '', testChanges: [],
      scope: [...moved.map(({ name, file, code, now, value }) => `${file}의 \`${code}\`에서 ${name} 값을 ${now}에서 ${value}로 바꾼다`), '사람이 맞춘 값이므로 다른 값으로 바꾸지 않고, 다른 숫자와 동작은 그대로 둔다'],
      conditions: [{ mark: '코드', text: `${moved.map(({ name, value }) => `${name} 값이 ${value}`).join(', ')}이고 다른 값은 그대로다` }],
    },
  };
}
/** 숫자 판에서 맞춘 값을 넣는다. */
export async function addExact(game: Game, moved: Exact[], text: string, exact: string): Promise<void> {
  const swaps = moved.map(({ file, code, now, value }) => ({ file: file.replaceAll('\\', '/'), from: code, to: changed(code, now, value) ?? '' }));
  const fixed = swaps.every(({ from, to }) => to !== '' && !/[`\n→]/.test(from)) ? swaps : undefined;
  const proposal = fixed && exactProposal(game, moved);
  if (!proposal) return void addFeedback(game, text, undefined, undefined, { exact, fixed });
  const id = `n${Date.now().toString(36)}`;
  save(game, { id, at: Date.now(), text, status: 'ready', said: [], usage: [], exact, fixed, proposal, readyAt: Date.now() });
  await approveFeedback(game, [id]);
}

export function retryFeedback(game: Game, id: string): void {
  const old = feedback(game, id);
  // 안 하기로 한 뒤 게임이 그대로면 찾아 둔 방법을 다시 보여 준다.
  if (old.status === 'dropped' && old.proposal?.kind === 'fix' && old.head === headStamp(game)) return save(game, { ...old, status: 'ready', task: undefined, auto: undefined, readyAt: Date.now() });
  // 바뀌었으면 지금 게임을 보고 처음부터 생각한다.
  const item: Feedback = { ...old, session: undefined, ...(old.status === 'dropped' ? { status: 'thinking', progress: '현재 게임에서 다시 확인 중', proposal: undefined, task: undefined, auto: undefined } : {}) };
  save(game, item);
  run(game, id, prompt(game, { ...item, text: [item.text, ...item.said].join('\n') }));
}

/** 제안을 보고 더 한 말을 반영한다. */
export function sayFeedback(game: Game, id: string, text: string): void {
  if (!text.trim()) throw new Problem('내용이 비어 있음');
  const item = feedback(game, id);
  save(game, { ...item, said: [...item.said, text.trim()], talked: [...item.talked ?? [], { who: 'me', at: Date.now(), text: text.trim() }] });
  if (!item.session) return retryFeedback(game, id);
  run(game, id, `${editsText(item.edits)}제안을 보고 이렇게 말했다. 반영해서 전체를 다시 답한다. 코드를 다시 읽어야 할 때만 읽는다.\n\n${text.trim()}`);
}

/** 단순히 되돌릴 수 없는 작업을 빼거나, 되돌린 작업을 다시 넣는다. 원인을 묻지 않아도 되므로 준비되는 대로 승인한다. */
export function handleTask(game: Game, task: string, title: string, way: 'out' | 'in', reason: string): Feedback | undefined {
  // AI가 뺀 것이면 그 작업만 되돌려도 다시 들어온다. 그편이 빠르고 원래 것과 똑같다.
  if (way === 'in') {
    const removed = helpers(game).findLast(([, helper]) => helper.target === task && helper.way === 'out')?.[0];
    if (removed) try { revertTask(game.root, configOf(game), removed, reason); return undefined; } catch { /* 겹치면 아래에서 AI가 넣는다. */ }
  }
  const commit = mergeCommit(game.root, configOf(game).mainBranch, task);
  if (!commit) throw new Problem('아직 합치지 않은 작업');
  const id = `n${Date.now().toString(36)}`;
  const { stdout } = spawnSync('git', ['-c', 'core.quotepath=false', 'show', '--format=%B', commit], { cwd: game.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  writeText(join(folder(game), `${id}.diff`), stdout);
  const item: Feedback = {
    id, at: Date.now(), text: `「${title}」${way === 'out' ? '에서 바꾼 것만 빼 줘' : '를 다시 넣어 줘'}${reason.trim() ? `. ${reason.trim()}` : ''}`, status: 'thinking', progress: '변경 내용 읽는 중', said: [], usage: [], auto: true,
    diff: `.workflow/feedback/${id}.diff`, way, target: task,
  };
  save(game, item);
  run(game, id, prompt(game, item));
  return item;
}

/** 게임을 새로 켜면 권하는 값이 들어가 있고, 막대로 움직일 수 있게 한다. */
export function tuneFeedback(game: Game, id: string): void {
  const knobs = usable(game, feedback(game, id).proposal?.knobs ?? [], engineOf(game).code);
  if (knobs.length === 0) throw new Problem('코드가 바뀌어 직접 조정할 수 없음');
  startTuning(game, id, knobs);
}

/** 고친 게임에서 찍었던 장면으로 돌아갈 준비. 숫자만 바꾼 수정이면 그 장면까지는 옛 값으로 가야 같은 자리에 온다. */
export function goBack(game: Game, id: string, plain: boolean): { after?: number[] } {
  const { tape, proposal } = feedback(game, id);
  if (!tape) throw new Problem('이 요청의 플레이 기록 없음');
  stopTuning(game);
  const old = proposal?.knobs ?? [];
  const knobs = plain ? [] : settled(game, old, engineOf(game).code);
  if (knobs.length === 0) return {};
  startTuning(game, id, knobs, { from: knobs.map(({ name }) => old.find((knob) => knob.name === name)!.now), once: true });
  return { after: knobs.map(({ now }) => now) };
}

/** 맞춘 값이 권한 값과 같으면 바로 승인하고, 다르면 그 값으로 문서를 고친 뒤 승인한다. */
export async function settleFeedback(game: Game, id: string, wanted: number[]): Promise<void> {
  const item = feedback(game, id);
  const knobs = item.proposal?.knobs ?? [];
  if (item.status !== 'ready' || knobs.length === 0) throw new Problem('수정 내용 미정');
  const values = clamp(knobs, wanted);
  // 만들어질 때까지는 맞춘 값으로 계속 놀 수 있게 그대로 둔다. 합쳐지면 코드가 바뀌어 저절로 풀린다.
  setTuning(game, values);
  if (values.every((value, index) => value === knobs[index].next)) return void (await approveFeedback(game, [id]));
  const lines = knobs.map(({ name, unit, now }, index) => `${name} ${now} → ${values[index]}${unit}`);
  save(game, { ...item, auto: true, waited: [...item.waited ?? [], ...(item.readyAt ? [{ from: item.readyAt, to: Date.now(), reason: '값 맞추기' }] : [])], readyAt: undefined, said: [...item.said, `직접 맞춘 값: ${lines.join(', ')}`] });
  const message = `사람이 게임을 하면서 값을 직접 맞췄다. 이 값이 답이다. 다른 값으로 바꾸지 말고, 작업의 범위와 완료 조건, 명세, changes, knobs의 next를 모두 이 값에 맞춰 전체를 다시 답한다. guess는 false다. 코드는 다시 읽지 않아도 된다.\n\n${knobs.map(({ name, file, code, now }, index) => `- ${name}: ${file} 의 \`${code}\` 에서 ${now} → ${values[index]}`).join('\n')}`;
  if (item.session) run(game, id, message);
  else retryFeedback(game, id);
}

/** 회의에서 넘긴 수정이나 플레이하다 한 말로 고친 것이 합쳐지면 해 볼 것 */
export const fixesToTry = (game: Game, tasks: { id: string; status: string }[]): { id: string; name: string; tasks: string[]; items: { text: string; state: 'good' | 'said' | null }[] }[] => feedbacks(game)
  .filter(({ status, task, tried, proposal }) => status === 'approved' && tried === null && proposal?.check && tasks.some(({ id, status: now }) => id === task && now === 'done'))
  .map(({ id, task, proposal }) => ({ id, name: proposal!.task.title, tasks: [task!], items: [{ text: proposal!.check!, state: null }] }));
export const fixTried = (game: Game, id: string, state: 'good' | 'said'): void => save(game, { ...feedback(game, id), tried: state });

export function dropFeedback(game: Game, id: string): void {
  jobs.get(key(game, id))?.();
  save(game, { ...feedback(game, id), status: 'dropped', droppedAt: Date.now(), head: headStamp(game), progress: undefined });
}

/** 대화에 든 시간과 토큰을 키트의 기록에 남긴다. */
export function recordTalk(game: Game, target: { feature: string; task?: string }, step: Step, usage: (Usage & { at: number })[], waits: { from: number; to: number; reason: string }[] = []): void {
  const run = `talk-${new Date().toISOString()}`;
  const at = (time: number): ReturnType<typeof eventWriter> => eventWriter(game.root, run, () => new Date(time));
  const states = [...usage.map((item) => ({ time: item.at - item.durationMs, state: 'running' as const, reason: '' })), ...waits.map(({ from, reason }) => ({ time: from, state: 'human' as const, reason }))].sort((a, b) => a.time - b.time);
  for (const { time, state, reason } of states) at(time)({ type: 'state', ...target, state, ...(state === 'running' ? { step } : {}), ...(reason ? { reason } : {}) });
  for (const [index, item] of usage.entries()) {
    at(item.at)({
      type: 'ai', ...target, step, role: 'talk', attempt: index + 1, provider: 'claude', model: item.model, ...(item.effort ? { effort: item.effort } : {}), ...(item.session ? { session: item.session } : {}),
      durationMs: item.durationMs, result: item.tokens ? 'ok' : 'error', ...(item.tokens ? { tokens: item.tokens } : {}),
    });
  }
  if (!target.task) at(Math.max(Date.now(), ...waits.map(({ to }) => to)))({ type: 'state', ...target, state: 'done' });
}

/** 승인하면 문서를 메인에 커밋하고 루프를 켠다. 커밋된 문서는 키트에서 승인된 것으로 본다. */
export async function approveFeedback(game: Game, ids: string[]): Promise<string[]> {
  const made: string[] = [];
  for (const id of ids) {
    const item = feedback(game, id);
    if (item.status !== 'ready' || item.proposal?.kind !== 'fix') throw new Problem('수정 내용 미정');
    const { id: task, files } = documents(game, item);
    const { problem } = checkDraft(game, files);
    if (problem) throw new Problem(`작업 문서 오류.  ${problem}`);
    const paper = paperOf(game, files);
    const before = Object.fromEntries(Object.keys(files).map((file) => [file, readText(join(game.root, file))]));
    for (const [file, text] of Object.entries(files)) writeText(join(game.root, file), text);
    try {
      commitFiles(game.root, Object.keys(files), `${task} 고치기로 함: ${item.proposal.task.title}\n\n한 말: ${[item.text, ...item.said].join(' / ').replace(/\s+/g, ' ')}\n원인: ${item.proposal.cause}. ${item.proposal.why.replace(/\s+/g, ' ')}`);
    } catch (error) {
      for (const [file, text] of Object.entries(before)) if (text === undefined) rmSync(join(game.root, file), { force: true }); else writeText(join(game.root, file), text);
      throw error;
    }
    recordTalk(game, { feature: task.split('-')[0], task }, 'split', item.usage, [...item.waited ?? [], ...(item.readyAt && Date.now() - item.readyAt > 1000 ? [{ from: item.readyAt, to: Date.now(), reason: '고칠 내용 승인' }] : [])]);
    eventWriter(game.root, `talk-${new Date().toISOString()}`)({ type: 'state', feature: task.split('-')[0], task, state: 'ready', reason: '사람이 승인함' });
    save(game, { ...item, status: 'approved', task, paper, edits: undefined, ...(item.proposal.check && !item.way ? { tried: null } : {}) });
    made.push(task);
  }
  await ensureLoop(game, () => hasReadyWork(game));
  return made;
}

/** 꺼졌다 켜졌을 때 하던 것을 다시 하고, 한도가 풀린 것을 이어서 한다. */
export function resumeFeedback(game: Game, starting: boolean): void {
  for (const item of feedbacks(game)) {
    if (jobs.has(key(game, item.id))) continue;
    if ((starting && item.status === 'thinking') || (item.status === 'failed' && item.retryAt && Date.now() > item.retryAt)) retryFeedback(game, item.id);
  }
}
