// Atelio.exe를 만든다. 사용법: npm run build:app   결과는 Atelio/Atelio.exe
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packager } from '@electron/packager';
import { chromium } from '../../kit/node_modules/playwright-core/index.mjs';

const here = import.meta.dirname;
const root = join(here, '../..');

/** 그림 하나로 아이콘 파일을 만든다. ico는 크기별 PNG를 묶은 것이다. */
async function icons() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage();
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = [];
  for (const size of sizes) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${readFileSync(join(here, 'icon.svg'), 'utf8')}`);
    images.push(await page.screenshot({ omitBackground: true }));
  }
  await browser.close();
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  images.forEach((image, index) => {
    const entry = 6 + 16 * index;
    head.writeUInt8(sizes[index] % 256, entry);
    head.writeUInt8(sizes[index] % 256, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(image.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += image.length;
  });
  writeFileSync(join(here, 'icon.ico'), Buffer.concat([head, ...images]));
  writeFileSync(join(here, 'icon.png'), images.at(-1));
}

if (!existsSync(join(here, 'icon.ico'))) await icons();
const out = mkdtempSync(join(tmpdir(), 'atelio-app-'));
const [made] = await packager({
  dir: here, out, name: 'Atelio', platform: 'win32', arch: 'x64', icon: join(here, 'icon.ico'), electronVersion: JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version,
  asar: true, prune: false, ignore: [/build\.mjs$/, /icon\.svg$/], win32metadata: { FileDescription: 'Atelio', ProductName: 'Atelio', CompanyName: 'Atelio' }, quiet: true,
});
const target = join(root, 'Atelio');
const old = join(root, '.atelio/old-app');
rmSync(old, { recursive: true, force: true });
if (existsSync(target)) {
  try {
    mkdirSync(join(root, '.atelio'), { recursive: true });
    renameSync(target, old);
  } catch {
    rmSync(out, { recursive: true, force: true });
    console.error('Atelio가 켜져 있어 바꿀 수 없음. 창을 닫거나 트레이에서 끝낸 뒤 다시 실행하기');
    process.exit(1);
  }
}
try {
  renameSync(made, target);
} catch {
  cpSync(made, target, { recursive: true });
}
rmSync(old, { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
// 폴더를 열지 않아도 되게 맨 위에 바로 가기를 둔다.
const link = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $env:ATELIO_ROOT 'Atelio.lnk'));$s.TargetPath=(Join-Path $env:ATELIO_ROOT 'Atelio\\Atelio.exe');$s.WorkingDirectory=$env:ATELIO_ROOT;$s.Save()`;
spawnSync('powershell.exe', ['-NoProfile', '-Command', link], { env: { ...process.env, ATELIO_ROOT: root }, windowsHide: true });
console.log(`만듦: ${join(target, 'Atelio.exe')}`);
