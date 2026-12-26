// Atelio 앱. 자기 창과 작업 표시줄 아이콘, 트레이, 알림을 맡고, 일은 app/server의 서버가 한다.
// 서버는 터미널 창 없이 자식으로 켜고 앱과 함께 끝낸다. 루프는 키트가 따로 떼어 켜므로 앱을 닫아도 계속 돈다.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron';

/** exe가 어디 있든, 위로 올라가며 서버가 있는 폴더를 찾는다. */
function findRoot() {
  for (let folder = process.env.ATELIO_ROOT ?? dirname(process.execPath); ; folder = dirname(folder)) {
    if (existsSync(join(folder, 'app/server/main.ts'))) return folder;
    if (dirname(folder) === folder) break;
  }
  const here = join(import.meta.dirname, '../..');
  return existsSync(join(here, 'app/server/main.ts')) ? here : undefined;
}

const root = findRoot();
/** 창의 색도 화면과 같은 곳(app/web/theme.css)에서 읽는다. */
const colorOf = (name) => (root && new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(readFileSync(join(root, 'app/web/theme.css'), 'utf8'))?.[1]) || '#000000';
/** 시험할 때 쓴다. 창, 트레이, 알림, 소리를 하나도 내지 않고 화면 밖에서 그린다. */
const HIDDEN = process.env.ATELIO_HIDDEN === '1';
app.setAppUserModelId('Atelio.Workshop');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// 다른 창에 가려져도 계속 그린다. 멈추면 옛 장면이 찍힌다.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
if (root) app.setPath('userData', process.env.ATELIO_WINDOW ?? join(root, '.atelio/window'));

/** 루프가 부르는 알림: Atelio.exe --toast <종류> <제목> <내용> <게임 폴더> */
function toastOf(argv) {
  const at = argv.indexOf('--toast');
  if (at < 0) return undefined;
  const [, title = '', body = '', folder = ''] = argv.slice(at + 1);
  return { title, body, folder };
}

let window;
let tray;
let server;
let address;
let quitting = false;
const shown = new Set(); // 보낸 알림. 놓아 버리면 나중에 알림 센터에서 눌러도 반응하지 않는다.
const icon = () => nativeImage.createFromPath(join(import.meta.dirname, 'icon.png'));

function fail(message) {
  if (HIDDEN) { console.error(message); return app.exit(1); }
  dialog.showErrorBox('Atelio를 켤 수 없어요', message);
  app.exit(1);
}

function startServer(port = Number(process.env.ATELIO_PORT ?? 4700)) {
  return new Promise((done, reject) => {
    const child = spawn('node', [join(root, 'app/server/main.ts')], { cwd: root, windowsHide: true, env: { ...process.env, ATELIO_CHILD: '1', ATELIO_PORT: String(port) } });
    server = child;
    let text = '';
    child.on('error', (error) => reject(new Error(error.code === 'ENOENT' ? 'Node.js 24 이상이 필요해요. nodejs.org에서 설치한 뒤 다시 켜 주세요.' : error.message)));
    const read = (chunk) => {
      text = (text + chunk).slice(-8000);
      const ready = /ATELIO (http:\S+)/.exec(text);
      if (ready) done(ready[1]);
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    child.on('exit', (code) => {
      if (/이미 쓰고 있음/.test(text) && port < 4900) startServer(port + 100).then(done, reject);
      else if (!address) reject(new Error(text.trim().split('\n').slice(-12).join('\n') || `서버가 바로 꺼졌어요 (${code})`));
      else if (!quitting) {
        // 서버가 죽어도 기록은 파일에 있다. 다시 켜고 화면을 새로 연다.
        startServer(port).then((url) => { address = url; window?.loadURL(`${url}${window.webContents.getURL().replace(/^[^#]*/, '')}`); }, (error) => fail(error.message));
      }
    });
  });
}

// ---- 방금 전 8초 ----

const EVERY = 125;
const KEPT = 8000;
let frames = [];
let watching;
function watch(rect) {
  clearInterval(watching);
  if (!rect) return;
  frames = [];
  let busy = false;
  watching = setInterval(async () => {
    if (busy || !window || !(HIDDEN || (window.isVisible() && window.isFocused()))) return;
    busy = true;
    try {
      const at = Date.now();
      const zoom = window.webContents.getZoomFactor();
      const image = await window.webContents.capturePage(Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value * zoom)])));
      if (!image.isEmpty()) frames = [...frames.filter((frame) => at - frame.at < KEPT), { at, picture: image.toJPEG(82) }];
    } catch { /* 창이 닫히는 중이면 담지 않는다. */ } finally { busy = false; }
  }, EVERY);
}

/** 알림을 보낸 게임의 작업 화면. 폴더 이름과 게임 번호는 다를 수 있어 서버에 묻는다. */
async function placeOf(folder) {
  const { projects } = await fetch(`${address}api/home`).then((answer) => answer.json());
  const same = (one) => resolve(one).toLowerCase() === resolve(folder).toLowerCase();
  const game = projects.find(({ root }) => root && same(root));
  return game ? `#/${encodeURIComponent(game.id)}/work` : '';
}

function open(to = '') {
  if (window) {
    if (HIDDEN) return void (to && window.webContents.send('go', to));
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    if (to) window.webContents.send('go', to);
    return;
  }
  window = new BrowserWindow({
    width: 1400, height: 880, minWidth: 820, minHeight: 560, title: 'Atelio', icon: icon(), backgroundColor: colorOf('bg'), show: false,
    titleBarStyle: 'hidden', titleBarOverlay: { color: colorOf('bg'), symbolColor: colorOf('text'), height: 51 },
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), backgroundThrottling: false, spellcheck: false, offscreen: HIDDEN },
  });
  if (HIDDEN) window.webContents.setAudioMuted(true); else window.once('ready-to-show', () => window.show());
  window.loadURL(`${address}${to}`);
  const { webContents } = window;
  webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event) => { if (!event.url.startsWith(address)) event.preventDefault(); });
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const zoom = input.control && { '=': 0.5, '+': 0.5, '-': -0.5, 0: -webContents.getZoomLevel() }[input.key];
    if (zoom !== undefined && zoom !== false) {
      webContents.setZoomLevel(Math.max(-3, Math.min(4, webContents.getZoomLevel() + zoom)));
      event.preventDefault();
    } else if (input.key === 'F11') window.setFullScreen(!window.isFullScreen());
  });
  // 창이 따로 뜨는 게임을 게임 자리에 붙여 두려고, 앱 창이 움직이면 화면에 알린다.
  for (const name of ['move', 'resize', 'show', 'hide', 'minimize', 'restore', 'focus', 'enter-full-screen', 'leave-full-screen']) window.on(name, () => { if (!window.isDestroyed()) window.webContents.send('window', name); });
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
    // 하는 일이 있으면 트레이에 남아 알림을 받고, 없으면 완전히 끝낸다.
    fetch(`${address}api/busy`).then((answer) => answer.json()).then(({ busy }) => { if (!busy) app.quit(); }, () => app.quit());
  });
}

function toast({ title, body, to, folder }) {
  if (HIDDEN) return console.log(`알림: ${title} ${body ?? ''} ${to ?? ''}`);
  if (window?.isFocused() && window.isVisible() && !window.isMinimized()) return; // 보고 있으면 화면에 이미 나온다. 내려 둔 창도 isFocused가 참일 때가 있다.
  const note = new Notification({ title, body, icon: icon() });
  shown.add(note);
  if (shown.size > 30) shown.delete(shown.values().next().value);
  note.on('click', async () => { shown.delete(note); open(to ?? (folder ? await placeOf(folder).catch(() => '') : '')); });
  note.show();
}

// 두 번째 실행의 argv는 순서가 바뀔 수 있어서 읽은 값을 따로 넘긴다.
if (!app.requestSingleInstanceLock({ note: toastOf(process.argv) })) app.quit();
else if (!root) app.whenReady().then(() => fail('Atelio 폴더를 찾을 수 없어요. exe는 Atelio 폴더 안에 두어야 해요.'));
else {
  app.on('second-instance', (_, _argv, _folder, { note } = {}) => {
    // 이 신호는 윈도우 메시지를 처리하는 도중에 온다. 그 안에서 띄운 알림은 오류도 없이 사라져서 한 박자 뒤에 띄운다.
    if (note) setTimeout(toast, 50, note);
    else if (address) open();
  });
  // 화면을 확대했으면 화면의 좌표와 창의 좌표가 다르다.
  ipcMain.handle('capture', async (_, rect) => {
    const zoom = window.webContents.getZoomFactor();
    return (await window.webContents.capturePage(Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value * zoom)])))).toDataURL();
  });
  /** 화면의 한 부분이 모니터의 어디인지와 이 창의 번호. 진짜 픽셀로 준다. */
  ipcMain.handle('place', (_, rect) => {
    const zoom = window.webContents.getZoomFactor();
    const content = window.getContentBounds();
    const { x, y, width, height } = screen.dipToScreenRect(window, { x: Math.round(content.x + rect.x * zoom), y: Math.round(content.y + rect.y * zoom), width: Math.round(rect.width * zoom), height: Math.round(rect.height * zoom) });
    const handle = window.getNativeWindowHandle();
    return { x, y, w: width, h: height, owner: String(handle.length > 4 ? handle.readBigUInt64LE() : handle.readUInt32LE()), shown: window.isVisible() && !window.isMinimized() };
  });
  ipcMain.on('front', () => { if (HIDDEN) return; window?.show(); window?.focus(); window?.webContents.focus(); });
  ipcMain.on('watch', (_, rect) => watch(rect));
  ipcMain.handle('rewind', () => frames.map(({ at, picture }) => ({ at, image: `data:image/jpeg;base64,${picture.toString('base64')}` })));
  ipcMain.on('notify', (_, note) => toast(note));
  ipcMain.handle('pick-folder', async (_, title) => (await dialog.showOpenDialog(window, { title, properties: ['openDirectory', 'createDirectory'] })).filePaths[0]);
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => server?.stdin.end());

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    address = await startServer();
    if (HIDDEN) return open();
    tray = new Tray(icon().resize({ width: 16, height: 16 }));
    tray.setToolTip('Atelio');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: '열기', click: () => open() }, { label: '끝내기 (루프는 계속 돌아요)', click: () => app.quit() }]));
    tray.on('click', () => open());
    const note = toastOf(process.argv);
    if (!note) return open();
    // 앱이 꺼져 있을 때 루프가 알림만 띄우려고 켠 것이다. 누르지 않으면 조용히 끝낸다.
    toast(note);
    setTimeout(() => { if (!window) app.quit(); }, 60_000);
  }).catch((error) => fail(error.message));
}
