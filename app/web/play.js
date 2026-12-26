// 게임을 켜고, 이상한 곳을 멈춰 찍고, 한마디 적는 화면
import { useEffect, useRef, useState } from './vendor/preact.js';
import { Board } from './board.js';
import { Setup } from './home.js';
import { ago, api, Ask, Button, causeText, flow, go, GRADES, Head, html, Icon, inGame, Left, link, Mark, Say, Stages, useData, useSeat, Value } from './core.js';

const RED = getComputedStyle(document.documentElement).getPropertyValue('--pencil').trim();

/** 시작 화면에 보일 그림. 작게 줄여 남긴다. */
async function keepCover(game, image) {
  const picture = new Image();
  picture.src = image;
  await picture.decode();
  const paper = document.createElement('canvas');
  paper.width = 960;
  paper.height = Math.round((960 * picture.height) / picture.width);
  paper.getContext('2d').drawImage(picture, 0, 0, paper.width, paper.height);
  await api(inGame(game, 'cover'), { image: paper.toDataURL('image/png') });
}

/** 고른 순간의 앞뒤 4초쯤을 반 초마다 골라 그림 한 장에 차례로 늘어놓는다. 움직임을 AI가 볼 수 있게 한다. */
async function strip(film, ago = 0) {
  const picked = [];
  for (const one of film.toReversed()) if (one.ago < ago + 3.4 && one.ago > ago - 1.2 && (picked.length === 0 || one.ago - picked[0].ago > 0.45)) picked.unshift(one);
  const pictures = await Promise.all(picked.map(async ({ image }) => { const picture = new Image(); picture.src = image; await picture.decode(); return picture; }));
  const width = 480;
  const height = Math.round((width * pictures[0].height) / pictures[0].width);
  const paper = document.createElement('canvas');
  paper.width = width * Math.min(4, pictures.length);
  paper.height = (height + 24) * Math.ceil(pictures.length / 4);
  const pen = paper.getContext('2d');
  Object.assign(pen, { fillStyle: 'white', font: '16px sans-serif' });
  pen.fillRect(0, 0, paper.width, paper.height);
  pen.fillStyle = 'black';
  pictures.forEach((picture, index) => { const x = (index % 4) * width; const y = Math.floor(index / 4) * (height + 24); pen.fillText(`${index + 1}: ${picked[index].ago.toFixed(1)}s before`, x + 6, y + 18); pen.drawImage(picture, x, y + 24, width, height); });
  return paper.toDataURL('image/jpeg', 0.8);
}

/** 두 장면이 같은지 견줄 아주 작은 흑백 그림 */
async function glance(image) {
  const picture = new Image();
  picture.src = image;
  await picture.decode();
  const paper = document.createElement('canvas');
  [paper.width, paper.height] = [32, 18];
  const pen = paper.getContext('2d', { willReadFrequently: true });
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, 0, 0, 32, 18);
  const { data } = pen.getImageData(0, 0, 32, 18);
  return Array.from({ length: 32 * 18 }, (_, at) => Math.round((data[at * 4] + data[at * 4 + 1] + data[at * 4 + 2]) / 3));
}
/** 무언가 그려진 칸 가운데 달라진 칸의 비율. 배경이 넓은 게임에서도 견줄 수 있게 배경은 세지 않는다. */
function apart(one, other) {
  const drawn = (cells) => { const plain = cells.toSorted((a, b) => a - b)[cells.length >> 1]; return cells.map((value) => Math.abs(value - plain) > 12); };
  const [before, after] = [drawn(one), drawn(other)];
  const seen = one.map((_, at) => at).filter((at) => before[at] || after[at]);
  return seen.filter((at) => Math.abs(one[at] - other[at]) > 12).length / Math.max(1, seen.length);
}
const OTHER = 0.4; // 재 보니 같은 장면은 0~0.15, 다른 장면은 0.6~0.8이었다.

/** 게임이나 프로토타입을 틀 안에서 켜고, 멈춰서 색연필로 표시하게 한다. send가 있으면 표시한 그림과 말을 넘긴다. */
export function Stage({ seats: Seat, game, opening, url, version, send, sendLabel, quiet, hint, note, cover, values, loaded, look, away, tapes, trip, scene, grip, tweak, restart, moved }) {
  const seat = useRef();
  const canvas = useRef();
  const drawing = useRef();
  const [shot, setShot] = useState();
  const [lines, setLines] = useState([]);
  const [problem, setProblem] = useState('');
  // 말했던 장면으로 돌아가는 중: going 빨리 가는 중, showing 보여 주는 중, arrived 손을 기다림, taken 넘겨받음
  const [riding, setRide] = useState();
  const ride = trip && riding;
  const [held, setHeld] = useState(false); // 말을 보낸 뒤, 손을 옮기는 사이에 지지 않게 멈춰 둔다.
  // 막대로 숫자를 바꾼 판은 똑같이 다시 흘릴 수 없다.
  const bent = useRef(false);
  useEffect(() => { bent.current = Boolean(moved || scene); }, [url, version]);
  const [staged, setStaged] = useState(); // 달라진 장면 준비 중이면 비어 있다.
  useEffect(() => { setStaged(undefined); }, [url, version]);
  if (moved) bent.current = true;
  const holding = useRef(false);
  holding.current = held;
  const tour = useRef(trip);
  tour.current = trip;

  const resume = () => { setHeld(false); watch(); setShot(undefined); setLines([]); seat.current?.thaw(); };
  const rewindTo = (at) => { const one = shot.film[at]; setShot({ ...shot, at, image: one?.image ?? shot.now, ago: one?.ago }); };
  /** 게임이 보이는 자리를 앱 창에 알려, 방금 전 8초를 담아 두게 한다. */
  const watch = () => { if (!look && !away) seat.current?.watch(true); };
  useEffect(() => { watch(); window.addEventListener('resize', watch); return () => { window.removeEventListener('resize', watch); seat.current?.watch(false); }; }, [url, version, look, away]);
  useEffect(() => { if (away) seat.current?.freeze(); else if (!canvas.current && !holding.current) seat.current?.thaw(); }, [away]);
  // 지금 하던 자리의 기록. 게임을 새로 켜도 여기로 돌아온다.
  if (grip) grip.current = async () => (await seat.current.freeze(true, 1500))?.tape;
  const stopping = useRef(false);
  const stop = async () => {
    if (shot || stopping.current || look || away || !send) return;
    stopping.current = true;
    try { await take(); } finally { stopping.current = false; }
  };
  const take = async () => {
    setProblem('');
    setHeld(false);
    const pressed = Date.now();
    const answer = seat.current.freeze(Boolean(tapes));
    seat.current.watch(false);
    const filmed = seat.current.film();
    const film = (await filmed).filter(({ at }) => at < pressed && at > pressed - 8200).map(({ at, image }) => ({ image, ago: (pressed - at) / 1000 }));
    const state = await answer;
    if (!seat.current?.ready()) return;
    try {
      const { image, w, h } = await seat.current.shoot();
      setLines([]);
      cover?.(image).catch(() => {});
      setShot({ image, now: image, film, w: state?.w ?? w, h: state?.h ?? h, errors: state?.errors ?? [], url: state?.url ?? url, tape: state?.tape });
      if (!state) setProblem('일시정지 실패. 현재 화면만 캡처됨');
    } catch (error) { seat.current?.thaw(); setProblem(`화면 캡처 실패.  ${error.message}`); }
  };
  /** 찍었던 순간과 견준다. 게임이 많이 바뀌어 다른 장면이 되었으면 그렇다고 말한다. */
  const compare = async () => { const seen = tour.current?.tape.seen; if (!seen) return false; try { return apart(seen, await glance((await seat.current.shoot()).image)) > OTHER; } catch { return false; } };
  const passed = useRef();
  const arrive = async (taken) => {
    const other = !taken && await (passed.current ?? compare());
    passed.current = undefined;
    setRide({ at: taken ? 'taken' : 'arrived', other });
  };
  const started = useRef(loaded);
  started.current = loaded;
  // 막대를 움직이는 동안에도 게임이 계속 돌고, 놓으면 키보드가 바로 게임으로 간다.
  useEffect(() => { if (values) seat.current?.tune(values); }, [values]);
  const again = useRef(resume);
  again.current = resume;
  const heard = useRef();
  const latest = useRef(stop);
  latest.current = stop;

  useEffect(() => {
    heard.current = (data) => {
      if (data.atelio === 'mark') latest.current();
      if (data.atelio === 'loaded') { started.current?.(); if (tour.current) { const { tape, after, lead = 3500 } = tour.current; const moment = tape.ago && lead ? tape.end - tape.ago * 1000 : undefined; seat.current.replay({ ...tape, lead, after, ...(moment ? { moment, end: Math.min(tape.end, moment + 700) } : {}) }); } }
      if (data.atelio === 'staged') setStaged(data);
      if (data.atelio === 'going') setRide({ at: 'going', done: data.done });
      if (data.atelio === 'showing' || data.atelio === 'taken') setRide({ at: data.atelio });
      if (data.atelio === 'moment') { passed.current = compare(); setRide({ at: 'showing', moment: true }); }
      if (data.atelio === 'arrived') arrive(data.taken);
      if (data.atelio === 'stale') tour.current?.stale?.();
    };
    const key = (event) => { if (event.key === 'F2') { event.preventDefault(); latest.current(); } else if (event.key === 'Escape' && canvas.current) resume(); else if (holding.current && !document.querySelector('dialog[open]') && !event.target.closest?.('input, textarea, button, summary') && !['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) { event.preventDefault(); again.current(); } };
    // 앱의 단추를 누른 뒤에도 키보드가 바로 게임으로 가게 한다.
    const give = (event) => { if (event.detail > 0 && event.target.closest?.('.play, dialog') && !event.target.closest('textarea, input:not([type=range]), select, summary') && !String(getSelection())) setTimeout(() => { if (!canvas.current && !holding.current && seat.current?.shown() && !document.querySelector('dialog[open]') && !document.activeElement?.matches('textarea, input:not([type=range])')) seat.current.focus(); }, 60); };
    window.addEventListener('click', give, true); // 누른 단추가 사라지기 전에 듣는다.
    window.addEventListener('keydown', key);
    const focus = () => seat.current?.focus();
    window.addEventListener('to-game', focus);
    const closed = () => setTimeout(() => { if (!canvas.current && !holding.current && seat.current?.shown() && !document.querySelector('dialog[open]')) seat.current.focus(); }, 60);
    document.addEventListener('close', closed, true); // 서랍을 닫으면 바로 게임으로 돌아간다.
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('to-game', focus); document.removeEventListener('close', closed, true); window.removeEventListener('click', give, true); };
  }, []);
  useEffect(() => { setHeld(false); setShot(undefined); setLines([]); setRide(trip ? { at: 'going', done: 0 } : undefined); }, [url, version]);
  // 찍지 않고 놀기만 해도 시작 화면에 그림이 남게, 켜고 조금 뒤에 한 번 담아 둔다.
  useEffect(() => {
    if (!cover) return undefined;
    const wait = setTimeout(async () => { if (canvas.current || !seat.current?.shown() || document.querySelector('dialog[open], .trip, .trip-tag, .held')) return; cover((await seat.current.shoot()).image).catch(() => {}); }, 8000);
    return () => clearTimeout(wait);
  }, [url, version]);

  const place = (event) => { const box = canvas.current.getBoundingClientRect(); return [((event.clientX - box.left) / box.width) * shot.w, ((event.clientY - box.top) / box.height) * shot.h]; };
  const one = (value) => value.toFixed(1);
  /** 점과 점 사이를 둥글게 잇는다. */
  const path = (points) => (points.length < 3 ? `M${points[0][0] - 28} ${points[0][1]}a28 28 0 1 0 56 0a28 28 0 1 0 -56 0` : points.reduce((all, point, index) => { const next = points[index + 1]; return index === 0 ? `M${point.map(one).join(' ')}` : `${all}Q${point.map(one).join(' ')} ${(next ? [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2] : point).map(one).join(' ')}`; }, ''));
  const down = (event) => { event.preventDefault(); canvas.current.setPointerCapture(event.pointerId); drawing.current = true; setLines([...lines, [place(event)]]); };
  const move = (event) => { if (drawing.current) { const point = place(event); setLines((all) => [...all.slice(0, -1), [...all.at(-1), point]]); } };

  async function submit(text) {
    const picture = new Image();
    picture.src = shot.image;
    await picture.decode();
    const paper = document.createElement('canvas');
    const scale = Math.min(1, 1600 / picture.width);
    paper.width = picture.width * scale;
    paper.height = picture.height * scale;
    const pen = paper.getContext('2d');
    pen.drawImage(picture, 0, 0, paper.width, paper.height);
    pen.scale(paper.width / shot.w, paper.height / shot.h);
    Object.assign(pen, { strokeStyle: RED, lineWidth: 6, lineCap: 'round', lineJoin: 'round' });
    for (const line of lines) pen.stroke(new Path2D(path(line)));
    const points = lines.flat();
    const middle = (index) => (points.length ? (Math.min(...points.map((point) => point[index])) + Math.max(...points.map((point) => point[index]))) / 2 : undefined);
    let context;
    if (points.length) {
      const looked = seat.current.look(middle(0), middle(1));
      context = { x: middle(0), y: middle(1), w: shot.w, h: shot.h, elements: shot.ago ? [] : await looked, errors: shot.errors, url: shot.url };
    }
    await send({ text, image: paper.toDataURL('image/png'), ...(context ? { context } : {}), ...(shot.ago ? { ago: shot.ago } : {}), ...(shot.tape ? { tape: { ...shot.tape, ...(bent.current ? { bent: true } : {}), seen: await glance(shot.image), ...(shot.ago ? { ago: shot.ago } : {}) } } : {}), ...(shot.film.length > 3 ? { film: await strip(shot.film, shot.ago) } : {}) });
    setShot(undefined);
    setLines([]);
    setHeld(true);
  }

  const takeOver = () => { seat.current.thaw(); setRide({ at: 'taken' }); };
  return html`<div class="stage"><div class=${`frame ${look ? 'past' : ''}`}>${look && html`<b class="paused">수정 전 게임</b>`}
      <${Seat} seat=${seat} game=${game} opening=${opening} url=${url} version=${version} trip=${trip} scene=${scene?.scene} hear=${(data) => heard.current?.(data)} />
      ${ride?.at === 'going' && html`<div class="trip"><p><b>${trip.title ?? '피드백 장면으로 이동 중'}</b></p><progress max="1" value=${ride.done}></progress></div>`}${!shot && ['showing', 'arrived'].includes(ride?.at) && html`<b class="paused trip-tag">${ride.at === 'showing' ? ride.moment ? '피드백 시점 · 느리게 재생 중' : '조작 재생 중' : ride.other ? '게임이 바뀌어 당시와 다른 장면' : '직접 조작'}</b>`}${held && !shot && html`<div class="held" onClick=${resume}><b class="paused">일시정지 · 아무 키: 계속</b></div>`}
      ${shot && html`<div class="shot-layer"><b class="paused">일시정지 · 색연필로 표시</b><img src=${shot.image} alt="정지 화면" />
        <svg ref=${canvas} viewBox=${`0 0 ${shot.w} ${shot.h}`} preserveAspectRatio="none" onPointerDown=${down} onPointerMove=${move} onPointerUp=${() => { drawing.current = false; }}>
          ${lines.map((line) => html`<path d=${path(line)} fill="none" stroke=${RED} stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />`)}</svg></div>`}
      </div>
    ${shot && html`<div class="note"><div class="slip"><h2>${lines.length === 0 ? '문제 내용' : '피드백'}</h2><p>${lines.length === 0 ? '화면에 표시하면 더 정확함 (선택)' : quiet ? '원하는 변경을 짧게 입력' : '증상만 입력. 원인은 AI가 분석'}</p>
      <${Say} focus placeholder=${hint} label=${sendLabel} rows=${4} cancel=${resume} send=${submit} />
      ${lines.length > 0 && html`<div class="row-buttons"><button type="button" class="btn small" onClick=${() => setLines(lines.slice(0, -1))}>마지막 표시 삭제</button></div>`}${tweak && html`<div class="tweak"><p>속도, 높이 같은 값은 막대로 직접 조정 가능</p><button type="button" class="btn" onClick=${() => { resume(); tweak(); }}>값 조정</button></div>`}</div></div>`}
    <div class="under">${shot ? (shot.film.length > 1 ? html`<label class="rewind"><span>되감기</span><input type="range" min="0" max=${shot.film.length} value=${shot.at ?? shot.film.length} onInput=${(event) => rewindTo(Number(event.target.value))} /><output>${shot.ago ? `${shot.ago.toFixed(1)}초 전` : '정지 시점'}</output></label><span class="steps"><button type="button" class="btn small" aria-label="이전 장면" title="이전 장면" disabled=${(shot.at ?? shot.film.length) === 0} onClick=${() => rewindTo((shot.at ?? shot.film.length) - 1)}><${Icon} of="←" /></button><button type="button" class="btn small" aria-label="다음 장면" title="다음 장면" disabled=${(shot.at ?? shot.film.length) >= shot.film.length} onClick=${() => rewindTo((shot.at ?? shot.film.length) + 1)}><${Icon} of="›" /></button></span>` : html`<span class="quiet">Esc: 계속</span>`) : html`${held ? html`<${Button} kind="main" run=${resume}>계속 <kbd>아무 키</kbd></${Button}>` : ride?.at === 'arrived' ? html`<${Button} kind="main" run=${takeOver}>계속 <kbd>아무 키</kbd></${Button}>` : !look && send && !['going', 'showing'].includes(ride?.at) && html`<${Button} kind=${quiet ? '' : 'main'} title="일시정지 후 화면에 표시하며 입력" run=${stop}>피드백 <kbd>F2</kbd></${Button}>`}
        ${restart && html`<${Button} run=${() => restart()}>재시작</${Button}>`}${['arrived', 'taken'].includes(ride?.at) && !trip.board && html`<${Button} run=${trip.again}>다시 재생</${Button}>`}${scene && html`<span class="quiet">${!staged ? '장면 준비 중' : staged.missed ? '장면 재현 실패. 이후 게임이 바뀌었을 수 있음' : '여기부터 플레이. 이 판은 저장 안 됨'}</span>`}${ride?.at === 'showing' && html`<span class="quiet">아무 키: 직접 조작</span>`}${note}`}${problem && html`<span class="problem" role="alert">${problem}</span>`}</div></div>`;
}

/** 바뀌지 않는다고 적은 줄은 뺀다. */
const changed = ({ changes }) => { const real = changes.filter(({ before, after }) => before !== after && !/^(?:그대로|바뀌지 않|변화 없)/.test(after)); return real.length > 0 ? real : changes; };
/** 규칙을 눌러 한 말은 규칙 전문을 빼고 내가 한 말만 보여 준다. */
export const saidOf = ({ text }) => /^([\s\S]+) \(확인하던 것: [\s\S]+\)$/.exec(text)?.[1] ?? /^「[^」]+」의 규칙 "[\s\S]*"을 바꾸고 싶어\. ([\s\S]+)$/.exec(text)?.[1] ?? text;

export function Slip({ game, item, task, open, replay, tuning }) {
  const path = inGame(game, `feedback/${item.id}`);
  const [more, setMore] = useState(false);
  const { proposal } = item;
  const knobs = tuning && item.status === 'ready' && proposal.kind === 'fix' ? proposal.knobs ?? [] : [];
  const title = task?.title ?? (item.status === 'ready' && proposal.kind === 'fix' ? proposal.task.title : undefined);
  return html`<li class=${`fix ${item.status === 'ready' ? 'wants' : ''}`}><div class="fix-head">${item.image && html`<img src=${flow(game, item.image)} alt="" />`}<div><p class="mine-said">${saidOf(item)}</p>${title && title !== item.text && html`<h3>${title}</h3>`}</div></div>
    ${item.status === 'thinking' && html`<p><span class="mark run"><${Icon} of="▶" /> ${item.way === 'out' ? 'AI로 되돌리는 중' : item.way === 'in' ? '다시 적용 중' : item.auto ? '조정한 값으로 수정 준비 중' : '원인 분석 중'}</span> <span class="quiet">${item.auto || !item.progress ? '' : `· ${item.progress}`}</span></p>`}
    ${item.status === 'failed' && html`<p class=${`mark ${item.retryAt ? 'wait' : 'stuck'}`}><${Icon} of=${item.retryAt ? '·' : '■'} /> ${item.error}${item.retryAt ? ` (${new Date(item.retryAt).toLocaleTimeString('ko', { hour: '2-digit', minute: '2-digit' })}쯤)` : ''}</p>
      <div class="row-buttons"><${Button} small run=${() => api(`${path}/retry`, {})}>${item.retryAt ? '지금 재시도' : '재시도'}</${Button}><${Button} small title="이 피드백 삭제. 목록 아래에서 복구 가능" run=${() => api(`${path}/drop`, {})}>삭제</${Button}></div>`}
    ${item.status === 'ready' && proposal.kind === 'fix' && html`<table class="change">${changed(proposal).map(({ what, before, after }) => html`<tr><th>${what}</th><td><${Value} text=${before} /></td><td aria-hidden="true"><${Icon} of="→" /></td><td><b><${Value} text=${after} /></b></td></tr>`)}</table>
      <div class="choose"><${Button} kind="main" run=${() => api(inGame(game, 'feedback/approve'), { ids: [item.id] })}>수정 승인</${Button}>${knobs.length > 0 && html`<${Button} run=${() => tuning.start(item)}>값 조정</${Button}>`}<button type="button" class="btn" aria-expanded=${more} onClick=${() => setMore(!more)}>다른 방법</button><${Button} kind="plain" title="이 피드백 취소. 목록 아래에서 복구 가능" run=${() => api(`${path}/drop`, {})}>무시</${Button}></div>
      ${more && html`<${Say} kind="" rows=${1} focus placeholder="원하는 방법" label="보내기" send=${(text) => api(`${path}/say`, { text }).then(() => setMore(false))} />`}
      <details><summary>수정 이유</summary><p>${proposal.understood} ${proposal.why}</p>${proposal.guess && html`<p>AI 추정값. 플레이 후 재조정 가능</p>`}<p class="quiet">${causeText(proposal.cause) && html`원인: ${causeText(proposal.cause)}<br />`}${GRADES[proposal.task.grade]} 작업: ${proposal.task.gradeReason}</p>${proposal.others.length > 0 && html`<p>관련 문제</p><ul>${proposal.others.map((line) => html`<li>${line}</li>`)}</ul>`}</details>`}
    ${item.status === 'ready' && proposal.kind !== 'fix' && html`<p>${proposal.understood}</p>
      ${proposal.kind === 'question' ? html`<${Ask} keep=${item.id} questions=${[{ question: proposal.question, options: proposal.options ?? [], recommended: 0 }]} send=${([{ answer }]) => api(`${path}/say`, { text: answer })} />`
        : html`<p>수정보다 새 기능에 해당</p><div class="choose"><${Button} kind="main" run=${async () => { const { id } = await api(inGame(game, 'talk'), { text: [item.text, ...item.said].join('\n') }); await api(`${path}/drop`, {}); go(game, 'plan', id); }}>기획 전달</${Button}></div>`}
      <div class="links"><button type="button" class="link" title="이 피드백 취소. 목록 아래에서 복구 가능" onClick=${() => api(`${path}/drop`, {})}>무시</button></div>`}
    ${item.status === 'approved' && task && html`<${Stages} stages=${task.stages} /><p><${Mark} status=${task.status} text=${task.line} />${task.until && html` · <${Left} until=${task.until} from=${task.from} />`}${task.activity && html`<br /><span class="quiet">${task.activity}</span>`}</p>
      ${task.status === 'done' && task.shots.some(({ before }) => before) && html`<button type="button" class="pair small" onClick=${() => open(task.id)} aria-label="수정 전후 크게 보기">${[['전', 'before'], ['후', 'after']].map(([name, key]) => html`<span><img src=${flow(game, task.shots.find(({ before }) => before)[key])} alt="" />${name}</span>`)}</button>`}
      <div class="row-buttons">${task.status === 'done' && html`<${Button} small run=${replay}>다시 재생</${Button}>`}<${Button} small run=${() => open(task.id)}>${{ ask: '답변', plan: '계획 보기', stuck: '실패 원인', done: '변경 사항' }[task.status] ?? '자세히'}</${Button}></div>`}
  </li>`;
}

/** 방금 취소한 것. 잘못 눌렀으면 바로 되살린다. */
function JustDropped({ game, dropped }) {
  const [, tick] = useState(0);
  const one = dropped.find(({ droppedAt }) => Date.now() - droppedAt < 12_000);
  useEffect(() => { if (!one) return undefined; const wait = setTimeout(() => tick((old) => old + 1), 12_100 - (Date.now() - one.droppedAt)); return () => clearTimeout(wait); }, [one?.id, one?.droppedAt]);
  return one && html`<p class="just" role="status"><span>취소됨. 목록 아래에서도 복구 가능</span><${Button} small run=${() => api(inGame(game, `feedback/${one.id}/retry`), {})}>복구</${Button}></p>`;
}

/** 새 기능이 다 만들어지면 바란 대로 됐는지 하나씩 해 본다. 아쉬우면 그 자리에서 말한다. */
function ToTry({ game, plan, old, replay, show, of }) {
  const [saying, setSaying] = useState();
  const seen = plan.items.filter(({ state }) => state).length;
  const path = inGame(game, `try/${plan.id}`);
  return html`<section class="to-try"><header><h2>확인 항목</h2><small class="number">${seen}/${plan.items.length}</small><p>${plan.name}</p></header>${(old || show) && html`<div class="row-buttons">${old && html`<p>병합 전 버전 실행 중. 재시작하면 적용</p>`}${show && html`<${Button} kind=${old ? 'main' : ''} small run=${show}>변경 장면</${Button}>`}${old && html`<${Button} kind=${show ? '' : 'main'} small run=${() => replay()}>재시작</${Button}>`}</div>`}
    <ol>${plan.items.map(({ text, state }, index) => html`<li key=${index} class=${state ? 'seen' : ''}><p>${state === 'good' && html`<span class="mark done"><${Icon} of="✓" /></span> `}${text}</p>${state === 'said' && html`<span class="mark wait"><${Icon} of="edit" /> 수정 요청함</span>`}
      ${!state && (saying === index ? html`<${Say} kind="main" rows=${2} focus placeholder="아쉬운 점" label="수정 요청" cancel=${() => setSaying(undefined)} send=${async (said) => { await api(inGame(game, 'feedback'), { text: `${said} (확인하던 것: ${text})` }); await api(path, { index, state: 'said' }); setSaying(undefined); }} />`
        : html`<div class="row-buttons"><${Button} small run=${() => api(path, { index })}>좋음</${Button}><${Button} small run=${() => setSaying(index)}>아쉬움</${Button}></div>`)}</li>`)}</ol><div class="row-buttons"><${Button} small=${seen < plan.items.length} kind=${seen === plan.items.length ? 'main' : 'plain'} run=${() => api(path, {})}>${seen === plan.items.length ? '확인 완료' : '건너뛰기'}</${Button}>${of > 1 && html`<small>다음 기능 ${of - 1}개</small>`}</div></section>`;
}

export function Play({ game, state, open, trying, stopTrying, scene, showScene, replays, replay, past, setPast, away, trip: going, tryOut, tapeOf }) {
  const [url, setUrl] = useState(() => playing.get(game));
  const { can } = state.engine;
  // 아직 아무것도 정하지 않은 새 게임. 고칠 것이 없으니 회의부터 하게 한다.
  const { data: known } = useData(state.tasks.length + state.feedback.length === 0 ? inGame(game, 'features') : undefined);
  const blank = known?.groups.length === 0;
  const Seat = useSeat(state.engine.id);
  const [started, setStarted] = useState(Date.now());
  useEffect(() => { setUrl(playing.get(game)); }, [game]);
  useEffect(() => { setStarted(Date.now()); }, [replays]);
  const [problem, setProblem] = useState('');
  const start = async () => { setProblem(''); try { const { url: found } = await api(inGame(game, 'play'), {}); playing.set(game, found); setUrl(found); setStarted(Date.now()); } catch (error) { setProblem(error.message); } };
  // 열면 바로 켠다. 켜려고 한 번 더 누르지 않게.
  useEffect(() => { if (!playing.get(game)) start(); }, [game]);
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  const groupOf = (item) => { const status = byId.get(item.task)?.status; return item.status === 'thinking' || item.retryAt ? 'working' : item.status !== 'approved' || ['ask', 'plan', 'stuck'].includes(status) ? 'mine' : ['done', 'reverted'].includes(status) ? 'ended' : 'working'; };
  const list = state.feedback.filter(({ from }) => from !== 'meet').sort((a, b) => b.at - a.at);
  const ruled = (items) => items.toSorted((a, b) => (a.readyAt ?? a.at) - (b.readyAt ?? b.at)); // 새로 온 것은 아래에 붙여, 누르려던 단추가 밀리지 않게 한다.
  const { mine = [], working = [] } = Object.groupBy(list, groupOf);
  const ready = list.filter(({ status, proposal }) => status === 'ready' && proposal.kind === 'fix');
  const fresh = state.tasks.filter(({ doneAt, status, helper }) => url && !helper && status === 'done' && doneAt > started);
  const told = fresh.length > 0 && !past && fresh.every(({ id }) => state.toTry?.[0]?.tasks.includes(id)); // 해볼 것 칸이 이미 다시 켜라고 한다.
  const tries = past ? [] : state.toTry ?? [];
  const latest = fresh.toSorted((a, b) => b.doneAt - a.doneAt)[0];
  const undone = state.tasks.filter(({ revertedAt, helper }) => url && !helper && revertedAt > started);
  // 기획에서 나온 작업도 고친 것과 함께 보여 준다.
  const ended = state.tasks.filter(({ status, helper }) => status === 'done' && !helper).sort((a, b) => b.doneAt - a.doneAt);
  const removed = state.tasks.filter(({ status, helper }) => status === 'reverted' && !helper).sort((a, b) => b.revertedAt - a.revertedAt).slice(0, 5);
  const [all, setAll] = useState(false);
  const old = all ? ended : ended.slice(0, 3);
  const hidden = ended.length + removed.length + state.dropped.length - Math.min(3, ended.length);
  const [tune, setTune] = useState();
  const [applied, setApplied] = useState();
  const [board, setBoard] = useState(); // 숫자 판. { values, first }
  const grip = useRef();
  const heldNow = () => board?.numbers?.map((one, index) => ({ ...one, value: board.values[index] }));
  const open_ = async (held) => { const tape = await grip.current?.(); const next = await api(inGame(game, 'board/open'), { held }); setBoard({ ...next, first: next.numbers.map(({ now }) => now) }); replay(tape ? { tape, lead: 0, after: next.values, board: true } : undefined); };
  const [left, setLeft] = useState(0); // 바꿔 놓고 넣지 않은 숫자
  useEffect(() => { if (board || tune) setLeft(0); }, [board, tune]);
  const [rest, setRest] = useState(); // 그만 맞춘 뒤에도 하던 판을 그대로 두고 값만 되돌린다.
  const boarding = { numbers: board?.numbers, at: board?.at, values: board?.values, start: () => open_(heldNow() ?? board?.carry ?? touched.get(game)), change: (values) => setBoard((old) => ({ ...old, values })),
    close: () => { const held = heldNow(); if (held) { const mine = held.filter(({ now, value }) => now !== value); touched.set(game, mine); setLeft(mine.length); setRest(board.first); api(inGame(game, 'tune'), {}); } setBoard(undefined); },
    done: () => { touched.delete(game); setRest(board.values); setBoard(undefined); }, restart: async () => { await api(inGame(game, 'board/open'), { held: heldNow() }); replay(); } };
  const pastShot = past && state.feedback.find(({ task, image, tape }) => task === past.id && image && tape)?.image;
  const tuned = tune && state.feedback.find(({ id }) => id === tune.id);
  const end = () => { setRest(tuned.proposal.knobs.map(({ now }) => now)); setTune(undefined); setApplied(undefined); api(inGame(game, 'tune'), {}); };
  useEffect(() => { if (past) { setBoard(undefined); setTune(undefined); } }, [past?.id]);
  const tuning = { id: tune?.id, values: tune?.values, applied, close: end, restart: async () => { await api(inGame(game, 'tune'), { values: tune.values }); replay(); },
    more: (carry) => { setTune(undefined); setApplied(undefined); setBoard({ carry }); }, change: (values) => { kept.set(tune.id, values); setTune((old) => ({ ...old, values })); },
    // 만들어질 때까지는 맞춘 값으로 계속 논다. 다음에 새로 켜면 게임에 들어간 값이 나온다.
    done: () => { setRest(tune.values); setTune(undefined); setApplied(undefined); },
    start: async (item) => { await api(inGame(game, `feedback/${item.id}/tune`), {}); setApplied(undefined);
      const values = item.proposal.knobs.map(({ next, min, max }, index) => { const old = kept.get(item.id)?.[index]; return old >= min && old <= max ? old : next; });
      setTune({ id: item.id, values });
      const tape = item.tape && await tapeOf(item);
      if (tape && !tape.bent) await toScene({ id: item.id, tape, tuning: true }, values); else replay();
    } };
  /** 맞추는 중이면 그 장면까지는 옛 값으로 가고, 거기서부터 막대의 값으로 */
  const toScene = async (one, values) => { await api(inGame(game, 'tune'), { values, back: true }); replay({ ...one, after: values }); };
  const back = (plain) => api(inGame(game, `feedback/${going.id}/back`), { plain });
  const trip = going && { ...going, title: going.board ? '이전 지점으로 이동 중' : undefined, ...(past?.on ? { after: undefined } : {}),
    again: async () => { if (past?.on) replay(going); else if (going.tuning && tune) await toScene(going, tune.values); else replay({ ...going, after: undefined, ...await back(false) }); },
    stale: async () => { if (going.tuning && tune) await api(inGame(game, 'tune'), { values: tune.values }); else await back(true); replay({ ...going, after: undefined }); } };
  // 다른 게임으로 가면 맞추던 값은 버린다.
  useEffect(() => () => { api(inGame(game, 'tune'), {}).catch(() => {}); }, [game]);
  const loaded = () => { if (tune) setTimeout(() => fetch(`/api/${inGame(game, 'tune')}`).then((answer) => answer.json()).then(({ applied: found }) => setApplied(found ?? [])), 400); };
  const leave = () => { setPast(undefined); if (going) replay(); api(inGame(game, 'past/stop'), {}).catch(() => {}); };
  const [flipping, setFlipping] = useState('');
  const flipTo = async (on) => {
    if (on === past.on || flipping === 'busy') return;
    setFlipping('busy');
    try {
      const from = on && !past.url ? (await api(inGame(game, `task/${past.id}/past`), {})).url : past.url;
      if (going && !on) replay({ ...going, after: undefined, ...await back(false) });
      setPast({ ...past, url: from, on });
      setFlipping('');
    } catch (error) { setFlipping(error.message); }
  };
  const flip = past && html`<span class="flip" role="group" aria-label="비교할 게임">${[[true, '수정 전'], [false, '지금']].map(([on, name]) => html`<button type="button" class=${past.on === on ? 'on' : ''} aria-pressed=${past.on === on} disabled=${flipping === 'busy'} onClick=${() => flipTo(on)}>${name}</button>`)}</span>${flipping && flipping !== 'busy' && html`<span class="problem" role="alert">${flipping}</span>`}<${Button} run=${leave}>비교 종료</${Button}>`;
  const slips = (items) => html`<ul class="fixes">${items.map((item) => html`<${Slip} key=${item.id} game=${game} item=${item} task=${byId.get(item.task)} open=${open} replay=${replay} tuning=${tuning} />`)}</ul>`;
  if (blank) return html`<div class="screen"><${Head} title="플레이" /><div class="empty"><h2>실행할 게임 없음</h2><p>첫 작업이 병합되면 여기서 실행</p><a class="btn main" href=${link(game, 'meet')}>회의 보기</a></div></div>`;
  return html`<div class="play"><${Head} title="플레이" /><section class="desk">
      ${url && Seat ? html`<${Stage} seats=${Seat} game=${game} opening=${state.opening} url=${past?.on ? past.url : url} look=${Boolean(past?.on)} away=${away} tapes=${can.scene} scene=${past?.on ? undefined : scene} trip=${trip} version=${replays} grip=${grip} tweak=${!can.numbers || board || tune || past ? undefined : () => setBoard({})} values=${board?.values ?? tune?.values ?? rest} moved=${Boolean((board?.numbers && board.values.some((value, index) => value !== board.numbers[index].now)) || (tune && tuned && tune.values.some((value, index) => value !== tuned.proposal.knobs[index]?.now)))} restart=${board?.numbers ? boarding.restart : tune ? tuning.restart : replay} loaded=${loaded} hint="예: 움직임이 답답해. 더 빨랐으면 좋겠어" sendLabel="보내기" send=${(body) => api(inGame(game, 'feedback'), body)} cover=${past?.on ? undefined : (image) => keepCover(game, image)}
          note=${flip || (left > 0 ? html`<span class="fresh"><span>저장 안 한 값 ${left}개</span><${Button} small run=${() => setBoard({})}>이어서 조정</${Button}><${Button} small run=${() => { touched.delete(game); setLeft(0); }}>삭제</${Button}></span>` : undone.length > 0 ? html`<span class="fresh"><span class="mark wait"><${Icon} of="↩" /> ${undone[0].title} 되돌림. 재시작하면 적용</span></span>` : fresh.length > 0 && !told ? html`<span class="fresh"><span class="mark done"><${Icon} of="✓" /> ${fresh.length === 1 ? fresh[0].title : `${fresh.length}건 수정됨`}</span><span class="quiet">재시작하면 적용</span><${Button} small run=${() => tryOut(latest)}>플레이</${Button}></span>` : '')} />`
        : html`<div class="stage"><div class="frame off"><div class="start"><h1>${state.name}</h1>${problem ? html`<p class="mark stuck long" role="alert"><${Icon} of="■" /> ${problem}</p><${Button} kind="main" run=${start}>재시작</${Button}>` : html`<p class="mark run"><${Icon} of="▶" /> ${state.opening ?? '게임 시작 중'}</p>`}</div></div></div>`}
    </section>
    <aside class="paper">${board ? html`<${Board} key="all" game=${game} ...${boarding} />` : tuned ? html`<${Board} key=${tuned.id} game=${game} item=${tuned} said=${saidOf(tuned)} ...${tuning} />` : html`<${Setup} game=${game} setup=${state.setup} />
      ${!past && trying && html`<div class="tip-slip pad"><p class="slip"><b>${trying.title}</b><br />${trying.check}<br /><button type="button" class="link" onClick=${stopTrying}>확인</button></p></div>`}
      ${past && html`<div class="tip-slip pad"><div class="slip">${pastShot && html`<img src=${flow(game, pastShot)} alt="피드백 당시 화면" />`}<b>${past.title}</b>${past.check && html`<p>${past.check}</p>`}<p class="quiet">게임 아래 ‘수정 전’, ‘지금’으로 비교${past.bent && ' · 값을 조정한 판이라 처음부터 시작'}</p>${past.scene && html`<${Button} small run=${() => showScene(past)}>변경 장면</${Button}>`}</div></div>`}
      <${JustDropped} game=${game} dropped=${state.dropped} />
      ${mine.length + tries.length > 0 && html`<header><h2>내 차례 <b class="badge">${mine.length + tries.length}</b></h2>${ready.length > 1 && html`<${Button} kind="main" small run=${() => api(inGame(game, 'feedback/approve'), { ids: ready.map(({ id }) => id) })}>${ready.length}개 모두 수정</${Button}>`}</header>${slips(ruled(mine))}`}
      ${tries.slice(0, 1).map((plan) => html`<${ToTry} key=${plan.id} game=${game} plan=${plan} of=${state.toTry.length} replay=${replay} show=${((one) => one && (() => showScene(one)))(plan.tasks.map((id) => byId.get(id)).findLast((task) => task?.scene))} old=${fresh.some(({ id }) => plan.tasks.includes(id))} />`)}
      ${working.length > 0 && html`<header><h2>수정 중 <small>${working.length}</small></h2></header>${slips(working)}`}
      ${!past && !state.toTry?.length && mine.length + working.length === 0 && html`<div class="empty tip-slip"><p class="slip"><b>F2</b> 일시정지 후 피드백${can.numbers ? ' 또는 값 조정' : ''}<br />지나간 순간도 선택 가능</p></div>`}
      ${ended.length > 0 && html`<header><h2>병합된 작업 <small>${ended.length}</small></h2></header><ul class="ended">${old.map((task) => { return html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><${Mark} status=${task.status} text=${task.title} /><small>${ago(task.revertedAt ?? task.doneAt)}</small></button></li>`; })}</ul>`}
      ${all && removed.length > 0 && html`<header><h2>되돌린 작업</h2></header><ul class="ended">${removed.map((task) => html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><${Mark} status="reverted" text=${task.title} /><small>${ago(task.revertedAt)}</small></button></li>`)}</ul>`}
      ${all && state.dropped.length > 0 && html`<header><h2>취소된 피드백</h2></header><ul class="ended gone">${state.dropped.map((item) => html`<li key=${item.id}><p>${saidOf(item)} <small>${ago(item.droppedAt)}</small></p><${Button} small run=${() => api(inGame(game, `feedback/${item.id}/retry`), {})}>복구</${Button}></li>`)}</ul>`}
      ${hidden > 0 && html`<button type="button" class="fold-more" aria-expanded=${all} onClick=${() => setAll(!all)}><${Icon} of="›" />${all ? '접기' : `${hidden}개 더`}</button>`}`}
    </aside></div>`;
}
const playing = new Map();
const touched = new Map(); // 직접 맞추기를 닫을 때 바꿔 둔 값. 다시 열면 이어받는다.
const kept = new Map(); // 맞추다 만 값. 다시 열면 이어서 맞춘다.
