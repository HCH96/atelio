// 게임 전체 규칙과 검증 절차. 규칙은 AGENTS.md, 검사와 기준은 workflow.config.json에 있다. 고치면 바로 커밋한다. 작업은 커밋된 것만 보기 때문이다.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONFIG_FILE, CRITERIA, parseConfig, type Command, type Config, type Criteria, type Stop } from '../../kit/loop/config.ts';
import type { Guard } from '../../engines/common.ts';
import type { Step } from '../../kit/loop/events.ts';
import { execShell, outputText, tail } from '../../kit/loop/exec.ts';
import { listOf, object, textType } from './docs.ts';
import { commitFiles, git, KIT, Problem, readJson, readText, writeJson, writeText } from './files.ts';
import { configOf, engineOf, type Game } from './games.ts';
import { runningLoop } from '../../kit/loop/store.ts';
import { eventsOf, headStamp, remember, STAGE_NAMES, taskViews } from './view.ts';

export const AGENTS = 'AGENTS.md';
type CriteriaStep = (typeof CRITERIA)[number];

/** 바꿀 것 하나. AI의 제안과 화면에서 직접 고친 것이 같은 길로 들어온다. */
export interface Change {
  kind: 'rule' | 'check' | 'criteria';
  action: 'add' | 'edit' | 'drop';
  /** 고치거나 뺄 것의 지금 글이나 검사 이름. 더할 때는 빈 글자 */
  target: string;
  /** 규칙과 기준은 새 글, 검사는 새 이름 */
  text: string;
  /** 규칙을 넣을 절 */
  section: string;
  /** 기준을 볼 단계 */
  step: string;
  /** 아래는 검사만 */
  about: string;
  run: string;
  stops: Stop[];
  file: string;
  code: string;
}
export const CHANGE_SCHEMA = object({
  kind: { type: 'string', enum: ['rule', 'check', 'criteria'] }, action: { type: 'string', enum: ['add', 'edit', 'drop'] }, target: textType, text: textType, section: textType,
  step: { type: 'string', enum: ['', ...CRITERIA] }, about: textType, run: textType, stops: listOf(object({ text: textType, rule: textType })), file: textType, code: textType,
});

const word = (value: unknown): string => (typeof value === 'string' ? value : '');
const line = (value: unknown): string => word(value).replace(/\s+/g, ' ').trim();
const same = (a: string, b: string): boolean => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

/** 빠진 칸을 채우고 모양을 맞춘다. */
export function readChange(value: unknown): Change {
  const one = (value ?? {}) as Record<string, unknown>;
  if (!['rule', 'check', 'criteria'].includes(word(one.kind)) || !['add', 'edit', 'drop'].includes(word(one.action))) throw new Problem('알 수 없는 변경');
  return {
    kind: one.kind as Change['kind'], action: one.action as Change['action'], target: line(one.target), text: line(one.text).replace(/^[-*] /, ''), section: line(one.section).replace(/^#+ /, ''), step: word(one.step), about: line(one.about), run: line(one.run),
    stops: (Array.isArray(one.stops) ? one.stops as Stop[] : []).map(({ text, rule }) => ({ text: line(text), ...(line(rule) ? { rule: line(rule) } : {}) })).filter(({ text }) => text),
    file: word(one.file).trim().replaceAll('\\', '/').replace(/^\.\//, ''), code: word(one.code).replaceAll('\r\n', '\n'),
  };
}

// ---- 읽기 ----

interface RawConfig { commands: { checks: (Omit<Command, 'timeoutMinutes'> & { timeoutMinutes?: number })[] }; criteria?: Criteria }
const configText = ({ root }: Game): string => readFileSync(join(root, CONFIG_FILE), 'utf8');
const rawConfig = (text: string): RawConfig => JSON.parse(text.replace(/^\uFEFF/, '')) as RawConfig;

/** 검사 명령이 부르는 이 게임의 검사 파일 */
const CHECK_FILE = /^checks\/[\w./-]+\.(?:mjs|cjs|js|ts)$/;
export const fileIn = (run: string): string | undefined => run.replaceAll('"', ' ').split(/\s+/).map((part) => part.replace(/^\.\//, '')).find((part) => CHECK_FILE.test(part) && !part.includes('..'));

/** 설명을 적지 않은 검사. 우리 양식의 검사면 코드를 보고 무엇을 막는지 안다. */
const KNOWN: { sign: RegExp; stop: Stop }[] = [
  { sign: /new vm\.Script/, stop: { text: '문법 오류' } },
  { sign: /index\.html에서 불러오지 않음/, stop: { text: '`index.html`에 없는 스크립트' } },
  { sign: /\(src\|href\)=/, stop: { text: '외부 파일 로드', rule: '외부 파일' } },
  { sign: /src\/logic[\s\S]*document\|window/, stop: { text: '로직 코드의 화면, 저장소 직접 접근' } },
];
export function describe(run: string, code = ''): { about: string; stops: Stop[] } {
  if (code) return { about: '코드 모양', stops: KNOWN.filter(({ sign }) => sign.test(code)).map(({ stop }) => stop) };
  if (/\btest\b/.test(run)) return { about: '게임 동작', stops: [{ text: '기존 기능의 동작 오류' }] };
  if (/\bbuild\b/.test(run)) return { about: '빌드', stops: [{ text: '빌드 실패' }] };
  return { about: '', stops: [] };
}

/** 코드만 읽는 검사인지, 게임을 돌려 보는 검사인지 */
const typeOf = (run: string): 'static' | 'test' | 'build' => (fileIn(run) ? 'static' : /\btest\b/.test(run) ? 'test' : /\bbuild\b/.test(run) ? 'build' : 'static');

export interface Tried { at: number; running?: boolean; ok?: boolean; text?: string; took?: number }
const triedFile = ({ root }: Game): string => join(root, '.workflow/checks.json');
const trying = new Set<string>();
const triedOf = (game: Game): Record<string, Tried> => Object.fromEntries(Object.entries(readJson<Record<string, Tried>>(triedFile(game)) ?? {})
  .filter(([name, { running }]) => !running || trying.has(`${game.id}/${name}`))); // 실행하다가 앱이 꺼진 것은 버린다.
const saveTried = (game: Game, name: string, value: Tried): void => writeJson(triedFile(game), { ...triedOf(game), [name]: value });

const KEYS: Step[] = ['write-tests', 'check-tests', 'implement', 'checks', 'review', 'merge'];
const ROLE_OF: Partial<Record<Step, 'writeTests' | 'checkTests' | 'implement' | 'review'>> = { 'write-tests': 'writeTests', 'check-tests': 'checkTests', implement: 'implement', review: 'review' };

const prompt = (name: string): string => readText(join(KIT, 'prompts', `${name}.md`)) ?? '';
/** 화면에 보일 글. 지시문을 안 읽은 사람도 알아듣게 쓴다. 지시문과 개수와 순서가 같아야 한다. 빈 칸은 경로처럼 지시문의 값을 그대로 보인다. */
export const BRIEF: Record<'write-tests' | 'check-tests' | 'implement' | 'review', string[]> = {
  'write-tests': [
    '',
    '위 경로 밖을 고치면 되돌리고 실패로 처리',
    '코드 내부가 아니라, 조작한 뒤 나온 결과를 확인',
    '게임을 조작하는 방법은 기존 코드의 방식을 따름',
    '기존 테스트는 작업 문서나 답변에 적힌 것만 수정',
    '완료 조건마다 테스트 작성. 기존 테스트로 확인되는 조건은 제외',
    '새 기능의 테스트는 구현 전에 실패, 원래 되던 기능의 테스트는 통과',
    '기대값은 지금 코드의 결과가 아니라 완료 조건과 명세에서 가져옴',
    '아직 없는 코드 때문에 다른 테스트까지 실패하지 않게 분리',
    '기존 테스트와 같은 방식과 도구 사용',
    '패키지 설치, Git 명령, 인터넷 접속 금지',
  ],
  'check-tests': [
    '완료 조건을 확인하지 않거나 기대값이 틀림',
    '결과가 아니라 코드 내부 구조를 확인함',
    '테스트가 잘못되어 기능을 만들기 전에도 통과함',
    '문법 오류나 잘못된 경로처럼 테스트 자체의 문제로 실패함',
    '원래 되던 기능의 테스트가 지금 실패함',
    '완료 조건에 없는 것까지 요구함',
    '기존 테스트로 이미 확인하는 조건을 또 테스트함',
    '허락 없이 기존 테스트의 기대값을 바꾸거나 지움',
  ],
  implement: ['', '', '허용 경로 밖 변경은 되돌림', '작업 범위만 구현', '계획과 코드가 다르면 질문', '없는 선행 작업의 임시 구현 금지', '패키지 설치, Git 변경, 인터넷 사용 금지'],
  review: ['근거 없는 완료 조건', '명세 불일치', '검사 통과용 코드', '질문 없이 임의 결정', '작업 범위 밖 변경'],
};
const brief = (step: keyof typeof BRIEF, list: string[]): { text: string; full: string }[] => list.map((full, index) => ({ text: BRIEF[step][index] || full.replace(/^고쳐도 되는 경로/, '수정 가능 경로').replace(/^고치면 안 되는 경로/, '수정 금지 경로'), full }));
const part = (text: string, title: string): string[] => (text.split(`\n# ${title}\n`)[1] ?? '').split(/\n#+ /)[0].split('\n');
/** 모든 게임에 똑같은 기준. AI에게 주는 글에서 그대로 읽어 둘이 달라지지 않는다. */
const reasons = (name: string): string[] => part(prompt(name), '실패 사유').flatMap((one) => /^\d+\. (.*)/.exec(one.replace(/\{\{\w+\}\}/g, ''))?.[1] ?? []);
const duties = (name: string, values: Record<string, string>): string[] => part(prompt(name), '지킬 것').filter((one) => one.startsWith('- ')).map((one) => one.slice(2).replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '').trim()).filter((one) => !/아래 명령/.test(one));

/** 이 검사가 언제 들어왔는지. 그 전의 기록까지 이 검사가 통과시킨 것으로 세지 않는다. */
const since = (game: Game, names: string[]): Record<string, number> => remember(`checks since ${game.root}`, `${headStamp(game)}${names.join()}`, () => Object.fromEntries(names.map((name) => {
  const first = git(game.root, 'log', '--reverse', '--format=%ct', `-S${JSON.stringify(name)}`, '--', CONFIG_FILE).trim().split('\n')[0];
  return [name, Number(first || 0) * 1000];
})));

const stampOf = (game: Game): string => {
  const text = configText(game);
  return createHash('sha1').update([readText(join(game.root, AGENTS)) ?? '', text, ...rawConfig(text).commands.checks.map(({ run }) => { const file = fileIn(run); return file ? readText(join(game.root, file)) ?? '' : ''; })].join('\0')).digest('hex');
};

/** 정적 검사에 늘 보이는 것. 제 이름의 검사가 없으면 누가 대신 막는지, 아니면 쓰지 않는지를 보인다. */
const STANDARD = [
  { name: '린터', own: /린터|lint/i, stop: /미사용 변수|안 쓰는 변수/, text: '미사용 변수, 선언하지 않은 이름' },
  { name: '화면 분리', own: /화면.{0,3}분리/, stop: /로직 코드의 화면|화면.{0,3}분리/, text: '로직 코드의 화면 직접 접근' },
] as const;
export interface Standard { name: string; text: string; by: 'compiler' | 'check' | 'none'; /** 함께 보는 검사의 이름 */ check?: string; rule?: string; files?: string[] }
export function standardOf(checks: { name: string; stops: Stop[] }[], guards: Guard[]): Standard[] {
  return STANDARD.flatMap(({ name, own, stop, text }): Standard[] => {
    if (checks.some((check) => own.test(check.name))) return [];
    const guard = guards.find((one) => one.name === name);
    if (guard) return [{ name, text: guard.text, by: 'compiler', rule: guard.rule, files: guard.files }];
    const check = checks.find(({ stops }) => stops.some((one) => stop.test(one.text)));
    return [{ name, text, ...(check ? { by: 'check', check: check.name } : { by: 'none' }) }];
  });
}

/** 등록된 자동 검사. 설명을 적지 않았으면 코드를 보고 채운다. */
export function checkList(game: Game) {
  return rawConfig(configText(game)).commands.checks.map(({ name, run, about, stops, timeoutMinutes }) => {
    const file = fileIn(run);
    const code = file ? readText(join(game.root, file)) : undefined;
    const known = describe(run, code);
    return { name, run, type: typeOf(run), about: about ?? known.about, stops: stops ?? known.stops, minutes: timeoutMinutes ?? 10, ...(code === undefined ? {} : { file, code }) };
  });
}

export function rulesView(game: Game) {
  const config = configOf(game);
  const raw = checkList(game);
  const results = eventsOf(game).filter((event) => event.type === 'result');
  const titles = new Map(taskViews(game).map(({ id, title }) => [id, title]));
  const begun = since(game, raw.map(({ name }) => name));
  const tried = triedOf(game);
  const steps = KEYS.map((step) => {
    const own = results.filter((event) => event.step === step);
    const role = ROLE_OF[step];
    return {
      step, name: STAGE_NAMES[step]!, runs: own.length, stopped: own.filter(({ ok }) => !ok).length, ...(role ? { role, model: config.roles[role].model } : {}),
      blocked: own.filter(({ ok }) => !ok).slice(-5).reverse().map(({ task = '', at, reason }) => ({ task, title: titles.get(task) ?? task, gone: !titles.has(task), at: Date.parse(at), reason: reason ?? '' })),
    };
  });
  const checks = raw.map(({ file, code, ...check }, index) => {
    const { name } = check;
    const own = results.filter((event) => event.step === 'checks' && Date.parse(event.at) >= begun[name] && !raw.slice(0, index).some((before) => before.name === event.reason));
    return { ...check, runs: own.length, stopped: own.filter(({ ok, reason }) => !ok && reason === name).length, ...(code === undefined ? {} : { file, code }), ...(tried[name] ? { tried: tried[name] } : {}) };
  });
  const paths = { TESTS: config.paths.tests.join(', '), EDITABLE: config.paths.editable.join(', '), PROTECTED: [...config.paths.protected, ...config.paths.tests].join(', ') || '없음' };
  return {
    text: readText(join(game.root, AGENTS)) ?? '', stamp: stampOf(game), running: runningLoop(game.root) !== undefined, maxAttempts: config.maxAttempts, heavy: config.paths.heavy, steps, checks,
    standard: standardOf(checks, engineOf(game).guards?.(game.root) ?? []),
    basics: { 'write-tests': brief('write-tests', duties('write-tests', paths)), 'check-tests': brief('check-tests', reasons('check-tests')), implement: brief('implement', duties('implement', paths)), review: brief('review', reasons('review')) }, hook: hookOf(game), criteria: config.criteria ?? {},
  };
}

// ---- 바꾸기 ----

/** 검사를 넣기 전에 돌려 보니 지금 게임이 이미 걸린다. 넣으면 모든 작업이 막힌다. */
export class Caught extends Problem {
  readonly check: string;
  readonly output: string;
  constructor(check: string, output: string) {
    super(`현재 게임에서 ‘${check}’ 검사 실패. 적용 안 함\n${output}`);
    this.check = check;
    this.output = output;
  }
}

/** 글머리표 하나의 자리. 다음 줄로 이어진 글도 함께 */
function bulletAt(lines: string[], target: string): [number, number] | undefined {
  const all = lines.flatMap((text, from): [number, number, string][] => {
    if (!/^[-*] /.test(text)) return [];
    let to = from + 1;
    while (to < lines.length && /^\s+\S/.test(lines[to])) to += 1;
    return [[from, to, lines.slice(from, to).join(' ').slice(2)]];
  });
  const found = all.find(([, , text]) => same(text, target)) ?? (target.length > 5 ? all.find(([, , text]) => text.replace(/\s+/g, '').startsWith(target.replace(/\s+/g, ''))) : undefined);
  return found && [found[0], found[1]];
}

function changeRules(source: string, change: Change): string {
  const lines = source.trimEnd().split('\n');
  if (change.action !== 'drop' && !change.text) throw new Problem('규칙 내용이 비어 있음');
  if (change.action !== 'add') {
    const at = bulletAt(lines, change.target);
    if (!at) throw new Problem(`없는 규칙: ${change.target}`);
    lines.splice(at[0], at[1] - at[0], ...(change.action === 'edit' ? [`- ${change.text}`] : []));
    return `${lines.join('\n')}\n`;
  }
  if (bulletAt(lines, change.text)) throw new Problem(`이미 있는 규칙: ${change.text}`);
  const section = change.section || '지킬 것';
  const head = lines.findIndex((text) => /^## /.test(text) && same(text.slice(3), section));
  const plain = !lines.some((text) => text.startsWith('## ')); // 있던 게임을 연 것은 절이 없다.
  if (head < 0 && !(plain && section === '지킬 것')) return `${lines.join('\n')}\n\n## ${section}\n\n- ${change.text}\n`.trimStart();
  const next = lines.findIndex((text, index) => index > head && /^#+ /.test(text) && index > 0);
  const end = next < 0 ? lines.length : next;
  const last = lines.findLastIndex((text, index) => index > head && index < end && /^[-*] /.test(text));
  if (last < 0) { lines.splice(plain ? end : head + 1, 0, '', `- ${change.text}`); return `${lines.join('\n')}\n`; }
  let to = last + 1;
  while (to < end && /^\s+\S/.test(lines[to])) to += 1;
  lines.splice(to, 0, `- ${change.text}`);
  return `${lines.join('\n')}\n`;
}

interface Draft { files: Map<string, string>; tries: string[] }
/** 바꾼 뒤의 파일들. 아직 쓰지 않는다. */
export function draftOf(game: Game, changes: Change[]): Draft {
  if (changes.length === 0) throw new Problem('바꿀 것이 없음');
  const before = configText(game);
  const config = rawConfig(before);
  const { checks } = config.commands;
  const files = new Map<string, string>();
  const tries = new Set<string>();
  const textOf = (file: string): string | undefined => files.get(file) ?? readText(join(game.root, file));
  const moved = (from: string, to: string): void => { for (const { stops } of checks) for (const stop of stops ?? []) if (stop.rule && same(stop.rule, from)) stop.rule = to; };
  for (const change of changes) {
    const { kind, action, target, text } = change;
    if (kind === 'rule') {
      files.set(AGENTS, changeRules(textOf(AGENTS) ?? '# 프로젝트 규칙\n', change));
      if (action === 'edit') moved(target, text);
    } else if (kind === 'criteria') {
      if (!CRITERIA.includes(change.step as CriteriaStep)) throw new Problem('기준을 더할 수 없는 단계');
      const step = change.step as CriteriaStep;
      const list = config.criteria?.[step] ?? [];
      const at = list.findIndex((one) => same(one, target));
      if (action !== 'add' && at < 0) throw new Problem(`없는 기준: ${target}`);
      if (action !== 'drop' && !text) throw new Problem('기준 내용이 비어 있음');
      if (action !== 'drop' && list.some((one, index) => index !== at && same(one, text))) throw new Problem(`이미 있는 기준: ${text}`);
      const next = action === 'add' ? [...list, text] : action === 'edit' ? list.with(at, text) : list.toSpliced(at, 1);
      const { [step]: _, ...others } = config.criteria ?? {};
      config.criteria = { ...others, ...(next.length > 0 ? { [step]: next } : {}) };
      if (Object.keys(config.criteria).length === 0) delete config.criteria;
    } else {
      const at = checks.findIndex(({ name }) => name === target);
      if (action !== 'add' && at < 0) throw new Problem(`없는 검사: ${target}`);
      if (action === 'drop') { if (checks.length === 1) throw new Problem('검사는 하나 이상 필요. 마지막 검사는 제거할 수 없음'); checks.splice(at, 1); tries.delete(target); continue; }
      const old = action === 'edit' ? checks[at] : undefined;
      const name = text || old?.name || '';
      if (!name) throw new Problem('검사 이름이 비어 있음');
      if (checks.some((one, index) => index !== at && one.name === name)) throw new Problem(`이미 있는 검사: ${name}`);
      const run = change.run || old?.run || (change.file ? `node ${change.file}` : '');
      if (!run) throw new Problem('실행 명령이 비어 있음');
      const file = fileIn(run);
      if (change.file && change.file !== file) throw new Problem('검사 파일은 checks 폴더 안에 있고 실행 명령에 적혀 있어야 함');
      if (change.code.trim()) {
        if (!file) throw new Problem('검사 파일은 checks 폴더 안에 있어야 함');
        if (textOf(file) !== undefined && (!old || fileIn(old.run) !== file)) throw new Problem(`이미 있는 파일: ${file}`);
        const code = `${change.code.trimEnd()}\n`;
        if (code !== textOf(file)) { files.set(file, code); tries.add(name); }
      } else if (file && textOf(file) === undefined) throw new Problem(`없는 파일: ${file}`);
      if (run !== old?.run) tries.add(name);
      if (old && old.name !== name && tries.delete(old.name)) tries.add(name);
      const about = change.about || old?.about;
      const stops = change.stops.length > 0 ? change.stops : old?.stops;
      const made = { ...old, name, run, ...(about ? { about } : {}), ...(stops ? { stops } : {}) };
      // 싼 것부터 돌린다. 새 검사는 빌드와 전체 시험 앞에 둔다.
      const slow = checks.findIndex((one) => !fileIn(one.run) && /\b(?:test|build)\b/.test(one.run));
      if (old) checks[at] = made; else checks.splice(slow < 0 || !file ? checks.length : slow, 0, made);
    }
  }
  const next = `${JSON.stringify(config, null, 2)}\n`;
  if (JSON.stringify(config) !== JSON.stringify(rawConfig(before))) { parseConfig(next); files.set(CONFIG_FILE, next); }
  return { files, tries: [...tries] };
}

const NAMES = { rule: '규칙', check: '검사', criteria: '기준' };
const ACTIONS = { add: '더함', edit: '고침', drop: '뺌' };
const told = ({ kind, action, target, text }: Change): string => `${NAMES[kind]} ${ACTIONS[action]}: ${(action === 'drop' ? target : text || target).slice(0, 70)}`;

async function runCommand(game: Game, config: Config, { run, timeoutMinutes }: Command, light = fileIn(run) !== undefined): Promise<{ ok: boolean; text: string }> {
  const { setup } = config.commands;
  if (setup && !light && !engineOf(game).prepared(game.root)) {
    const ready = await execShell(setup.run, { cwd: game.root, timeoutMs: setup.timeoutMinutes * 60_000 });
    if (ready.code !== 0) return { ok: false, text: `게임 준비 실패\n${tail(outputText(ready), 20)}` };
  }
  const result = await execShell(run, { cwd: game.root, timeoutMs: timeoutMinutes * 60_000 });
  return { ok: result.code === 0, text: tail(outputText(result), 40).slice(-6000) };
}

const changing = new Set<string>();
/** 파일을 쓰고, 바뀐 검사를 지금 게임에 돌려 보고, 통과하면 그 파일들만 커밋한다. 하나라도 안 되면 모두 전으로 돌린다. */
async function put(game: Game, { files, tries }: Draft, message: string): Promise<void> {
  if (changing.has(game.root)) throw new Problem('다른 변경을 적용 중');
  const old = new Map([...files.keys()].map((file) => [file, readText(join(game.root, file))]));
  const changed = [...files].filter(([file, text]) => old.get(file) !== text).map(([file]) => file);
  if (changed.length === 0) return;
  changing.add(game.root);
  try {
    for (const file of changed) writeText(join(game.root, file), files.get(file)!);
    const config = parseConfig(configText(game));
    for (const name of tries) {
      const { ok, text } = await runCommand(game, config, config.commands.checks.find((one) => one.name === name)!);
      if (!ok) throw new Caught(name, text);
    }
    commitFiles(game.root, changed, message);
  } catch (error) {
    for (const file of changed) { const text = old.get(file); if (text === undefined) rmSync(join(game.root, file), { force: true }); else writeText(join(game.root, file), text); }
    // 커밋만 실패했으면 담아 둔 것도 비운다.
    try { git(game.root, 'reset', '-q', '--', ...changed); } catch { /* 담긴 것이 없다. */ }
    throw error;
  } finally {
    changing.delete(game.root);
  }
}

export async function applyChanges(game: Game, changes: Change[], stamp?: string, why = '규칙 화면에서 직접 바꿈'): Promise<void> {
  if (stamp !== undefined && stamp !== stampOf(game)) throw new Problem('규칙이나 검사가 다른 곳에서 변경됨. 새로 불러온 내용을 확인한 뒤 다시 저장');
  const title = changes.length === 1 ? told(changes[0]) : `규칙과 검사 ${changes.length}개 바꿈`;
  await put(game, draftOf(game, changes), `${title}\n\n${changes.length > 1 ? `${changes.map((change) => `- ${told(change)}`).join('\n')}\n\n` : ''}${why}`);
}

/** 규칙 글을 통째로 고친다. 줄 수가 같으면 글만 다듬은 것으로 보고, 그 규칙을 지키는 검사와의 짝을 이어 둔다. */
export async function saveRules(game: Game, text: string, was: string): Promise<void> {
  const now = readText(join(game.root, AGENTS)) ?? '';
  if (now !== was) throw new Problem('규칙이 다른 곳에서 변경됨. 수정한 내용을 복사한 뒤 다시 열기');
  if (!text.trim()) throw new Problem('빈 규칙으로 저장할 수 없음');
  const next = `${text.replaceAll('\r\n', '\n').trimEnd()}\n`;
  const files = new Map([[AGENTS, next]]);
  const bullets = (source: string): string[] => source.split('\n').filter((one) => /^[-*] /.test(one)).map((one) => one.slice(2));
  const [a, b] = [bullets(now), bullets(next)];
  const config = rawConfig(configText(game));
  let moved = false;
  if (a.length === b.length) for (const { stops } of config.commands.checks) for (const stop of stops ?? []) { const at = a.findIndex((one) => stop.rule && same(one, stop.rule)); if (at >= 0 && a[at] !== b[at]) { stop.rule = b[at]; moved = true; } }
  if (moved) files.set(CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`);
  await put(game, { files, tries: [] }, '게임 전체 규칙 고침\n\n규칙 화면에서 직접 바꿈');
}

/** 등록된 검사를 지금 게임에 돌려 본다. 오래 걸리는 것도 있어 기다리지 않고, 결과는 적어 둔다. */
export function tryCheck(game: Game, name: string): void {
  const config = configOf(game);
  const check = config.commands.checks.find((one) => one.name === name);
  if (!check) throw new Problem('없는 검사');
  const key = `${game.id}/${name}`;
  if (trying.has(key)) return;
  trying.add(key);
  const at = Date.now();
  saveTried(game, name, { at, running: true });
  void runCommand(game, config, check).catch((error: Error) => ({ ok: false, text: error.message })).then(({ ok, text }) => {
    saveTried(game, name, { at: Date.now(), ok, took: Date.now() - at, ...(ok ? {} : { text }) });
  }).catch((error: Error) => console.error(error.message)).finally(() => trying.delete(key));
}

/** 넣기 전에 새 검사만 지금 게임에 돌려 본다. 게임의 파일은 건드리지 않게 코드를 .workflow에 두고 부른다. 돌려 볼 것이 없거나 그 자리에서는 못 도는 코드면 undefined */
export async function rehearse(game: Game, changes: Change[]): Promise<{ ok: boolean; check: string; text: string; took: number } | undefined> {
  const { files, tries } = draftOf(game, changes);
  const config = parseConfig(files.get(CONFIG_FILE) ?? configText(game));
  const began = Date.now();
  let last: string | undefined;
  for (const name of tries) {
    const check = config.commands.checks.find((one) => one.name === name)!;
    const file = fileIn(check.run);
    const code = file && files.get(file);
    if (code && /(?:from|import)\s*\(?\s*['"]\.|import\.meta|__dirname|require\(\s*['"]\./.test(code)) return undefined; // 옆 파일을 부르면 자리를 옮겨서는 못 돈다.
    const seat = `.workflow/try/${file?.split('/').at(-1)}`;
    if (code) writeText(join(game.root, seat), code);
    try {
      const { ok, text } = await runCommand(game, config, code ? { ...check, run: check.run.replace(file, seat) } : check, file !== undefined);
      if (!ok) return { ok, check: name, text: text.replaceAll(seat, file ?? seat), took: Date.now() - began };
    } finally { if (code) rmSync(join(game.root, seat), { force: true }); }
    last = name;
  }
  return last === undefined ? undefined : { ok: true, check: last, text: '', took: Date.now() - began };
}

// ---- 커밋할 때 ----

const HOOK_SIGN = '# atelio: 커밋할 때 자동 검사';
const hookFile = ({ root }: Game): string => resolve(root, git(root, 'rev-parse', '--git-path', 'hooks').trim(), 'pre-commit');
const hooksMoved = ({ root }: Game): boolean => { try { return git(root, 'config', '--get', 'core.hooksPath').trim() !== ''; } catch { return false; } };
/** 터미널이나 다른 프로그램에서 커밋할 때 검사를 돌리는지. other는 이 게임에 이미 다른 훅이 있는 것 */
export function hookOf(game: Game): 'on' | 'off' | 'other' {
  try { return hooksMoved(game) ? 'other' : !existsSync(hookFile(game)) ? 'off' : readText(hookFile(game))?.includes(HOOK_SIGN) ? 'on' : 'other'; } catch { return 'off'; }
}
/** 앱과 루프의 커밋은 이미 검사했거나 문서만 바꾼 것이라 건너뛴다(ATELIO_COMMIT). 키트가 없어졌으면 커밋을 막지 않는다. */
export function setHook(game: Game, on: boolean): void {
  const now = hookOf(game);
  if (now === 'other') throw new Problem('이 게임에 다른 커밋 훅이 있음. 그 훅에서 직접 설정');
  if (!on) { if (now === 'on') rmSync(hookFile(game), { force: true }); return; }
  const kit = join(KIT, 'loop/run.ts').replaceAll('\\', '/').replaceAll("'", "'\\''");
  writeText(hookFile(game), `#!/bin/sh\n${HOOK_SIGN}\n[ -n "$ATELIO_COMMIT" ] && exit 0\nkit='${kit}'\n[ -f "$kit" ] || exit 0\nexec node "$kit" checks\n`);
  chmodSync(hookFile(game), 0o755);
}

// ---- 대화 ----

/** 규칙을 이야기할 때 AI에게 먼저 주는 것 */
export function rulesBrief(game: Game): string {
  const { text, checks, standard, criteria, basics } = rulesView(game);
  const compiled = standard.filter(({ by }) => by === 'compiler');
  const list = (items: string[]): string => items.map((item) => `- ${item}`).join('\n') || '- 없음';
  return `# 게임 전체 규칙 (\`${AGENTS}\`)
${text.trim() || '아직 없다.'}

# 자동 검사 (\`${CONFIG_FILE}\`의 commands.checks, 위에서부터 돈다)
${checks.map(({ name, run, about, stops }) => `## ${name}${about ? ` (${about})` : ''}\n실행: \`${run}\`\n막는 것:\n${list(stops.map(({ text: what, rule }) => `${what}${rule ? ` → 규칙 "${rule}"` : ''}`))}`).join('\n\n')}
${compiled.length > 0 ? `\n# 컴파일러가 막는 것\n${list(compiled.map(({ name, text: what, files = [] }) => `${name}: ${what} (${files.join(', ')})`))}\n` : ''}
# 리뷰가 막는 것
기본 (바꿀 수 없다):
${list(basics.review.map(({ full }) => full))}
이 게임에서 더 보는 것:
${list(criteria.review ?? [])}

# 테스트 점검이 막는 것
기본 (바꿀 수 없다):
${list(basics['check-tests'].map(({ full }) => full))}
이 게임에서 더 보는 것:
${list(criteria.checkTests ?? [])}

# 테스트 작성이 더 지킬 것
${list(criteria.writeTests ?? [])}`;
}
