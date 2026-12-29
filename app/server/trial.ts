// 자동 검사의 작동 시험. 게임을 임시 폴더에 복사해 일부러 틀린 코드를 하나씩 넣고, 검사가 잡는지 본다. 게임 폴더의 파일은 건드리지 않고 AI도 부르지 않는다.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesAny } from '../../kit/loop/paths.ts';
import { execShell, outputText, tail } from '../../kit/loop/exec.ts';
import { git, Problem, readJson, readText, writeJson } from './files.ts';
import { configOf, engineIdOf, type Game } from './games.ts';
import { checkList, fileIn } from './rules.ts';

/** caught 잡음, missed 못 잡음, none 넣어 볼 코드를 모름 */
export interface TrialItem { what: string; result: 'caught' | 'missed' | 'none'; file?: string; line?: number; before?: string; after?: string }
/** 코드를 바꾸지 않았는데도 실패한 횟수 */
export interface Shaky { runs: number; failed: number; tests: string[] }
export interface Tried { items: TrialItem[]; shaky?: Shaky }
export interface Trial extends Tried { at: number; stamp: string; running?: boolean; took?: number; problem?: string }

// ---- 코드만 읽는 검사에 넣어 볼 틀린 코드 ----

interface Files { scripts: string[]; read: (file: string) => string }
interface Bait { sign: RegExp; make: (files: Files) => Record<string, string> }
/** 어느 파일을 보는 검사인지 모르므로 모든 스크립트의 끝에 붙인다. */
const everywhere = (code: string) => ({ scripts, read }: Files): Record<string, string> => Object.fromEntries(scripts.map((file) => [file, `${read(file)}\n${code}\n`]));
const BAITS: Bait[] = [
  { sign: /문법/, make: everywhere(')(') },
  { sign: /index\.html|불러오지 않/, make: ({ scripts }) => ({ [`${scripts[0].split('/').slice(0, -1).join('/') || '.'}/atelio-trial.js`]: '// 어디에서도 불러오지 않는 파일\n' }) },
  { sign: /외부|인터넷/, make: ({ read }) => ({ 'index.html': read('index.html').replace(/<\/body>|$/, '<script src="https://example.com/atelio-trial.js"></script>$&') }) },
  { sign: /미사용|안 쓰는|쓰지 않는/, make: everywhere('(function () { const atelioUnused = 1; })();') },
  { sign: /없는 이름|오타|정의되지 않|선언하지 않/, make: everywhere('(function () { atelioMissing(1); })();') },
  { sign: /저장소|localStorage/, make: everywhere("(function () { localStorage.setItem('atelio', '1'); })();") },
  { sign: /캔버스|canvas/i, make: everywhere("(function () { const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d'); ctx.fillRect(0, 0, 1, 1); })();") },
  { sign: /화면|document|HTML|DOM|브라우저/, make: everywhere("(function () { document.body.innerHTML = ''; window.alert(1); })();") },
  { sign: /난수|무작위|random/i, make: everywhere('(function () { return Math.random(); })();') },
  { sign: /시계|Date/, make: everywhere('(function () { return Date.now(); })();') },
  { sign: /console|로그 출력/i, make: everywhere("(function () { console.log('atelio'); })();") },
];

// ---- 테스트에 넣어 볼 틀린 코드 ----

/** 비교와 조건을 뒤집는다. 화살표 함수와 자리 이동은 건드리지 않는다. */
const TURNS: [RegExp, string][] = [[/ === /, ' !== '], [/ !== /, ' === '], [/ <= /, ' > '], [/ >= /, ' < '], [/ < /, ' >= '], [/ > /, ' <= '], [/ && /, ' || '], [/ \|\| /, ' && '], [/ \+= /, ' -= '], [/ -= /, ' += ']];
const MOST = 12;
const LIMIT = 120_000;
/** 바꾸지 않은 게임을 여러 번 돌려 결과가 흔들리는지 본다. */
const REPEAT = 8;
const REPEAT_LIMIT = 30_000;
/** 난수와 시계를 고정한다. 시계로 난수를 시작하는 게임도 있다. 고정하지 않으면 못 잡은 코드도 우연히 실패해 잡은 것으로 센다. */
const FIXED = 'let seed = (Number(process.env.ATELIO_SEED) || 1) * 7919;\nMath.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };\nlet now = 1767225600000 + seed * 1000;\nDate.now = () => (now += 1);\n';

interface Range { startOffset: number; endOffset: number; count: number }
/** 테스트가 한 번이라도 실행한 글자인지. 안쪽 구간이 바깥 구간보다 정확하다. */
export function ranAt(ranges: Range[], offset: number): boolean {
  let best: Range | undefined;
  for (const one of ranges) if (one.startOffset <= offset && offset < one.endOffset && (!best || one.endOffset - one.startOffset <= best.endOffset - best.startOffset)) best = one;
  return (best?.count ?? 0) > 0;
}
export interface Spot { file: string; line: number; before: string; after: string; text: string }
/** 바꿔 볼 곳. 실행된 코드에서만 고르고, 파일마다 고르게 나눈다. 코드가 같으면 늘 같은 곳이다. */
export function spotsOf(sources: { file: string; text: string; ran: (offset: number) => boolean }[], most = MOST): Spot[] {
  const byFile = sources.map(({ file, text, ran }) => {
    const found: Spot[] = [];
    let offset = 0;
    for (const [index, line] of text.split('\n').entries()) {
      const code = line.replace(/\/\/.*$/, (rest) => ' '.repeat(rest.length)).replace(/'[^']*'|"[^"]*"|`[^`]*`/g, (word) => '_'.repeat(word.length));
      const turn = TURNS.map(([from, to]) => ({ from, to, at: code.search(from) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at)[0];
      if (turn && line.length < 400 && !/^\s*\*/.test(line) && ran(offset + turn.at)) {
        const width = code.slice(turn.at).match(turn.from)![0].length;
        const after = line.slice(0, turn.at) + turn.to + line.slice(turn.at + width);
        // 한 줄이 아주 긴 코드도 있어 바뀐 자리 둘레만 보인다.
        const near = (whole: string): string => { const start = Math.max(0, turn.at - 40); const end = turn.at + 50; return `${start > 0 ? '…' : ''}${whole.slice(start, end).trim()}${whole.length > end ? '…' : ''}`; };
        found.push({ file, line: index + 1, before: near(line), after: near(after), text: text.slice(0, offset) + after + text.slice(offset + line.length) });
      }
      offset += line.length + 1;
    }
    return found;
  }).filter(({ length }) => length > 0);
  const share = Math.max(1, Math.ceil(most / Math.max(1, byFile.length)));
  return byFile.flatMap((list) => { const step = Math.max(1, Math.floor(list.length / share)); return list.filter((_, index) => index % step === Math.floor(step / 2)).slice(0, share); }).slice(0, most);
}

// ---- 돌리기 ----

const trialsFile = ({ root }: Game): string => join(root, '.workflow/trials.json');
const working = new Set<string>();
/** 검사 명령이나 코드가 바뀌면 예전 결과는 쓰지 않는다. */
const stampOf = (game: Game, run: string): string => { const file = fileIn(run); return createHash('sha1').update(`${run}\0${file ? readText(join(game.root, file)) ?? '' : ''}`).digest('hex'); };

/** 화면에 보일 검사와 작동 시험 결과 */
export function trialsOf(game: Game): { name: string; type: string; stops: string[]; able: boolean; trial?: Omit<Trial, 'stamp'> }[] {
  const kept = readJson<Record<string, Trial>>(trialsFile(game)) ?? {};
  const web = engineIdOf(game) === 'web';
  return checkList(game).map(({ name, run, type, stops }) => {
    const found = kept[name];
    const alive = found && found.stamp === stampOf(game, run) && (!found.running || working.has(`${game.id}/${name}`));
    const { stamp: _, ...trial } = found ?? { stamp: '', at: 0, items: [] };
    return { name, type, stops: stops.map(({ text }) => text), able: web && type !== 'build', ...(alive ? { trial } : {}) };
  });
}

const LINKED = ['node_modules'];
function copyOf(game: Game): string {
  const seat = mkdtempSync(join(tmpdir(), 'atelio-trial-'));
  git(game.root, 'checkout-index', '-a', '-f', `--prefix=${seat.replaceAll('\\', '/')}/`);
  for (const name of LINKED) if (existsSync(join(game.root, name)) && !existsSync(join(seat, name))) symlinkSync(join(game.root, name), join(seat, name), 'junction');
  return seat;
}
function drop(seat: string): void {
  // 이어 둔 폴더는 연결만 끊는다. 안의 파일은 게임의 것이다.
  for (const name of LINKED) {
    const path = join(seat, name);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
    rmdirSync(path);
  }
  rmSync(seat, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** 파일을 바꾸고 검사를 돌린 뒤 되돌린다. 검사가 실패하면 잡은 것이다. */
async function caught(seat: string, files: Record<string, string>, run: () => Promise<{ code: number }>): Promise<boolean> {
  const old = Object.keys(files).map((file) => [file, readText(join(seat, file))] as const);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(seat, file), text);
  try { return (await run()).code !== 0; } finally {
    for (const [file, text] of old) if (text === undefined) rmSync(join(seat, file), { force: true }); else writeFileSync(join(seat, file), text);
  }
}

/** 난수를 고정하지 않고 그대로 되풀이한다. 한 번이라도 실패하면 흔들리는 테스트다. */
async function shakyOf(run: () => ReturnType<typeof execShell>): Promise<Shaky | undefined> {
  const tests = new Set<string>();
  const began = Date.now();
  let runs = 0;
  let failed = 0;
  while (runs < REPEAT && Date.now() - began < REPEAT_LIMIT) {
    const result = await run();
    runs += 1;
    if (result.code === 0) continue;
    failed += 1;
    for (const [, name] of outputText(result).matchAll(/^\s*(?:✖|not ok \d+ -) (.+?)(?: \([\d.]+ms\))?\s*$/gm)) if (name !== 'failing tests:') tests.add(name);
  }
  return failed > 0 ? { runs, failed, tests: [...tests].slice(0, 5) } : undefined;
}

export async function runTrial(game: Game, name: string): Promise<Tried> {
  const config = configOf(game);
  const check = checkList(game).find((one) => one.name === name)!;
  const seat = copyOf(game);
  try {
    const run = (env?: Record<string, string>) => execShell(check.run, { cwd: seat, timeoutMs: Math.min(check.minutes, 5) * 60_000, ...(env ? { env } : {}) });
    // 검사 파일은 지금 있는 것을 쓴다. 결과를 적을 때의 표시와 같은 것이어야 한다.
    if (check.file && check.code !== undefined) writeFileSync(join(seat, check.file), check.code);
    const record = join(seat, '.atelio-trial');
    const fixed = (seed: number) => ({ NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require "${join(seat, '.atelio-fixed.cjs').replaceAll('\\', '/')}"`.trim(), ATELIO_SEED: String(seed) });
    let seed = 1;
    let first = await run(check.type === 'test' ? prepare() : undefined);
    // 이 난수에서만 실패하는 테스트가 있을 수 있어 몇 번 바꿔 본다.
    while (check.type === 'test' && first.code !== 0 && !first.timedOut && seed < 5) { seed += 1; first = await run(prepare()); }
    function prepare(): Record<string, string> {
      writeFileSync(join(seat, '.atelio-fixed.cjs'), FIXED);
      rmSync(record, { recursive: true, force: true });
      mkdirSync(record);
      return { ...fixed(seed), NODE_V8_COVERAGE: record };
    }
    if (first.code !== 0) throw new Problem(`현재 게임이 이 검사를 통과하지 못함\n${tail(outputText(first), 12)}`);
    const scripts = git(game.root, 'ls-files', '-z').split('\0').filter((file) => /\.m?js$/.test(file) && matchesAny(file, config.paths.editable) && !matchesAny(file, config.paths.tests) && existsSync(join(seat, file)));
    if (scripts.length === 0) throw new Problem('시험할 스크립트 없음');
    const read = (file: string): string => readFileSync(join(seat, file), 'utf8');
    if (check.type !== 'test') {
      const items: TrialItem[] = [];
      for (const { text } of check.stops) {
        const bait = BAITS.find(({ sign }) => sign.test(text));
        items.push({ what: text, result: !bait ? 'none' : await caught(seat, bait.make({ scripts, read }), run) ? 'caught' : 'missed' });
      }
      return { items };
    }
    const ranges = new Map<string, Range[][]>();
    for (const file of readdirSync(record)) {
      for (const { url, functions } of (JSON.parse(readFileSync(join(record, file), 'utf8')) as { result: { url: string; functions: { ranges: Range[] }[] }[] }).result) {
        const path = decodeURIComponent(url).replaceAll('\\', '/');
        const own = scripts.find((script) => path === script || path.endsWith(`/${script}`));
        if (own) ranges.set(own, [...ranges.get(own) ?? [], functions.flatMap((one) => one.ranges)]);
      }
    }
    rmSync(record, { recursive: true, force: true });
    const spots = spotsOf(scripts.filter((file) => ranges.has(file)).map((file) => ({ file, text: read(file), ran: (offset) => ranges.get(file)!.some((list) => ranAt(list, offset)) })));
    if (spots.length === 0) throw new Problem('테스트가 실행한 게임 코드를 찾지 못함');
    const shaky = await shakyOf(run);
    const began = Date.now();
    const items: TrialItem[] = [];
    for (const { file, line, before, after, text } of spots) {
      if (Date.now() - began > LIMIT) break;
      items.push({ what: `${file} ${line}행`, result: await caught(seat, { [file]: text }, () => run(fixed(seed))) ? 'caught' : 'missed', file, line, before, after });
    }
    return { items, ...(shaky ? { shaky } : {}) };
  } finally { drop(seat); }
}

/** 오래 걸릴 수 있어 기다리지 않는다. 결과는 적어 두고, 화면은 바뀐 것을 보고 다시 읽는다. */
export function startTrial(game: Game, name: string): void {
  const found = trialsOf(game).find((one) => one.name === name);
  if (!found) throw new Problem('없는 검사');
  if (!found.able) throw new Problem('작동 시험을 할 수 없는 검사');
  const key = `${game.id}/${name}`;
  if (working.has(key)) return;
  working.add(key);
  const at = Date.now();
  const stamp = stampOf(game, checkList(game).find((one) => one.name === name)!.run);
  const save = (trial: Omit<Trial, 'stamp'>): void => writeJson(trialsFile(game), { ...readJson<Record<string, Trial>>(trialsFile(game)), [name]: { ...trial, stamp } });
  save({ at, running: true, items: [] });
  void runTrial(game, name).then((tried) => save({ at: Date.now(), took: Date.now() - at, ...tried }), (error: Error) => save({ at: Date.now(), took: Date.now() - at, problem: error.message, items: [] }))
    .catch((error: Error) => console.error(error.message)).finally(() => working.delete(key));
}
