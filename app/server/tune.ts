// 고칠 값을 플레이하면서 직접 맞춰 본다. 게임 파일은 그대로 둔다. 도는 게임의 숫자를 바꾸는 방법은 엔진마다 다르다(engines/web/tune.ts).
import { relative, resolve } from 'node:path';
import { readText } from './files.ts';
import type { Game } from './projects.ts';

export interface Knob {
  name: string;
  unit: string;
  file: string;
  /** 파일에 딱 한 번 나오는 코드 조각. 그 안에 now가 한 번 들어 있다. */
  code: string;
  now: number;
  next: number;
  min: number;
  max: number;
  step: number;
}
interface Tuning { feedback: string; knobs: Knob[]; values: number[]; applied: Set<number>; from?: number[]; once?: boolean; served?: boolean }

/** C++의 `1800.f`, `0.45f`는 글자 앞까지만 숫자로 본다. */
const TAIL = '(?=\\.?[fF]?(?![\\w.]))';
const NUMBER = new RegExp(`(?<![\\w.$])-?(?:\\d+\\.\\d+|\\d+|\\.\\d+)${TAIL}`, 'g');
export const numberAt = (code: string, value: number): RegExpExecArray | undefined => {
  const found = [...code.matchAll(NUMBER)].filter(([text]) => Number(text) === value);
  return found.length === 1 ? found[0] : undefined;
};
/** 코드 조각의 숫자만 새 값으로. `1.4f`의 소수점은 지킨다. C++에서 `2f`는 틀린 글자다. */
export function changed(code: string, now: number, value: number): string | undefined {
  const found = numberAt(code, now);
  if (!found) return undefined;
  const end = found.index + found[0].length;
  const text = String(value);
  return `${code.slice(0, found.index)}${found[0].includes('.') && !text.includes('.') ? `${text}.0` : text}${code.slice(end)}`;
}
/** 딱 한 번 나오고, 양 끝의 숫자가 더 긴 숫자의 일부가 아니다. */
export const once = (text: string, part: string): boolean => {
  const around = part === '' ? [] : text.split(part);
  return around.length === 2 && !(/[\d.]$/.test(part) && /^(?:\d|\.\d)/.test(around[1])) && !(/^[\d.]/.test(part) && /[\d.]$/.test(around[0]));
};

/** AI가 적은 것 중에 정말로 바꿔 끼울 수 있는 것만 남긴다. */
export function usable(game: Pick<Game, 'root'>, knobs: Knob[], files: RegExp, most = 3): Knob[] {
  return knobs.filter((knob) => {
    const { file, code, now, next, min, max, step } = knob;
    const inside = relative(game.root, resolve(game.root, file));
    if (inside === '' || inside.startsWith('..') || !files.test(file)) return false;
    return once(readText(resolve(game.root, file)) ?? '', code) && numberAt(code, now) !== undefined && step > 0 && min < max && now >= min && now <= max && next >= min && next <= max;
  }).slice(0, most);
}

/** 숫자만 바뀐 코드 조각을 다시 찾아 지금 값으로 고쳐 준다. 숫자 앞에 이름이 있을 때만 따라간다. `min(70,`처럼 이름이 없으면 다른 숫자에 이어질 수 있다. */
export function followed<T extends Knob>(text: string, knob: T): T[] {
  if (once(text, knob.code)) return [knob];
  const found = numberAt(knob.code, knob.now);
  if (!found || !/[\w$\])'"]\s*[:=]\s*$/.test(knob.code.slice(0, found.index))) return [];
  const plain = (part: string): string => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const seen = [...text.matchAll(new RegExp(`${plain(knob.code.slice(0, found.index))}(-?(?:\\d+\\.\\d+|\\d+|\\.\\d+))${TAIL}${plain(knob.code.slice(found.index + found[0].length))}`, 'g'))];
  if (seen.length !== 1) return [];
  const now = Number(seen[0][1]);
  return [{ ...knob, code: seen[0][0], now, next: now, min: Math.min(knob.min, now), max: Math.max(knob.max, now) }];
}

const tunings = new Map<string, Tuning>();

/** from은 게임이 켜질 때 넣을 값. 찍은 장면까지 옛 값으로 갔다가 거기서 바꿀 때 쓴다. once면 다음에 켤 때는 게임 그대로 둔다. */
export function startTuning(game: Game, feedback: string, knobs: Knob[], more: { from?: number[]; once?: boolean } = {}): void {
  tunings.set(game.id, { feedback, knobs, values: knobs.map(({ next }) => next), applied: new Set(), ...more });
}

/** 이미 고친 게임에서 그 숫자를 찾는다. 지금 코드에는 next가 들어 있다. */
export function settled(game: Game, knobs: Knob[], files: RegExp): Knob[] {
  return usable(game, knobs.flatMap((knob) => {
    const found = numberAt(knob.code, knob.now);
    if (!found) return [];
    return [{ ...knob, code: `${knob.code.slice(0, found.index)}${knob.next}${knob.code.slice(found.index + found[0].length)}`, now: knob.next }];
  }), files);
}
export const stopTuning = (game: Game): void => { tunings.delete(game.id); };
export function setTuning(game: Game, values: number[], back = false): void {
  const tuning = tunings.get(game.id);
  if (!tuning) return;
  tuning.values = clamp(tuning.knobs, values);
  tuning.from = back ? tuning.knobs.map(({ now }) => now) : undefined;
}
export const clamp = (knobs: Knob[], values: number[]): number[] => knobs.map(({ min, max, next }, index) => { const value = Number(values[index] ?? next); return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : next; });
export function tuningOf(game: Game): { feedback: string; values: number[]; applied: number[] } | undefined {
  const tuning = tunings.get(game.id);
  return tuning && { feedback: tuning.feedback, values: tuning.values, applied: [...tuning.applied] };
}

/** 엔진이 도는 게임에 넣을 것 */
export const knobsFor = (id: string): Tuning | undefined => tunings.get(id);
/** 게임을 새로 켤 때 넣을 값. 한 번만 쓰기로 한 값은 두 번째부터 버린다. */
export function valuesFor(id: string): number[] | undefined {
  const tuning = tunings.get(id);
  if (!tuning) return undefined;
  if (tuning.once && tuning.served) { tunings.delete(id); return undefined; }
  tuning.served = true;
  return tuning.from ?? tuning.values;
}
