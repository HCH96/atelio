// 화면을 띄우고 확인한다. 루프는 서버를 켜고 끄고, 구현 AI는 이 파일을 명령으로 실행해 화면을 찍는다.
// 브라우저는 새로 받지 않고 설치된 Edge나 Chrome을 쓴다.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { Config } from './config.ts';
import { tail } from './exec.ts';

/** 워크트리 안에서 화면 주소와 찍은 화면을 두는 곳. .workflow/는 커밋되지 않는다. */
export const SCREEN_FILE = '.workflow/screen.json';
export const SHOTS_FOLDER = '.workflow/screens';

/** 화면을 찍기 전에 할 수 있는 조작. 늘리면 atelio-tasks 스킬에도 적는다. */
export const ACTIONS = '[store:키=>값] [open:?주소 뒷부분] [click:선택자] [point:x,y] [fill:선택자=>글자] [press:키] [hold:키=>밀리초] [run:자바스크립트] [wait:밀리초] [reload]';

const START_TIMEOUT_MS = 60_000;

/** 구현 AI에게 알려 줄 명령의 앞부분 */
export const screenCommand = `node "${join(import.meta.dirname, 'screen.ts').replaceAll('\\', '/')}"`;

/** 이 루프가 띄운 서버의 포트. 서버가 아직 포트를 잡기 전에 다른 슬롯이 같은 번호를 받지 않게 한다. */
const usedPorts = new Set<number>();

const freePort = (): Promise<number> => new Promise((done, fail) => {
  const server = createServer();
  server.on('error', fail);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => done(port));
  });
});

/** 워크트리의 화면을 띄운다. 뜨지 않으면 오류를 낸다. */
export async function startScreen(screen: NonNullable<Config['screen']>, folder: string, logFile: string): Promise<{ url: string; stop: () => Promise<void> }> {
  let number = await freePort();
  while (usedPorts.has(number)) number = await freePort();
  usedPorts.add(number);
  const port = String(number);
  const url = screen.url.replaceAll('{port}', port);
  rmSync(join(folder, SCREEN_FILE), { force: true });
  mkdirSync(dirname(logFile), { recursive: true });
  const log = createWriteStream(logFile);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const child = spawn(process.execPath, [join(import.meta.dirname, 'server.ts'), screen.start.replaceAll('{port}', port)], {
    cwd: folder, env, windowsHide: true,
    detached: true, // Windows는 부모가 꺼지면 붙어 있는 자식도 바로 끝낸다. 떼어 두어야 server.ts가 서버를 정리할 수 있다.
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.stdin.on('error', () => {});
  let closed = false;
  const ended = new Promise<void>((done) => {
    child.on('close', () => {
      closed = true;
      log.end(() => done());
    });
  });
  const stop = async (): Promise<void> => {
    child.stdin.end();
    await ended;
    usedPorts.delete(number);
  };
  for (const until = Date.now() + START_TIMEOUT_MS; Date.now() < until && !closed;) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (closed) break; // 같은 주소의 다른 서버가 답한 것이다.
      mkdirSync(join(folder, SHOTS_FOLDER), { recursive: true });
      writeFileSync(join(folder, SCREEN_FILE), JSON.stringify({ url }));
      return { url, stop };
    } catch {
      await new Promise((done) => { setTimeout(done, 200); });
    }
  }
  await stop();
  throw new Error(`화면 서버가 뜨지 않음: ${screen.start}\n${tail(readFileSync(logFile, 'utf8').trim(), 20)}`);
}

async function launch(): Promise<Browser> {
  const errors: string[] = [];
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel });
    } catch (error) {
      errors.push(`${channel}: ${String(error).split('\n')[0]}`);
    }
  }
  throw new Error(`Edge나 Chrome을 띄울 수 없음\n${errors.join('\n')}`);
}

/** "store:키=>값"처럼 두 값을 받는 조작을 나눈다. */
function pair(action: string): [string, string] {
  const [, left, right] = /^\w+:([\s\S]+?)=>([\s\S]*)$/.exec(action) ?? [];
  if (left === undefined) throw new Error(`조작 형식이 틀림: ${action}`);
  return [left, right];
}

async function act(page: Page, action: string): Promise<void> {
  if (action === 'reload') {
    await page.reload();
    return;
  }
  const [, name, value] = /^(\w+):([\s\S]+)$/.exec(action) ?? [];
  if (name === 'click') await page.click(value, { timeout: 5000 });
  else if (name === 'open') await page.goto(new URL(value, page.url()).href);
  else if (name === 'point') {
    const [x, y] = value.split(',').map(Number);
    if (![x, y].every(Number.isFinite)) throw new Error(`조작 형식이 틀림: ${action}`);
    await page.mouse.click(x, y);
  } else if (name === 'hold') {
    const [key, time] = pair(action);
    await page.keyboard.down(key);
    await page.waitForTimeout(Math.min(Number(time) || 0, 10_000));
    await page.keyboard.up(key);
  } else if (name === 'run') await page.evaluate(value);
  else if (name === 'press') await page.keyboard.press(value);
  else if (name === 'wait') await page.waitForTimeout(Math.min(Number(value) || 0, 10_000));
  else if (name === 'fill') await page.fill(...pair(action), { timeout: 5000 });
  else if (name === 'store') throw new Error('store는 다른 조작보다 앞에 적는다. 첫 화면을 열기 전에 넣는 값이다');
  else throw new Error(`모르는 조작: ${action}`);
}

/** 새 브라우저에서 첫 화면을 열고 조작한 뒤 화면을 찍는다. */
export async function capture(folder: string, name: string, actions: string[], { steady = false } = {}): Promise<{ file: string; errors: string[]; text: string }> {
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) throw new Error('화면 이름은 글자, 숫자, -, _만 쓴다');
  const setting = join(folder, SCREEN_FILE);
  if (!existsSync(setting)) throw new Error('루프가 화면을 띄워 두지 않았음');
  const { url } = JSON.parse(readFileSync(setting, 'utf8')) as { url: string };
  // 저장값은 처음 열 때 한 번만 넣는다. 그래야 새로고침한 뒤에 게임이 저장한 값이 보인다.
  const first = actions.findIndex((action) => !action.startsWith('store:'));
  const opened = first < 0 ? actions.length : first;
  const localStorage = actions.slice(0, opened).map(pair).map(([key, value]) => ({ name: key, value }));
  const browser = await launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 }, storageState: { cookies: [], origins: [{ origin: new URL(url).origin, localStorage }] },
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      // 아이콘은 브라우저가 알아서 요청하는 것이라 화면의 잘못이 아니다.
      if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) errors.push(message.text());
    });
    // 전후를 견줄 때는 난수를 고정하고, 옛 화면에 없는 버튼을 누르지 못해도 거기까지의 화면을 찍는다.
    if (steady) await page.addInitScript('{ let s = 7; Math.random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }');
    await page.goto(url);
    for (const action of actions.slice(opened)) {
      try {
        await act(page, action);
      } catch (error) {
        if (!steady) throw error;
        errors.push(`${action}: ${String(error).split('\n')[0]}`);
      }
    }
    await page.waitForTimeout(300);
    const file = `${name}.png`;
    await page.screenshot({ path: join(folder, SHOTS_FOLDER, file) });
    writeFileSync(join(folder, SHOTS_FOLDER, `${name}.json`), JSON.stringify(actions)); // 같은 조작으로 고치기 전 화면도 찍을 수 있게 남긴다.
    return { file, errors, text: (await page.innerText('body')).slice(0, 2000) };
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const [name, ...actions] = process.argv.slice(2);
  try {
    if (!name) throw new Error(`사용법: node screen.ts <화면 이름> ${ACTIONS}`);
    const { file, errors, text } = await capture(process.cwd(), name, actions);
    console.log(`찍음: ${SHOTS_FOLDER}/${file}\n화면 오류: ${errors.join(' / ') || '없음'}\n화면의 글자:\n${text}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
