// 루프가 무엇을 하는지, 내가 할 일이 있는지 보는 화면
import { useState } from './vendor/preact.js';
import { ago, api, Button, clock, GRADES, html, inGame, link, Mark, Stages } from './core.js';
import { Needs } from './task.js';

function headline(loop, tasks) {
  const running = tasks.filter(({ status }) => status === 'running').length;
  const needs = tasks.filter(({ status }) => ['ask', 'plan', 'stuck'].includes(status)).length;
  const left = tasks.filter(({ status }) => status === 'queued').length;
  if (loop.limit) return ['wait', '·', '사용 한도가 풀리길 기다리고 있어요', loop.limit.known ? `${clock(loop.limit.until)}에 풀리면 알아서 이어서 해요` : `풀렸는지 ${clock(loop.limit.until)}에 다시 확인해요`];
  if (loop.stopping) return ['run', '▶', '하던 단계까지만 하고 멈춰요', ''];
  if (loop.starting) return ['run', '▶', '루프를 켜는 중이에요', ''];
  if (running > 0) return ['run', '▶', `${running}개를 만들고 있어요`, [left && `${left}개가 차례를 기다려요`, '창을 닫아도 계속해요'].filter(Boolean).join('. ')];
  if (loop.stopped) return ['stuck', '■', '루프가 멈췄어요', loop.stopped];
  if (needs > 0) return ['ask', '?', `답을 기다리는 것이 ${needs}개 있어요`, ''];
  if (loop.running) return ['run', '▶', '다음 작업을 고르는 중이에요', ''];
  if (left > 0) return ['wait', '·', `할 일이 ${left}개 있어요`, '루프를 켜면 시작해요'];
  return tasks.length > 0 ? ['done', '✓', '다 끝났어요', '플레이해 보고 이상한 곳을 찍어 주세요'] : ['wait', '·', '아직 할 일이 없어요', ''];
}

const Row = ({ task, names, open, children }) => html`<li class=${`task ${task.status}`} key=${task.id}><button type="button" class="line" onClick=${() => open(task.id)}><span class="what"><b>${task.title}</b><small>${names[task.feature]?.name ?? task.feature} · ${GRADES[task.grade]}</small></span>
  <${Stages} stages=${task.stages} names=${task.status === 'running'} /><${Mark} status=${task.status} text=${task.doneAt && task.status === 'done' ? ago(task.doneAt) : task.line} /></button>${task.activity && html`<p class="now">${task.activity}</p>`}${children}</li>`;

export function Loop({ game, state, open }) {
  const { tasks, loop, names } = state;
  const [all, setAll] = useState(false);
  const [tone, sign, title, line] = headline(loop, tasks);
  const pick = (...kinds) => tasks.filter(({ status }) => kinds.includes(status));
  const needs = pick('ask', 'plan', 'stuck');
  const running = pick('running');
  const queued = pick('queued');
  const done = pick('done', 'reverted').sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const waits = all ? queued : queued.slice(0, 8);
  const [allDone, setAllDone] = useState(false);
  return html`<div class="page"><header class="top"><div><h1 class=${`mark ${tone}`}><i aria-hidden="true">${sign}</i> ${title}</h1>${line && html`<p>${line}</p>`}${state.problem && html`<p class="problem long">작업 문서에 틀린 곳이 있어요. ${state.problem}</p>`}</div>
      <div class="row-buttons">${loop.limit && html`<${Button} run=${() => api(inGame(game, 'loop/now'), {})}>지금 해 보기</${Button}>`}
        ${loop.running ? html`<${Button} disabled=${loop.stopping} run=${() => api(inGame(game, 'loop/stop'), {})}>멈추기</${Button}>` : (queued.length > 0 || running.length > 0) && html`<${Button} kind="main" disabled=${loop.starting} run=${() => api(inGame(game, 'loop/start'), {})}>루프 켜기</${Button}>`}</div></header>
    ${tasks.length === 0 && html`<div class="empty wide"><p>플레이하다가 찍은 것과 기획에서 승인한 것이 여기서 만들어져요.</p><p class="row-buttons"><a class="btn main" href=${link(game, 'play')}>플레이하러 가기</a><a class="btn" href=${link(game, 'plan')}>새 기능 기획하기</a></p></div>`}
    ${needs.length > 0 && html`<section class="paper"><h2>내가 정할 것</h2><ul class="tasks">${needs.map((task) => html`<${Row} task=${task} names=${names} open=${open}><div class="needs"><${Needs} game=${game} task=${task} /></div></${Row}>`)}</ul></section>`}
    ${running.length > 0 && html`<section class="paper"><h2>만드는 중</h2><ul class="tasks">${running.map((task) => html`<${Row} task=${task} names=${names} open=${open} />`)}</ul></section>`}
    ${queued.length > 0 && html`<section class="paper"><h2>다음 차례 ${queued.length}개</h2><ul class="tasks">${waits.map((task) => html`<${Row} task=${task} names=${names} open=${open} />`)}</ul>${queued.length > waits.length && html`<div class="row-buttons pad"><${Button} small run=${() => setAll(true)}>${queued.length - waits.length}개 더 보기</${Button}></div>`}</section>`}
    ${done.length > 0 && html`<section class="paper"><h2>끝난 것 ${done.length}개</h2><ul class="tasks">${(allDone ? done : done.slice(0, 8)).map((task) => html`<${Row} task=${task} names=${names} open=${open} />`)}</ul>${!allDone && done.length > 8 && html`<div class="row-buttons pad"><${Button} small run=${() => setAllDone(true)}>${done.length - 8}개 더 보기</${Button}></div>`}</section>`}
  </div>`;
}
