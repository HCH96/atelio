// 그림으로 보여 주는 부품. 모두 진짜 기록으로 그리고, 누르면 그 작업이나 기능으로 간다.
import { useEffect, useLayoutEffect, useRef, useState } from './vendor/preact.js';
import { html, Mark } from './core.js';

// ---- 이어진 선 ----

/** 상자 안에서 data-node가 붙은 것들을 선으로 잇는다. links는 [먼저 끝날 것, 다음 것] */
export function Edges({ links, lit, down }) {
  const svg = useRef();
  const [lines, setLines] = useState([]);
  const draw = () => {
    const box = svg.current?.parentElement;
    if (!box) return;
    const zero = box.getBoundingClientRect();
    const place = (id) => { const one = box.querySelector(`[data-node="${id}"]`)?.getBoundingClientRect(); return one && one.width > 0 ? { id, left: one.left - zero.left, right: one.right - zero.left, top: one.top - zero.top, bottom: one.bottom - zero.top, x: (one.left + one.right) / 2 - zero.left, y: (one.top + one.bottom) / 2 - zero.top } : undefined; };
    const all = [...new Set(links.flat())].map(place).filter(Boolean);
    const low = Math.max(0, ...all.map(({ bottom }) => bottom)) + 14;
    // 사이에 다른 카드가 있으면 그 뒤로 지나가지 않고 바깥으로 돌아간다.
    const blocked = (a, b) => all.some((one) => one !== a && one !== b && (down ? one.top > a.bottom && one.bottom < b.top : one.left > a.right && one.right < b.left && one.top < Math.max(a.y, b.y) + 4 && one.bottom > Math.min(a.y, b.y) - 4));
    const next = links.flatMap(([from, to]) => {
      const [a, b] = [all.find(({ id }) => id === from), all.find(({ id }) => id === to)];
      if (!a || !b) return [];
      const flat = (x1, y1, x2, y2) => { const bend = Math.max(14, Math.abs(x2 - x1) / 2) * Math.sign(x2 - x1 || 1); return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`; };
      const d = down ? (blocked(a, b) && a.x > zero.width / 2 + 20 ? `M${a.right} ${a.y}C${zero.width} ${a.y} ${zero.width} ${a.y} ${zero.width} ${a.y + 20}V${b.y - 20}C${zero.width} ${b.y} ${zero.width} ${b.y} ${b.right + 3} ${b.y}` : blocked(a, b) ? `M${a.left} ${a.y}C${a.left - 22} ${a.y} ${b.left - 22} ${b.y} ${b.left - 3} ${b.y}` : `M${a.x} ${a.bottom}C${a.x} ${(a.bottom + b.top) / 2} ${b.x} ${(a.bottom + b.top) / 2} ${b.x} ${b.top - 3}`)
        : b.left >= a.right && blocked(a, b) ? `M${a.x} ${a.bottom}C${a.x} ${low} ${a.x + 10} ${low} ${a.x + 24} ${low}H${b.x - 24}C${b.x - 10} ${low} ${b.x} ${low} ${b.x} ${b.bottom + 3}` : b.left >= a.right ? flat(a.right, a.y, b.left - 3, b.y) : a.left >= b.right ? flat(a.left, a.y, b.right + 3, b.y)
        : a.bottom + 20 >= b.top && b.top >= a.bottom ? `M${a.x} ${a.bottom}V${b.top - 3}` : `M${a.left} ${a.y}C${a.left - 22} ${a.y} ${b.left - 22} ${b.y} ${b.left - 3} ${b.y}`;
      return [{ from, to, d, back: !down && (b.right <= a.left || (b.left < a.right && a.bottom + 20 < b.top)) }];
    });
    setLines((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  useLayoutEffect(draw);
  useEffect(() => {
    const watch = new ResizeObserver(draw);
    watch.observe(svg.current.parentElement);
    return () => watch.disconnect();
  }, []);
  return html`<svg class="edges" ref=${svg} aria-hidden="true"><defs><marker id="tip" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L6 3L0 6z" /></marker></defs>${lines.map(({ from, to, d, back }) => html`<path key=${`${from} ${to}`} class=${`${lit && (lit === from || lit === to) ? 'lit' : ''} ${back ? 'back' : ''}`} d=${d} marker-end="url(#tip)" />`)}</svg>`;
}

/** 자리가 바뀐 카드는 있던 곳에서 새 자리로 미끄러진다. 다른 칸으로 넘어간 것이 눈에 보인다. */
export function useSlide() {
  const box = useRef();
  const was = useRef(new Map());
  useLayoutEffect(() => {
    const zero = box.current?.getBoundingClientRect();
    if (!zero) return;
    const now = new Map();
    for (const one of box.current.querySelectorAll('[data-node]')) {
      const { left, top } = one.getBoundingClientRect();
      const [x, y] = [left - zero.left, top - zero.top];
      const old = was.current.get(one.dataset.node);
      now.set(one.dataset.node, { x, y, width: zero.width });
      if (old && old.width === zero.width && Math.abs(old.x - x) > 30 && !matchMedia('(prefers-reduced-motion: reduce)').matches) one.animate([{ transform: `translate(${old.x - x}px, ${old.y - y}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
    was.current = now;
  });
  return box;
}

// ---- 작업이 나뉘고 이어지는 모양 ----

const NARROW = 136;
/** 먼저 끝나야 하는 것이 왼쪽. 같은 세로줄은 함께 돌 수 있다. known은 이 묶음 밖의 선행 작업을 찾을 때 쓴다. */
export function TaskGraph({ tasks, known = [], card }) {
  const [over, setOver] = useState();
  const [wide, setWide] = useState(true);
  const box = useRef();
  const own = new Map(tasks.map((task) => [task.id, task]));
  const outside = [...new Set(tasks.flatMap(({ depends }) => depends))].filter((id) => !own.has(id)).map((id) => ({ ...(known.find((task) => task.id === id) ?? { id, title: '' }), depends: [], outside: true }));
  const all = new Map([...outside, ...tasks].map((task) => [task.id, task]));
  const depth = new Map();
  const deep = (id) => { if (!depth.has(id)) { depth.set(id, 0); depth.set(id, 1 + Math.max(-1, ...all.get(id).depends.filter((one) => all.has(one)).map(deep))); } return depth.get(id); };
  const layers = [];
  for (const id of all.keys()) (layers[deep(id)] ??= []).push(all.get(id));
  // 옆으로 다 들어가지 않으면 위에서 아래로 흐른다. 잘린 카드가 없게 한다.
  const count = layers.length;
  useLayoutEffect(() => {
    const measure = () => setWide(box.current.clientWidth >= count * NARROW + (count - 1) * 28);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [count]);
  return html`<div class=${`graph ${wide ? '' : 'down'} ${layers.every(({ length }) => length === 1) ? 'even' : ''} ${tasks.some(({ id, depends }) => depends.some((one) => all.has(one) && deep(id) - deep(one) > 1)) ? 'skip' : ''}`} ref=${box} onMouseOver=${(event) => setOver(event.target.closest('[data-node]')?.dataset.node)} onMouseLeave=${() => setOver()}><${Edges} links=${tasks.flatMap(({ id, depends }) => depends.map((from) => [from, id]))} lit=${over} down=${!wide} />
    ${layers.map((layer, index) => html`<ol key=${index} class="layer">${layer.map((task) => html`<li key=${task.id} data-node=${task.id} class=${`node ${task.outside ? 'outside' : ''}`}>${task.outside ? html`<span class="node-head"><span class="id">${task.id}</span><span class="kind" title="먼저 끝나야 하는 작업">선행</span>${task.status && html`<${Mark} status=${task.status} />`}</span><b>${task.title || '기존 작업'}</b>` : card(task)}</li>`)}</ol>`)}</div>`;
}

// ---- 브랜치가 갈라지고 합쳐지는 모양 ----

const STEP = 14;
/** rows는 위가 새것. { key, main, from, tone }   main이 아니면 아직 살아 있는 브랜치다. from은 갈라진 줄의 key */
export function BranchLines({ rows, height, chosen }) {
  const at = new Map(rows.map(({ key }, index) => [key, index]));
  const busy = []; // 줄마다 어디까지 차 있는지
  const branches = rows.flatMap((row, index) => {
    if (!row.from) return [];
    const end = at.get(row.from) ?? rows.length;
    let lane = busy.findIndex((until) => until <= index);
    if (lane < 0) lane = busy.length;
    busy[lane] = end;
    return [{ ...row, index, end, lane: lane + 1 }];
  });
  const x = (lane) => 9 + lane * STEP;
  const y = (index) => index * height + height / 2;
  const first = Math.max(0, rows.findIndex(({ main }) => main));
  const half = height / 2;
  return html`<svg class="branches" width=${x(busy.length) + 8} height=${rows.length * height} aria-hidden="true"><path class="trunk" d=${`M${x(0)} ${y(first)}V${y(rows.length - 1)}`} />
    ${branches.map(({ key, main, index, end, lane, tone }) => { const [left, right] = [x(0), x(lane)]; const cut = end >= rows.length; const low = cut ? rows.length * height : y(end) - Math.min(half, height * .5);
      return html`<path key=${key} class=${`twig ${tone} ${lane % 2 ? '' : 'far'} ${key === chosen ? 'on' : ''}`} d=${`${cut ? `M${right} ${low}` : `M${left} ${y(end)}C${left} ${y(end) - half * .7} ${right} ${y(end) - half * .3} ${right} ${low}`}V${main ? y(index) + half : y(index)}${main ? `C${right} ${y(index) + half * .3} ${left} ${y(index) + half * .7} ${left} ${y(index)}` : ''}`} />`; })}
    ${rows.map(({ key, main, tone, off }, index) => { const lane = main ? 0 : branches.find((one) => one.key === key)?.lane ?? 1; return html`<circle key=${key} class=${`${main ? tone ?? '' : `tip ${tone}`} ${off ? 'off' : ''} ${key === chosen ? 'on' : ''}`} cx=${x(lane)} cy=${y(index)} r=${key === chosen ? 5.5 : 4} />`; })}</svg>`;
}

export const TaskHead = ({ task }) => html`<span class="node-head"><span class="id">${task.id}</span>${task.status && html`<${Mark} status=${task.status} />`}</span>`;
