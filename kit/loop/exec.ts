// 다른 프로그램을 실행하고 출력을 모은다.
import { spawn, spawnSync } from 'node:child_process';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ExecOptions {
  cwd: string;
  timeoutMs: number;
  input?: string;
  env?: Record<string, string>;
  /** 출력이 나올 때마다 부른다. 끝나기 전에 무엇을 하는지 볼 때 쓴다. */
  onOutput?: (chunk: Buffer) => void;
}

function start(command: string, args: string[], shell: boolean, options: ExecOptions): Promise<ExecResult> {
  return new Promise((done) => {
    // 루프가 node --test 안에서 돌아도, 프로젝트의 테스트가 그 일부로 취급되지 않게 한다.
    const { NODE_TEST_CONTEXT: _, ...inherited } = process.env;
    const child = spawn(command, args, { cwd: options.cwd, env: { ...inherited, ...options.env }, shell, windowsHide: true });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    let spawnError = '';
    const timer = setTimeout(() => {
      timedOut = true;
      // Windows에서는 자식이 띄운 프로세스까지 함께 끝내야 한다.
      if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
      else child.kill('SIGKILL');
    }, options.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => { stdout.push(chunk); options.onOutput?.(chunk); });
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.stdin.on('error', () => {}); // 입력을 다 읽기 전에 끝난 경우. 결과는 종료 코드로 판단한다.
    child.on('error', (error) => { spawnError = error.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({
        code: timedOut || spawnError ? -1 : (code ?? -1),
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8') + spawnError,
        timedOut,
      });
    });
    child.stdin.end(options.input ?? '');
  });
}

export const exec = (command: string, args: string[], options: ExecOptions): Promise<ExecResult> => start(command, args, false, options);

/** 설정에 적은 명령 한 줄을 셸로 실행한다. */
export const execShell = (line: string, options: ExecOptions): Promise<ExecResult> => start(line, [], true, options);

// 터미널 색 코드는 AI에게 넘길 필요가 없다.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

export function outputText(result: ExecResult): string {
  const text = `${result.stdout}\n${result.stderr}`.replace(ANSI, '').trim();
  return result.timedOut ? `${text}\n(제한 시간을 넘겨 중단함)` : text;
}

/** 출력의 마지막 부분만 남긴다. */
export const tail = (text: string, lines: number): string => text.split(/\r?\n/).filter((line) => line.trim()).slice(-lines).join('\n');
