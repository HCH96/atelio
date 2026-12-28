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
  // 달라진 곳이 여러 군데면 가장 큰 덩어리에만 동그라미를 친다. 흩어져 있거나 화면을 거의 덮으면 치지 않는다.
  const left_ = new Set(hit.map(([x, y]) => x + y * columns));
  const groups = [];
  for (const start of left_) {
    const group = [start];
    left_.delete(start);
    for (const cell of group) for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) { const next = cell + dx + dy * columns; if (left_.delete(next)) group.push(next); }
    groups.push(group);
  }
  const main = groups.sort((a, b) => b.length - a.length)[0];
  const edge = (values) => [Math.min(...values), Math.max(...values) + 1];
  const [x0, x1] = edge(main.map((cell) => cell % columns));
  const [y0, y1] = edge(main.map((cell) => Math.floor(cell / columns)));
  const clear = main.length >= hit.length * .6 && (x1 - x0) / columns < .45 && (y1 - y0) / rows < .6;
  const [left, right] = [Math.min(...hit.map(([x]) => x)), Math.max(...hit.map(([x]) => x)) + 1];
  const [top, bottom] = [Math.min(...hit.map(([, y]) => y)), Math.max(...hit.map(([, y]) => y)) + 1];
  // 보기 좋게 둘레를 두고, 화면과 같은 비율로 맞춘다.
  const part = Math.min(1, Math.max((right - left) / columns, (bottom - top) / rows) + .12);
  if (part > .8) return { same: false };
  const place = (from, to, all) => Math.max(0, Math.min(1 - part, (from + to) / 2 / all - part / 2));
  return { same: false, box: { x: place(left, right, columns), y: place(top, bottom, rows), part }, ...(clear ? { hit: { x: (x0 + x1) / 2 / columns, y: (y0 + y1) / 2 / rows, w: (x1 - x0) / columns, h: (y1 - y0) / rows } } : {}) };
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

/** 달라진 곳에 두르는 색연필. 손으로 그린 것처럼 끝이 조금 어긋난다. */
function Circle({ hit, box = { x: 0, y: 0, part: 1 } }) {
  const [x, y] = [((hit.x - box.x) / box.part) * 100, ((hit.y - box.y) / box.part) * 100];
  const [w, h] = [Math.min(47, (hit.w / box.part) * 58 + 3), Math.min(46, (hit.h / box.part) * 58 + 4)];
  const at = (turn, far = 1) => `${(x + Math.cos(turn) * w * far).toFixed(1)} ${(y + Math.sin(turn) * h * far).toFixed(1)}`;
  const points = Array.from({ length: 80 }, (_, index) => at(-2 + index * .086, .95 + index * .001));
  return html`<svg class="ring" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d=${`M${points.join('L')}`} /></svg>`;
}

/** 그림에서 달라진 곳만 크게. hit이 있으면 그곳에 동그라미를 두른다. */
export const Zoomed = ({ src, box, hit, alt }) => html`<span class="zoomed"><img onLoad=${({ target }) => { target.parentNode.style.aspectRatio = target.naturalWidth / target.naturalHeight; }} src=${src} alt=${alt} draggable=${false} style=${box ? { width: `${100 / box.part}%`, height: `${100 / box.part}%`, maxWidth: 'none', left: `${(-box.x / box.part) * 100}%`, top: `${(-box.y / box.part) * 100}%` } : {}} />${hit && html`<${Circle} hit=${hit} box=${box} />`}</span>`;
