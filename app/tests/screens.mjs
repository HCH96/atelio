// 켜져 있는 앱의 모든 화면을 보통 크기와 가장 작은 크기로 찍고, 깨진 곳을 찾는다.
// 사용법: Atelio.exe --remote-debugging-port=9333 으로 켠 뒤  node app/tests/screens.mjs <저장할 폴더> [게임 번호…]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(new URL('../../kit/package.json', import.meta.url))('playwright-core');
const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error('저장할 폴더를 적어 주세요');
mkdirSync(folder, { recursive: true });
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP ?? 9333}`);
const page = browser.contexts()[0].pages().find((one) => one.url().startsWith('http://127.0.0.1:'));
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const get = (path) => page.evaluate((one) => fetch(`/api/${one}`).then((answer) => answer.json()), path);

/** 화면 밖으로 나간 것, 잘려서 못 읽는 단추, 흐려서 안 읽히는 글자 */
const broken = () => page.evaluate(() => {
  const found = [];
  const seen = (one) => { const box = one.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(one).visibility !== 'hidden' && !one.closest('.sr'); };
  const name = (one) => `${one.tagName.toLowerCase()}${one.className && typeof one.className === 'string' ? `.${one.className.split(' ')[0]}` : ''} "${(one.innerText ?? '').trim().slice(0, 24)}"`;
  const light = (color) => { const [r, g, b] = color.match(/[\d.]+/g).map((value) => { const part = value / 255; return part <= .03928 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const under = (one) => { for (let at = one; at; at = at.parentElement) { const style = getComputedStyle(at); if (style.backgroundImage !== 'none') return undefined; const parts = style.backgroundColor.match(/[\d.]+/g); if (parts.length === 3 || Number(parts[3]) === 1) return style.backgroundColor; if (Number(parts[3]) > 0) return undefined; } return 'rgb(255,255,255)'; };
  const cut = (one) => { for (let at = one.parentElement; at; at = at.parentElement) if (getComputedStyle(at).overflowX !== 'visible') return at !== document.body && at.getBoundingClientRect().right <= innerWidth + 1; return false; };
  if (document.documentElement.scrollWidth > innerWidth + 1) found.push('화면이 옆으로 밀림');
  for (const one of document.querySelectorAll('body *')) {
    if (!seen(one)) continue;
    const box = one.getBoundingClientRect();
    if (box.right > innerWidth + 1 && !one.closest('svg') && !cut(one)) found.push(`오른쪽으로 나감: ${name(one)}`);
    if (one.matches('button, .btn') && one.scrollWidth > one.clientWidth + 2 && getComputedStyle(one).textOverflow !== 'ellipsis') found.push(`단추 글자가 넘침: ${name(one)}`);
    if (![...one.childNodes].some((node) => node.nodeType === 3 && node.data.trim()) || one.disabled || one.closest('[disabled]')) continue;
    if (parseFloat(getComputedStyle(one).fontSize) < 12) found.push(`글자가 너무 작음: ${name(one)}`);
    for (let at = one; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < .7) { found.push(`글자가 반투명해서 흐림: ${name(one)}`); break; }
    const back = under(one);
    if (!back) continue;
    const [a, b] = [light(getComputedStyle(one).color), light(back)].sort((x, y) => y - x);
    if ((a + .05) / (b + .05) < 4.5) found.push(`글자가 흐림(${((a + .05) / (b + .05)).toFixed(1)}): ${name(one)}`);
  }
  return [...new Set(found)].slice(0, 6);
});

const { games, protos } = await get('home');
const places = [['시작', '#/'], ['새 프로젝트', '#/-/new'], ['새 프로젝트 유니티', '#/-/new', '.engines .flip button:nth-child(2)'], ['새 프로젝트 언리얼', '#/-/new', '.engines .flip button:nth-child(3)'], ['기존 게임 열기', '#/-/open'], ['새 게임 아이디어', '#/-/ideas']];
for (const { id, name } of games.filter((game) => only.length === 0 || only.includes(game.id))) {
  const at = (rest) => `#/${encodeURIComponent(id)}/${rest}`;
  const state = await get(`game/${encodeURIComponent(id)}`);
  places.push(...[['플레이', 'play'], ['만드는 중', 'loop'], ['아이디어', 'ideas'], ['기능', 'features'], ['걸린 시간', 'time'], ['설정', 'settings']].map(([title, rest]) => [`${id}-${title}`, at(rest)]));
  if (state.tasks.length > 0) places.push([`${id}-작업 자세히`, at('loop'), '.made > button']);
  for (const [index, talk] of state.talks.entries()) places.push([`${id}-기획 ${index + 1}`, at(`plan/${talk.id}`)]);
}
for (const [index, proto] of protos.entries()) places.push([`프로토타입 ${index + 1}`, `#/-/proto/${proto.id}`]);

const size = await page.evaluate(() => [outerWidth, outerHeight]);
let bad = 0;
for (const [label, width, height] of [['보통', 1416, 888], ['작게', 820, 560]]) {
  await page.evaluate(([w, h]) => resizeTo(w, h), [width, height]);
  await page.waitForTimeout(500);
  for (const [name, hash, press] of places) {
    await page.evaluate((to) => { document.querySelector('dialog[open]')?.close(); location.hash = '#/x'; location.hash = to; }, hash);
    await page.waitForTimeout(name.endsWith('플레이') ? 2500 : 700);
    if (press) { await page.locator(press).first().click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(700); }
    const image = await page.evaluate(() => window.atelio.capture({ x: 0, y: 0, width: innerWidth, height: innerHeight }));
    writeFileSync(join(folder, `${name}-${label}.png`), Buffer.from(image.split(',')[1], 'base64'));
    const problems = [...await broken(), ...errors.splice(0).map((text) => `오류: ${text}`)];
    if (problems.length > 0) { bad += 1; console.log(`× ${name} (${label})\n${problems.map((line) => `    ${line}`).join('\n')}`); }
  }
}
await page.evaluate(([w, h]) => { resizeTo(w, h); location.hash = '#/'; }, size);
console.log(`화면 ${places.length * 2}장, 볼 곳이 있는 화면 ${bad}장`);
process.exit(bad > 0 ? 1 : 0);
