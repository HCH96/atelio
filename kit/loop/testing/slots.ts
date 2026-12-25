// 동시에 도는지 볼 때 쓰는 도구
import { readEvents } from '../events.ts';

export const twoSlots = (config: any): void => { config.slots = 2; };

/** 정한 수만큼 모일 때까지 기다린다. 동시에 돌지 않으면 모이지 않아 오류가 난다. 한 번 모인 뒤에는 바로 지나간다. */
export function together(count: number): () => Promise<void> {
  let arrived = 0;
  let open = (): void => {};
  const gate = new Promise<void>((done) => { open = done; });
  return async () => {
    arrived += 1;
    if (arrived >= count) open();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error(`${count}개가 동시에 돌지 않음`)), 30_000); });
    await Promise.race([gate, late]).finally(() => clearTimeout(timer));
  };
}

/** 작업마다 처음 일하기 시작한 시각과 합쳐진 시각 */
export function spans(root: string): Record<string, { start: number; end: number }> {
  const result: Record<string, { start: number; end: number }> = {};
  for (const event of readEvents(root).events) {
    if (event.type !== 'state' || !event.task) continue;
    const at = Date.parse(event.at);
    if (event.state === 'running') result[event.task] ??= { start: at, end: Infinity };
    if (event.state === 'done') result[event.task].end = at;
  }
  return result;
}

export const startOf = (root: string, id: string): number => spans(root)[id].start;
