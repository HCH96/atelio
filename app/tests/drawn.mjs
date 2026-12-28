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
  if (e.state !== 'running' || !list[index + 1]) return [];
  const [start, end] = [Date.parse(e.at), Date.parse(list[index + 1].at)];
  return (talk.includes(e.step) ? [[start, end]] : loops.map(([a, b]) => [Math.max(a, start), Math.min(b, end)]).filter(([a, b]) => b > a)).map(([a, b]) => ({ id: e.task ?? e.feature, step: e.step, start: a, end: b }));
}));
const total = parts.reduce((sum, { start, end }) => sum + end - start, 0);

await open('profile', '.lanes');
// 시간 줄: 제목에 적힌 구간과 길이를 읽고, 막대 너비 / 줄 너비가 구간 길이 비율과 같은지
const lanes = await page.evaluate(() => [...document.querySelectorAll('a.lane')].flatMap((row) => { const whole = row.querySelector('.lane-track').getBoundingClientRect(); return [...row.querySelectorAll('i.work')].map((bar) => { const box = bar.getBoundingClientRect(); return { id: row.querySelector('.id')?.textContent ?? decodeURIComponent(row.hash.split('/').at(-1)), left: (box.left - whole.left) / whole.width, width: box.width / whole.width, whole: whole.width }; }); }));
// 화면이 고른 때를 원본에서도 찾는다: 10분 넘게 쉬면 끊고, 둘 이상 함께 돈 마지막 때
const sessions = [];
for (const part of [...parts].sort((a, b) => a.start - b.start)) { const last = sessions.at(-1); if (last && part.start - last.end < 600_000) { last.end = Math.max(last.end, part.end); last.parts.push(part); } else sessions.push({ start: part.start, end: part.end, parts: [part] }); }
const together = (list) => Math.max(...list.map(({ start }) => new Set(list.filter((one) => one.start <= start && one.end > start).map(({ id }) => id)).size));
const now = sessions.findLast(({ parts: list }) => together(list) > 1) ?? sessions.at(-1);
const inside = (list) => list.reduce((sum, { start, end }) => sum + end - start, 0) / (now.end - now.start);
for (const [id, list] of Map.groupBy(now.parts, ({ id }) => id)) {
  const drawn = lanes.filter((one) => one.id === id || (id === 'F00' && one.id === 'meet'));
  const width = drawn.reduce((sum, one) => sum + one.width + 1 / one.whole, 0);
  say(Math.abs(width - inside(list)) < .004 * Math.max(1, drawn.length) && Math.abs(Math.min(...drawn.map(({ left }) => left)) - (Math.min(...list.map(({ start }) => start)) - now.start) / (now.end - now.start)) < .005, `시간 줄 ${id}`, `그림 ${(width * 100).toFixed(1)}%, 원본 ${(inside(list) * 100).toFixed(1)}%`);
}
const most = Number(/(\d+)개/.exec(await page.locator('.lanes-box .below').innerText())?.[1]);
say(most === together(now.parts), '한 번에 가장 많이 돈 것', `그림 ${most}개, 원본 ${together(now.parts)}개`);

// 비중: 너비 비율과 글자
const steps = [...Map.groupBy(parts, ({ step }) => step).values()].map((list) => list.reduce((sum, { start, end }) => sum + end - start, 0) / total).sort((a, b) => b - a);
const share = await page.evaluate(() => [...document.querySelectorAll('.share li')].map((one) => ({ width: one.getBoundingClientRect().width, text: one.querySelector('b').textContent })));
const wide = share.reduce((sum, { width }) => sum + width, 0);
const named = steps.filter((part) => part >= .07).slice(0, 5);
share.slice(0, named.length).forEach(({ width, text }, index) => say(Math.abs(width / wide - steps[index]) < .02 && text === (steps[index] < .01 ? '1% 미만' : `${Math.round(steps[index] * 100)}%`), `비중 ${index + 1}번째`, `그림 ${(width / wide * 100).toFixed(1)}% "${text}", 원본 ${(steps[index] * 100).toFixed(1)}%`));

// 날짜 막대: 가장 긴 날에 견준 높이
const dayOf = (at) => { const day = new Date(at); return `${day.getMonth() + 1}.${day.getDate()}`; };
const byDay = {};
for (const { start, end } of parts) for (let at = start; at < end;) { const next = new Date(at); next.setHours(24, 0, 0, 0); const stop = Math.min(end, next.getTime()); byDay[dayOf(at)] = (byDay[dayOf(at)] ?? 0) + stop - at; at = stop; }
const days = await page.evaluate(() => { const one = document.querySelector('figure.days'); return one ? [...one.querySelectorAll('button')].map((bar) => ({ day: bar.querySelector('small').textContent, high: bar.querySelector('i').getBoundingClientRect().height })) : []; });
const top = Math.max(...Object.values(byDay)); const tall = Math.max(...days.map(({ high }) => high));
for (const { day, high } of days) say(Math.abs(high / tall - (byDay[day] ?? 0) / top) < .02, `날짜 막대 ${day}`, `그림 ${(high / tall * 100).toFixed(0)}%, 원본 ${((byDay[day] ?? 0) / top * 100).toFixed(0)}%`);
if (!days.length) say(Object.keys(byDay).length < 2, '날짜 막대', `하루치뿐이라 그리지 않음, 원본 ${Object.keys(byDay).length}일`);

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
const order = [...live.map(({ base, name }) => ({ hash: name, from: base })), ...git('log', '--first-parent', '--format=%H', 'main').split('\n').slice(0, graph.rows - live.length).map((hash) => ({ hash, from: commits.find((one) => one.hash === hash)?.from }))];
const wanted = order.flatMap(({ from }, index) => (from ? [[order.findIndex(({ hash }) => hash === from), index]] : []));
say(JSON.stringify(graph.twigs) === JSON.stringify(wanted), '깃 갈래 선 (갈라진 줄, 합쳐진 줄)', `그림 ${JSON.stringify(graph.twigs.slice(0, 5))}, 원본 ${JSON.stringify(wanted.slice(0, 5))}, 모두 ${wanted.length}개`);
await browser.close();
console.log(bad ? `다른 것 ${bad}개` : '모두 같음');
process.exitCode = bad ? 1 : 0;
