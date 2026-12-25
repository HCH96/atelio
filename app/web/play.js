// 게임을 켜고, 이상한 곳을 멈춰 찍고, 한마디 적는 화면
import { useEffect, useRef, useState } from './vendor/preact.js';
import { Board } from './board.js';
import { Setup } from './home.js';
import { ago, api, Button, causeText, flow, GRADES, html, inGame, Mark, Say, Stages } from './core.js';

const RED = '#e0382a';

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

/** 방금 전 4초를 그림 한 장에 차례로 늘어놓는다. 움직임을 AI가 볼 수 있게 한다. */
async function strip(film) {
  const picked = film.filter((_, index) => (film.length - 1 - index) % 2 === 0);
  const pictures = await Promise.all(picked.map(async ({ image }) => { const picture = new Image(); picture.src = image; await picture.decode(); return picture; }));
  const width = 480;
  const height = Math.round((width * pictures[0].height) / pictures[0].width);
  const paper = document.createElement('canvas');
  paper.width = width * Math.min(4, pictures.length);
  paper.height = (height + 24) * Math.ceil(pictures.length / 4);
  const pen = paper.getContext('2d');
  Object.assign(pen, { fillStyle: '#fff', font: '16px sans-serif' });
  pen.fillRect(0, 0, paper.width, paper.height);
  pen.fillStyle = '#000';
  pictures.forEach((picture, index) => { const x = (index % 4) * width; const y = Math.floor(index / 4) * (height + 24); pen.fillText(`${index + 1}: ${picked[index].ago.toFixed(1)}s before`, x + 6, y + 18); pen.drawImage(picture, x, y + 24, width, height); });
  return paper.toDataURL('image/jpeg', 0.8);
}

/** 게임이나 프로토타입을 틀 안에서 켜고, 멈춰서 색연필로 표시하게 한다. send가 있으면 표시한 그림과 말을 넘긴다. */
export function Stage({ url, version, send, sendLabel, hint, note, cover, values, loaded, look, away, tapes, trip, flipping, grip }) {
  const frame = useRef();
  const canvas = useRef();
  const wait = useRef({});
  const drawing = useRef();
  const [shot, setShot] = useState();
  const [lines, setLines] = useState([]);
  const [problem, setProblem] = useState('');
  // 말했던 장면으로 돌아가는 중: going 빨리 가는 중, showing 보여 주는 중, arrived 손을 기다림, taken 넘겨받음
  const [riding, setRide] = useState();
  const ride = trip && riding;
  const tour = useRef(trip);
  tour.current = trip;
  const talk = (atelio, more = {}) => frame.current?.contentWindow?.postMessage({ atelio, ...more }, '*');
  const once = (name, ms) => new Promise((done) => { wait.current[name] = done; setTimeout(() => done(undefined), ms); });

  const resume = () => { watch(); setShot(undefined); setLines([]); talk('thaw'); frame.current?.focus(); };
  /** 게임이 보이는 자리를 앱 창에 알려, 방금 전 4초를 담아 두게 한다. */
  const watch = () => { if (look || away || !frame.current) return; const { left, top, width, height } = frame.current.getBoundingClientRect(); window.atelio.watch?.({ x: left, y: top, width, height }); };
  useEffect(() => { watch(); window.addEventListener('resize', watch); return () => { window.removeEventListener('resize', watch); window.atelio.watch?.(null); }; }, [url, version, look, away]);
  useEffect(() => { if (away) talk('freeze'); else if (!canvas.current) { talk('thaw'); frame.current?.focus(); } }, [away]);
  // 지금 하던 자리의 기록. 게임을 새로 켜도 여기로 돌아온다.
  if (grip) grip.current = async () => { const answer = once('frozen', 1500); talk('freeze', { tape: true }); return (await answer)?.tape; };
  const stopping = useRef(false);
  const stop = async () => {
    if (shot || stopping.current || look || away) return;
    stopping.current = true;
    try { await take(); } finally { stopping.current = false; }
  };
  const take = async () => {
    setProblem('');
    const pressed = Date.now();
    const answer = once('frozen', 3000);
    talk('freeze', { tape: Boolean(tapes) });
    window.atelio.watch?.(null);
    const film = (await window.atelio.rewind?.().catch(() => []) ?? []).filter(({ at }) => at < pressed && at > pressed - 4600).map(({ at, image }) => ({ image, ago: (pressed - at) / 1000 }));
    const state = await answer;
    if (!frame.current) return;
    const { left, top, width, height } = frame.current.getBoundingClientRect();
    try {
      const image = await window.atelio.capture({ x: left, y: top, width, height });
      setLines([]);
      cover?.(image).catch(() => {});
      setShot({ image, now: image, film, w: state?.w ?? width, h: state?.h ?? height, errors: state?.errors ?? [], url: state?.url ?? url, tape: state?.tape });
      if (!state) setProblem('게임이 멈추지 않아서 지금 보이는 화면만 찍었어요');
    } catch (error) { talk('thaw'); setProblem(`화면을 찍지 못했어요. ${error.message}`); }
  };
  const started = useRef(loaded);
  started.current = loaded;
  // 막대를 움직이는 동안에도 게임이 계속 돌고, 놓으면 키보드가 바로 게임으로 간다.
  useEffect(() => { if (values) talk('tune', { values }); }, [values]);
  const latest = useRef(stop);
  latest.current = stop;

  useEffect(() => {
    const hear = ({ source, data }) => {
      if (source !== frame.current?.contentWindow || !data?.atelio) return;
      if (data.atelio === 'mark') latest.current();
      if (data.atelio === 'loaded') { frame.current.focus(); started.current?.(); if (tour.current) { const { tape, after, lead = 3500 } = tour.current; talk('replay', { ...tape, lead: lead + (tape.ago ?? 0) * 1000, after }); } }
      if (data.atelio === 'going') setRide({ at: 'going', done: data.done });
      if (data.atelio === 'showing' || data.atelio === 'taken') setRide({ at: data.atelio });
      if (data.atelio === 'arrived') setRide({ at: data.taken ? 'taken' : 'arrived' });
      if (data.atelio === 'stale') tour.current?.stale?.();
      wait.current[data.atelio]?.(data);
    };
    const key = (event) => { if (event.key === 'F2') { event.preventDefault(); latest.current(); } else if (event.key === 'Escape' && canvas.current) resume(); };
    window.addEventListener('message', hear);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('message', hear); window.removeEventListener('keydown', key); };
  }, []);
  useEffect(() => { setShot(undefined); setLines([]); setRide(trip ? { at: 'going', done: 0 } : undefined); }, [url, version]);
  // 찍지 않고 놀기만 해도 시작 화면에 그림이 남게, 켜고 조금 뒤에 한 번 담아 둔다.
  useEffect(() => {
    if (!cover) return undefined;
    const wait = setTimeout(async () => { if (canvas.current || !frame.current || !frame.current.offsetParent || document.querySelector('dialog[open]')) return; const { left, top, width, height } = frame.current.getBoundingClientRect(); cover(await window.atelio.capture({ x: left, y: top, width, height })).catch(() => {}); }, 8000);
    return () => clearTimeout(wait);
  }, [url, version]);

  const place = (event) => { const box = canvas.current.getBoundingClientRect(); return [((event.clientX - box.left) / box.width) * shot.w, ((event.clientY - box.top) / box.height) * shot.h]; };
  const path = (points) => (points.length < 3 ? `M${points[0][0] - 28} ${points[0][1]}a28 28 0 1 0 56 0a28 28 0 1 0 -56 0` : `M${points.map((point) => point.map((value) => value.toFixed(1)).join(' ')).join('L')}`);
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
    Object.assign(pen, { strokeStyle: RED, lineWidth: 5, lineCap: 'round', lineJoin: 'round' });
    for (const line of lines) pen.stroke(new Path2D(path(line)));
    const points = lines.flat();
    const middle = (index) => (points.length ? (Math.min(...points.map((point) => point[index])) + Math.max(...points.map((point) => point[index]))) / 2 : undefined);
    let context;
    if (points.length) {
      const looked = once('looked', 800);
      talk('look', { x: middle(0), y: middle(1) });
      context = { x: middle(0), y: middle(1), w: shot.w, h: shot.h, elements: shot.ago ? [] : (await looked)?.elements ?? [], errors: shot.errors, url: shot.url };
    }
    await send({ text, image: paper.toDataURL('image/png'), ...(context ? { context } : {}), ...(shot.ago ? { ago: shot.ago } : {}), ...(shot.tape ? { tape: { ...shot.tape, ...(shot.ago ? { ago: shot.ago } : {}) } } : {}), ...(shot.film.length > 3 ? { film: await strip(shot.film) } : {}) });
    resume();
  }

  return html`<div class="stage"><div class=${`frame ${look ? 'past' : ''}`}>${look && html`<b class="paused">고치기 전 게임이에요</b>`}<div class="peg" aria-hidden="true"><i></i><i></i><i></i></div>
      <iframe ref=${frame} key=${`${url} ${version}`} name=${trip ? `atelio ${trip.tape.seed} ${trip.tape.begin}` : ''} src=${url} title="게임" allow="autoplay; gamepad; fullscreen"></iframe>
      ${ride?.at === 'going' && html`<div class="trip"><p><b>${trip.title ?? '말했던 장면으로 가는 중'}</b></p><progress max="1" value=${ride.done}></progress></div>`}${!shot && ['showing', 'arrived'].includes(ride?.at) && html`<b class="paused trip-tag">${ride.at === 'showing' ? '▶ 아까 한 그대로 다시 하는 중' : '■ 여기서부터 직접 해 보세요'}</b>`}
      ${shot && html`<div class="shot-layer"><b class="paused">■ 멈춤. 색연필로 그리세요</b><img src=${shot.image} alt="멈춘 화면" />
        <svg ref=${canvas} viewBox=${`0 0 ${shot.w} ${shot.h}`} preserveAspectRatio="none" onPointerDown=${down} onPointerMove=${move} onPointerUp=${() => { drawing.current = false; }}>
          ${lines.map((line) => html`<path d=${path(line)} fill="none" stroke=${RED} stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />`)}</svg></div>`}
      </div>
    ${shot && html`<div class="note"><div class="slip"><h2>${lines.length === 0 ? '무엇이 이상한가요?' : '여기가 어떤가요?'}</h2><p>${lines.length === 0 ? '화면에 색연필로 동그라미를 그리면 더 정확해요. 말만 적어도 돼요.' : '한마디면 돼요. 원인은 AI가 찾아요.'}</p>
      <${Say} focus placeholder=${hint} label=${sendLabel} rows=${4} send=${submit} />
      <div class="row-buttons">${lines.length > 0 && html`<button type="button" class="btn small" onClick=${() => setLines(lines.slice(0, -1))}>마지막 표시 지우기</button>`}<button type="button" class="btn small" onClick=${resume}>그만두고 이어 하기</button></div></div></div>`}
    <div class="under">${shot ? (shot.film.length > 1 ? html`<label class="rewind"><span>방금 전으로 되감기</span><input type="range" min="0" max=${shot.film.length} value=${shot.at ?? shot.film.length} onInput=${(event) => { const at = Number(event.target.value); const one = shot.film[at]; setShot({ ...shot, at, image: one?.image ?? shot.now, ago: one?.ago }); }} /><output>${shot.ago ? `${shot.ago.toFixed(1)}초 전` : '멈춘 순간'}</output></label>` : html`<span class="quiet">Esc를 누르면 이어서 해요</span>`) : ride?.at === 'showing' ? html`<span class="quiet">아무 키나 누르면 바로 넘겨받아요</span>`
        : ride?.at === 'arrived' && trip.board ? html`<${Button} kind="main" run=${() => { talk('thaw'); frame.current.focus(); setRide({ at: 'taken' }); }}>이어서 하기 <kbd>아무 키</kbd></${Button}>`
        : ride?.at === 'arrived' ? html`<${Button} kind="main" run=${() => { talk('thaw'); frame.current.focus(); setRide({ at: 'taken' }); }}>이어서 하기 <kbd>아무 키</kbd></${Button}><${Button} run=${trip.again}>이 장면 다시 보기</${Button}>`
        : ride?.at !== 'going' && html`${!look && html`<${Button} kind="main" run=${stop}>멈추고 찍기 <kbd>F2</kbd></${Button}>`}${ride && !trip.board && html`<${Button} run=${trip.again}>말했던 장면 다시</${Button}>`}`}${!shot && ride?.at !== 'going' && (ride?.at !== 'arrived' || flipping) && note}${problem && html`<span class="problem" role="alert">${problem}</span>`}</div></div>`;
}

/** 바뀌지 않는다고 적은 줄은 뺀다. */
const changed = ({ changes }) => { const real = changes.filter(({ before, after }) => before !== after && !/^(?:그대로|바뀌지 않|변화 없)/.test(after)); return real.length > 0 ? real : changes; };
const decimals = (step) => (String(step).split('.')[1] ?? '').length;

/** 게임을 하면서 막대로 값을 맞춘다. 맞춘 값이 그대로 수정 작업이 된다. */
function Tune({ game, item, values, change, end, done, replay, applied }) {
  const { knobs } = item.proposal;
  const set = (index, value) => change(values.map((old, at) => (at === index ? Number(value.toFixed(decimals(knobs[index].step))) : old)));
  const keep = () => { api(inGame(game, 'tune'), { values }); document.querySelector('.frame iframe')?.focus(); };
  const missing = applied && applied.length < knobs.length;
  return html`<div class="tune"><h3>게임을 하면서 맞춰 보세요</h3>
    ${knobs.map(({ name, unit, now, next, min, max, step }, index) => html`<div class="knob" key=${index}><label for=${`knob-${index}`}>${name}</label><span class="number"><input type="number" aria-label=${`${name} 숫자로 적기`} min=${min} max=${max} step="any" value=${values[index]} onChange=${(event) => { set(index, Math.min(max, Math.max(min, Number(event.target.value) || now))); keep(); }} />${unit}</span>
      <input id=${`knob-${index}`} type="range" min=${min} max=${max} step=${step} value=${values[index]} onInput=${(event) => set(index, Number(event.target.value))} onChange=${keep} />
      <p class="ticks">${[[now, '지금'], [next, 'AI 추천']].map(([value, word], at) => html`<button type="button" class=${`${values[index] === value ? 'on' : ''} ${at ? 'low' : ''}`} style=${{ '--at': (value - min) / (max - min) }} onClick=${() => { set(index, value); keep(); }}>${word} ${value}${unit}</button>`)}</p></div>`)}
    <p class="quiet">${missing ? '이 값은 여기서 바로 바꿔 볼 수 없어요. AI 추천대로 고쳐 주세요.' : html`바로 안 달라지면 <button type="button" class="link" onClick=${async () => { await api(inGame(game, 'tune'), { values }); replay(); }}>처음부터 다시 켜기</button>`}</p>
    <div class="row-buttons"><${Button} kind="main" small run=${async () => { await api(inGame(game, `feedback/${item.id}/settle`), { values }); done(); }}>이 값으로 고치기</${Button}><button type="button" class="btn small" onClick=${end}>그만 맞추기</button></div></div>`;
}

/** 규칙을 눌러 한 말은 규칙 전문을 빼고 내가 한 말만 보여 준다. */
const saidOf = ({ text }) => /^「[^」]+」의 규칙 "[\s\S]*"을 바꾸고 싶어\. ([\s\S]+)$/.exec(text)?.[1] ?? text;

export function Slip({ game, item, task, open, replay, tuning }) {
  const path = inGame(game, `feedback/${item.id}`);
  const [more, setMore] = useState(false);
  const { proposal } = item;
  const knobs = tuning && item.status === 'ready' && proposal.kind === 'fix' ? proposal.knobs ?? [] : [];
  if (knobs.length > 0 && tuning.id === item.id) return html`<li class="fix"><div class="fix-head"><div><p class="mine">${saidOf(item)}</p></div></div><${Tune} game=${game} item=${item} replay=${replay} ...${tuning} /></li>`;
  const title = task?.title ?? (item.status === 'ready' && proposal.kind === 'fix' ? proposal.task.title : undefined);
  return html`<li class="fix"><div class="fix-head">${item.image && html`<img src=${flow(game, item.image)} alt="" />`}<div><p class="mine">${saidOf(item)}</p>${title && title !== item.text && html`<h3>${title}</h3>`}</div></div>
    ${item.status === 'thinking' && html`<p><span class="mark run"><i>▶</i> ${item.way === 'out' ? '이 작업만 골라 빼는 중' : item.way === 'in' ? '다시 넣는 중' : item.auto ? '맞춘 값으로 고칠 준비를 하는 중' : '원인을 찾는 중'}</span> <span class="quiet">${item.auto ? '' : item.progress}</span></p>`}
    ${item.status === 'failed' && html`<p class=${`mark ${item.retryAt ? 'wait' : 'stuck'}`}><i>${item.retryAt ? '·' : '■'}</i> ${item.error}${item.retryAt ? ` (${new Date(item.retryAt).toLocaleTimeString('ko', { hour: '2-digit', minute: '2-digit' })}쯤)` : ''}</p>
      <div class="row-buttons"><${Button} small run=${() => api(`${path}/retry`, {})}>${item.retryAt ? '지금 다시 하기' : '다시 하기'}</${Button}><${Button} small run=${() => api(`${path}/drop`, {})}>지우기</${Button}></div>`}
    ${item.status === 'ready' && proposal.kind === 'fix' && html`<table class="change">${changed(proposal).map(({ what, before, after }) => html`<tr><th>${what}</th><td>${before}</td><td aria-hidden="true">→</td><td><b>${after}</b></td></tr>`)}</table>
      <div class="choose"><${Button} kind="main" run=${() => api(inGame(game, 'feedback/approve'), { ids: [item.id] })}>이대로 고치기</${Button}>${knobs.length > 0 && html`<${Button} run=${() => tuning.start(item)}>게임하면서 직접 맞추기</${Button}>`}</div>
      <div class="links"><button type="button" class="link" onClick=${() => setMore(!more)}>다른 방법 말하기</button><button type="button" class="link" onClick=${() => api(`${path}/drop`, {})}>안 고치기</button></div>
      ${more && html`<${Say} kind="" rows=${1} focus placeholder="어떻게 고치면 좋을지" label="보내기" send=${(text) => api(`${path}/say`, { text }).then(() => setMore(false))} />`}
      <details><summary>왜 이렇게 고치나요?</summary><p>${proposal.understood} ${proposal.why}</p>${proposal.guess && html`<p>값은 AI가 짐작한 것이라 해 보고 다시 말해도 돼요.</p>`}<p class="quiet">원인: ${causeText(proposal.cause)}<br />${GRADES[proposal.task.grade]} 작업: ${proposal.task.gradeReason}</p>${proposal.others.length > 0 && html`<p>보다가 찾은 다른 문제</p><ul>${proposal.others.map((line) => html`<li>${line}</li>`)}</ul>`}</details>`}
    ${item.status === 'ready' && proposal.kind !== 'fix' && html`<p>${proposal.understood}</p>
      ${proposal.kind === 'question' ? html`<p class="mark ask"><i>?</i> ${proposal.question}</p><${Say} kind="" rows=${1} placeholder="답하기" label="보내기" send=${(text) => api(`${path}/say`, { text })} />`
        : html`<p>고칠 것보다는 새 기능에 가까워요.</p><div class="choose"><${Button} kind="main" run=${async () => { const { id } = await api(inGame(game, 'talk'), { text: [item.text, ...item.said].join('\n') }); await api(`${path}/drop`, {}); location.hash = `#/${encodeURIComponent(game)}/plan/${id}`; }}>기획하러 가기</${Button}></div>`}
      <div class="links"><button type="button" class="link" onClick=${() => api(`${path}/drop`, {})}>${proposal.kind === 'question' ? '그만두기' : '안 하기'}</button></div>`}
    ${item.status === 'approved' && task && html`<${Stages} stages=${task.stages} names=${false} /><p><${Mark} status=${task.status} text=${task.line} /></p>
      ${task.status === 'done' && task.shots.some(({ before }) => before) && html`<button type="button" class="pair small" onClick=${() => open(task.id)} aria-label="고치기 전과 뒤 크게 보기">${[['전', 'before'], ['후', 'after']].map(([name, key]) => html`<span><img src=${flow(game, task.shots.find(({ before }) => before)[key])} alt="" />${name}</span>`)}</button>`}
      <div class="row-buttons">${task.status === 'done' && html`<${Button} small run=${replay}>다시 해 보기</${Button}>`}<${Button} small run=${() => open(task.id)}>${{ ask: '답하기', plan: '계획 보기', stuck: '왜 막혔는지 보기', done: '바뀐 것과 되돌리기' }[task.status] ?? '자세히'}</${Button}></div>`}
  </li>`;
}

export function Play({ game, state, open, replays, replay, past, setPast, away, trip: going, visit, tapeOf, wanted, setWanted }) {
  const [url, setUrl] = useState(() => playing.get(game));
  const [started, setStarted] = useState(Date.now());
  useEffect(() => { setUrl(playing.get(game)); }, [game]);
  useEffect(() => { setStarted(Date.now()); }, [replays]);
  const [problem, setProblem] = useState('');
  const start = async () => { setProblem(''); try { const { url: found } = await api(inGame(game, 'play'), {}); playing.set(game, found); setUrl(found); setStarted(Date.now()); } catch (error) { setProblem(error.message); } };
  // 열면 바로 켠다. 켜려고 한 번 더 누르지 않게.
  useEffect(() => { if (!playing.get(game)) start(); }, [game]);
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  const groupOf = (item) => { const status = byId.get(item.task)?.status; return item.status === 'thinking' || item.retryAt ? 'working' : item.status !== 'approved' || ['ask', 'plan', 'stuck'].includes(status) ? 'mine' : ['done', 'reverted'].includes(status) ? 'ended' : 'working'; };
  const list = [...state.feedback].sort((a, b) => b.at - a.at);
  const ruled = (items) => items.toSorted((a, b) => (a.readyAt ?? a.at) - (b.readyAt ?? b.at)); // 새로 온 것은 아래에 붙여, 누르려던 단추가 밀리지 않게 한다.
  const { mine = [], working = [] } = Object.groupBy(list, groupOf);
  const ready = list.filter(({ status, proposal }) => status === 'ready' && proposal.kind === 'fix');
  const fresh = state.tasks.filter(({ doneAt, status, helper }) => url && !helper && status === 'done' && doneAt > started);
  const scene = fresh.length > 0 && list.find(({ task, tape }) => task === fresh.toSorted((a, b) => b.doneAt - a.doneAt)[0].id && tape);
  const undone = state.tasks.filter(({ revertedAt, helper }) => url && !helper && revertedAt > started);
  // 기획에서 나온 작업도 고친 것과 함께 보여 준다.
  const ended = state.tasks.filter(({ status, helper }) => status === 'done' && !helper).sort((a, b) => b.doneAt - a.doneAt);
  const removed = state.tasks.filter(({ status, helper }) => status === 'reverted' && !helper).sort((a, b) => b.revertedAt - a.revertedAt).slice(0, 5);
  const [all, setAll] = useState(false);
  const old = all ? ended : ended.slice(0, 8);
  const [tune, setTune] = useState();
  const [applied, setApplied] = useState();
  const [board, setBoard] = useState(); // 숫자 판. { values, first }
  const grip = useRef();
  const reopen = async (values) => { const tape = await grip.current?.(); await api(inGame(game, 'board/open'), { values }); replay(tape ? { tape, lead: 0, after: values, board: true } : undefined); };
  const boarding = { values: board?.values, start: async (values) => { setBoard({ values, first: values }); await reopen(values); }, change: (values) => setBoard((old) => ({ ...old, values })),
    close: async () => { const moved = board.values; setBoard(undefined); if (moved) { const same = !moved.some((value, index) => value !== board.first[index]); const tape = same && await grip.current?.(); await api(inGame(game, 'tune'), {}); replay(tape ? { tape, lead: 0, board: true } : undefined); } },
    done: () => setBoard(undefined), restart: async () => { await api(inGame(game, 'board/open'), { values: board.values }); replay(); } };
  const end = () => { setTune(undefined); setApplied(undefined); api(inGame(game, 'tune'), {}).then(replay); };
  const tuning = { id: tune?.id, values: tune?.values, applied, end, change: (values) => { kept.set(tune.id, values); setTune((old) => ({ ...old, values })); },
    // 만들어질 때까지는 맞춘 값으로 계속 논다. 다음에 새로 켜면 게임에 들어간 값이 나온다.
    done: () => { setTune(undefined); setApplied(undefined); },
    start: async (item) => { await api(inGame(game, `feedback/${item.id}/tune`), {}); setApplied(undefined);
      const values = item.proposal.knobs.map(({ next, min, max }, index) => { const old = kept.get(item.id)?.[index]; return old >= min && old <= max ? old : next; });
      setTune({ id: item.id, values });
      if (item.tape) await toScene({ id: item.id, tape: await tapeOf(item), tuning: true }, values); else replay();
    } };
  /** 맞추는 중이면 그 장면까지는 옛 값으로 가고, 거기서부터 막대의 값으로 */
  const toScene = async (one, values) => { await api(inGame(game, 'tune'), { values, back: true }); replay({ ...one, after: values }); };
  const back = (plain) => api(inGame(game, `feedback/${going.id}/back`), { plain });
  const trip = going && { ...going, title: going.board ? '하던 자리로 돌아가는 중' : undefined, ...(past?.on ? { after: undefined } : {}),
    again: async () => { if (past?.on) replay(going); else if (going.tuning && tune) await toScene(going, tune.values); else replay({ ...going, after: undefined, ...await back(false) }); },
    stale: async () => { if (going.tuning && tune) await api(inGame(game, 'tune'), { values: tune.values }); else await back(true); replay({ ...going, after: undefined }); } };
  // 다른 게임으로 가면 맞추던 값은 버린다.
  useEffect(() => () => { api(inGame(game, 'tune'), {}).catch(() => {}); }, [game]);
  useEffect(() => { if (wanted && !away) { setWanted(undefined); tuning.start(wanted); } }, [wanted, away]);
  const loaded = () => { if (tune) setTimeout(() => fetch(`/api/${inGame(game, 'tune')}`).then((answer) => answer.json()).then(({ applied: found }) => setApplied(found ?? [])), 400); };
  const leave = () => { setPast(undefined); if (going) replay(); api(inGame(game, 'past/stop'), {}).catch(() => {}); };
  const flip = past && html`<span class="flip" role="group" aria-label="비교할 게임">${[[true, '고치기 전'], [false, '지금']].map(([on, name]) => html`<button type="button" class=${past.on === on ? 'on' : ''} aria-pressed=${past.on === on} onClick=${async () => { if (on === past.on) return; if (going && !on) replay({ ...going, after: undefined, ...await back(false) }); setPast({ ...past, on }); }}>${name}</button>`)}</span><span class="flip-name">${past.title}</span><${Button} small run=${leave}>비교 끝내기</${Button}>`;
  const slips = (items) => html`<ul class="fixes">${items.map((item) => html`<${Slip} key=${item.id} game=${game} item=${item} task=${byId.get(item.task)} open=${open} replay=${replay} tuning=${tuning} />`)}</ul>`;
  return html`<div class="play"><section class="desk">
      ${url ? html`<${Stage} url=${past?.on ? past.url : url} look=${Boolean(past?.on)} away=${away} tapes trip=${trip} flipping=${Boolean(past) || fresh.length + undone.length > 0} version=${replays} grip=${grip} values=${board?.values ?? tune?.values} loaded=${loaded} hint="예: 대시하고 멈칫하는 느낌이 너무 길어" sendLabel="보내기" send=${(body) => api(inGame(game, 'feedback'), body)} cover=${past?.on ? undefined : (image) => keepCover(game, image)}
          note=${flip || (undone.length > 0 ? html`<span class="fresh"><span class="mark done"><i>↩</i> ${undone[0].title}: 되돌렸어요</span><${Button} small run=${replay}>새로 켜서 해 보기</${Button}></span>` : fresh.length > 0 ? html`<span class="fresh"><span class="mark done"><i>✓</i> ${fresh.length === 1 ? fresh[0].title : `${fresh.length}가지가 게임에 들어갔어요`}</span>${scene && html`<${Button} small run=${() => visit(scene)}>말했던 장면에서 해 보기</${Button}>`}<${Button} small run=${replay}>${scene ? '처음부터' : '새로 켜서 해 보기'}</${Button}></span>` : html`<${Button} run=${replay}>처음부터 다시</${Button}>${!board && !tune && html`<${Button} run=${() => setBoard({})}>숫자 판</${Button}>`}`)} />`
        : html`<div class="stage"><div class="frame off"><div class="peg" aria-hidden="true"><i></i><i></i><i></i></div><div class="start"><h1>${state.name}</h1>${problem ? html`<p class="mark stuck long" role="alert"><i>■</i> ${problem}</p><${Button} kind="main" run=${start}>다시 켜기</${Button}>` : html`<p class="mark run"><i>▶</i> 게임을 켜는 중</p>`}</div></div></div>`}
    </section>
    <aside class="paper">${board ? html`<${Board} game=${game} ...${boarding} />` : html`<${Setup} game=${game} setup=${state.setup} />
      ${mine.length > 0 && html`<header><h2>답할 것 ${mine.length}</h2>${ready.length > 1 && html`<${Button} kind="main" small run=${() => api(inGame(game, 'feedback/approve'), { ids: ready.map(({ id }) => id) })}>${ready.length}개 모두 고치기</${Button}>`}</header>${slips(ruled(mine))}`}
      ${working.length > 0 && html`<header><h2>고치는 중 ${working.length}</h2></header>${slips(working)}`}
      ${mine.length + working.length === 0 && html`<div class="empty tip-slip"><p class="slip">${past ? html`‘고치기 전’과 ‘지금’을 번갈아 눌러 달라진 것을 느껴 보세요.` : html`이상하거나 아쉬우면 <b>F2</b>를 누르고 한마디 적으세요.<br />원인과 고칠 방법이 여기에 나와요.`}</p></div>`}
      ${ended.length > 0 && html`<header><h2>게임에 들어간 것 ${ended.length}</h2></header><ul class="ended">${old.map((task) => { return html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><${Mark} status=${task.status} text=${task.title} /><small>${ago(task.revertedAt ?? task.doneAt)}</small></button></li>`; })}</ul>`}
      ${ended.length > old.length && html`<div class="row-buttons pad"><${Button} small run=${() => setAll(true)}>${ended.length - old.length}개 더 보기</${Button}></div>`}
      ${removed.length > 0 && html`<header><h2>되돌린 것</h2></header><ul class="ended">${removed.map((task) => html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><${Mark} status="reverted" text=${task.title} /><small>${ago(task.revertedAt)}</small></button></li>`)}</ul>`}`}
    </aside></div>`;
}
const playing = new Map();
const kept = new Map(); // 맞추다 만 값. 다시 열면 이어서 맞춘다.
