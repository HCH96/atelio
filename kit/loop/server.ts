// 화면 확인용 서버를 띄우고, 부른 쪽이 끝나면 함께 끝낸다.
// 루프가 강제로 꺼져도 서버가 남지 않게, 입력이 끊기는 것을 부모가 끝난 신호로 쓴다.
// 사용법: node loop/server.ts "<명령>"
import { spawn, spawnSync } from 'node:child_process';

const child = spawn(process.argv[2], { shell: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, detached: process.platform !== 'win32' });

function stop(): void {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
  else process.kill(-child.pid!, 'SIGKILL');
}

child.on('exit', (code) => process.exit(code ?? 1));
process.stdin.on('end', stop).on('error', stop).resume();
