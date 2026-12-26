// 한 판을 적었다가 다시 흘리면 같은 자리에 오는지. 견본 게임을 진짜 브라우저로 켜서 본다.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { after, before, test } from 'node:test';

import { takePort } from '../../engines/common.ts';

const ROOT = join(import.meta.dirname, '../..');
const { chromium } = createRequire(join(ROOT, 'kit/package.json'))('playwright-core');
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const servers: Server[] = [];
const folder = mkdtempSync(join(tmpdir(), 'atelio-replay-'));
let browser: any;

/** 윈도우가 주는 빈 번호에는 크롬이 막는 5060 같은 것도 있어, 앱과 같은 함수로 고른다. */
async function listen(answer: Parameters<typeof createServer>[1]): Promise<string> {
  const port = await takePort();
  return new Promise((done) => { const server = createServer(answer); servers.push(server); server.listen(port, '127.0.0.1', () => done(`http://127.0.0.1:${port}/`)); });
}
/** 견본 게임을 켠다. change로 코드를 바꿔 끼울 수 있다. */
function open(template: string, change: (code: string) => string = (code) => code, script = ''): Promise<string> {
  const root = join(folder, template);
  if (!existsSync(root)) for (const from of ['_common', template]) cpSync(join(ROOT, 'engines/web/templates', from), root, { recursive: true });
  return listen((request, response) => {
    const path = decodeURIComponent(new URL(request.url!, 'http://x').pathname);
    if (path === '/bridge.js') return void response.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(process.env.BRIDGE ?? join(ROOT, 'engines/web/bridge.js')));
    const file = join(root, path === '/' ? 'index.html' : path);
    if (!existsSync(file)) return void response.writeHead(404).end();
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    let body: string | Buffer = readFileSync(file);
    if (type === 'text/html') body = body.toString().replace(/<head[^>]*>/i, (head) => `${head}<script src="/bridge.js"></script>${script}`);
    if (type === 'text/javascript') body = change(body.toString());
    response.writeHead(200, { 'content-type': type }).end(body);
  });
}

class Desk {
  page: any;
  async start(): Promise<this> {
    const url = await listen((_, response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<script>window.got={};onmessage=({data})=>{got[data.atelio]=data}</script>'));
    this.page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    await this.page.goto(url);
    return this;
  }
  async open(url: string, name = ''): Promise<void> {
    await this.page.evaluate(([src, name]: string[]) => { document.querySelector('iframe')?.remove(); (window as any).got = {}; const frame = document.createElement('iframe'); Object.assign(frame, { name, src, allow: 'autoplay' }); frame.style.cssText = 'width:960px;height:720px;border:0'; document.body.append(frame); }, [url, name]);
    await this.hear('loaded');
  }
  async hear(name: string): Promise<any> { await this.page.waitForFunction((key: string) => (window as any).got[key], name, { timeout: 20_000 }); return this.page.evaluate((key: string) => (window as any).got[key], name); }
  heard(name: string): Promise<boolean> { return this.page.evaluate((key: string) => Boolean((window as any).got[key]), name); }
  tell(message: unknown): Promise<void> { return this.page.evaluate((data: unknown) => document.querySelector('iframe')!.contentWindow!.postMessage(data, '*'), message); }
  world(): Promise<any> { return this.page.frames().at(-1).evaluate(() => JSON.parse(JSON.stringify((window as any).__game.world ?? (window as any).__game))); }
  /** 키를 아무렇게나 누르며 놀다가 멈춘다. */
  async play(keys: string[]): Promise<any> {
    await this.page.locator('iframe').click({ position: { x: 480, y: 360 } });
    for (const key of keys) { await this.page.keyboard.down(key); await this.page.waitForTimeout(260); await this.page.keyboard.up(key); }
    await this.tell({ atelio: 'freeze', tape: true });
    return (await this.hear('frozen')).tape;
  }
}

before(async () => { browser = await chromium.launch({ channel: 'msedge' }); });
after(async () => { await browser?.close(); for (const server of servers) { server.closeAllConnections(); server.close(); } rmSync(folder, { recursive: true, force: true }); });

for (const [template, keys] of [['topdown', ['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']], ['platformer', ['ArrowRight', 'Space', 'ArrowRight', 'ArrowLeft', 'Space']], ['puzzle', ['ArrowLeft', 'ArrowDown', 'ArrowRight']]] as const) {
  test(`${template}: 다시 흘리면 멈췄던 자리와 똑같다`, async () => {
    const desk = await new Desk().start();
    const url = await open(template);
    await desk.open(url);
    const tape = await desk.play([...keys]);
    const world = await desk.world();
    await desk.open(url, `atelio ${tape.seed} ${tape.begin}`);
    const from = Date.now();
    await desk.tell({ atelio: 'replay', ...tape, lead: 300 });
    assert.equal((await desk.hear('arrived')).taken, false);
    assert.ok(Date.now() - from < 2500, '빨리 흘러야 한다');
    assert.deepEqual(await desk.world(), world);
    // 도착하면 멈춰 있다가 아무 키나 누르면 이어진다.
    await desk.page.waitForTimeout(150);
    assert.deepEqual(await desk.world(), world);
    await desk.page.locator('iframe').focus();
    await desk.page.keyboard.press('ArrowRight');
    await desk.hear('taken');
  });
}

test('고친 값은 그 장면부터 들어가고, 켤 때만 읽는 값이면 다시 켜 달라고 한다', async () => {
  const desk = await new Desk().start();
  const plain = await open('platformer');
  await desk.open(plain);
  const tape = await desk.play(['ArrowRight', 'ArrowRight', 'Space', 'ArrowLeft']);
  const world = await desk.world();
  const script = '<script>window.__atelioKnobs=[250];</script>';
  const { patchKnob } = await import('../../engines/web/tune.ts');
  const live = await open('platformer', (text) => text.replace('speed: 250', () => patchKnob('speed: 250', 250, 0)), script);
  await desk.open(live, `atelio ${tape.seed} ${tape.begin}`);
  await desk.tell({ atelio: 'replay', ...tape, lead: 1, after: [500] });
  await desk.hear('arrived');
  const { player } = await desk.world();
  assert.ok(Math.abs(player.x - world.player.x) < 12, `그 장면까지는 옛 값으로 간다: ${player.x}, ${world.player.x}`);

  const still = await open('platformer', (text) => text.replace('speed: 250', 'speed: Number(globalThis.__atelioKnobs[0])'), script);
  await desk.open(still, `atelio ${tape.seed} ${tape.begin}`);
  await desk.tell({ atelio: 'replay', ...tape, lead: 300, after: [500] });
  await desk.hear('stale');
  assert.equal(await desk.heard('showing'), false);
});

test('달라진 장면을 만들 때 글자로 누르는 조작도 알아듣고, 없으면 못 만들었다고 한다', async () => {
  const desk = await new Desk().start();
  const page = '<div id="menu" style="position:fixed"><p>기록실 안내</p><button onclick="this.textContent=\'열림\'">전투 기록실</button></div>';
  const game = await open('platformer', undefined, page);
  const missed = async (steps: string[]): Promise<boolean> => { await desk.open(game, `atelio-scene ${JSON.stringify(steps)}`); await desk.hear('staged'); return desk.page.evaluate(() => (globalThis as any).got.staged.missed); };
  assert.equal(await missed(['store:save=>{}', 'click:text=전투 기록실']), false);
  assert.equal(await desk.page.frameLocator('iframe').locator('#menu button').textContent(), '열림');
  assert.equal(await missed(['click:button:has-text("전투 기록실")']), false);
  assert.equal(await missed(['click:text=없는 글자']), true);
});
