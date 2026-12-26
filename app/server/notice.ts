// 회의와 기획에서 내 차례가 되면 키트의 설정대로 알린다. 윈도우 알림은 앱이 창을 보고 있는지 알고 직접 띄우므로, 여기서는 디스코드만 보낸다.
// 작업의 질문, 승인, 실패는 루프가 키트의 알림으로 직접 보낸다.
import { createNotifier, type Notice } from '../../kit/loop/notify.ts';
import { configOf, type Game } from './games.ts';
import { meets } from './meet.ts';
import { plans } from './plan.ts';
import { feedbacks } from './fix.ts';

const seen = new Map<string, Map<string, string>>();
const WORDS: Record<string, string> = { 'meet asking': '회의에서 물어볼 것이 있음', 'meet failed': '회의가 멈춤', 'plan asking': '기획에서 물어볼 것이 있음', 'plan ready': '기획 승인 필요', 'plan failed': '기획이 멈춤', 'fix ready': '고칠 내용 승인 필요', 'fix failed': '원인을 찾다가 멈춤' };

/** 생각하다가 내 차례로 바뀐 것 */
export function turned(old: Map<string, string> | undefined, now: Map<string, { status: string; title: string; waits: boolean }>): Notice[] {
  if (!old) return [];
  return [...now].flatMap(([key, { status, title, waits }]) => {
    const words = WORDS[`${key.split(' ')[0]} ${status}`];
    return old.get(key) === 'thinking' && words && !waits ? [{ kind: 'needs-human' as const, title: words, body: title }] : [];
  });
}

export function noticeTurns(game: Game): void {
  const now = new Map([
    ...meets(game).map(({ id, status, title, retryAt }) => [`meet ${id}`, { status, title, waits: retryAt !== undefined }] as const),
    ...plans(game).map(({ id, status, title, retryAt }) => [`plan ${id}`, { status, title, waits: retryAt !== undefined }] as const),
    ...feedbacks(game).filter(({ from, auto }) => from !== 'meet' && !auto).map(({ id, status, text, retryAt }) => [`fix ${id}`, { status, title: text, waits: retryAt !== undefined }] as const),
  ]);
  const notices = turned(seen.get(game.id), now);
  seen.set(game.id, new Map([...now].map(([key, { status }]) => [key, status])));
  if (notices.length === 0) return;
  const { notify } = configOf(game);
  if (notify.type !== 'discord') return;
  const send = createNotifier(notify, (line) => console.error(`${game.id}: ${line}`));
  for (const notice of notices) void send({ ...notice, body: `${game.name}: ${notice.body}` });
}
