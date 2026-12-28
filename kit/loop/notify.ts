// 사람에게 알림을 보낸다. 어디로 어떻게 보내는지는 이 파일만 안다.
// 보내는 곳을 바꾸려면 아래 createNotifier에서 다른 Notifier를 돌려주면 된다.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { NotifyConfig } from './config.ts';

export interface Notice {
  kind: 'merged' | 'needs-human' | 'finished' | 'stopped';
  title: string;
  body?: string;
}

/** 알림은 실패해도 오류를 내지 않는다. 알림 때문에 루프가 멈추면 안 된다. */
export type Notifier = (notice: Notice) => Promise<void>;

/** 윈도우 알림. 오래 떠 있지 않게 따로 띄우고 기다리지 않는다. 다른 프로그램이 대신 띄우게 하려면 ATELIO_TOAST에 그 실행 파일을 적는다. */
export function windowsToast(env: NodeJS.ProcessEnv, run: typeof spawn = spawn): Notifier {
  return async ({ kind, title, body = '' }) => {
    const [command, args] = env.ATELIO_TOAST ? [env.ATELIO_TOAST, ['--toast']]
      : ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'toast.ps1')]];
    try {
      const child = run(command, [...args, kind, title.slice(0, 60), body.replace(/\s+/g, ' ').slice(0, 200), process.cwd()], { windowsHide: true, detached: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
    } catch { /* 알림은 실패해도 루프가 계속 돈다. */ }
  };
}

const silent: Notifier = async () => {};

export function createNotifier(config: NotifyConfig, env: NodeJS.ProcessEnv = process.env): Notifier {
  return config.type === 'windows' && process.platform === 'win32' ? windowsToast(env) : silent;
}
