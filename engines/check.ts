// 엔진 하나가 처음부터 끝까지 되는지 한 번에 돌려 본다. 사용법: node engines/check.ts <unity|unreal> [버전]
// 켜 둔 앱은 건드리지 않는다. 서버를 따로 켜고, 시험용 게임을 test-projects/에 새로 만든다.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { git } from '../app/server/files.ts';
import { takePort } from './common.ts';
import { loadEngines } from './index.ts';
import { sizeOf } from './ratio.ts';
import { rest, STORE } from './native.ts';

const [id = 'unity', asked] = process.argv.slice(2);
const engine = (await loadEngines()).get(id);
if (!engine) { console.error(`모르는 엔진: ${id}`); process.exit(1); }
const version = asked ? engine.versions().find((one) => one.id === asked) : engine.versions()[0];
if (!version) { console.error(asked ? `${engine.name} ${asked} 설치 안 됨` : engine.missing); process.exit(1); }

const stamp = new Date().toLocaleString('sv').replace(/\D/g, '').slice(2, 12);
const place = join(import.meta.dirname, '../test-projects');
const shots = join(STORE, 'check', `${id}-${version.id}-${stamp}`);
mkdirSync(shots, { recursive: true });
const port = await takePort();
const server = spawn(process.execPath, [join(import.meta.dirname, '../app/server/main.ts')], { env: { ...process.env, ATELIO_HOME: join(shots, 'home'), ATELIO_PORT: String(port) }, stdio: 'ignore', windowsHide: true });
const base = `http://127.0.0.1:${port}/api/`;
interface Any { [name: string]: any } // eslint-disable-line
const api = async (path: string, body?: Any): Promise<any> => {
  const answer = await fetch(base + path, { signal: AbortSignal.timeout(60 * 60_000), ...(body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-atelio': '1' }, body: JSON.stringify(body) } : {}) });
  const value = await answer.json() as Any;
  if (!answer.ok) throw new Error(String(value.error));
  return value;
};
const until = async <T>(what: () => Promise<T | undefined | false>, minutes: number, late: string): Promise<T> => {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await rest(1000)) { const got = await what(); if (got) return got; }
  throw new Error(late);
};
const need = (fine: unknown, why: string): void => { if (!fine) throw new Error(why); };

const results: { name: string; ok: boolean; seconds: number; text: string }[] = [];
let stopped = false;
/** 하나가 안 되면 그 뒤는 해 봐야 뜻이 없다. 이유를 보여 주고 멈춘다. */
async function step(name: string, work: () => Promise<string | void>): Promise<void> {
  if (stopped) { results.push({ name, ok: false, seconds: 0, text: '앞에서 멈춰서 하지 않음' }); return; }
  const began = Date.now();
  process.stdout.write(`· ${name} ...`);
  let ok = true; let text = '';
  try { text = (await work()) ?? ''; } catch (error) { ok = false; text = (error as Error).message; stopped = true; }
  const seconds = Math.round((Date.now() - began) / 1000);
  results.push({ name, ok, seconds, text });
  process.stdout.write(`\r${ok ? '✓' : '✗'} ${name} (${seconds}초)${text ? `\n    ${text.replaceAll('\n', '\n    ')}` : ''}\n`);
}

let game = ''; let root = ''; let url = '';
const ask = (name: string, query: Any = {}): Promise<any> => api(`game/${game}/window`, { url, name, query });
const image = async (as: string): Promise<string> => { const shot = (await ask('shot')).image as string; writeFileSync(join(shots, `${as}.jpg`), Buffer.from(shot.split(',')[1], 'base64')); return shot; };
const press = async (key: string, ms: number): Promise<void> => { await ask('key', { name: key, down: 1 }); await rest(ms); await ask('key', { name: key, down: 0 }); };
/** AI가 고쳐서 합칠 때까지 기다린다. AI가 물으면 추천하는 대로 답한다. */
const merged = async (before: number): Promise<string> => {
  let answered = 0;
  return until(async () => {
    const { tasks } = await api(`game/${game}`);
    const task = tasks.at(-1);
    if (!task || tasks.length <= before) return undefined;
    if (task.status === 'done') return `${task.title ?? task.id}`;
    if (task.status === 'stuck') throw new Error(`작업이 멈춤: ${task.line}`);
    if (task.status === 'ask' && answered < 3) { answered += 1; await api(`game/${game}/task/${task.id}/answer`, { text: '추천하는 대로 해 줘' }); }
    if (task.status === 'plan') await api(`game/${game}/task/${task.id}/approve`, {});
    return undefined;
  }, 40, '40분 안에 합쳐지지 않음');
};
/** 새 프로젝트를 처음 살펴보는 일이 끝날 때까지 */
const settled = (): Promise<any> => until(async () => { const { setup } = await api(`game/${game}`); return setup?.done && setup; }, 30, '처음 살펴보기가 30분 안에 끝나지 않음');
const count = async (): Promise<number> => (await api(`game/${game}`)).tasks.length;

console.log(`${engine.name} ${version.name} 전체 점검. 20~40분 걸림\n`);
try {
  await until(() => fetch(base + 'home').then(({ ok }) => ok, () => false), 1, '서버가 켜지지 않음');
  await step('새 프로젝트 만들기', async () => { ({ id: game, root } = await api('projects/new', { name: `check-${id}-${stamp}`, location: place, engine: id, version: version.id, template: 'platformer' })); return root; });
  await step('버튼 하나로 켜기', async () => { ({ url } = await api(`game/${game}/play`, {})); await rest(3000); const { errors, map } = await ask('state'); need(errors.length === 0, `게임 오류: ${errors.join(' / ')}`); return `맵 ${map}`; });
  await step('멈추고 찍기', async () => {
    await ask('film', { on: 1 });
    await press('Right', 800);
    await ask('freeze');
    const one = await image('1-멈춤'); await rest(500); const other = await image('1-멈춤-뒤');
    need(one === other, '멈췄는데 화면이 달라졌음');
    need((await ask('look', { x: 0.5, y: 0.5 })).elements, '가운데에 무엇이 있는지 대답하지 않음');
    const { frames } = await ask('frames');
    need(frames.length > 3, '방금 전 장면이 담기지 않음');
    await ask('thaw');
    return `방금 전 장면 ${frames.length}장. 그림은 ${shots}`;
  });
  await step('자동으로 찍기: 같은 조작이면 같은 그림, 키를 누르면 다른 그림', async () => {
    const { driver } = await import(`./${id}/screen.ts`) as { driver: import('./common.ts').ScreenDriver };
    const take = async (name: string, actions: string[]): Promise<Buffer> => { const { file, errors } = await driver.capture(root, name, actions, false, sizeOf(driver.ratioOf(root))); need(errors.length === 0, errors.join(' / ')); const path = join(root, '.workflow/screens', file); cpSync(path, join(shots, file)); return readFileSync(path); };
    await take('check-warm', ['wait:500']); // 앱이 켜 둔 게임과 상관없이 따로 켜지는지도 함께 본다.
    const still = await take('check-still', ['wait:500']); const again = await take('check-again', ['wait:500']); const moved = await take('check-moved', ['wait:500', 'hold:D=>800']);
    need(!still.equals(moved), '키를 눌러도 화면이 그대로임');
    return still.equals(again) ? '' : '같은 조작인데 그림이 조금 다름 (움직이는 배경이 있으면 그럴 수 있음)';
  });
  await step('말해서 고치고 합치기', async () => {
    const before = await count();
    await ask('freeze'); const shot = await image('2-말할 때'); await ask('thaw');
    await api(`game/${game}/feedback`, { text: '점프를 조금 더 높게 해 줘', image: shot, context: { url: '', elements: [], errors: [] } });
    const said = await until(async () => { const one = (await api(`game/${game}`)).feedback[0]; if (one?.status === 'failed' || one?.error) throw new Error(one.error); return one?.proposal && one.status !== 'thinking' ? one : undefined; }, 10, '10분 안에 제안이 오지 않음');
    need(said.proposal.kind !== 'question', `AI가 물어봄: ${said.proposal.question}`);
    await api(`game/${game}/feedback/approve`, { ids: [said.id] });
    return merged(before);
  });
  await step('고친 게임 다시 해 보기', async () => { ({ url } = await api(`game/${game}/play`, { again: true })); await rest(3000); await press('Right', 500); const { errors } = await ask('state'); need(errors.length === 0, errors.join(' / ')); await image('3-고친 뒤'); });
  await step('게임을 하면서 숫자 맞추고 넣기', async () => {
    const before = await count();
    await api(`game/${game}/board/scan`, {});
    const board = await until(async () => { const one = await api(`game/${game}/board`); if (one.error) throw new Error(one.error); return one.status !== 'thinking' && one.numbers?.length > 0 ? one : undefined; }, 10, '10분 안에 숫자를 찾지 못함');
    const { values } = await api(`game/${game}/board/open`, {});
    const at = Math.max(0, board.numbers.findIndex(({ code }: Any) => /jump\w*\s*=/i.test(code)));
    const picked = board.numbers[at];
    values[at] = Math.round(Math.min(picked.max, picked.now * 1.2) * 100) / 100;
    await api(`game/${game}/tune`, { values });
    await ask('tune', { values: JSON.stringify(values) });
    const { applied } = await api(`game/${game}/tune`);
    need(applied.includes(at), `"${picked.label ?? picked.code}"가 켜진 게임에 먹히지 않음 (${applied.length}/${board.numbers.length}개만 먹힘)`);
    await api(`game/${game}/board/settle`, { held: [{ ...picked, value: values[at] }] });
    return `숫자 ${board.numbers.length}개 가운데 ${applied.length}개가 바로 먹힘. ${await merged(before)}`;
  });
  await step('처음 살펴보기가 모두 통과', async () => { const { checks } = await settled(); const bad = checks.filter(({ state }: Any) => state !== 'ok'); need(bad.length === 0, bad.map(({ name, problem }: Any) => `${name}: ${problem}`).join('\n')); });
  await step('도우미 코드가 게임에 남지 않음', async () => {
    // 고친 게임을 미리 빌드하는 중이면 끝날 때까지만 있다.
    await until(async () => !/atelio.?bridge/i.test(git(root, 'status', '--porcelain', '--ignored')), 3, '빌드가 끝났는데도 도우미 코드가 게임 폴더에 남아 있음');
    const dirty = git(root, 'status', '--porcelain').trim();
    need(dirty === '', `켜고 고친 뒤에 남은 파일:\n${dirty}`);
    need(!/atelio.?bridge/i.test(git(root, 'ls-files')), '도우미 코드가 게임의 기록에 들어갔음');
  });
  await step('기존 게임 제자리에서 열기', async () => {
    const old = join(place, `check-${id}-${stamp}-old`);
    const mine = new Set(['.git', '.workflow', 'docs', 'checks', 'AGENTS.md', 'CLAUDE.md', 'workflow.config.json', 'Library', 'Temp', 'Logs', 'UserSettings', 'Binaries', 'Intermediate', 'Saved', 'DerivedDataCache', '.gitignore', '.gitattributes', '.claude', '.agents']);
    mkdirSync(old);
    for (const name of readdirSync(root)) if (!mine.has(name)) cpSync(join(root, name), join(old, name), { recursive: true });
    const before = new Map(readdirSync(old, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).map((file) => [file, readFileSync(file)]));
    ({ id: game } = await api('projects/open', { folder: old }));
    ({ url } = await api(`game/${game}/play`, {}));
    await rest(3000);
    await image('4-기존 게임');
    const changed = [...before].filter(([file, text]) => !existsSync(file) || !readFileSync(file).equals(text)).map(([file]) => basename(file));
    need(changed.length === 0, `있던 파일이 바뀜: ${changed.join(', ')}`);
    return old;
  });
  if (!stopped) await settled();
} finally {
  if (game && url) await ask('quit').catch(() => {});
  spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true }); // 여기서 켠 서버와 그 아래 것만 끈다.
}
const good = results.every(({ ok }) => ok);
writeFileSync(join(shots, 'result.json'), JSON.stringify({ engine: id, version: version.id, at: new Date().toLocaleString('sv'), good, results }, null, 2));
if (good) {
  const file = join(import.meta.dirname, id, 'tested.json');
  const known = JSON.parse(readFileSync(file, 'utf8')) as string[];
  if (!version.tested) writeFileSync(file, `${JSON.stringify([...known, version.id])}\n`);
}
console.log(`\n${good ? `완료. 앱에서 ${engine.name} ${version.name} 옆의 "확인 안 함" 표시 해제` : `${results.find(({ ok }) => !ok)!.name}에서 실패. 원인 해결 후 같은 명령으로 재실행`}\n기록: ${join(shots, 'result.json')}`);
process.exit(good ? 0 : 1);
