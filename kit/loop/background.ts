// 루프를 따로 떼어 켠다. 켠 터미널이나 AI 세션, 앱이 닫혀도 계속 돈다.
// 사용법 (startBackground가 부른다): node loop/background.ts <설정 파일>
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runningLoop } from './store.ts';

export const LOG_FILE = '.workflow/loop.log';
const ENDED = '루프 프로세스가 끝남';
const START_TIMEOUT_MS = 30_000;

/** 켠 세션에서만 쓰는 값. 물려주면 그 세션이 닫힌 뒤 루프의 AI 호출이 영향을 받을 수 있다. */
const SESSION_ENV = /^(CLAUDE(?!_CONFIG_DIR$)|ANTHROPIC_BASE_URL$|MCP_|NODE_TEST_CONTEXT$)/i;

// Windows에서 자식으로 띄우면 detached여도 부모가 속한 작업 묶음(job)에 남아, 앱이 닫힐 때 함께 꺼질 수 있다.
// 운영체제의 WMI가 대신 띄우게 하면 묶이지 않는다.
const WMI = `$ErrorActionPreference='Stop'
$in=[Console]::In.ReadToEnd()|ConvertFrom-Json
$startup=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0;EnvironmentVariables=[string[]]$in.env}
$made=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$in.command;CurrentDirectory=$in.folder;ProcessStartupInformation=$startup}
if($made.ReturnValue -ne 0){throw "Win32_Process.Create $($made.ReturnValue)"}`;

function launch(root: string, configFile: string): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_ENV.test(name)));
  const args = [join(import.meta.dirname, 'background.ts'), configFile];
  if (process.platform !== 'win32') {
    spawn(process.execPath, args, { cwd: root, env, detached: true, stdio: 'ignore' }).unref();
    return;
  }
  const request = JSON.stringify({
    command: [process.execPath, ...args].map((item) => `"${item}"`).join(' '), folder: root, env: Object.entries(env).map(([name, value]) => `${name}=${value}`),
  }).replace(/[^\x20-\x7e]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`); // 콘솔의 글자 설정과 상관없이 한글 경로가 그대로 간다.
  const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WMI], { input: request, encoding: 'utf8', windowsHide: true });
  if (made.status !== 0) throw new Error(`백그라운드로 켤 수 없음: ${made.error?.message ?? made.stderr.trim()}`);
}

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

/** 켜진 것을 확인하고 돌아온다. 켜자마자 끝났으면 그 출력을 돌려준다. */
export async function startBackground(root: string, configFile: string): Promise<{ pid: number } | { output: string }> {
  const log = join(root, LOG_FILE);
  rmSync(log, { force: true });
  launch(root, configFile);
  let alive = 0;
  for (const until = Date.now() + START_TIMEOUT_MS; Date.now() < until; await pause(500)) {
    const text = existsSync(log) ? readFileSync(log, 'utf8') : '';
    if (text.includes(ENDED)) return { output: text.trim() };
    const pid = runningLoop(root);
    alive = pid ? alive + 1 : 0;
    if (pid && alive >= 3) return { pid }; // 시작 조건에 걸려 바로 끝나는 경우와 구분한다.
  }
  throw new Error(`루프가 켜졌는지 확인할 수 없음. ${LOG_FILE}을 본다`);
}

if (import.meta.main) {
  const root = process.cwd();
  mkdirSync(dirname(join(root, LOG_FILE)), { recursive: true });
  const log = openSync(join(root, LOG_FILE), 'w');
  spawn(process.execPath, [join(import.meta.dirname, 'run.ts'), 'start', '--config', process.argv[2]], { cwd: root, stdio: ['ignore', log, log], windowsHide: true })
    .on('close', (code) => { writeSync(log, `\n${ENDED} (종료 코드 ${code})\n`); });
}
