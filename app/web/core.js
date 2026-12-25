// 서버와 주고받기, 주소, 여러 화면이 함께 쓰는 부품
import { html, useCallback, useEffect, useRef, useState } from './vendor/preact.js';

import { useDiff, Zoomed } from './diff.js';

export { html };
const watchers = new Set();
export const refresh = () => { for (const watch of watchers) watch(); };

export async function api(path, body) {
  const answer = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-atelio': '1' }, body: JSON.stringify(body) });
  const value = await answer.json();
  if (!answer.ok) throw new Error(value.error ?? '알 수 없는 오류');
  if (body !== undefined && !path.endsWith('/window')) refresh(); // 게임 창에 하는 부탁은 기록을 바꾸지 않는다.
  return value;
}
export const inGame = (game, path = '') => `game/${encodeURIComponent(game)}${path && `/${path}`}`;

// 16칸 위에 그린 그림. 글자 모양은 글꼴마다 달라서 쓰지 않는다. solid는 채운 것
const ICONS = {
  '▶': ['', 'M4.5 2.6v10.8a.6.6 0 0 0 .9.5l8.7-5.4a.6.6 0 0 0 0-1L5.4 2.1a.6.6 0 0 0-.9.5z'], '✓': ['M2.8 8.6l3.4 3.4 7-7.6'], '?': ['M5.2 5.6a2.9 2.9 0 1 1 4.2 2.7c-.9.5-1.4 1-1.4 2', 'M8 11.9a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3z'], '■': ['', 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z'],
  '·': ['M8 4.6V8l2.2 1.6M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0z'], '↩': ['M5.6 3L2.6 6l3 3M3 6h6.2a3.6 3.6 0 0 1 0 7.2H6'], '←': ['M9.8 3.2L5 8l4.8 4.8'], '→': ['M3 8h10M9.2 4.2L13 8l-3.8 3.8'],
  play: ['M5.2 5.2h5.6a3.6 3.6 0 0 1 3.5 4.4l-.3 1.2a1.5 1.5 0 0 1-2.6.6L10 9.8H6l-1.4 1.6a1.5 1.5 0 0 1-2.6-.6l-.3-1.2a3.6 3.6 0 0 1 3.5-4.4z'], loop: ['M2.2 4.2h11.6v2.6H2.2zM2.2 9.2h7.2v2.6H2.2z'], ideas: ['M5.8 10.6a4.2 4.2 0 1 1 4.4 0v1.2H5.8zM6.4 14h3.2'], features: ['M2.6 2.6h4.2v4.2H2.6zM9.2 2.6h4.2v4.2H9.2zM2.6 9.2h4.2v4.2H2.6zM9.2 9.2h4.2v4.2H9.2z'],
  settings: ['M2.2 4.8h6M12 4.8h1.8M2.2 11.2H4M7.8 11.2h6M10 3a1.8 1.8 0 1 1 0 3.6A1.8 1.8 0 0 1 10 3zM5.9 9.4a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z'], plus: ['M8 3v10M3 8h10'], folder: ['M1.9 12.4V3.9h4l1.5 1.8h6.7v6.7z'],
};
export const Icon = ({ of }) => { const [line, solid] = ICONS[of] ?? ICONS['·']; return html`<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">${line && html`<path d=${line} />`}${solid && html`<path class="solid" d=${solid} />`}</svg>`; };
/** 불러오는 동안. 오래 걸려도 멈춘 것처럼 보이지 않게 칸이 차례로 켜진다. */
export const Wait = ({ error, text = '읽는 중' }) => html`<div class="empty">${error ? html`<p>${error}</p>` : html`<span class="loading" aria-hidden="true"><i></i><i></i><i></i></span><p>${text}</p>`}</div>`;

const seats = new Map();
/** 게임이 보이는 자리. 엔진마다 달라서 그 엔진의 폴더에서 받아 온다. 받기 전에는 undefined */
export function useSeat(engine) {
  const [, again] = useState(0);
  useEffect(() => { if (engine && !seats.has(engine)) import(`/engine/${engine}/seat.js`).then(({ Seat }) => { seats.set(engine, Seat); again((all) => all + 1); }); }, [engine]);
  return seats.get(engine);
}

/** 서버가 바뀌었다고 하면 다시 읽는다. 주소가 바뀌면 앞의 값은 버린다. */
export function useData(path) {
  const [state, set] = useState({});
  const latest = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const mine = (latest.current += 1);
    api(path).then((data) => { if (mine === latest.current) set({ path, data }); }, (error) => { if (mine === latest.current) set((old) => ({ ...(old.path === path ? old : {}), path, error: error.message })); });
  }, [path]);
  useEffect(() => { load(); watchers.add(load); return () => { watchers.delete(load); latest.current += 1; }; }, [load]);
  return state.path === path ? state : {};
}

let source;
let onLink = () => {};
export function listen(link) {
  onLink = link;
  source?.close();
  source = new EventSource('/api/changes');
  source.onmessage = refresh;
  source.onopen = () => { onLink(true); refresh(); };
  source.onerror = () => onLink(false);
}

export const go = (...parts) => { location.hash = `#/${parts.map(encodeURIComponent).join('/')}`; };
export const link = (...parts) => `#/${parts.map(encodeURIComponent).join('/')}`;

/** 누르면 끝날 때까지 다시 못 누르고, 실패하면 바로 아래에 이유가 나온다. */
export function Button({ run, kind = '', small, disabled, children, title }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const click = async () => {
    setBusy(true);
    setError('');
    try { await run(); } catch (problem) { if (alive.current) setError(problem.message); }
    if (alive.current) setBusy(false);
  };
  return html`<span class="button-box"><button type="button" class=${`btn ${kind} ${small ? 'small' : ''}`} disabled=${busy || disabled} aria-busy=${busy} title=${title} onClick=${click}>${children}</button>${error && html`<span class="problem" role="alert">${error}</span>`}</span>`;
}

/** 명세의 번호(F03 R13)를 사람이 읽는 이름으로 바꾼다. */
export const named = (text, names = {}) => text.replace(/\s*\((?:F\d+\s*)?R\d+(?:[,~ ]+(?:F\d+\s*)?R\d+)*\)/g, '').replace(/\b(F\d{2,})(?:-\d+)?\b(?:의)?(?: ?R\d+(?:[~,] ?R\d+)*)?/g, (whole, id) => (names[id] ? `「${names[id].name}」` : whole));

/** 엔터로 보내고, 줄을 바꾸려면 시프트와 엔터를 누른다. */
export function Say({ send, placeholder, label, rows = 2, focus, kind = 'main', disabled, keep, empty, cancel }) {
  const [text, setText] = useState(() => (keep && sessionStorage.getItem(keep)) || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef();
  useEffect(() => { if (focus) box.current?.focus(); }, []);
  const type = (value) => { setText(value); if (keep) sessionStorage.setItem(keep, value); };
  const submit = async () => {
    if (busy || disabled || (!empty && !text.trim())) return void box.current?.focus();
    setBusy(true);
    setError('');
    try { await send(text); type(''); } catch (problem) { setError(problem.message); }
    setBusy(false);
  };
  return html`<form class="say" onSubmit=${(event) => { event.preventDefault(); submit(); }}>
    <textarea ref=${box} rows=${rows} value=${text} placeholder=${placeholder} aria-label=${placeholder} onInput=${(event) => type(event.target.value)}
      onKeyDown=${(event) => { if (event.key !== 'Escape') event.stopPropagation(); if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); } }}></textarea>
    <button class=${`btn ${kind}`} aria-busy=${busy} disabled=${busy || disabled || (!empty && !text.trim())}>${label}</button>
    ${cancel && html`<button type="button" class="btn" onClick=${cancel}>취소</button>`}
    ${error && html`<p class="problem" role="alert">${error}</p>`}
  </form>`;
}

export const STATUS = {
  running: ['▶', '만드는 중', 'run'], queued: ['·', '기다림', 'wait'], ask: ['?', '답 필요', 'ask'], plan: ['?', '승인 필요', 'ask'], stuck: ['■', '막힘', 'stuck'], done: ['✓', '끝남', 'done'], reverted: ['↩', '되돌림', 'wait'],
};
export const Mark = ({ status, text }) => { const [sign, name, tone] = STATUS[status]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${text ?? name}</span>`; };
export const GRADES = Object.fromEntries([['light', '가벼움'], ['normal', '보통'], ['heavy', '무거움']].flatMap(([key, name]) => [[key, name], [name, name]]));

/** 타임시트의 칸. 지금 어느 단계인지 이름과 함께 보여 준다. */
export const Stages = ({ stages, names = true }) => html`<ol class=${`stages ${names ? '' : 'plain'}`} aria-label=${`단계: ${stages.map(({ name, state }) => `${name} ${{ done: '끝남', now: '하는 중', wait: '멈춤', todo: '아직' }[state]}`).join(', ')}`}>
  ${stages.map(({ name, state }) => html`<li class=${state} title=${name}><i></i>${names && html`<span>${name}</span>`}</li>`)}</ol>`;

const two = (number) => String(number).padStart(2, '0');
export function ago(at) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 60 * 12) return `${Math.floor(minutes / 60)}시간 전`;
  const date = new Date(at);
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${two(date.getHours())}:${two(date.getMinutes())}`;
}
export const clock = (at) => { const date = new Date(at); return `${two(date.getHours())}:${two(date.getMinutes())}`; };
export function span(ms) {
  if (ms === undefined) return '기록 없음';
  if (ms < 60_000) return `${Math.max(ms > 0 ? 1 : 0, Math.round(ms / 1000))}초`;
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes}분` : `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}`;
}
export const count = (number) => (number >= 1e6 ? `${(number / 1e6).toFixed(1)}M` : number >= 1e4 ? `${Math.round(number / 1000)}K` : number.toLocaleString('ko'));

const inline = (text) => text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part) => (part.startsWith('**') ? html`<b>${part.slice(2, -2)}</b>` : part.startsWith('`') ? html`<code>${part.slice(1, -1)}</code>` : part));
/** 명세와 기획에 쓰는 만큼만 읽는 마크다운 */
export function Text({ source: text = '', skipTitle }) {
  const blocks = [];
  let code;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (line.startsWith('```')) { if (code) { blocks.push(['pre', code]); code = undefined; } else code = []; continue; }
    if (code) { code.push(line); continue; }
    const [last] = blocks.slice(-1);
    const head = /^(#+) (.*)/.exec(line);
    const item = /^(\s*)(?:[-*]|\d+\.) (.*)/.exec(line);
    if (head) { if (!(skipTitle && head[1] === '#')) blocks.push([head[1].length < 3 ? 'h3' : 'h4', head[2]]); }
    else if (item) { if (last?.[0] === 'ul') last[1].push(item[2]); else blocks.push(['ul', [item[2]]]); }
    else if (line.startsWith('|')) { if (/^[|\s:-]+$/.test(line)) continue; const cells = line.split('|').slice(1, -1).map((cell) => cell.trim()); if (last?.[0] === 'table') last[1].push(cells); else blocks.push(['table', [cells]]); }
    else if (!line.trim() || line === '---') blocks.push(['gap']);
    else if (last?.[0] === 'p') last[1] += ` ${line.trim()}`;
    else if (last?.[0] === 'ul') last[1][last[1].length - 1] += ` ${line.trim()}`;
    else blocks.push(['p', line]);
  }
  if (code) blocks.push(['pre', code]);
  return html`<div class="text">${blocks.map(([kind, value]) => ({
    h3: () => html`<h3>${inline(value)}</h3>`, h4: () => html`<h4>${inline(value)}</h4>`, p: () => html`<p>${inline(value)}</p>`, pre: () => html`<pre>${value.join('\n')}</pre>`, gap: () => null,
    ul: () => html`<ul>${value.map((line) => { const rule = /^([RPC]\d+) (.*)/s.exec(line); return html`<li>${rule ? html`<span class="no">${rule[1]}</span>${inline(rule[2])}` : inline(line)}</li>`; })}</ul>`,
    table: () => html`<table>${value.map((cells, index) => html`<tr>${cells.map((cell) => (index === 0 ? html`<th>${inline(cell)}</th>` : html`<td>${inline(cell)}</td>`))}</tr>`)}</table>`,
  })[kind]())}</div>`;
}

export const flow = (game, path) => `/flow/${encodeURIComponent(game)}/${path.replace(/^\.workflow\//, '').split('/').map(encodeURIComponent).join('/')}`;

/** 화면 위에 겹쳐 여는 종이. Esc나 바깥을 누르면 닫힌다. */
export function Sheet({ close, wide, title, children }) {
  const box = useRef();
  useEffect(() => {
    const before = document.activeElement;
    box.current.showModal();
    return () => before?.focus?.();
  }, []);
  return html`<dialog ref=${box} class=${wide ? 'wide' : 'side'} aria-label=${title} onClose=${close} onMouseDown=${(event) => { if (event.target === box.current) close(); }}>
    <div class="sheet"><header><h2>${title}</h2><button type="button" class="btn small" onClick=${close}>닫기</button></header><div class="sheet-body">${children}</div></div></dialog>`;
}

/** 고치기 전과 뒤를 나란히. 한 곳만 달라졌으면 그곳을 크게 보여 주고, 달라진 것이 없으면 접어 둔다. */
function Pair({ game, name, before, after }) {
  const [whole, setWhole] = useState(false);
  const found = useDiff(before && flow(game, before), flow(game, after));
  if (!before) return html`<figure class="pair"><div><figcaption>고친 뒤 찍은 화면</figcaption><img src=${flow(game, after)} alt=${name} /></div></figure>`;
  if (found?.same && !whole) return html`<p class="quiet">그림으로는 차이가 거의 없어요. 위의 <b>해 보기</b>로 직접 느껴 보세요. <button type="button" class="text-button" onClick=${() => setWhole(true)}>그래도 보기</button></p>`;
  const box = whole ? undefined : found?.box;
  return html`<figure class="pair">${[['고치기 전', before], ['고친 뒤', after]].map(([title, path]) => html`<div><figcaption>${title}</figcaption><${Zoomed} src=${flow(game, path)} box=${box} alt=${`${name} ${title}`} /></div>`)}</figure>
    ${found?.box && html`<button type="button" class="text-button" onClick=${() => setWhole(!whole)}>${whole ? '달라진 곳만 크게 보기' : '전체 화면으로 보기'}</button>`}`;
}
export const Shots = ({ game, shots, conditions = [] }) => shots.map((shot, index) => { const said = conditions.find(({ id }) => shot.name.startsWith(`${id}-`))?.text.replaceAll('`', '').replace(/\s*\(R\d[^)]*\)/g, '');
  // 조건에는 찍는 방법이 섞여 있다. 사람이 읽을 수 있는 문장일 때만 제목으로 쓴다.
  const about = shots.length > 1 && (said && !/[{}_:]|\b(?:click|store|wait|key|hold)/.test(said) ? said : `${index + 1}번째로 확인한 화면`); return html`<div key=${shot.name}>${about && html`<p class="quiet">${about}</p>`}<${Pair} game=${game} ...${shot} /></div>`; });

/** 먼저 끝나야 하는 것부터 차례대로. 어느 화면에서나 같은 순서로 보인다. */
export function inOrder(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const depth = new Map();
  const deep = (task) => {
    if (!depth.has(task.id)) { depth.set(task.id, 0); depth.set(task.id, 1 + Math.max(-1, ...task.waits.filter((id) => byId.has(id)).map((id) => deep(byId.get(id))))); }
    return depth.get(task.id);
  };
  return [...tasks].sort((a, b) => (b.status === 'done') - (a.status === 'done') || (a.doneAt ?? 0) - (b.doneAt ?? 0) || (b.status === 'running') - (a.status === 'running') || deep(a) - deep(b));
}

/** 키트가 쓰는 원인 이름을 풀어 쓴 말 */
/** 끝날 때까지 얼마나 남았는지. 비슷한 작업이 걸린 시간으로 어림한다. */
export function Left({ until, from }) {
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((old) => old + 1), 5000); return () => clearInterval(timer); }, []);
  const left = (until - Date.now()) / 1000;
  return html`<span class="quiet"> · ${left > 90 ? `약 ${Math.round(left / 60)}분 남았어요` : left > 20 ? '1분쯤 남았어요' : left > -20 ? '거의 다 됐어요' : `보통보다 오래 걸려요. 시작한 지 ${Math.max(1, Math.round((Date.now() - (from ?? until)) / 60000))}분`}</span>`;
}
/** 바뀌는 값. 색이면 견본을 함께 보여 준다. */
export const Value = ({ text }) => { const color = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3})\b/i.exec(text)?.[0]; return html`${color && html`<i class="swatch" style=${{ background: color }} aria-hidden="true"></i>`}${text}`; };
/** 원인이라고 할 것이 없으면 빈 글자 */
export const causeText = (cause = '') => ({ '모호한 명세': '규칙이 모호하게 적혀 있었어요', '구현 실수': '만들 때 실수가 있었어요', '테스트가 못 잡음': '자동 검사가 놓쳤어요', '처음에 생각하지 못함': '', '실제 환경 문제': '이 컴퓨터나 브라우저에서만 생기는 문제였어요' }[cause] ?? cause);

export const Usage = ({ usage }) => {
  const parts = [['5시간 한도', usage?.fiveHour], ['7일 한도', usage?.week]].filter(([, value]) => value);
  // 넉넉할 때는 볼 까닭이 없다. 많이 썼을 때만 알려 준다.
  if (!parts.some(([, { used }]) => used >= .7)) return null;
  return html`<span class="usage" title=${parts.map(([name, { used, resetsAt }]) => `${name} ${Math.round(used * 100)}% 씀, ${ago(resetsAt).includes('월') ? ago(resetsAt) : clock(resetsAt)}에 풀림`).join('\n')}>${parts.map(([name, { used }]) => html`<span>${name} ${Math.round(used * 100)}% 씀</span>`)}</span>`;
};
