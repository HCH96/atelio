// 작업. 맨 위는 내 차례, 그 아래 슬롯마다 도는 에이전트, 다음 차례와 합치기 줄, 로그
import { useEffect, useRef, useState } from './vendor/preact.js';
import { api, Branch, Button, clock, Head, html, Icon, inGame, Left, link, Mark, span, Stages, Track, useData, Wait } from './core.js';
import { Needs } from './task.js';

const Since = ({ at }) => { const [, tick] = useState(0); useEffect(() => { const beat = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(beat); }, []); return html`<span class="time">${span(Date.now() - at)}</span>`; };
const Name = ({ game, task }) => html`<a class="name" href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b></a>`;

/** 슬롯 하나: 어떤 에이전트가 어떤 기능을 어느 브랜치에서 어느 단계까지 */
const Slot = ({ game, number, job }) => (job ? html`<li class="slot"><header><span class="nth">슬롯 ${number}</span><b class="agent">${job.agent.role}</b>${job.agent.model && html`<code>${job.agent.model}${job.agent.effort ? ` ${job.agent.effort}` : ''}</code>`}<span class="grow"></span><${Since} at=${job.from} />${job.until && html`<${Left} until=${job.until} from=${job.from} />`}</header>
    <${Name} game=${game} task=${job} />
    <p class="slot-facts"><a href=${link(game, 'features', job.feature)}>${job.featureName}</a><${Branch} name=${job.branch} /><${Track} grade=${job.grade} />${job.attempts > 1 && html`<span class="mark stuck">${job.attempts}번째 시도</span>`}</p>
    <${Stages} stages=${job.stages} /><p class="activity"><span class="mark run"><${Icon} of="▶" /></span> ${job.activity ?? job.line}</p></li>`
  : html`<li class="slot idle"><header><span class="nth">슬롯 ${number}</span></header><p class="quiet">비어 있음</p></li>`);

function LoopLog({ lines }) {
  const box = useRef();
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines.length, lines.at(-1)?.text]);
  return html`<ol class="log" ref=${box}>${lines.map(({ at, text, kind }, index) => html`<li key=${index} class=${kind}>${at && html`<time>${clock(at)}</time>`}${text}</li>`)}</ol>`;
}

function LoopState({ loop }) {
  if (loop.limit) return html`<span class="mark ask"><${Icon} of="·" /> 사용 한도. ${loop.limit.known ? `${clock(loop.limit.until)}에 이어서 돌아요` : '풀리면 이어서 돌아요'}</span>`;
  return loop.stopping ? html`<span class="mark wait"><${Icon} of="·" /> 하던 단계만 끝내고 멈춰요</span>` : loop.running ? html`<span class="mark run"><${Icon} of="▶" /> 루프 도는 중</span>` : loop.starting ? html`<span class="mark run"><${Icon} of="▶" /> 켜는 중</span>` : html`<span class="mark wait">루프 꺼짐</span>`;
}

export function Work({ game, state }) {
  const { data: work, error } = useData(inGame(game, 'work'));
  const mine = state.tasks.filter(({ status }) => ['ask', 'plan', 'stuck'].includes(status));
  const plans = state.plans.filter(({ status, retryAt }) => ['asking', 'ready', 'failed'].includes(status) && !retryAt);
  if (!work) return html`<${Wait} error=${error} />`;
  const { loop, slots, queue, merge, log } = work;
  return html`<div class="screen"><${Head} title="작업" note=${html`<${LoopState} loop=${loop} />`}>${loop.limit && html`<${Button} small run=${() => api(inGame(game, 'resume'), {})}>지금 다시</${Button}>`}
      ${loop.running || loop.starting ? html`<${Button} small disabled=${loop.stopping} run=${() => api(inGame(game, 'stop'), {})}>루프 멈춤</${Button}>` : html`<${Button} small kind="main" run=${() => api(inGame(game, 'start'), {})}>루프 시작</${Button}>`}</${Head}>
    <div class="scroll work">
      ${loop.stopped && html`<p class="notice mark stuck long"><${Icon} of="■" /> ${loop.stopped}</p>`}
      ${mine.length + plans.length > 0 && html`<section class="mine"><h2>내 차례 <small>${mine.length + plans.length}</small></h2>
        ${mine.map((task, index) => html`<details class="my-turn" key=${task.id} open=${index === 0}><summary><${Mark} status=${task.status} /><${Name} game=${game} task=${task} /></summary><${Needs} game=${game} task=${task} /></details>`)}
        ${plans.length > 0 && html`<ul class="rows">${plans.map((plan) => html`<li key=${plan.id}><a href=${link(game, 'plan', plan.id)}><span class="mark ask"><${Icon} of="?" /> ${{ asking: '기획 질문', ready: '기획 승인', failed: '기획 멈춤' }[plan.status]}</span><b>${plan.title}</b><${Icon} of="›" /></a></li>`)}</ul>`}</section>`}
      <section><h2>슬롯 <small>${slots.filter(Boolean).length}/${slots.length}</small></h2><ul class="slots">${slots.map((job, index) => html`<${Slot} key=${index} game=${game} number=${index + 1} job=${job} />`)}</ul></section>
      <div class="two"><section><h2>다음 차례 <small>${queue.length}</small></h2>${queue.length === 0 ? html`<p class="quiet">기다리는 작업이 없어요.</p>` : html`<ol class="rows">${queue.map((task) => html`<li key=${task.id}><a href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b><${Track} grade=${task.grade} /><small>${task.reason}</small></a></li>`)}</ol>`}</section>
        <section><h2>합치기 줄 <small>${merge.length}</small></h2>${merge.length === 0 ? html`<p class="quiet">합칠 것이 없어요. 한 번에 하나씩 메인에 합쳐요.</p>` : html`<ol class="rows">${merge.map((task) => html`<li key=${task.id}><a href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b>${task.now ? html`<span class="mark run"><${Icon} of="▶" /> 합치는 중</span>` : html`<small>${task.reason}</small>`}</a></li>`)}</ol>`}</section></div>
      <section><h2>로그</h2>${log.length === 0 ? html`<p class="quiet">루프를 켜면 여기에 쌓여요.</p>` : html`<${LoopLog} lines=${log} />`}</section></div></div>`;
}
