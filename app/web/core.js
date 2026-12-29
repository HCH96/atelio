// 서버와 주고받기, 주소, 여러 화면이 함께 쓰는 부품
import { html, useCallback, useEffect, useRef, useState } from './vendor/preact.js';

import { Framed, useDiff } from './diff.js';

export { html };
const watchers = new Set();
export const refresh = () => { for (const watch of watchers) watch(); };

/** 주소에 ?fake가 있으면 서버 대신 지어낸 내용으로 그린다. 화면의 흐름과 크기를 볼 때 쓴다. */
const fake = new URLSearchParams(location.search).has('fake') ? (await import('./fake.js')).fake : undefined;

export async function api(path, body) {
  if (fake && path !== 'start') { const value = await fake(path, body); if (body !== undefined) refresh(); return value; }
  const answer = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-atelio': '1' }, body: JSON.stringify(body) });
  const value = await answer.json();
  if (!answer.ok) throw new Error(value.error ?? '알 수 없는 오류');
  if (body !== undefined && !path.endsWith('/window')) refresh(); // 게임 창에 하는 부탁은 기록을 바꾸지 않는다.
  return value;
}
export const inGame = (game, path = '') => `game/${encodeURIComponent(game)}${path && `/${path}`}`;

// 16칸 위에 그린 그림. 글자 모양은 글꼴마다 달라서 쓰지 않는다. solid는 채운 것. ▶는 하는 중이라는 뜻의 도는 고리
const ICONS = {
  '▶': ['M8 2.2A5.8 5.8 0 1 1 2.2 8'], '✓': ['M2.8 8.6l3.4 3.4 7-7.6'], '?': ['M5.2 5.6a2.9 2.9 0 1 1 4.2 2.7c-.9.5-1.4 1-1.4 2', 'M8 11.9a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3z'], '■': ['', 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z'],
  '·': ['M8 4.6V8l2.2 1.6M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0z'], '↩': ['M5.6 3L2.6 6l3 3M3 6h6.2a3.6 3.6 0 0 1 0 7.2H6'], '←': ['M9.8 3.2L5 8l4.8 4.8'], '›': ['M6.2 3.2L11 8l-4.8 4.8'], '→': ['M3 8h10M9.2 4.2L13 8l-3.8 3.8'],
  plus: ['M8 3v10M3 8h10'], folder: ['M1.9 12.4V3.9h4l1.5 1.8h6.7v6.7z'], '×': ['M4 4l8 8M12 4l-8 8'],
  meet: ['M2.2 3h11.6v8H8.2L5 13.6V11H2.2z'], plan: ['M3.6 1.9h6l2.8 2.8v9.4H3.6zM6 7h4M6 9.8h4'], work: ['m10 8 -5.58 5.58a0.67 0.67 0 1 1 -2 -2L8 6m4 4 2.67 -2.67m-0.33 0.33 -1.28 -1.28A1.33 1.33 0 0 1 12.67 5.45V4.67l-1.51 -1.51a4 4 0 0 0 -2.8 -1.17L6 1.97l0.61 0.55A4.12 4.12 0 0 1 8 5.6V6.67l1.33 1.33h0.78a1.33 1.33 0 0 1 0.94 0.39L12.33 9.67'], fold: ['M2.4 3.6h11.2M5.6 8h8M5.6 12.4h8'], three: ['M2.2 2.8h11.6v10.4H2.2zM6 2.8v10.4M9.8 2.8v10.4'], find: ['M7 2.4a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2zM10.4 10.4L14 14'], play: ['M4.6 2.8l8 5.2-8 5.2z'],
  features: ['M2.4 2.6h4.4v4.2H2.4zM9.2 2.6h4.4v4.2H9.2zM2.4 9.2h4.4v4.2H2.4zM9.2 9.2h4.4v4.2H9.2z'], git: ['M4.6 5.4v5.2M4.6 5.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM4.6 13.8a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM11.4 7a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM11.4 7c0 2.6-6.8 1.4-6.8 3.6'], profile: ['M2.6 13.4V8.6M6.2 13.4V4M9.8 13.4V6.8M13.4 13.4V2.6'],
  script: ['M2.5 4.5l3.5 3.5-3.5 3.5M8 12h5.5'],
  rules: ['M8 1.8l5 1.9v4c0 3.2-2.1 5.4-5 6.5-2.9-1.1-5-3.3-5-6.5v-4z'],
  proto: ['M6 2h4M6.6 2v4L3 12.4a1 1 0 0 0 .9 1.5h8.2a1 1 0 0 0 .9-1.5L9.4 6V2M4.8 10h6.4'],
  ban: ['M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2zM4 12l8-8'],
  gear: ['M3 4.6h6.4M12.6 4.6H13M3 11.4h.4M6.6 11.4H13M11 6.2a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM5 13a1.6 1.6 0 1 0 0-3.2A1.6 1.6 0 0 0 5 13z'], edit: ['M3 13l.7-2.9 7-7 2.2 2.2-7 7z'], lock: ['M4 7.2h8v6H4zM5.6 7.2V5a2.4 2.4 0 0 1 4.8 0v2.2'],
};
export const Icon = ({ of }) => { const [line, solid] = ICONS[of] ?? ICONS['·']; return html`<svg class=${`ico ${of === '▶' ? 'turn' : ''}`} viewBox="0 0 16 16" aria-hidden="true">${line && html`<path d=${line} />`}${solid && html`<path class="solid" d=${solid} />`}</svg>`; };
/** 불러오는 동안. 멈춘 것처럼 보이지 않게 작은 원이 돈다. back은 [주소, 이름]. 없는 것을 열었을 때 나갈 곳 */
export const Wait = ({ error, text = '불러오는 중', back }) => html`<div class="empty">${error ? html`<h2>${error}</h2>${back && html`<a class="btn" href=${back[0]}>${back[1]}</a>`}` : html`<span class="loading" aria-hidden="true"></span><p>${text}</p>`}</div>`;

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
  const asked = useRef(0);
  const shown = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const mine = (asked.current += 1);
    // 알림이 답보다 자주 와도 멈추지 않게, 더 새로운 답이 이미 온 때만 버린다.
    const fresh = () => mine > shown.current && (shown.current = mine);
    api(path).then((data) => { if (fresh()) set({ path, data }); }, (error) => { if (fresh()) set((old) => ({ ...(old.path === path ? old : {}), path, error: error.message })); });
  }, [path]);
  useEffect(() => { load(); watchers.add(load); return () => { watchers.delete(load); shown.current = asked.current; }; }, [load]);
  return state.path === path ? state : {};
}

let source;
let onLink = () => {};
export function listen(link) {
  if (fake) return;
  onLink = link;
  source?.close();
  source = new EventSource('/api/changes');
  source.onmessage = refresh;
  source.onopen = () => { onLink(true); refresh(); };
  source.onerror = () => onLink(false);
}

/** 프로젝트 없이 여는 회의의 자리. 주소에서 게임 번호가 들어갈 칸에 쓴다. */
export const LOBBY = '-';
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
export function Say({ send, placeholder, label, rows = 2, focus, kind = 'main', disabled, keep, empty, cancel, draft = '', head, note }) {
  const [text, setText] = useState(() => (keep && sessionStorage.getItem(keep)) || draft);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef();
  useEffect(() => { if (focus) box.current?.focus(); }, []);
  const type = (value) => { setText(value); if (keep) sessionStorage.setItem(keep, value); };
  // 머리말을 바꿔 골라도 적던 글은 그대로 둔다.
  const led = useRef('');
  useEffect(() => { if (head === undefined) return; type(head + (text.startsWith(led.current) ? text.slice(led.current.length) : text)); led.current = head; box.current?.focus(); }, [head]);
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
    ${note && html`<small>${note}</small>`}<button class=${`btn ${kind}`} aria-busy=${busy} disabled=${busy || disabled || (!empty && !text.trim())}>${label}</button>
    ${cancel && html`<button type="button" class="btn" onClick=${cancel}>취소</button>`}
    ${error && html`<p class="problem" role="alert">${error}</p>`}
  </form>`;
}

export const STATUS = {
  running: ['▶', '실행 중', 'run'], queued: ['·', '대기', 'wait'], ask: ['?', '질문', 'ask'], plan: ['plan', '계획 승인', 'ask'], stuck: ['■', '실패', 'stuck'], done: ['✓', '병합됨', 'done'], reverted: ['↩', '되돌림', 'wait'],
};
export const Mark = ({ status, text }) => { const [sign, name, tone] = STATUS[status]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${text ?? name}</span>`; };
export const GRADES = Object.fromEntries([['light', '가벼움'], ['normal', '보통'], ['heavy', '무거움']].flatMap(([key, name]) => [[key, name], [name, name]]));

const SHORT = { '테스트 작성': '테스트', '테스트 점검': '점검', '자동 검사': '검사' };
/** 타임시트의 칸. 지금 어느 단계인지 이름과 함께 보여 준다. */
export const Stages = ({ stages, names = true }) => html`<ol class=${`stages ${names ? '' : 'plain'}`} aria-label=${`단계: ${stages.map(({ name, state }) => `${name} ${{ done: '끝남', now: '진행 중', wait: '멈춤', todo: '아직' }[state]}`).join(', ')}`}>
  ${stages.map(({ name, state }) => html`<li class=${state} title=${name}><i></i>${names && html`<span>${SHORT[name] ?? name}</span>`}</li>`)}</ol>`;

const two = (number) => String(number).padStart(2, '0');
export function ago(at) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 60 * 12) return `${Math.floor(minutes / 60)}시간 전`;
  const date = new Date(at);
  return `${date.getMonth() + 1}.${date.getDate()} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
export const clock = (at) => { const date = new Date(at); return `${two(date.getHours())}:${two(date.getMinutes())}`; };
export function span(ms) {
  if (ms === undefined) return '기록 없음';
  if (ms < 60_000) return `${Math.max(ms > 0 ? 1 : 0, Math.round(ms / 1000))}초`;
  if (ms < 600_000) { const seconds = Math.round(ms / 1000); return `${Math.floor(seconds / 60)}분${seconds % 60 ? ` ${seconds % 60}초` : ''}`; }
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

export const flow = (game, path) => (fake ? '/template/web/topdown' : `/flow/${encodeURIComponent(game)}/${path.replace(/^\.workflow\//, '').split('/').map(encodeURIComponent).join('/')}`);

/** 화면 가운데에 겹쳐 여는 창. Esc나 바깥을 누르면 닫힌다. 탭을 바꿔도 크기가 그대로다. */
export function Sheet({ close, title, note, actions, tabs, beside, kind = '', foot, children }) {
  const box = useRef();
  useEffect(() => {
    const before = document.activeElement;
    box.current.showModal();
    box.current.querySelector('.sheet h2')?.focus();
    return () => before?.focus?.();
  }, []);
  return html`<dialog ref=${box} class=${`pop ${kind} ${beside ? 'talking-side' : ''}`} aria-label=${title} onClose=${close} onMouseDown=${(event) => { if (event.target === box.current) close(); }}>
    ${beside}<div class="sheet"><header><div><h2 tabindex="-1">${title}</h2>${note && html`<p class="sheet-note">${note}</p>`}</div><div class="sheet-acts">${actions}<button type="button" class="icon" title="닫기" aria-label="닫기" onClick=${close}><${Icon} of="×" /></button></div></header>${tabs}<div class="sheet-body">${children}</div>${foot && html`<footer class="sheet-foot">${foot}</footer>`}</div></dialog>`;
}

/** 완료 조건에서 사람이 읽을 이름을 찾는다. 따옴표로 적은 화면의 글자가 가장 짧고 또렷하다. */
export function shotName(shot, conditions, index) {
  const said = conditions.find(({ id }) => shot.name.startsWith(`${id}-`))?.text.replaceAll('`', '').replace(/\s*\((?:F\d+[^()]*)?R\d[^)]*\)/g, '');
  const quoted = said && [...said.replace(/\{[^}]*\}/g, '').matchAll(/"([^"]{2,24})"/g)].at(-1)?.[1];
  // 조건에는 찍는 방법이 섞여 있다. 사람이 읽을 수 있는 짧은 문장일 때만 쓴다.
  return quoted ?? (said && said.length <= 36 && !/[{}_:]|\b(?:click|store|wait|key|hold)/.test(said) ? said : `${index + 1}번 화면`);
}
/** 수정 전과 뒤를 한 쌍씩 크게. 한 곳만 달라졌으면 수정 후 사진에 네모를 두른다. */
export function Shots({ game, shots, conditions = [] }) {
  const [at, setAt] = useState(0);
  const [full, setFull] = useState();
  const now = shots[at] ?? shots[0];
  const [before, after] = [now.before && flow(game, now.before), flow(game, now.after)];
  const found = useDiff(before, after);
  const names = shots.map((shot, index) => shotName(shot, conditions, index));
  const name = names[shots.indexOf(now)];
  const photo = (title, path, hit) => html`<figure class=${title === '수정 후' ? 'after' : ''}><figcaption>${title}</figcaption><button type="button" title="전체 화면" aria-label=${`${name} ${title} 전체 화면`} onClick=${() => setFull(title)}><${Framed} src=${path} hit=${hit} alt=${`${name} ${title}`} /></button></figure>`;
  return html`<section class="box shots"><header><h3>화면 비교</h3>${shots.length > 1 ? html`<div class="shot-picks" role="group" aria-label="화면 선택">${names.map((one, index) => html`<button type="button" key=${index} class=${shots[index] === now ? 'on' : ''} aria-pressed=${shots[index] === now} onClick=${() => setAt(index)}>${index + 1}. ${one}</button>`)}</div>` : html`<span class="quiet">${/^\d+번 화면$/.test(name) ? '' : name}</span>`}<button type="button" class="btn small" onClick=${() => setFull('수정 후')}>전체 화면</button></header>
    <div class=${`shot-two ${before ? '' : 'alone'}`}>${before && photo('수정 전', before)}${photo('수정 후', after, found?.hit)}</div>${found?.same && html`<p class="quiet">화면 차이 거의 없음. <b>플레이</b>로 확인</p>`}
    ${full && html`<${FullShot} name=${name} views=${[...(before ? [['수정 전', before]] : []), ['수정 후', after, found?.hit]]} now=${full} pick=${setFull} close=${() => setFull()} />`}</section>`;
}
/** 사진 한 장을 화면 가득. 좌우 화살표로 수정 전과 후를 오간다. */
function FullShot({ name, views, now, pick, close }) {
  const box = useRef();
  useEffect(() => { box.current.showModal(); }, []);
  const [, src, hit] = views.find(([title]) => title === now) ?? views.at(-1);
  const turn = (step) => pick(views[(views.findIndex(([title]) => title === now) + step + views.length) % views.length][0]);
  return html`<dialog ref=${box} class="full-shot" aria-label=${`${name} 전체 화면`} onClose=${(event) => { event.stopPropagation(); close(); }} onCancel=${(event) => event.stopPropagation()} onMouseDown=${(event) => { event.stopPropagation(); if (event.target === box.current) close(); }} onKeyDown=${(event) => { if (event.key === 'ArrowLeft') turn(-1); if (event.key === 'ArrowRight') turn(1); }}>
    <header><b>${name}</b>${views.length > 1 && html`<span class="seg" role="group" aria-label="수정 전후">${views.map(([title]) => html`<button type="button" class=${title === now ? 'on' : ''} aria-pressed=${title === now} onClick=${() => pick(title)}>${title}</button>`)}</span>`}<span class="grow"></span><button type="button" class="icon" title="닫기" aria-label="닫기" onClick=${close}><${Icon} of="×" /></button></header><${Framed} src=${src} hit=${hit} alt=${`${name} ${now}`} /></dialog>`;
}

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
export function Left({ until }) {
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((old) => old + 1), 5000); return () => clearInterval(timer); }, []);
  const left = (until - Date.now()) / 1000;
  return html`<span class="quiet left">${left > 90 ? `약 ${Math.round(left / 60)}분 남음` : left > 20 ? '약 1분 남음' : left > -20 ? '곧 완료' : `보통보다 ${Math.max(1, Math.round(-left / 60))}분 지연`}</span>`;
}
/** 바뀌는 값. 색이면 견본을 함께 보여 준다. */
export const Value = ({ text }) => { const color = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3})\b/i.exec(text)?.[0]; return html`${color && html`<i class="swatch" style=${{ background: color }} aria-hidden="true"></i>`}${text}`; };
/** 원인이라고 할 것이 없으면 빈 글자 */
export const causeText = (cause = '') => ({ '모호한 명세': '모호한 명세', '구현 실수': '구현 실수', '테스트가 못 잡음': '테스트에서 못 잡음', '처음에 생각하지 못함': '', '실제 환경 문제': '특정 환경에서만 발생' }[cause] ?? cause);

export const Usage = ({ usage }) => {
  const parts = [['5시간 한도', usage?.fiveHour], ['7일 한도', usage?.week]].filter(([, value]) => value);
  // 넉넉할 때는 볼 까닭이 없다. 많이 썼을 때만 알려 준다.
  if (!parts.some(([, { used }]) => used >= .7)) return null;
  return html`<span class="usage" title=${parts.map(([name, { used, resetsAt }]) => `${name} ${Math.round(used * 100)}% 사용, ${ago(resetsAt).includes('.') ? ago(resetsAt) : clock(resetsAt)}에 초기화`).join('\n')}>${parts.map(([name, { used }]) => html`<span>${name} ${Math.round(used * 100)}% 사용</span>`)}</span>`;
};

// ---- 작업대의 부품 ----

/** 3트랙. 무거울수록 칸이 많다. */
export const Track = ({ grade, reason }) => { const name = GRADES[grade] ?? grade; const level = ['가벼움', '보통', '무거움'].indexOf(name); return html`<span class="track" title=${reason}><span class="weight" aria-hidden="true">${[0, 1, 2].map((at) => html`<i class=${at <= level ? 'on' : ''}></i>`)}</span>${name}</span>`; };
export const Branch = ({ name }) => html`<code class="branch"><${Icon} of="git" />${name}</code>`;

/** 좁은 창에서는 목록이 고르기로 접혀 표시가 숨는다. 거기서 기다리는 것으로 바로 가게 한다. */
export const Turn = ({ to, count }) => count > 0 && html`<a class="btn small turn" href=${to}><span class="mark ask"><${Icon} of="?" /> 확인 필요 ${count}개 더</span></a>`;
/** 화면의 제목 줄. 단추는 오른쪽에 모은다. */
export const Head = ({ title, note, children }) => html`<header class="head"><h1>${title}</h1>${note && html`<span class="quiet">${note}</span>`}<span class="grow"></span>${children}</header>`;

/**
 * 클로드가 묻는 것은 어디서든 이 선택지로 보인다. 마지막 줄에는 언제나 직접 적을 수 있다.
 * questions: { question, why, options: [{ label, result }], recommended, more }   send에는 질문마다 { question, answer, direct, option }를 넘긴다.
 */
export function Ask({ questions, send, label = '답변', keep = '', extra, focus = true }) {
  const start = questions.map(({ recommended, options }) => (options[recommended] ? recommended : options.length > 0 ? 0 : -1));
  const [picks, setPicks] = useState(start);
  const [words, setWords] = useState(() => questions.map((_, index) => sessionStorage.getItem(`ask ${keep} ${index}`) ?? ''));
  const put = (list, set, index, value) => set(list.map((old, at) => (at === index ? value : old)));
  const missing = questions.some((_, index) => picks[index] < 0 && !words[index].trim());
  const submit = async () => {
    await send(questions.map(({ question, options }, index) => ({ question, direct: picks[index] < 0, option: options[picks[index]], answer: picks[index] < 0 ? words[index].trim() : options[picks[index]].label })));
    questions.forEach((_, index) => sessionStorage.removeItem(`ask ${keep} ${index}`));
  };
  const box = useRef();
  // 답할 것이 나오면 바로 화살표로 고르고 엔터로 보낼 수 있게 한다. 다른 것을 치는 중이면 가만히 둔다.
  useEffect(() => { if (focus && !document.activeElement?.matches('textarea, input, select')) box.current?.querySelector('input:checked')?.focus({ preventScroll: true }); }, []);
  const enter = (event) => { if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.target.matches('button, summary')) return; event.preventDefault(); event.stopPropagation(); if (!missing) box.current.querySelector('.ask-send .btn')?.click(); };
  return html`<div class="choices" ref=${box} onKeyDown=${enter}>${questions.map(({ question, why, options, recommended, more }, index) => html`<fieldset key=${`${index} ${question}`}>
      <legend>${questions.length > 1 && html`<span class="nth">${index + 1}/${questions.length}</span>`}${question}</legend>${why && html`<div class="asked-why quiet"><${Told} text=${why} limit=${90} /></div>`}
      ${options.map(({ label: name, result }, at) => html`<label class=${picks[index] === at ? 'on' : ''}><input type="radio" name=${`ask-${keep}-${index}`} checked=${picks[index] === at} onChange=${() => put(picks, setPicks, index, at)} /><span><b>${name}</b>${at === recommended && html`<em>추천</em>`}${result && html`<small>${result}</small>`}</span></label>`)}
      <label class=${`direct ${picks[index] < 0 ? 'on' : ''}`}><input type="radio" name=${`ask-${keep}-${index}`} checked=${picks[index] < 0} onChange=${() => put(picks, setPicks, index, -1)} aria-label="직접 입력" /><textarea rows="1" placeholder="직접 입력" aria-label="직접 입력" value=${words[index]} onFocus=${() => put(picks, setPicks, index, -1)} onInput=${(event) => { sessionStorage.setItem(`ask ${keep} ${index}`, event.target.value); put(words, setWords, index, event.target.value); }}
        ></textarea></label>${more}</fieldset>`)}
    <div class="row-buttons ask-send"><${Button} kind="main" disabled=${missing} run=${submit}>${label} <kbd>Enter</kbd></${Button}>${extra}</div></div>`;
}
/** 되돌릴 수 없는 것. 한 번 누르면 무엇이 없어지는지 보이고, 한 번 더 눌러야 없앤다. */
export function Erase({ name, gone, run }) {
  const [sure, setSure] = useState(false);
  return sure ? html`<span class="erase" role="group"><span>${gone}</span><${Button} small run=${run}>${name}</${Button}><button type="button" class="btn small" onClick=${() => setSure(false)}>닫기</button></span>`
    : html`<button type="button" class="btn small plain" title=${gone} onClick=${() => setSure(true)}>${name}</button>`;
}

/** 대화로 묻고 답할 때 보내는 글 */
export const answersText = (answers) => answers.map(({ question, answer }, index) => `${answers.length > 1 ? `${index + 1}. ` : ''}${question}\n→ ${answer}`).join('\n');

/** 길게 넘어온 말은 앞부분만 보이고, 누르면 다 나온다. */
export function Told({ text, limit = 180 }) {
  const [open, setOpen] = useState(false);
  if (text.length < limit) return html`<p class="long">${text}</p>`;
  return html`<p class=${`long ${open ? '' : 'clip'}`}>${text}</p><button type="button" class="text-button quiet" onClick=${() => setOpen(!open)}>${open ? '접기' : '전체 보기'}</button>`;
}

/** 나눈 말. 내 말은 오른쪽 말풍선, 클로드의 말은 글 그대로. */
export function Lines({ said, status, live, progress, children }) {
  const end = useRef();
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [said.length, status, live?.length]);
  return html`<div class="lines">${said.map((line, index) => (line.who === 'me' ? html`<div class="me-said" key=${index}>${/^→ /m.test(line.text) ? line.text.split('\n').map((one) => html`<p class=${one.startsWith('→ ') ? '' : 'quiet'}>${one.replace(/^→ /, '')}</p>`) : html`<${Told} text=${line.text} />`}</div>`
      : html`<div class="ai-said" key=${index}><${Text} source=${line.text} /></div>`))}
    ${status === 'thinking' && html`<div class="ai-said">${live && html`<${Text} source=${live} />`}<p class="mark run"><${Icon} of="▶" /> ${progress ?? '작성 중'}</p></div>`}${children}<div ref=${end}></div></div>`;
}

/** 줄 단위로 견준다. 바뀌지 않은 줄은 앞뒤 두 줄만 남긴다. */
export function lineDiff(before = '', after = '') {
  const [a, b] = [before.trimEnd().split('\n'), after.trimEnd().split('\n')];
  const long = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) long[i][j] = a[i] === b[j] ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
  const all = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { all.push(` ${a[i]}`); i += 1; j += 1; } else if (j >= b.length || (i < a.length && long[i + 1][j] >= long[i][j + 1])) { all.push(`-${a[i]}`); i += 1; } else { all.push(`+${b[j]}`); j += 1; }
  }
  const near = all.map((_, at) => all.slice(Math.max(0, at - 2), at + 3).some((line) => line[0] !== ' '));
  return all.flatMap((line, at) => (near[at] ? [line] : near[at - 1] ? ['@'] : []));
}
export const DiffLines = ({ lines }) => html`<pre class="diff">${lines.map((line) => html`<span class=${line[0] === '+' ? 'add' : line[0] === '-' ? 'cut' : line[0] === '@' ? 'at' : ''}>${line[0] === '@' ? line.replace(/^@+[^@]*@*/, '') || '⋯' : line || ' '}</span>`)}</pre>`;

/** 문서 하나. 읽다가 그 자리에서 고친다. 고치는 동안 바뀐 것을 덮지 않게 처음 글을 함께 보낸다. */
export function useDoc({ doc: given, save, locked }) {
  const [saved, setSaved] = useState(); // 저장한 글. 서버에서 다시 읽어 올 때까지 옛 글이 비치지 않게 한다.
  const doc = saved?.was === given.text ? { ...given, text: saved.text } : given;
  const [text, setText] = useState();
  const [view, setView] = useState('now');
  const fresh = doc.old !== undefined && doc.old !== '' && doc.old !== doc.text;
  const was = useRef();
  const buttons = html`${fresh && text === undefined && html`<span class="seg" role="group" aria-label="보기">${[['now', '전체'], ['diff', '변경 줄']].map(([key, name]) => html`<button type="button" class=${view === key ? 'on' : ''} aria-pressed=${view === key} onClick=${() => setView(key)}>${name}</button>`)}</span>`}
      ${save && (text === undefined ? html`<button type="button" class="btn small" disabled=${locked} onClick=${() => { was.current = doc.text; setText(doc.text); }}><${Icon} of="edit" />편집</button>`
        : html`<button type="button" class="btn small" onClick=${() => setText(undefined)}>취소</button><${Button} small kind="main" disabled=${text === was.current} run=${async () => { await save(text, was.current); setSaved({ was: was.current, text }); setText(undefined); }}>저장</${Button}>`)}`;
  const writing = text !== undefined && html`<textarea class="code" aria-label=${`${doc.title} 편집`} spellcheck="false" rows=${Math.min(40, Math.max(10, text.split('\n').length + 1))} value=${text} onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => event.stopPropagation()}></textarea>`;
  return { doc, buttons, writing, changed: fresh && view === 'diff', source: doc.text.replace(/^---\n[\s\S]*?\n---\n/, '') };
}

/** 여러 가지를 한 번에 보지 않게 하나씩 고르는 줄 */
export const Tabs = ({ items, now, pick, label }) => html`<div class="tabs" role="tablist" aria-label=${label}>${items.map(([key, name, count]) => html`<button type="button" role="tab" aria-selected=${now === key} class=${now === key ? 'on' : ''} onClick=${() => pick(key)}>${name}${count !== undefined && html`<small>${count}</small>`}</button>`)}</div>`;
export const when = (at) => { const date = new Date(at); const today = new Date().toDateString() === date.toDateString(); return today ? clock(at) : `${date.getMonth() + 1}.${date.getDate()} ${clock(at)}`; };
