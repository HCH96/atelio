// 고칠 값을 플레이하면서 직접 맞춰 본다. 게임 파일은 그대로 두고, 게임에 보내는 코드에서 그 숫자만 바꿔 끼운다.
import { basename, relative, resolve } from 'node:path';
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

const NUMBER = /(?<![\w.$])-?(?:\d+\.?\d*|\.\d+)(?![\w.])/g;
const numberAt = (code: string, value: number): RegExpExecArray | undefined => {
  const found = [...code.matchAll(NUMBER)].filter(([text]) => Number(text) === value);
  return found.length === 1 ? found[0] : undefined;
};
/** 딱 한 번 나오고, 양 끝의 숫자가 더 긴 숫자의 일부가 아니다. */
const once = (text: string, part: string): boolean => {
  const around = part === '' ? [] : text.split(part);
  return around.length === 2 && !(/[\d.]$/.test(part) && /^(?:\d|\.\d)/.test(around[1])) && !(/^[\d.]/.test(part) && /[\d.]$/.test(around[0]));
};

/** AI가 적은 것 중에 정말로 바꿔 끼울 수 있는 것만 남긴다. */
export function usable(game: Game, knobs: Knob[], most = 3): Knob[] {
  return knobs.filter((knob) => {
    const { file, code, now, next, min, max, step } = knob;
    const inside = relative(game.root, resolve(game.root, file));
    if (inside === '' || inside.startsWith('..') || !/\.(?:[cm]?[jt]sx?|html?)$/.test(file)) return false;
    return once(readText(resolve(game.root, file)) ?? '', code) && numberAt(code, now) !== undefined && step > 0 && min < max && now >= min && now <= max && next >= min && next <= max;
  }).slice(0, most);
}

/** 숫자만 바뀐 코드 조각을 다시 찾아 지금 값으로 고쳐 준다. 숫자 앞에 이름이 있을 때만 따라간다. `min(70,`처럼 이름이 없으면 다른 숫자에 이어질 수 있다. */
export function followed<T extends Knob>(text: string, knob: T): T[] {
  if (once(text, knob.code)) return [knob];
  const found = numberAt(knob.code, knob.now);
  if (!found || !/[\w$\])'"]\s*[:=]\s*$/.test(knob.code.slice(0, found.index))) return [];
  const plain = (part: string): string => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const seen = [...text.matchAll(new RegExp(`${plain(knob.code.slice(0, found.index))}(-?(?:\\d+\\.?\\d*|\\.\\d+))(?![\\w.])${plain(knob.code.slice(found.index + found[0].length))}`, 'g'))];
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
export function settled(game: Game, knobs: Knob[]): Knob[] {
  return usable(game, knobs.flatMap((knob) => {
    const found = numberAt(knob.code, knob.now);
    if (!found) return [];
    return [{ ...knob, code: `${knob.code.slice(0, found.index)}${knob.next}${knob.code.slice(found.index + found[0].length)}`, now: knob.next }];
  }));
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

/** 게임보다 먼저 실행될 값. 없으면 빈 글자 */
export function tuningScript(game: Game): string {
  const tuning = tunings.get(game.id);
  if (!tuning) return '';
  if (tuning.once && tuning.served) { tunings.delete(game.id); return ''; }
  tuning.served = true;
  return `<script>window.__atelioKnobs=${JSON.stringify(tuning.from ?? tuning.values)};</script>`;
}

/** 숫자 하나를 바깥에서 바꿀 수 있는 코드로 바꾼다. `speed: 320`처럼 이름이 붙은 값은 게임이 읽을 때마다 새 값이 나온다. */
export function patchKnob(code: string, now: number, index: number): string {
  const found = numberAt(code, now)!;
  const read = `(globalThis.__atelioKnobs?.[${index}] ?? ${now})`;
  const before = code.slice(0, found.index);
  const after = code.slice(found.index + found[0].length);
  const [, lead, name] = /^([\s\S]*?)([A-Za-z_$][\w$]*)\s*:\s*$/.exec(before) ?? [];
  // 묶음 안의 값일 때만. 삼항 연산자의 `a ? b : 3`은 이름이 앞의 물음표에 걸리므로 뺀다.
  if (name && /^\s*(?:,|\}|$)/.test(after) && !lead.includes('?') && /(?:^|[{,\n])\s*$/.test(lead)) {
    return `${lead}get ${name}() { return ${read}; }, set ${name}(value) { Object.defineProperty(this, '${name}', { value, writable: true, enumerable: true, configurable: true }); }${after}`;
  }
  return `${before}${read}${after}`;
}

/** 이 주소의 코드에 맞출 값이 있으면 바꿔 끼운다. */
export function patchCode(game: Game, path: string, text: string): string {
  const tuning = tunings.get(game.id);
  if (!tuning) return text;
  let patched = text;
  const name = decodeURIComponent(path.split('?')[0]).split('/').at(-1) || 'index.html';
  tuning.knobs.forEach(({ file, code, now }, index) => {
    if (basename(file) !== name || !once(patched, code)) return;
    patched = patched.replace(code, () => patchKnob(code, now, index));
    tuning.applied.add(index);
  });
  return patched;
}
