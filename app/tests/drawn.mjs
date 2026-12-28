// node app/tests/drawn.mjs <게임 폴더> <게임 번호> [서버 주소]
// 그려진 그림을 자로 잰다. 막대 너비와 높이, 칸 색, 갈래 선이 원본 기록(events.jsonl, git)과 같은 비율인지 본다. 창은 뜨지 않는다.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../kit/package.json', import.meta.url))('playwright-core');
const [root, game, address = 'http://127.0.0.1:4791'] = process.argv.slice(2);
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1e8 }).trim();
const events = readFileSync(`${root}/.workflow/events.jsonl`, 'utf8').trim().split('\n').map(JSON.parse).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
let bad = 0;
const say = (good, name, detail) => { bad += good ? 0 : 1; console.log(good ? '○' : '×', name, '|', detail); };
const open = async (path, wait) => { await page.goto(`${address}/#/${encodeURIComponent(game)}/${path}`); await page.waitForSelector(wait); await page.waitForTimeout(800); };
const talk = ['design', 'spec', 'split'];

// 원본: 일한 구간 하나하나
const loops = events.filter((e) => e.type === 'run' && e.action === 'start').map((e) => [Date.parse(e.at), Math.max(...events.filter(({ run }) => run === e.run).map(({ at }) => Date.parse(at)))]);
const parts = [...Map.groupBy(events.filter(({ type }) => type === 'state'), (e) => `${e.feature}/${e.task ?? ''}`).values()].flatMap((list) => list.flatMap((e, index) => {
  if (e.state !== 'running' || !list[index + 1] || talk.includes(e.step)) return [];
  const [start, end] = [Date.parse(e.at), Date.parse(list[index + 1].at)];
  return loops.map(([a, b]) => [Math.max(a, start), Math.min(b, end)]).filter(([a, b]) => b > a).map(([a, b]) => ({ id: e.task ?? e.feature, step: e.step, start: a, end: b }));
}));
const sumBy = (list, key) => Object.fromEntries([...Map.groupBy(list, (one) => one[key])].map(([id, some]) => [id, some.reduce((sum, { start, end }) => sum + end - start, 0)]));

// 막대: 가장 긴 것에 견준 너비
const bars = (list) => page.evaluate((at) => [...document.querySelectorAll('.pf-bars')].at(at) && [...[...document.querySelectorAll('.pf-bars')].at(at).querySelectorAll('li')].map((row) => ({ id: row.querySelector('.id')?.textContent, width: row.querySelector('.meter b').getBoundingClientRect().width / row.querySelector('.meter').getBoundingClientRect().width })), list);
await open('profile/slow', '.pf-bars');
const order = ['write-tests', 'check-tests', 'implement', 'checks', 'review', 'merge', 'answer', 'prepare', 'plan'];
const steps = sumBy(parts, 'step'); const longest = Math.max(...Object.values(steps));
const drawnSteps = (await bars(-2)).map(({ width }) => width).sort((a, b) => b - a);
Object.keys(steps).filter((step) => order.includes(step)).map((step) => steps[step] / longest).sort((a, b) => b - a).forEach((part, index) => say(Math.abs((drawnSteps[index] ?? 0) - part) < .01, `단계 막대 ${index + 1}번째`, `그림 ${((drawnSteps[index] ?? 0) * 100).toFixed(1)}%, 원본 ${(part * 100).toFixed(1)}%`));
const tasks = sumBy(parts, 'id'); const biggest = Math.max(...Object.values(tasks));
for (const { id, width } of await bars(-1)) say(Math.abs(width - tasks[id] / biggest) < .01, `작업 막대 ${id}`, `그림 ${(width * 100).toFixed(1)}%, 원본 ${(tasks[id] / biggest * 100).toFixed(1)}%`);

// 동시 실행: 가장 긴 루프에서 작업마다 칸 너비 / 줄 너비
await open('profile/runs', '.seats');
const [from, to] = loops.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
const seats = await page.evaluate(() => [...document.querySelectorAll('.seat-row')].flatMap((row) => { const whole = row.getBoundingClientRect(); return [...row.querySelectorAll('button')].map((one) => { const box = one.getBoundingClientRect(); return { id: one.title.split(' ')[0], left: (box.left - whole.left) / whole.width, width: (box.width + 3) / whole.width }; }); }));
for (const [id, list] of Map.groupBy(parts.filter(({ start, end }) => start >= from && end <= to), ({ id }) => id)) {
  const mine = seats.filter((one) => one.id === id); const wide = mine.reduce((sum, { width }) => sum + width, 0); const real = list.reduce((sum, { start, end }) => sum + end - start, 0) / (to - from);
  say(Math.abs(wide - real) < .008 * mine.length && Math.abs(Math.min(...mine.map(({ left }) => left)) - (Math.min(...list.map(({ start }) => start)) - from) / (to - from)) < .005, `동시 실행 칸 ${id}`, `그림 ${(wide * 100).toFixed(1)}%, 원본 ${(real * 100).toFixed(1)}%`);
}

// 기능: 카테고리마다 막대의 초록 길이와 완료 수
await page.addInitScript(() => localStorage.setItem('features-view', 'fold'));
await page.reload();
await open('features', '.folds');
while (await page.locator('.folds > section > button[aria-expanded=false]').count()) await page.locator('.folds > section > button[aria-expanded=false]').first().click();
const cells = await page.evaluate(() => [...document.querySelectorAll('.folds > section')].map((one) => ({ name: one.querySelector('b').textContent, text: one.querySelector('.number').textContent, part: (one.querySelector('.part-bar .done')?.getBoundingClientRect().width ?? 0) / one.querySelector('.part-bar').getBoundingClientRect().width, links: [...one.querySelectorAll('li > a')].map(({ hash }) => hash.split('/').at(-1)) })));
const files = git('ls-tree', '-r', '-z', '--name-only', 'main', 'docs/specs', 'docs/tasks').split('\0');
const reverted = new Set(git('log', '--format=%(trailers:key=Atelio-Revert,valueonly)', 'main').split('\n').filter(Boolean));
const merged = new Set(git('log', '--format=%(trailers:key=Atelio-Task,valueonly)', 'main').split('\n').filter((id) => id && !reverted.has(id)));
for (const { name, text, part, links } of cells) {
  // 작업이 모두 메인에 들어갔거나, 작업 없이 명세만 있는(원래 있던) 기능이 완료다
  const finished = links.filter((id) => files.filter((path) => path.startsWith('docs/tasks/')).map((path) => new RegExp(`/(${id}-\\d+)`).exec(path)?.[1]).filter(Boolean).every((task) => merged.has(task)));
  say(Math.abs(part - finished.length / links.length) < .06 && text === `${finished.length}/${links.length}`, `기능 막대 ${name}`, `그림 ${text} (${Math.round(part * 100)}%), 원본 ${finished.length}/${links.length}`);
}

// 깃 그래프: 갈래 선의 아래 끝이 갈라진 커밋의 높이에 있는지
await open('git', '.branches');
const graph = await page.evaluate(() => { const rows = [...document.querySelectorAll('.commits li')].map((row) => row.getBoundingClientRect()); const svg = document.querySelector('.branches').getBoundingClientRect(); const near = (y) => rows.findIndex((row) => y >= row.top && y <= row.bottom); return { rows: rows.length, twigs: [...document.querySelectorAll('.twig')].map((path) => { const d = path.getAttribute('d'); const low = Number(/^M\S+ (\S+?)[CV]/.exec(d)[1]); const high = path.getTotalLength() && path.getPointAtLength(path.getTotalLength()).y; return [near(svg.top + low), near(svg.top + high)]; }) }; });
const { commits } = await (await fetch(`${address}/api/game/${encodeURIComponent(game)}/git/main`)).json();
const { branches } = await (await fetch(`${address}/api/game/${encodeURIComponent(game)}/git`)).json();
const live = branches.slice(1);
const lines = [...live.map(({ base, name }) => ({ hash: name, from: base })), ...git('log', '--first-parent', '--format=%H', 'main').split('\n').slice(0, graph.rows - live.length).map((hash) => ({ hash, from: commits.find((one) => one.hash === hash)?.from }))];
const wanted = lines.flatMap(({ from }, index) => (from ? [[lines.findIndex(({ hash }) => hash === from), index]] : []));
say(JSON.stringify(graph.twigs) === JSON.stringify(wanted), '깃 갈래 선 (갈라진 줄, 합쳐진 줄)', `그림 ${JSON.stringify(graph.twigs.slice(0, 5))}, 원본 ${JSON.stringify(wanted.slice(0, 5))}, 모두 ${wanted.length}개`);
await browser.close();
console.log(bad ? `다른 것 ${bad}개` : '모두 같음');
process.exitCode = bad ? 1 : 0;
