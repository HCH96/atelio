// 멈춘 화면 위에 그리는 표시: 색 여섯, 도형 다섯, 옮기기와 크기 바꾸기, 색마다 붙이는 이름
import { useEffect, useRef, useState } from './vendor/preact.js';
import { html } from './core.js';

const theme = getComputedStyle(document.documentElement);
const COLORS = Object.fromEntries([['빨강', theme.getPropertyValue('--pencil')], ['파랑', theme.getPropertyValue('--mark-blue')], ['노랑', theme.getPropertyValue('--mark-yellow')], ['초록', theme.getPropertyValue('--mark-green')], ['보라', theme.getPropertyValue('--mark-purple')], ['흰색', theme.getPropertyValue('--mark-white')]].map(([name, value]) => [name, value.trim()]));
const EDGE = theme.getPropertyValue('--mark-edge').trim(); // 어떤 배경에서도 보이게 두르는 테두리
const TOOLS = {
  pick: ['선택', 'M4 3l5 13 2-5 5-2z'], pen: ['펜', 'M3 17l1-4L14 3l3 3L7 16z'], rect: ['사각형', 'M4 4.5h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z'], round: ['원', 'M2.5 10a7.5 5.5 0 1 0 15 0a7.5 5.5 0 1 0-15 0'],
  arrow: ['화살표', 'M3 16L16 4M8 4h8v8'], line: ['직선', 'M4 16L16 4'],
};
const UNDO = 'M7 4L3 8l4 4M3.5 8H12a4 4 0 0 1 0 8H8';
const TRASH = 'M4 5.5h12M8 5V3h4v2M5.5 5.5l1 11.5h7l1-11.5';
export const Sign = ({ d }) => html`<svg class="sign" viewBox="0 0 20 20" aria-hidden="true"><path d=${d} /></svg>`;

const one = (value) => value.toFixed(1);
const boxOf = ({ points }) => { const [xs, ys] = [0, 1].map((at) => points.map((point) => point[at])); const [x, y] = [Math.min(...xs), Math.min(...ys)]; return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; };
/** unit은 화면 크기에 맞춘 굵기의 기준 */
function pathOf({ tool, points }, unit) {
  if (tool === 'pen') {
    const r = 28 * unit;
    // 점과 점 사이를 둥글게 잇는다. 한 번 누르기만 했으면 그 자리에 작은 원
    return points.length < 3 ? `M${points[0][0] - r} ${points[0][1]}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0` : points.reduce((all, point, index) => { const next = points[index + 1]; return index === 0 ? `M${point.map(one).join(' ')}` : `${all}Q${point.map(one).join(' ')} ${(next ? [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2] : point).map(one).join(' ')}`; }, '');
  }
  const { x, y, w, h } = boxOf({ points });
  if (tool === 'rect') return `M${x} ${y}h${w}v${h}h${-w}z`;
  if (tool === 'round') return `M${x} ${y + h / 2}a${w / 2} ${h / 2} 0 1 0 ${w} 0a${w / 2} ${h / 2} 0 1 0 ${-w} 0`;
  const [[ax, ay], [bx, by]] = points;
  if (tool === 'line') return `M${ax} ${ay}L${bx} ${by}`;
  const turn = Math.atan2(by - ay, bx - ax);
  const wing = (side) => `${one(bx - Math.cos(turn + side) * 30 * unit)} ${one(by - Math.sin(turn + side) * 30 * unit)}`;
  return `M${ax} ${ay}L${bx} ${by}M${wing(0.5)}L${bx} ${by}L${wing(-0.5)}`;
}
const far = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by);
/** Shift: 정사각형, 똑바른 원, 45도 단위의 선 */
function straight(tool, [ax, ay], [bx, by]) {
  if (tool === 'rect' || tool === 'round') { const side = Math.max(Math.abs(bx - ax), Math.abs(by - ay)); return [ax + side * Math.sign(bx - ax || 1), ay + side * Math.sign(by - ay || 1)]; }
  const turn = Math.round(Math.atan2(by - ay, bx - ax) / (Math.PI / 4)) * (Math.PI / 4);
  const long = far([ax, ay], [bx, by]);
  return [ax + Math.cos(turn) * long, ay + Math.sin(turn) * long];
}
const typing = (target) => target.matches?.('textarea, input[type=text]');
let last = { tool: 'pen', color: '빨강' }; // 다음에 멈춰도 쓰던 것부터

/** 표시의 모든 것. shot이 바뀌면(다시 멈추면) 처음부터 */
export function useMarks(shot) {
  const [state, setState] = useState({ marks: [], old: [] });
  const [{ tool, color }, setTool] = useState(last);
  const [picked, setPicked] = useState();
  const [names, setNames] = useState({});
  const [naming, setNaming] = useState();
  const { marks } = state;
  const unit = shot ? Math.max(shot.w, shot.h) / 1280 : 1;
  const put = (next) => setState(({ marks: now, old }) => ({ marks: next, old: [...old.slice(-50), now] }));
  const undo = () => { setPicked(undefined); setState(({ marks: now, old }) => ({ marks: old.at(-1) ?? now, old: old.slice(0, -1) })); };
  const erase = () => { put(picked === undefined ? [] : marks.filter((_, index) => index !== picked)); setPicked(undefined); };
  const choose = (part) => { last = { tool, color, ...part }; setTool(last); if (part.tool !== 'pick') setPicked(undefined); };
  const clear = () => { setState({ marks: [], old: [] }); setPicked(undefined); setNames({}); setNaming(undefined); };
  const act = useRef();
  act.current = { undo, erase, picked, on: Boolean(shot) };
  useEffect(() => {
    const key = (event) => {
      const now = act.current;
      if (!now.on || (typing(event.target) && event.target.value)) return;
      if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'z') now.undo();
      else if (['Delete', 'Backspace'].includes(event.key) && now.picked !== undefined) now.erase();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return { marks, put, setState, undo, erase, clear, tool, color, choose, picked, setPicked, names, setNames, naming, setNaming, unit, canUndo: state.old.length > 0 };
}

export function Canvas({ of, shot, box }) {
  const { marks, tool, color, picked, setPicked, setState, setNaming, unit } = of;
  const drag = useRef();
  const place = (event) => { const at = box.current.getBoundingClientRect(); return [((event.clientX - at.left) / at.width) * shot.w, ((event.clientY - at.top) / at.height) * shot.h]; };
  const change = (index, points) => setState((all) => ({ ...all, marks: all.marks.map((mark, at) => (at === index ? { ...mark, points } : mark)) }));
  const remember = () => setState((all) => ({ ...all, old: [...all.old.slice(-50), all.marks] }));
  const down = (event) => {
    event.preventDefault();
    if (event.button !== 0) return;
    box.current.setPointerCapture(event.pointerId);
    const from = place(event);
    if (tool !== 'pick') {
      const first = !marks.some((mark) => mark.color === color);
      setNaming(undefined);
      drag.current = { from, index: marks.length, first, points: [from] };
      setState(({ marks: now, old }) => ({ marks: [...now, { tool, color, points: tool === 'pen' ? [from] : [from, from] }], old: [...old.slice(-50), now] }));
      return;
    }
    document.activeElement?.blur(); // 삭제 키가 글이 아니라 고른 표시로 가게 한다.
    const corner = event.target.dataset?.corner;
    if (corner !== undefined) { drag.current = { from, index: picked, corner: Number(corner), was: marks[picked].points, frame: boxOf(marks[picked]) }; remember(); return; }
    const found = event.target.dataset?.mark;
    setPicked(found === undefined ? undefined : Number(found));
    if (found !== undefined) drag.current = { from, index: Number(found), was: marks[found].points };
  };
  const move = (event) => {
    const now = drag.current;
    if (!now) return;
    const to = place(event);
    if (now.points) {
      now.points = tool === 'pen' ? [...now.points, to] : [now.from, event.shiftKey ? straight(tool, now.from, to) : to];
      change(now.index, now.points);
      return;
    }
    if (now.corner === undefined) {
      if (!now.moved) { if (far(now.from, to) < 3 * unit) return; now.moved = true; remember(); }
      change(now.index, now.was.map(([x, y]) => [x + to[0] - now.from[0], y + to[1] - now.from[1]]));
      return;
    }
    // 잡은 모서리의 맞은편은 그대로 둔다.
    const { x, y, w, h } = now.frame;
    const [left, top] = [now.corner % 2 === 0, now.corner < 2];
    const [stayX, stayY] = [left ? x + w : x, top ? y + h : y];
    const least = 12 * unit;
    let wide = Math.max(least, left ? stayX - to[0] : to[0] - stayX) / Math.max(1, w);
    let high = Math.max(least, top ? stayY - to[1] : to[1] - stayY) / Math.max(1, h);
    if (event.shiftKey) wide = high = Math.max(wide, high);
    if (w < 1) wide = 1;
    if (h < 1) high = 1;
    change(now.index, now.was.map(([px, py]) => [stayX + (px - stayX) * wide, stayY + (py - stayY) * high]));
  };
  const up = () => {
    const now = drag.current;
    drag.current = undefined;
    if (!now?.points) return;
    // 도형은 끌어야 생긴다. 잘못 누른 것은 없던 일로 한다.
    if (tool !== 'pen' && (now.points.length < 2 || far(now.points[0], now.points[1]) < 8 * unit)) { setState(({ old }) => ({ marks: old.at(-1) ?? [], old: old.slice(0, -1) })); return; }
    if (now.first) setNaming({ color });
  };
  const chosen = marks[picked] && boxOf(marks[picked]);
  const grip = 7 * unit;
  return html`<svg ref=${box} class=${tool === 'pen' ? 'pen' : tool === 'pick' ? 'pick' : ''} viewBox=${`0 0 ${shot.w} ${shot.h}`} preserveAspectRatio="none" onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
    ${marks.map((mark, index) => { const d = pathOf(mark, unit); return html`<g key=${index} fill="none" stroke-linecap="round" stroke-linejoin="round"><path d=${d} stroke=${EDGE} stroke-width=${10 * unit} /><path d=${d} stroke=${COLORS[mark.color]} stroke-width=${6 * unit} />${tool === 'pick' && html`<path class="grab" data-mark=${index} d=${d} stroke="transparent" stroke-width=${26 * unit} />`}</g>`; })}
    ${chosen && html`<rect class="chosen" x=${chosen.x - grip} y=${chosen.y - grip} width=${chosen.w + 2 * grip} height=${chosen.h + 2 * grip} />${[0, 1, 2, 3].map((corner) => html`<rect key=${corner} class="corner" data-corner=${corner} x=${chosen.x + (corner % 2 ? chosen.w + grip : -grip) - grip} y=${chosen.y + (corner > 1 ? chosen.h + grip : -grip) - grip} width=${2 * grip} height=${2 * grip} />`)}`}</svg>`;
}

export function Tools({ of }) {
  const { tool, color, choose, undo, erase, picked, marks, canUndo } = of;
  return html`<div class="tools" role="toolbar" aria-label="표시 도구">${Object.entries(TOOLS).map(([id, [name, d]]) => html`<button type="button" key=${id} class=${id === tool ? 'on' : ''} aria-pressed=${id === tool} aria-label=${name} title=${{ pick: '선택 · 옮기기, 크기 바꾸기', rect: '사각형 · Shift: 정사각형', round: '원 · Shift: 똑바른 원' }[id] ?? name} onClick=${() => choose({ tool: id })}><${Sign} d=${d} /></button>`)}<hr />
    ${Object.entries(COLORS).map(([name, value]) => html`<button type="button" key=${name} class=${`dye ${name === color ? 'on' : ''}`} aria-pressed=${name === color} aria-label=${name} title=${name} onClick=${() => choose({ color: name, tool: tool === 'pick' ? 'pen' : tool })}><i style=${{ background: value }}></i></button>`)}<hr />
    <button type="button" aria-label="실행 취소" title="실행 취소 (Ctrl+Z)" disabled=${!canUndo} onClick=${undo}><${Sign} d=${UNDO} /></button><button type="button" class="last" aria-label=${picked === undefined ? '모두 삭제' : '선택한 표시 삭제'} title=${picked === undefined ? '모두 삭제' : '선택한 표시 삭제 (Delete)'} disabled=${marks.length === 0} onClick=${erase}><${Sign} d=${TRASH} /></button></div>`;
}

/** 쓴 색마다 하나. 이름은 적어도 되고 안 적어도 된다. */
export function Chips({ of }) {
  const { marks, names, setNames, naming, setNaming } = of;
  const input = useRef();
  // 막 그린 색의 이름 칸은 잠깐만 열어 둔다. 적기 시작하면 닫지 않는다.
  useEffect(() => {
    if (!naming) return undefined;
    if (naming.focus) { input.current?.focus(); return undefined; }
    const wait = setTimeout(() => { if (document.activeElement !== input.current) setNaming(undefined); }, 6000);
    return () => clearTimeout(wait);
  }, [naming]);
  const used = Object.keys(COLORS).filter((name) => marks.some((mark) => mark.color === name));
  if (used.length === 0) return null;
  const key = (event) => { if (!['Enter', 'Escape'].includes(event.key) || event.isComposing) return; event.preventDefault(); event.stopPropagation(); setNaming(undefined); event.target.closest('.note')?.querySelector('textarea')?.focus(); };
  return html`<div class="chips">${used.map((color) => { const shapes = [...new Set(marks.filter((mark) => mark.color === color).map(({ tool }) => tool))]; const dot = html`<i style=${{ background: COLORS[color] }}></i>`;
    return naming?.color === color ? html`<label key=${color} class="chip">${dot}<input ref=${input} type="text" maxlength="20" placeholder="이름 (선택)" aria-label=${`${color} 표시의 이름`} value=${names[color] ?? ''} onInput=${(event) => setNames({ ...names, [color]: event.target.value })} onKeyDown=${key} onBlur=${() => setNaming(undefined)} /></label>`
      : html`<button key=${color} type="button" class="chip" aria-label=${`${color} 표시${names[color]?.trim() ? `: ${names[color].trim()}` : ''}. 이름 바꾸기`} title="이름 바꾸기" onClick=${() => setNaming({ color, focus: true })}>${dot}${names[color]?.trim() || shapes.map((tool) => html`<${Sign} key=${tool} d=${TOOLS[tool][1]} />`)}</button>`; })}</div>`;
}

/** 찍은 그림 위에 같은 모양으로 그린다. pen은 화면 크기의 자리로 맞춰 둔 캔버스 */
export function paint(pen, { marks, unit }) {
  Object.assign(pen, { lineCap: 'round', lineJoin: 'round' });
  for (const mark of marks) for (const [color, width] of [[EDGE, 10], [COLORS[mark.color], 6]]) { Object.assign(pen, { strokeStyle: color, lineWidth: width * unit }); pen.stroke(new Path2D(pathOf(mark, unit))); }
}

/** AI에게 글로도 알려 줄 것: 색, 이름, 도형, 자리 */
export const listed = ({ marks, names }) => marks.map((mark) => {
  const { x, y, w, h } = boxOf(mark);
  const ends = ['arrow', 'line'].includes(mark.tool) ? { from: mark.points[0].map(Math.round), to: mark.points[1].map(Math.round) } : {};
  return { color: mark.color, ...(names[mark.color]?.trim() ? { name: names[mark.color].trim() } : {}), shape: TOOLS[mark.tool][0] === '펜' ? '손으로 그린 선' : TOOLS[mark.tool][0], box: [x, y, w, h].map(Math.round), ...ends };
});
