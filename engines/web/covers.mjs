// 템플릿을 실제로 띄워 고를 때 보일 그림을 다시 찍는다. 사용법: node engines/web/covers.mjs
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '../../kit/node_modules/playwright-core/index.mjs';

const PLAY = {
  topdown: async (page) => { await page.evaluate(() => { const { world } = window.__game; world.shadows.push({ x: 250, y: 160, speed: 60 }, { x: 720, y: 470, speed: 70 }); world.score = 7; world.time = 9; }); await page.keyboard.down('d'); await page.waitForTimeout(500); },
  platformer: async (page) => { await page.keyboard.down('d'); await page.waitForTimeout(900); await page.keyboard.down('Space'); await page.waitForTimeout(260); },
  puzzle: async (page) => { await page.evaluate(() => { window.__game.puzzle.solved = true; }); await page.keyboard.press('Space'); await page.waitForTimeout(400); },
  empty: async () => {},
};
const here = join(import.meta.dirname, 'templates');
const browser = await chromium.launch({ channel: 'msedge' });
let port = 4890;
for (const name of readdirSync(here).filter((entry) => existsSync(join(here, entry, 'template.json')))) {
  const folder = mkdtempSync(join(tmpdir(), 'atelio-cover-'));
  cpSync(join(here, '_common'), folder, { recursive: true });
  cpSync(join(here, name), folder, { recursive: true });
  writeFileSync(join(folder, 'index.html'), readFileSync(join(folder, 'index.html'), 'utf8').replaceAll('{{이름}}', name));
  const server = spawn(process.execPath, ['tools/serve.mjs', String(port += 1)], { cwd: folder, windowsHide: true });
  await new Promise((done) => { setTimeout(done, 600); });
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.on('pageerror', (error) => console.error(name, error.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForTimeout(400);
  await PLAY[name]?.(page);
  await page.screenshot({ path: join(here, name, 'cover.png') });
  await page.close();
  server.kill();
  await new Promise((done) => { server.once('exit', done); });
  rmSync(folder, { recursive: true, force: true });
}
await browser.close();
