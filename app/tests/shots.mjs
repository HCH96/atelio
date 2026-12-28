// 여덟 화면을 큰 창과 작은 창으로 찍고, 깨진 곳을 찾는다. 창은 뜨지 않는다(headless).
// 사용법: node app/tests/shots.mjs <저장할 폴더> <서버 주소> [게임 번호] [회의 번호] [이름=주소 ...]   게임 번호가 없으면 지어낸 내용(?fake)으로 찍는다.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { broken } from './broken.mjs';

const { chromium } = createRequire(new URL('../../kit/package.json', import.meta.url))('playwright-core');
const [folder, address, game = 'lamp', meet = '', ...more] = process.argv.slice(2);
const fake = process.argv.length < 5;
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', headless: true });
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (one) => { if (one.type() === 'error' && !/404/.test(one.text())) errors.push(one.text()); });
const at = (rest) => `#/${encodeURIComponent(game)}/${rest}`;
const places = [['1-회의', at(`meet/${meet}`)], ['2-기획', at('plan')], ['3-작업', at('work')], ['4-플레이', at('play')], ['5-기능', at('features')], ['7-깃', at('git')], ['8-프로파일링', at('profile')], ['설정', at('settings')], ['프로젝트', '#/']];
if (fake) places.push(['1-회의-새로', at('meet/new')], ['2-기획-질문', at('plan/p2')], ['2-기획-쓰는-중', at('plan/p3')], ['2-기획-명세', at('plan/p1'), '.tabs button:nth-child(2)'], ['3-작업-상세', at('work/F14-02'), '.sheet-acts .btn:has-text("대화")'], ['3-작업-모두-완료', '#/puzzle/work'], ['3-작업-문서', at('work/F14-02'), '.sheet .tabs button:nth-child(2)'], ['3-작업-코드', at('work/F03-01'), '.tabs button:nth-child(4)'], ['5-기능-이야기', at('features/F09'), '.feature-head .btn'], ['6-규칙', at('rules')], ['6-규칙-대화', at('rules'), '.paper-head .btn:has-text("대화")'], ['6-규칙-순서', at('rules/order')], ['6-규칙-검사', at('rules/checks')], ['6-규칙-검사-편집', at('rules/checks'), '.check .btn:has-text("편집")'], ['6-규칙-검사-만들기', at('rules/checks'), '.checks .btn:has-text("검사 만들기")'], ['6-규칙-검사-완성', at('rules/checks'), '.checks .btn:has-text("열기")'], ['6-규칙-리뷰', at('rules/review')], ['6-규칙-점검', at('rules/check-tests')], ['8-개선-파일', at('profile'), '.warm li:nth-child(1) .btn'], ['8-개선-크기', at('profile'), '.warm li:nth-child(2) .btn'], ['8-개선-테스트', at('profile'), '.warm li:nth-child(3) .btn'], ['8-개선-지난', at('profile'), '.pf-past > summary'], ['8-프로파일링-토큰', at('profile/tokens')], ['8-프로파일링-병목', at('profile/slow')], ['8-프로파일링-루프', at('profile/runs')], ['8-프로파일링-작업', at('profile/slow'), '.pf-bars.long button'], ['8-프로파일링-검증', at('profile/check')], ['8-프로파일링-시험', at('profile/check'), '.pf-box details.trial summary'], ['새-프로젝트', '#/-/new'], ['기존-게임-열기', '#/-/open']);
for (const one of more) places.push([one.slice(0, one.indexOf('=')), at(one.slice(one.indexOf('=') + 1))]);
let bad = 0;
for (const [label, width, height] of [['큰-창', 1600, 950], ['작은-창', 820, 560]]) {
  await page.setViewportSize({ width, height });
  for (const [name, hash, press] of places) {
    await page.goto(`${address}${fake ? '?fake' : ''}${hash}`);
    await page.reload();
    await page.waitForTimeout(/플레이|프로토타입/.test(name) ? 4000 : 700);
    await page.locator('.loading').first().waitFor({ state: 'detached', timeout: 4000 }).catch(() => {});
    if (press) { await page.locator(press).first().click({ timeout: 2000 }); await page.waitForTimeout(400); }
    await page.screenshot({ path: join(folder, `${name}-${label}.png`) });
    const problems = [...await page.evaluate(broken), ...errors.splice(0).map((text) => `오류: ${text}`)];
    if (problems.length > 0) { bad += 1; console.log(`× ${name} (${label})\n${problems.map((line) => `    ${line}`).join('\n')}`); }
  }
}
await browser.close();
console.log(`화면 ${places.length * 2}장, 볼 곳이 있는 화면 ${bad}장`);
