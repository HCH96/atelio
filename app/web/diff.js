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
  const spots = cells.map(() => [WIDTH, a.height, 0, 0]); // 칸마다 정말 달라진 점의 끝
  for (let index = 0; index < a.data.length; index += 4) {
    const gap = Math.abs(a.data[index] - b.data[index]) + Math.abs(a.data[index + 1] - b.data[index + 1]) + Math.abs(a.data[index + 2] - b.data[index + 2]);
    if (gap <= 48) continue;
    const [x, y] = [(index / 4) % WIDTH, Math.floor(index / 4 / WIDTH)];
    const cell = Math.floor(x / size) + Math.floor(y / size) * columns;
    cells[cell] += 1;
    spots[cell] = [Math.min(spots[cell][0], x), Math.min(spots[cell][1], y), Math.max(spots[cell][2], x + 1), Math.max(spots[cell][3], y + 1)];
  }
  const hit = cells.flatMap((count, index) => (count >= size * size * .12 ? [[index % columns, Math.floor(index / columns)]] : []));
  if (hit.length < 2) return { same: true };
  // 달라진 곳이 여러 군데면 가장 큰 덩어리에만 네모를 친다. 흩어져 있거나 화면을 거의 덮으면 치지 않는다.
  const left_ = new Set(hit.map(([x, y]) => x + y * columns));
  const groups = [];
  for (const start of left_) {
    const group = [start];
    left_.delete(start);
    for (const cell of group) for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) { const next = cell + dx + dy * columns; if (left_.delete(next)) group.push(next); }
    groups.push(group);
  }
  const main = groups.sort((a, b) => b.length - a.length)[0];
  const [x0, y0, x1, y1] = [0, 1, 2, 3].map((side) => (side < 2 ? Math.min : Math.max)(...main.map((cell) => spots[cell][side])) / (side % 2 ? a.height : WIDTH));
  const clear = main.length >= hit.length * .6 && x1 - x0 < .8 && y1 - y0 < .7 && (x1 - x0) * (y1 - y0) < .35;
  return { same: false, ...(clear ? { hit: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } } : {}) };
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

const percent = (value) => `${(value * 100).toFixed(2)}%`;
/** 사진과, 달라진 곳에 두르는 네모. 글자에 닿지 않게 조금 넓게 두른다. */
export const Framed = ({ src, hit, alt }) => html`<span class="framed"><img src=${src} alt=${alt} draggable=${false} />${hit && html`<i class="hit" style=${{ left: percent(Math.max(0, hit.x - .008)), top: percent(Math.max(0, hit.y - .012)), width: percent(Math.min(1, hit.w + .016)), height: percent(Math.min(1, hit.h + .024)) }}></i>`}</span>`;
