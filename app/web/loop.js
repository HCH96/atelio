// 지금 무엇이 만들어지고 있는지, 다음은 무엇인지, 무엇이 게임에 들어갔는지 보는 화면
import { useState } from './vendor/preact.js';
import { ago, api, Button, clock, flow, GRADES, html, Icon, inGame, inOrder, Left, link, Mark, Stages } from './core.js';
import { useDiff, Zoomed } from './diff.js';
import { Needs } from './task.js';

function headline(loop, tasks, talks, feedback) {
  const count = (...kinds) => tasks.filter(({ status }) => kinds.includes(status)).length;
  const running = count('running');
  const needs = count('ask', 'plan', 'stuck');
  const left = count('queued');
  if (loop.limit) return ['wait', '·', '사용 한도가 풀리길 기다리고 있어요', loop.limit.known ? `${clock(loop.limit.until)}에 풀리면 알아서 이어서 해요` : `풀렸는지 ${clock(loop.limit.until)}에 다시 확인해요`];
  if (loop.stopping) return ['run', '▶', '하던 단계까지만 하고 멈춰요', ''];
  if (loop.starting) return ['run', '▶', '작업을 시작하는 중이에요', ''];
  if (running > 0) return ['run', '▶', `${running}개를 만들고 있어요`, '창을 닫아도 계속해요'];
  if (loop.stopped) return ['stuck', '■', '만들다가 멈췄어요', loop.stopped];
  if (needs > 0) return ['ask', '?', `답을 기다리는 것이 ${needs}개 있어요`, ''];
  if (loop.running) return ['run', '▶', '다음 작업을 고르는 중이에요', ''];
  if (left > 0) return ['wait', '·', `할 일이 ${left}개 있어요`, '이어서 만들기를 누르면 시작해요'];
  const finding = feedback.filter(({ status }) => status === 'thinking').length;
  if (finding > 0) return ['run', '▶', '고칠 방법을 찾고 있어요', '찾으면 답할 것으로 알려 줘요'];
  const planning = talks.find(({ status }) => status === 'thinking');
  if (planning) return ['run', '▶', '기획하고 있어요', planning.title];
  return tasks.length > 0 ? ['done', '✓', '다 만들었어요', '플레이해 보고 이상한 곳을 찍어 주세요'] : ['wait', '·', '아직 만들 것이 없어요', ''];
}

const Now = ({ game, task, said, name, open, proto, next }) => html`<article class="now-card"><button type="button" class="picture" onClick=${() => open(task.id)} aria-label=${`${task.title} 자세히`}><img src=${said?.image ? flow(game, said.image) : proto ?? flow(game, '.workflow/cover.png')} alt="" onError=${(event) => { event.target.hidden = true; }} /></button>
  <div><p class="quiet">${next ? `다음에 만들 것${name && ` · ${name}`}` : name}</p><h2><button type="button" onClick=${() => open(task.id)}>${task.title}</button></h2>${said && html`<p class="mine">${said.text}</p>`}
    <${Stages} stages=${task.stages} /><p>${!next && html`<${Mark} status=${task.status} text=${task.line} />`}${task.until && html`<${Left} until=${task.until} from=${task.from} />`}</p><p class="quiet doing">${task.activity ? `지금: ${task.activity}` : ''}</p></div></article>`;

/** 게임에 들어간 것. 달라진 곳을 크게 보여 주고, 올려 두면 고치기 전이 보인다. 화면으로 안 보이는 수정은 바뀐 값을 보여 준다. */
function Made({ game, task, said, name, open }) {
  const [old, setOld] = useState(false);
  const pair = task.shots.find(({ before }) => before);
  const found = useDiff(pair && flow(game, pair.before), pair && flow(game, pair.after));
  const change = said?.proposal?.changes?.[0];
  const short = change && change.before.length < 40 && change.after.length < 40;
  const picture = pair && !found?.same ? (old ? pair.before : pair.after) : !change ? task.shots[0]?.after : undefined;
  const swap = picture && pair ? { onMouseEnter: () => setOld(true), onMouseLeave: () => setOld(false), onFocus: (event) => { if (event.target.matches(':focus-visible')) setOld(true); }, onBlur: () => setOld(false) } : {};
  return html`<li class="made"><button type="button" onClick=${() => open(task.id)} ...${swap}><span class=${`picture ${picture ? '' : 'words'}`}>${picture ? html`<${Zoomed} src=${flow(game, picture)} box=${found?.box} alt="" />${pair && old && html`<em>고치기 전</em>`}` : change ? html`<span><small>${change.what}</small>${short && html`<s>${change.before}</s>`}<strong>${change.after}</strong></span>` : ''}</span>
    <b>${task.title}</b><small>${name} · ${task.status === 'reverted' ? '되돌림' : ago(task.doneAt)}</small></button></li>`;
}

export function Loop({ game, state, open, replay, home }) {
  const { loop, names } = state;
  // 다른 작업을 빼거나 다시 넣은 작업은 그 작업의 상태로만 보인다.
  const tasks = state.tasks.filter(({ helper }) => !helper);
  const [all, setAll] = useState(false);
  const [allDone, setAllDone] = useState(false);
  const [tone, sign, title, line] = headline(loop, tasks, state.talks, state.feedback);
  const pick = (...kinds) => tasks.filter(({ status }) => kinds.includes(status));
  const needs = pick('ask', 'plan', 'stuck');
  const running = pick('running');
  const queued = inOrder(pick('queued'));
  const done = pick('done').sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const said = new Map(state.feedback.filter(({ task }) => task).map((item) => [item.task, item]));
  // 해 본 것에서 나온 작업은 그 그림을 보여 준다.
  const proto = (id) => { const talk = state.talks.find(({ tasks: made }) => made?.includes(id)); const item = home.protos.find((one) => one.cover && one.talk?.id === talk?.id && talk); return item && `/proto-file/${item.id}/.workflow/screens/cover.png?${item.cover}`; };
  const more = (task) => ({ game, task, open, proto: proto(task.id), said: said.get(task.id), name: names[task.feature]?.name ?? '' });
  const waits = all ? queued : queued.slice(0, 10);
  // 보여 줄 그림도 값도 없는 것은 아래에 한 줄로 모은다.
  const plain = done.filter((task) => task.shots.length === 0 && !said.get(task.id)?.proposal?.changes?.length);
  const seen = done.filter((task) => !plain.includes(task));
  const madeAll = allDone ? seen : seen.slice(0, 9);
  const undone = pick('reverted').sort((a, b) => b.revertedAt - a.revertedAt);
  const plainAll = allDone ? plain : plain.slice(0, 6);
  const idle = !loop.running && queued.length + running.length + needs.length === 0;
  if (tasks.length === 0 && state.problem) return html`<div class="blank"><h1 class="mark stuck"><${Icon} of="■" /> 작업 문서를 읽지 못했어요</h1><p>틀린 곳을 고쳐 커밋하면 바로 다시 읽어요. 하나라도 틀리면 루프가 시작하지 않아요.</p><p class="long">${state.problem.split('\n').slice(0, 8).join('\n')}${state.problem.split('\n').length > 8 ? `\n… 그 밖에 ${state.problem.split('\n').length - 8}곳` : ''}</p></div>`;
  if (tasks.length === 0 && tone === 'run') return html`<div class="blank"><h1 class="mark run"><${Icon} of="▶" /> ${title}</h1><p>${line}</p><p class="row-buttons"><a class="btn main" href=${link(game, 'play')}>기다리는 동안 플레이하기</a></p></div>`;
  if (tasks.length === 0) return html`<div class="blank"><h1>아직 만들 것이 없어요</h1><p>플레이하다가 찍은 것과, 아이디어에서 승인한 것이 여기서 만들어져요.</p><p class="row-buttons"><a class="btn main" href=${link(game, 'play')}>플레이하러 가기</a><a class="btn" href=${link(game, 'ideas')}>아이디어 적기</a></p></div>`;
  return html`<div class="making"><header class="top"><div><h1 class=${`mark ${tone}`}><${Icon} of=${sign} /> ${title}</h1>${line && html`<p>${line}</p>`}${state.problem && html`<p class="problem long">작업 문서에 틀린 곳이 있어요. ${state.problem}</p>`}</div>
      <div class="row-buttons">${loop.limit && html`<${Button} run=${() => api(inGame(game, 'loop/now'), {})}>지금 해 보기</${Button}>`}
        ${loop.running ? html`<${Button} disabled=${loop.stopping} run=${() => api(inGame(game, 'loop/stop'), {})}>멈추기</${Button}>` : queued.length + running.length > 0 && html`<${Button} kind="main" disabled=${loop.starting} run=${() => api(inGame(game, 'loop/start'), {})}>이어서 만들기</${Button}>`}
        ${done.length > 0 && html`<${Button} kind=${idle ? 'main big' : ''} run=${replay}>지금 게임 해 보기</${Button}><a class="quiet" href=${link(game, 'time')}>걸린 시간</a>`}</div></header>
    <div class=${`floor ${queued.length > 0 ? '' : 'alone'}`}><div class="benches">
      ${needs.map((task) => html`<article class="need" key=${task.id}><p><${Mark} status=${task.status} text=${task.line} /></p><h2><button type="button" onClick=${() => open(task.id)}>${task.title}</button></h2><${Needs} game=${game} task=${task} /></article>`)}
      ${running.map((task) => html`<${Now} key=${task.id} ...${more(task)} />`)}${running.length + needs.length === 0 && queued[0] && html`<${Now} ...${more(queued[0])} next />`}</div>
      ${queued.length > 0 && html`<section class="next"><h2>다음 차례 ${queued.length}</h2><ol>${waits.map((task) => html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><b>${task.title}</b><small>${GRADES[task.grade]}</small></button></li>`)}</ol>${queued.length > waits.length && html`<${Button} small run=${() => setAll(true)}>${queued.length - waits.length}개 더 보기</${Button}>`}</section>`}</div>
    ${done.length > 0 && html`<section class="shelf"><h2>게임에 들어간 것 ${pick('done').length}</h2><ul>${madeAll.map((task) => html`<${Made} key=${task.id} ...${more(task)} />`)}</ul>
      ${plainAll.length > 0 && html`<h3>화면에 바로 안 보이는 것</h3><ul class="plain">${plainAll.map((task) => html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><b>${task.title}</b><small>${names[task.feature]?.name ?? ''} · ${task.status === 'reverted' ? '되돌림' : ago(task.doneAt)}</small></button></li>`)}</ul>`}
      ${done.length > madeAll.length + plainAll.length && html`<${Button} small run=${() => setAllDone(true)}>${done.length - madeAll.length - plainAll.length}개 더 보기</${Button}>`}</section>`}
    ${undone.length > 0 && html`<section class="shelf"><h2>되돌린 것 ${undone.length}</h2><ul class="plain">${undone.map((task) => html`<li key=${task.id}><button type="button" onClick=${() => open(task.id)}><b>${task.title}</b><small>${ago(task.revertedAt)}</small></button></li>`)}</ul></section>`}
  </div>`;
}
