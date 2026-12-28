// 작업. 왼쪽은 작업이 기다림, 슬롯, 합치기, 메인으로 흘러가는 모습. 오른쪽은 확인 필요. 확인할 것이 쌓여도 슬롯은 그 자리에 있다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, api, Branch, Button, clock, Head, html, Icon, inGame, Left, link, Mark, span, Stages, Track, useData, Wait } from './core.js';
import { Edges, useSlide } from './draw.js';
import { Needs } from './task.js';

const Since = ({ at }) => { const [, tick] = useState(0); useEffect(() => { const beat = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(beat); }, []); return html`<span class="time">${span(Date.now() - at)}</span>`; };
const Name = ({ game, task }) => html`<a class="name" href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b></a>`;

/** 슬롯 하나: 어떤 에이전트가 어떤 기능을 어느 브랜치에서 어느 단계까지 */
const Slot = ({ game, number, job, off }) => (job ? html`<li class="slot" data-node=${job.id}><header><span class="nth">슬롯 ${number}</span><b class="agent">${job.agent.role}</b><span class="grow"></span><${Since} at=${job.from} /></header>
    <${Name} game=${game} task=${job} />
    <p class="slot-facts"><a href=${link(game, 'features', job.feature)}>${job.featureName}</a><${Branch} name=${job.branch} /><${Track} grade=${job.grade} />${job.agent.model && html`<code>${job.agent.model}${job.agent.effort ? ` ${job.agent.effort}` : ''}</code>`}${job.attempts > 1 && html`<span class="mark wait">${job.attempts}번째 시도</span>`}</p>
    <${Stages} stages=${job.stages} /><p class="activity"><span class="mark run"><${Icon} of="▶" /></span> <span>${job.activity ?? job.line}</span>${job.until && html`<${Left} until=${job.until} />`}</p></li>`
  : html`<li class="slot idle"><span class="nth">슬롯 ${number}</span><span class="quiet">${off ? '루프 시작 후 배정' : '비어 있음'}</span></li>`);

function LoopLog({ lines }) {
  const box = useRef();
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines.length, lines.at(-1)?.text]);
  return html`<ol class="log" ref=${box}>${lines.map(({ at, text, kind }, index) => html`${at && new Date(at).toDateString() !== new Date(lines[index - 1]?.at ?? Date.now()).toDateString() && html`<li class="day">${new Date(at).getMonth() + 1}월 ${new Date(at).getDate()}일</li>`}<li key=${index} class=${kind}>${at && html`<time>${clock(at)}</time>`}${text}</li>`)}</ol>`;
}

function LoopState({ loop, none }) {
  if (loop.limit) return html`<span class="mark ask"><${Icon} of="·" /> 사용 한도. ${loop.limit.known ? `${clock(loop.limit.until)}에 재개` : '해제되면 재개'}</span>`;
  return loop.stopping ? html`<span class="mark wait"><${Icon} of="·" /> 현재 단계 완료 후 중지</span>` : loop.running ? html`<span class="mark run"><${Icon} of="▶" /> 루프 실행 중</span>` : loop.starting ? html`<span class="mark run"><${Icon} of="▶" /> 시작 중</span>` : html`<span class="mark wait">루프 꺼짐${none ? ', 대기 작업 없음' : ''}</span>`;
}

/** 기다림에서 슬롯, 합치기를 거쳐 메인으로. 작업 하나는 언제나 한 칸에만 있다. 선은 먼저 끝나야 하는 작업에서 나온다. */
function Flow({ game, state, work, still }) {
  const { loop, slots, queue, merge } = work;
  const box = useSlide();
  const [over, setOver] = useState();
  const [all, setAll] = useState(false);
  const few = matchMedia('(max-width: 1180px)').matches ? Math.max(0, 3 - state.tasks.filter(({ status }) => MINE.includes(status)).length) : 4; // 좁은 창에서는 도는 슬롯이 먼저 보이게 덜 보인다.
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  const mine = state.tasks.filter(({ status }) => MINE.includes(status));
  const done = state.tasks.filter(({ status, doneAt, helper }) => status === 'done' && doneAt && !helper).sort((a, b) => b.doneAt - a.doneAt);
  const shown = new Set([...mine, ...queue, ...slots.filter(Boolean), ...merge, ...done.slice(0, LIVE)].map(({ id }) => id));
  const links = [...shown].filter((id) => byId.get(id)?.status !== 'done').flatMap((id) => (byId.get(id)?.depends ?? []).filter((from) => shown.has(from)).map((from) => [from, id]));
  const card = (task, tail, under) => html`<li key=${task.id} data-node=${task.id}><a class="ticket" href=${link(game, 'work', task.id)}><span class="node-head"><span class="id">${task.id}</span>${tail}</span><b>${task.title}</b>${under && html`<small>${under}</small>`}</a></li>`;
  const head = (name, count, last) => html`<h2>${name} <small>${count}</small>${!last && html`<span class="grow"></span><${Icon} of="→" />`}</h2>`;
  // 도는 것도 기다리는 것도 없으면 빈 칸 셋 대신 한 줄만 둔다.
  if (still) return html`<section class="still-flow"><h2>${[['대기', 0], ['슬롯', `0/${slots.length}`], ['병합', 0], ['main', done.length]].map(([name, count], index) => html`${index > 0 && html`<${Icon} of="→" />`}<span>${name} <small>${count}</small></span>`)}</h2>
    <h3>병합된 작업</h3><ol>${done.slice(0, RECENT).map((task) => card(task, html`<small>${ago(task.doneAt)}</small>`))}</ol>${done.length > RECENT && html`<a class="more" href=${link(game, 'git')}>${done.length - RECENT}개 더 <${Icon} of="›" /></a>`}</section>`;
  return html`<div class="flow" ref=${box} onMouseOver=${(event) => setOver(event.target.closest('[data-node]')?.dataset.node)} onMouseLeave=${() => setOver()}><${Edges} links=${links} lit=${over} />
    <section class="f-wait">${head('대기', mine.length + queue.length)}${mine.length + queue.length === 0 ? html`<p class="quiet">없음</p>` : html`<ol>${mine.map((task) => card(task, html`<${Mark} status=${task.status} />`, html`<${Track} grade=${task.grade} />`))}${queue.slice(0, all ? undefined : few).map((task) => card(task, html`<${Track} grade=${task.grade} />`, task.reason))}</ol>${queue.length > few && html`<button type="button" class="fold-more" aria-expanded=${all} onClick=${() => setAll(!all)}><${Icon} of="›" />${all ? '접기' : `${queue.length - few}개 더`}</button>`}`}</section>
    <section class="f-slots">${head('슬롯', `${slots.filter(Boolean).length}/${slots.length}`)}<ol>${slots.map((job, index) => html`<${Slot} key=${job?.id ?? `slot-${index}`} game=${game} number=${index + 1} job=${job} off=${index === 0 && queue.length > 0 && !loop.running && !loop.starting} />`)}</ol></section>
    <section class="f-merge">${head('병합', merge.length)}${merge.length === 0 ? html`<p class="quiet">없음</p>` : html`<ol>${merge.map((task) => card(task, task.now ? html`<span class="mark run"><${Icon} of="▶" /> 병합 중</span>` : '', !task.now && task.reason))}</ol>`}</section>
    <section class="f-main">${head('main', done.length, true)}${done.length === 0 ? html`<p class="quiet">병합된 작업 없음</p>` : html`<ol>${done.slice(0, LIVE).map((task) => card(task, html`<small>${ago(task.doneAt)}</small>`))}</ol>${done.length > LIVE && html`<a class="more" href=${link(game, 'git')}>${done.length - LIVE}개 더 <${Icon} of="›" /></a>`}`}</section></div>`;
}

const MINE = ['ask', 'plan', 'stuck'];
const RECENT = 5, LIVE = 3; // 작업이 도는 동안에는 끝난 것을 덜 보이고 로그를 위로 올린다.
export function Work({ game, state }) {
  const { data: work, error } = useData(inGame(game, 'work'));
  const mine = state.tasks.filter(({ status }) => MINE.includes(status));
  const plans = state.plans.filter(({ status, retryAt }) => ['asking', 'ready', 'failed'].includes(status) && !retryAt);
  if (!work) return html`<${Wait} error=${error} />`;
  const { loop, log } = work;
  // 다른 화면에서 답할 것도 여기서 다 보인다. 메뉴의 숫자를 더한 것과 같다.
  const away = [...plans.map((one) => ({ to: link(game, 'plan', one.id), title: one.title, what: { asking: '기획 질문', ready: '기획 승인', failed: '기획 중단' }[one.status] })),
    ...state.meets.filter(({ status }) => status === 'asking' || status === 'failed').map((one) => ({ to: link(game, 'meet', one.id), title: one.title, what: one.status === 'asking' ? '회의 질문' : '회의 중단' })),
    ...(state.toTry ?? []).map((one) => ({ to: link(game, 'play'), title: one.name, what: '플레이 확인' })),
    ...state.feedback.filter(({ status, retryAt, from }) => from !== 'meet' && ['ready', 'failed'].includes(status) && !retryAt).map((one) => ({ to: link(game, 'play'), title: one.text, what: one.status === 'ready' ? '수정 승인' : '수정 중단' }))];
  const turns = mine.length + away.length;
  const nothing = state.tasks.length === 0;
  const still = !nothing && work.queue.length + mine.length + work.merge.length + work.slots.filter(Boolean).length === 0; // 도는 것도 기다리는 것도 없다.
  return html`<div class="screen"><${Head} title="작업" note=${html`<${LoopState} loop=${loop} none=${work.queue.length + mine.length === 0} />`}>${loop.limit && html`<${Button} small run=${() => api(inGame(game, 'resume'), {})}>지금 재개</${Button}>`}
      ${loop.running || loop.starting ? html`<${Button} small disabled=${loop.stopping} run=${() => api(inGame(game, 'stop'), {})}>루프 중지</${Button}>` : html`<${Button} small kind=${mine.length > 0 || work.queue.length === 0 ? '' : 'main'} disabled=${nothing || work.queue.length + mine.length === 0} title=${work.queue.length + mine.length === 0 ? '대기 작업 없음' : undefined} run=${() => api(inGame(game, 'start'), {})}>루프 시작</${Button}>`}</${Head}>
    ${nothing && turns === 0 ? html`<div class="empty"><h2>작업 없음</h2><p>승인한 기획의 작업이 대기, 슬롯, 병합을 거쳐 main으로 이동</p><a class="btn main" href=${link(game, 'meet')}>회의 보기</a></div>` : html`<div class=${`columns work ${still ? 'still' : ''}`}><div class="scroll">
      ${loop.stopped && html`<p class="notice mark stuck long"><${Icon} of="■" /> ${loop.stopped}</p>`}
      <${Flow} game=${game} state=${state} work=${work} still=${still} />
      ${log.length > 0 && html`<section><h2>로그</h2><${LoopLog} lines=${log} /></section>`}</div>
      <aside class="pane mine" aria-label="확인 필요"><h2>확인 필요 ${turns > 0 && html`<b class="badge">${turns}</b>`}${away.length > 0 && html`<small>${[...new Set(away.map(({ what }) => what.split(' ')[0]))].join(', ')} 포함</small>`}</h2>
        ${turns === 0 && html`<p class="quiet">없음</p>`}
        ${mine.map((task, index) => html`<details class="my-turn" key=${task.id} open=${index === 0}><summary><b>${task.title}</b><span><${Mark} status=${task.status} /><span class="id">${task.id}</span></span></summary><${Needs} game=${game} task=${task} /></details>`)}
        ${mine.length > 0 && !loop.running && !loop.starting && html`<p class="quiet">루프 꺼짐. 답변 후 루프를 시작하면 재개</p>`}
        ${away.length > 0 && html`<ul class="turns">${away.map((one) => html`<li key=${`${one.what} ${one.title}`}><a class="turn-row" href=${one.to}><b>${one.title}</b><span class="mark ask"><${Icon} of=${one.what.endsWith('승인') ? 'plan' : one.what.startsWith('플레이') ? 'play' : '?'} /> ${one.what}</span><${Icon} of="›" /></a></li>`)}</ul>`}</aside></div>`}</div>`;
}
