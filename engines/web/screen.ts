// 웹 게임을 띄우고 확인한다. 브라우저는 새로 받지 않고 설치된 Edge나 Chrome을 쓴다.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Browser, Page } from '../../kit/node_modules/playwright-core/index.d.ts';
import type { Config } from '../../kit/loop/config.ts';
import { tail } from '../../kit/loop/exec.ts';
import { leavePort, SCREEN_FILE, SHOTS_FOLDER, takePort, type Opened, type ScreenDriver, type Shot } from '../common.ts';
import type { Size } from '../ratio.ts';
import { ratioOf } from './ratio.ts';

const KIT = join(import.meta.dirname, '../../kit');
const SERVER = join(KIT, 'loop/server.ts');
const { chromium } = createRequire(join(KIT, 'package.json'))('playwright-core') as typeof import('../../kit/node_modules/playwright-core/index.d.ts');
const START_TIMEOUT_MS = 60_000;

/** 워크트리의 화면을 띄운다. 뜨지 않으면 오류를 낸다. */
async function start(screen: NonNullable<Config['screen']>, folder: string, logFile: string): Promise<Opened> {
  const number = await takePort();
  const port = String(number);
  const url = screen.url.replaceAll('{port}', port);
  mkdirSync(dirname(logFile), { recursive: true });
  const log = createWriteStream(logFile);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const child = spawn(process.execPath, [SERVER, screen.start.replaceAll('{port}', port)], {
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
    leavePort(number);
  };
  for (const until = Date.now() + START_TIMEOUT_MS; Date.now() < until && !closed;) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (closed) break; // 같은 주소의 다른 서버가 답한 것이다.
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
async function capture(folder: string, name: string, actions: string[], steady: boolean, { w, h }: Size): Promise<Shot> {
  const { url } = JSON.parse(readFileSync(join(folder, SCREEN_FILE), 'utf8')) as { url: string };
  // 저장값은 처음 열 때 한 번만 넣는다. 그래야 새로고침한 뒤에 게임이 저장한 값이 보인다.
  const first = actions.findIndex((action) => !action.startsWith('store:'));
  const opened = first < 0 ? actions.length : first;
  const localStorage = actions.slice(0, opened).map(pair).map(([key, value]) => ({ name: key, value }));
  const browser = await launch();
  try {
    const page = await browser.newPage({
      viewport: { width: w, height: h }, storageState: { cookies: [], origins: [{ origin: new URL(url).origin, localStorage }] },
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
    return { file, errors, text: (await page.innerText('body')).slice(0, 2000) };
  } finally {
    await browser.close();
  }
}

export const driver: ScreenDriver = {
  actions: '[store:키=>값] [open:?주소 뒷부분] [click:선택자] [point:x,y] [fill:선택자=>글자] [press:키] [hold:키=>밀리초] [run:자바스크립트] [wait:밀리초] [reload]',
  guide: [
    '새 브라우저로 첫 화면을 열어 조작한 뒤 찍는다.',
    '조작은 적은 순서대로 한다. `store`는 첫 화면을 열기 전에 localStorage에 넣는 값이라 맨 앞에 적는다. 새로고침은 `reload`로 한다. `press:F5`로는 되지 않는다.',
    '값에 큰따옴표가 있으면 `"store:save=>{\\"level\\":10}"`처럼 쓴다. 키와 저장 형식은 프로젝트의 저장 코드에서 확인한다.',
    '누를 버튼이 없는 캔버스 게임이면 `point:640,360`, `hold:KeyD=>500`, `open:?주소값`, `run:게임이 내놓은 객체를 바꾸는 코드`로 확인할 장면을 만든다. `run`은 화면을 찍을 때만 쓰고 게임 코드에는 남기지 않는다.',
    '선택자에 빈칸이 있으면 조작 전체를 큰따옴표로 감싼다.',
  ],
  start, capture, ratioOf,
};
