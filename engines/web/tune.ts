// 웹 게임의 숫자를 게임을 하는 동안 바꾼다. 게임 파일은 그대로 두고, 게임에 보내는 코드에서 그 숫자만 바꿔 끼운다.
import { basename } from 'node:path';
import { knobsFor, numberAt, once, valuesFor } from '../../app/server/tune.ts';

/** 게임보다 먼저 실행될 값. 없으면 빈 글자 */
export function tuningScript(id: string): string {
  const values = valuesFor(id);
  return values ? `<script>window.__atelioKnobs=${JSON.stringify(values)};</script>` : '';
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
export function patchCode(id: string, path: string, text: string): string {
  const tuning = knobsFor(id);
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
