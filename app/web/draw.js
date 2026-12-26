// 그림으로 보여 주는 부품. 모두 진짜 기록으로 그리고, 누르면 그 작업이나 기능으로 간다.
import { useEffect, useLayoutEffect, useRef, useState } from './vendor/preact.js';
import { clock, count, html, Icon, link, Mark, span, Track } from './core.js';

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

// ---- 시간 ----

const KINDS = { work: '실행', human: '내 대기', wait: '대기 (끊긴 구간은 루프 꺼짐)' };
const RANGE = 10 * 60_000;
/** 쉬지 않고 이어진 때끼리 묶는다. */
export function sessionsOf(lanes) {
  const found = [];
  for (const part of lanes.filter(({ kind }) => kind === 'work').sort((a, b) => a.start - b.start)) {
    const last = found.at(-1);
    if (last && part.start - last.end < RANGE) last.end = Math.max(last.end, part.end); else found.push({ start: part.start, end: part.end });
  }
  return found;
}
/** 한 번에 가장 많이 겹쳐 돈 작업 수 */
export const mostAtOnce = (parts) => Math.max(0, ...parts.map(({ start }) => new Set(parts.filter((one) => one.start <= start && one.end > start).map(({ id }) => id)).size));

/** 작업마다 한 줄. 위아래로 겹친 구간이 동시에 실행 시간이다. */
export function Lanes({ game, lanes, at, pick }) {
  const sessions = sessionsOf(lanes);
  const [tip, setTip] = useState();
  // 처음에는 여러 작업이 함께 돈 가장 최근 때를 보여 준다.
  const busy = sessions.findLastIndex((one) => mostAtOnce(lanes.filter(({ kind, start, end }) => kind === 'work' && end > one.start && start < one.end)) > 1);
  const now = sessions[Math.min(at ?? (busy < 0 ? Infinity : busy), sessions.length - 1)];
  if (!now) return null;
  const index = sessions.indexOf(now);
  const own = lanes.filter(({ start, end }) => end > now.start && start < now.end);
  const works = own.filter(({ kind }) => kind === 'work');
  const rows = [...Map.groupBy(own, ({ id }) => id)].filter(([, list]) => list.some(({ kind }) => kind === 'work')).map(([id, list]) => ({ id, list, first: Math.min(...list.filter(({ kind }) => kind === 'work').map(({ start }) => start)) })).sort((a, b) => a.first - b.first);
  const long = now.end - now.start || 1;
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 240].map((minutes) => minutes * 60_000).find((size) => long / size <= 7) ?? 480 * 60_000;
  const ticks = [];
  for (let time = Math.ceil(now.start / step) * step; time < now.end; time += step) if ((time - now.start) / long < .96) ticks.push(time);
  const place = (time) => Math.max(0, Math.min(100, ((time - now.start) / long) * 100));
  const say = ({ what, title, start, end, open }) => `${what} ${clock(start)}~${open ? '지금' : clock(end)}, ${span(end - start)} · ${title}`;
  const day = new Date(now.start);
  return html`<section class="lanes-box"><header class="section-head"><h2>타임라인</h2><span class="turn-page"><button type="button" class="icon" aria-label="이전 구간" title="이전 구간" disabled=${index === 0} onClick=${() => pick(index - 1)}><${Icon} of="←" /></button><span class="number">${day.getMonth() + 1}월 ${day.getDate()}일 ${clock(now.start)}~${clock(now.end)}</span><button type="button" class="icon" aria-label="다음 구간" title="다음 구간" disabled=${index === sessions.length - 1} onClick=${() => pick(index + 1)}><${Icon} of="›" /></button></span></header>
    <p class="below" aria-live="polite">${tip ?? html`<span class="legend">${Object.entries(KINDS).filter(([kind]) => own.some((part) => part.kind === kind)).map(([kind, name]) => html`<span><i class=${kind}></i>${name}</span>`)}</span><span>최대 동시 실행 ${mostAtOnce(works)}개</span>`}</p>
    <div class="lanes" onMouseLeave=${() => setTip()}><div class="lane axis"><span></span><span class="lane-track">${ticks.map((time) => html`<b style=${{ left: `${place(time)}%` }}>${clock(time)}</b>`)}</span></div>${rows.map(({ id, list }) => html`<a class="lane" key=${id} href=${id.includes('-') ? link(game, 'work', id) : id === 'F00' ? link(game, 'meet') : link(game, 'features', id)}><span class="lane-name">${id.includes('-') && html`<span class="id">${id}</span>`}${list[0].title}</span><span class="lane-track">${ticks.map((time) => html`<u style=${{ left: `${place(time)}%` }}></u>`)}
        ${list.map((part) => html`<i class=${part.kind} role="img" aria-label=${say(part)} style=${{ left: `min(100% - 3px, ${place(part.start)}%)`, width: `max(3px, ${place(part.end) - place(part.start)}% - 1px)` }} onMouseEnter=${() => setTip(say(part))}></i>`)}</span></a>`)}</div></section>`;
}

/** 전체에서 차지하는 비중. 큰 것 다섯 개와 나머지 */
export function Share({ rows, to }) {
  const all = rows.reduce((sum, { time }) => sum + time, 0) || 1;
  // 이름을 못 적을 만큼 작은 것은 나머지로 묶는다.
  const big = rows.filter(({ time }) => time / all >= .07).slice(0, 5);
  const rest = all - big.reduce((sum, { time }) => sum + time, 0);
  const parts = [...big, ...(rest / all > .001 ? [{ id: 'rest', name: '나머지', time: rest, link: false }] : [])];
  return html`<ol class="share">${parts.map((row, index) => { const part = (row.time / all) * 100; const inside = html`<i class=${row.id === 'rest' ? '' : ['w1', 'w2', 'w3', 'w4', 'w5'][index]}></i><span>${row.name}</span><b>${part < 1 ? '1% 미만' : `${Math.round(part)}%`}</b>`; return html`<li key=${row.id} style=${{ flexGrow: part }} title=${`${row.name} ${span(row.time)}, ${part.toFixed(1)}%`}>${to && row.link !== false ? html`<a href=${to(row)}>${inside}</a>` : inside}</li>`; })}</ol>`;
}

/** 날짜마다 막대 하나. 단위가 다른 것은 칸을 나눈다. */
export function Days({ days, pick }) {
  const shown = days.slice(-14);
  const one = (key, name, say, zero) => { const most = Math.max(...shown.map((day) => day[key]), 1); return html`<figure class="days"><figcaption>${name}</figcaption><div>${shown.map((day) => { const [, month, date] = day.day.split('-').map(Number); return html`<button type="button" key=${day.day} disabled=${!day.time} title=${`${month}월 ${date}일 ${name} ${say(day[key])}`} onClick=${() => pick(day.day)}><b>${day[key] || (zero && day.time) ? say(day[key]) : ''}</b><i style=${{ height: `${(day[key] / most) * 80}px` }}></i><small>${month}.${date}</small></button>`; })}</div></figure>`; };
  return html`<div class="days-row">${one('time', '실행 시간', span)}${one('tokens', '토큰', count)}${one('merged', '병합된 작업', (value) => `${value}개`, true)}</div>`;
}

export const TaskHead = ({ task }) => html`<span class="node-head"><span class="id">${task.id}</span>${task.status && html`<${Mark} status=${task.status} />`}</span>`;
