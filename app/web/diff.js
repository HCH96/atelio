// 고치기 전과 뒤 그림에서 달라진 곳을 찾는다. 거의 같은 그림 둘을 나란히 두면 무엇이 바뀌었는지 알 수 없다.
import { html, useEffect, useState } from './vendor/preact.js';

const WIDTH = 320;
const known = new Map();

async function pixels(url) {
  const picture = new Image();
  picture.src = url;
  await picture.decode();
  const paper = document.createElement('canvas');
  paper.width = WIDTH;
  paper.height = Math.round((WIDTH * picture.height) / picture.width);
  const pen = paper.getContext('2d', { willReadFrequently: true });
  pen.drawImage(picture, 0, 0, paper.width, paper.height);
  return { data: pen.getImageData(0, 0, paper.width, paper.height).data, height: paper.height };
}

/** 칸으로 나눠 많이 달라진 칸만 모은다. 흩날리는 점 몇 개는 달라진 것으로 치지 않는다. */
async function compare(before, after) {
  const [a, b] = await Promise.all([pixels(before), pixels(after)]);
  if (a.height !== b.height) return { same: false };
  const size = 10;
  const columns = WIDTH / size;
  const rows = Math.ceil(a.height / size);
  const cells = new Array(columns * rows).fill(0);
  for (let index = 0; index < a.data.length; index += 4) {
    const gap = Math.abs(a.data[index] - b.data[index]) + Math.abs(a.data[index + 1] - b.data[index + 1]) + Math.abs(a.data[index + 2] - b.data[index + 2]);
    if (gap > 48) { const at = index / 4; cells[Math.floor((at % WIDTH) / size) + Math.floor(Math.floor(at / WIDTH) / size) * columns] += 1; }
  }
  const hit = cells.flatMap((count, index) => (count >= size * size * .12 ? [[index % columns, Math.floor(index / columns)]] : []));
  if (hit.length < 2) return { same: true };
  const [left, right] = [Math.min(...hit.map(([x]) => x)), Math.max(...hit.map(([x]) => x)) + 1];
  const [top, bottom] = [Math.min(...hit.map(([, y]) => y)), Math.max(...hit.map(([, y]) => y)) + 1];
  // 보기 좋게 둘레를 두고, 화면과 같은 비율로 맞춘다.
  const part = Math.min(1, Math.max((right - left) / columns, (bottom - top) / rows) + .12);
  if (part > .8) return { same: false };
  const place = (from, to, all) => Math.max(0, Math.min(1 - part, (from + to) / 2 / all - part / 2));
  return { same: false, box: { x: place(left, right, columns), y: place(top, bottom, rows), part } };
}

export function useDiff(before, after) {
  const key = before && after ? `${before} ${after}` : '';
  const [found, setFound] = useState(() => known.get(key));
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    if (!known.has(key)) known.set(key, compare(before, after).catch(() => ({ same: false })));
    Promise.resolve(known.get(key)).then((value) => { known.set(key, value); if (alive) setFound(value); });
    return () => { alive = false; };
  }, [key]);
  return found instanceof Promise ? undefined : found;
}

/** 그림에서 달라진 곳만 크게 */
export const Zoomed = ({ src, box, alt }) => html`<span class="zoomed"><img src=${src} alt=${alt} draggable=${false} style=${box ? { width: `${100 / box.part}%`, height: `${100 / box.part}%`, maxWidth: 'none', left: `${(-box.x / box.part) * 100}%`, top: `${(-box.y / box.part) * 100}%` } : {}} /></span>`;
