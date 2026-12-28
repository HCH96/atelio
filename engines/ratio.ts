// 게임 화면의 비율. 플레이 화면의 자리, AI가 찍는 크기, 새 게임의 창 크기가 모두 여기서 나온다.
export const RATIOS = {
  '16:9': { w: 1280, h: 720 },
  '16:10': { w: 1280, h: 800 },
  '4:3': { w: 1024, h: 768 },
  '9:16': { w: 720, h: 1280 },
} as const;
export type Ratio = keyof typeof RATIOS;
export interface Size { w: number; h: number }
export const RATIO_NAMES = Object.keys(RATIOS) as Ratio[];
/** 정하지 않은 게임 */
export const USUAL: Ratio = '16:9';
export const sizeOf = (ratio: Ratio = USUAL): Size => RATIOS[ratio];

/** 게임에 적힌 창 크기와 같은 비율. 조금 다른 것(1366×768)까지만 같다고 본다. */
export function nearest(w: number, h: number): Ratio | undefined {
  if (!(w > 0 && h > 0)) return undefined;
  return RATIO_NAMES.find((name) => Math.abs((w / h) / (RATIOS[name].w / RATIOS[name].h) - 1) < 0.02);
}
