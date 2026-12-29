// 작업. 도는 동안은 대기, 작업 중, 완료의 세 열. 다 끝나면 무엇을 만들었는지 기획끼리 묶어 보인다. 오른쪽은 확인 필요.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, api, Button, clock, go, Head, html, Icon, inGame, Left, link, Mark, useData, Wait } from './core.js';
import { useSlide } from './draw.js';
import { Needs } from './task.js';

const MINE = ['ask', 'plan', 'stuck'];
const MINE_TEXT = { ask: ['답변 필요', 'ask'], plan: ['계획 승인 필요', 'ask'], stuck: ['실패', 'stuck'] };
const [WAITS, RECENT] = [6, 5]; // 접어 두기 전에 보이는 수
const [OPEN, MOST] = [2, 10]; // 펼쳐 두는 묶음의 수와, 한 묶음에서 먼저 보이는 작업의 수

/** 언제까지 걸릴지 모를 때. 1분마다 바뀐다. */
const Since = ({ at }) => { const [, tick] = useState(0); useEffect(() => { const beat = setInterval(() => tick((n) => n + 1), 10_000); return () => clearInterval(beat); }, []); const minutes = Math.floor((Date.now() - at) / 60_000); return html`<span class="quiet">${minutes < 1 ? '방금 시작' : `${minutes}분째`}</span>`; };
const day = (at) => { const date = new Date(at); return `${date.getMonth() + 1}.${date.getDate()}`; };

/** 작업 번호 대신 이름으로 읽는다. */
const plainLog = (text, names) => text.replace(/^F\d+-\d+/, (id) => (names.has(id) ? `「${names.get(id)}」` : id));
/** 로그. 마지막 한 줄만 두고, 펼치면 전부 나온다. */
function LoopLog({ lines, names }) {
  const box = useRef();
  const [open, setOpen] = useState(false);
  const last = lines.at(-1);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [open, lines.length, last?.text]);
  return html`<section class="log-fold"><button type="button" aria-expanded=${open} onClick=${() => setOpen(!open)}><b>로그</b><span>${ago(last.at)} ${plainLog(last.text, names)}</span><small>${open ? '접기' : '펼치기'}</small></button>
    ${open && html`<ol class="log" ref=${box}>${lines.map(({ at, text, kind }, index) => html`${at && new Date(at).toDateString() !== new Date(lines[index - 1]?.at ?? Date.now()).toDateString() && html`<li class="day">${new Date(at).getMonth() + 1}월 ${new Date(at).getDate()}일</li>`}<li key=${index} class=${kind}>${at && html`<time>${clock(at)}</time>`}${plainLog(text, names)}</li>`)}</ol>`}</section>`;
}

function LoopState({ loop, none }) {
  if (loop.limit) return html`<span class="mark ask"><${Icon} of="·" /> 사용 한도. ${loop.limit.known ? `${clock(loop.limit.until)}에 재개` : '해제되면 재개'}</span>`;
  return loop.stopping ? html`<span class="mark wait"><${Icon} of="·" /> 현재 단계 완료 후 중지</span>` : loop.running ? html`<span class="mark run"><${Icon} of="▶" /> 루프 실행 중</span>` : loop.starting ? html`<span class="mark run"><${Icon} of="▶" /> 시작 중</span>` : html`<span class="mark wait">루프 꺼짐${none ? ', 대기 작업 없음' : ''}</span>`;
}

const More = ({ all, set, rest }) => rest > 0 && html`<button type="button" class="fold-more" aria-expanded=${all} onClick=${() => set(!all)}><${Icon} of="›" />${all ? '접기' : `${rest}개 더`}</button>`;
/** 지금 만드는 작업. 이 화면에서 상자는 이것뿐이다. */
const Making = ({ game, job }) => html`<li data-node=${job.id}><a class="making" href=${link(game, 'work', job.id)}><b>${job.title}</b><span class="step-bar" aria-hidden="true">${job.stages.map(({ name, state }) => html`<i key=${name} class=${state}></i>`)}</span><span class="making-now"><strong>${job.agent.role} 중</strong>${job.until ? html`<${Left} until=${job.until} />` : job.from && html`<${Since} at=${job.from} />`}</span></a></li>`;

/** 일하는 중. 이름과 상태와 시간만 두고, 나머지는 눌러서 나오는 팝업에 있다. */
function Flow({ game, mine, work, done }) {
  const { loop, slots, queue, merge } = work;
  const box = useSlide();
  const [all, setAll] = useState(false);
  const [past, setPast] = useState(false);
  const line = (task, text, tone = '') => html`<li key=${task.id} data-node=${task.id}><a class=${`flow-row ${tone}`} href=${link(game, 'work', task.id)}><b>${task.title}</b><span>${text}</span></a></li>`;
  const head = (name, count) => html`<h2>${name} <small>${count}</small></h2>`;
  const making = slots.filter(Boolean);
  const free = slots.length - making.length;
  const waits = [...mine.map((task) => line(task, ...MINE_TEXT[task.status])), ...queue.map((task) => line(task, task.reason))];
  const few = Math.max(WAITS, mine.length); // 내가 답할 것은 접지 않는다.
  return html`<div class="work-flow" ref=${box}>
    <section>${head('대기', waits.length)}${waits.length === 0 ? html`<p class="quiet">없음</p>` : html`<ol>${waits.slice(0, all ? undefined : few)}</ol><${More} all=${all} set=${setAll} rest=${waits.length - few} />`}</section>
    <section class="now-col">${head('작업 중', making.length)}<ol>${making.map((job) => html`<${Making} key=${job.id} game=${game} job=${job} />`)}</ol>${free > 0 && html`<p class="quiet">${making.length === 0 && queue.length > 0 && !loop.running && !loop.starting ? '루프를 켜면 시작' : `빈 자리 ${free}개`}</p>`}
      ${merge.length > 0 && html`<div class="merging">${head('합치는 중', merge.length)}<ol>${merge.map((task) => line(task, task.now ? '게임에 합치는 중' : task.reason, task.now ? 'run' : ''))}</ol></div>`}</section>
    <section class="done-col">${head('완료', done.length)}${done.length === 0 ? html`<p class="quiet">없음</p>` : html`<ol>${done.slice(0, past ? undefined : RECENT).map((task) => line(task, ago(task.doneAt)))}</ol><${More} all=${past} set=${setPast} rest=${done.length - RECENT} />`}</section></div>`;
}

/** 끝난 작업을 기획끼리 묶는다. 플레이하며 요청한 것은 모두 한 묶음이다. 가장 최근에 끝난 묶음이 위로 온다. */
export function groupsOf(done, plans, asked) {
  // 여러 기획에 든 작업은 최근 기획의 것. 뒤에 넣은 것이 남으므로 오래된 것부터 넣는다.
  const planOf = new Map(plans.toReversed().flatMap((plan) => (plan.tasks ?? []).map((id) => [id, plan])));
  const groups = new Map();
  for (const task of done) {
    const plan = planOf.get(task.id);
    const group = plan ? { key: plan.id, from: '기획', name: plan.title } : asked.includes(task.id) ? { key: 'play', from: '플레이', name: '플레이하며 요청한 수정' } : { key: 'other', from: '기타', name: '직접 추가한 작업' };
    if (!groups.has(group.key)) groups.set(group.key, { ...group, tasks: [] });
    groups.get(group.key).tasks.push(task);
  }
  return [...groups.values()].map((group) => ({ ...group, tasks: group.tasks.sort((a, b) => b.doneAt - a.doneAt) })).sort((a, b) => b.tasks[0].doneAt - a.tasks[0].doneAt);
}

function Group({ game, group, start, many, dated }) {
  const [picked, setPicked] = useState(); // 직접 접거나 펼친 것. 그전에는 차례가 정한다.
  const [all, setAll] = useState(false);
  const { from, name, tasks } = group;
  const open = picked ?? start;
  if (!open) return html`<li class="group shut"><button type="button" aria-expanded="false" onClick=${() => setPicked(true)}><h3>${name}</h3><span>작업 ${tasks.length}개</span><span>${day(tasks[0].doneAt)}</span><span class="fold-word">펼치기</span></button></li>`;
  return html`<li class="group"><header><small>${from}</small><h3>${name}</h3><p>작업 ${tasks.length}개${many && html`<button type="button" class="text-button" aria-expanded="true" onClick=${() => setPicked(false)}>접기</button>`}</p></header>
    <div><ol>${tasks.slice(0, all ? undefined : MOST).map((task) => html`<li key=${task.id}><a href=${link(game, 'work', task.id)}><b>${task.title}</b><span>${task.category}</span><time>${dated ? `${day(task.doneAt)} ` : ''}${clock(task.doneAt)}</time></a></li>`)}</ol>${tasks.length > MOST && html`<button type="button" class="fold-more" aria-expanded=${all} onClick=${() => setAll(!all)}><${Icon} of="›" />${all ? '접기' : `더 보기 ${tasks.length - MOST}개`}</button>`}</div></li>`;
}

/** 다 끝났을 때. 무엇이 얼마나 끝났는지 크게, 그 아래에 기획마다 한 묶음 */
function Finished({ game, state, done }) {
  const groups = groupsOf(done, state.plans, state.asked ?? []);
  const dated = new Set(done.map(({ doneAt }) => new Date(doneAt).toDateString())).size > 1;
  return html`<div class="finished"><header><div><h2>${done.length > 0 ? `작업 ${done.length}개 모두 완료` : '대기 작업 없음'}</h2>${done.length > 0 && html`<p>마지막 완료 ${day(done[0].doneAt)} ${clock(done[0].doneAt)}</p>`}</div>
      <dl class="tally">${[['대기', 0], ['작업 중', 0], ['합치는 중', 0], ['완료', done.length]].map(([name, count]) => html`<div class=${name === '완료' && count > 0 ? 'on' : ''}><dt>${name}</dt><dd>${count}</dd></div>`)}</dl>
      <span class="row-buttons"><${Button} kind="main" run=${() => go(game, 'play')}><${Icon} of="play" />플레이</${Button}><${Button} run=${() => go(game, 'meet', 'new')}>새 회의</${Button}></span></header>
    <ol class="groups">${groups.map((group, index) => html`<${Group} key=${group.key} game=${game} group=${group} start=${index < OPEN} many=${groups.length > 1} dated=${dated} />`)}</ol></div>`;
}

export function Work({ game, state }) {
  const { data: work, error } = useData(inGame(game, 'work'));
  const mine = state.tasks.filter(({ status }) => MINE.includes(status));
  const plans = state.plans.filter(({ status, retryAt }) => ['asking', 'ready', 'failed'].includes(status) && !retryAt);
  if (!work) return html`<${Wait} error=${error} />`;
  const { loop, log } = work;
  // 다른 화면에서 답할 것도 여기서 다 보인다. 메뉴의 숫자를 더한 것과 같다.
  const away = [...plans.map((one) => ({ to: link(game, 'plan', one.id), title: one.title, what: { asking: '기획 질문', ready: '기획 승인', failed: '기획 중단' }[one.status] })),
    ...state.meets.filter(({ status }) => status === 'asking' || status === 'failed').map((one) => ({ to: link(game, 'meet', one.id), title: one.title, what: one.status === 'asking' ? '회의 질문' : '회의 중단' })),
    ...state.ruleTalks.filter(({ status, retryAt }) => ['asking', 'failed'].includes(status) && !retryAt).map((one) => ({ to: link(game, 'rules', one.about.make ? 'checks' : 'rules'), title: one.title, what: one.status === 'asking' ? '규칙 대화 질문' : '규칙 대화 중단' })),
    ...(state.toTry ?? []).map((one) => ({ to: link(game, 'play'), title: one.name, what: '플레이 확인' })),
    ...state.feedback.filter(({ status, retryAt, from }) => from !== 'meet' && ['ready', 'failed'].includes(status) && !retryAt).map((one) => ({ to: link(game, 'play'), title: one.text, what: one.status === 'ready' ? '수정 승인' : '수정 중단' }))];
  const turns = mine.length + away.length;
  const done = state.tasks.filter(({ status, doneAt, helper }) => status === 'done' && doneAt && !helper).sort((a, b) => b.doneAt - a.doneAt);
  const names = new Map(state.tasks.map(({ id, title }) => [id, title]));
  const nothing = state.tasks.length === 0;
  const still = !nothing && work.queue.length + mine.length + work.merge.length + work.slots.filter(Boolean).length === 0; // 도는 것도 기다리는 것도 없다.
  return html`<div class="screen"><${Head} title="작업" note=${html`<${LoopState} loop=${loop} none=${work.queue.length + mine.length === 0} />`}>${loop.limit && html`<${Button} small run=${() => api(inGame(game, 'resume'), {})}>지금 재개</${Button}>`}
      ${loop.running || loop.starting ? html`<${Button} small disabled=${loop.stopping} run=${() => api(inGame(game, 'stop'), {})}>루프 중지</${Button}>` : html`<${Button} small kind=${mine.length > 0 || work.queue.length === 0 ? '' : 'main'} disabled=${nothing || work.queue.length + mine.length === 0} title=${work.queue.length + mine.length === 0 ? '대기 작업 없음' : undefined} run=${() => api(inGame(game, 'start'), {})}>루프 시작</${Button}>`}</${Head}>
    ${nothing && turns === 0 ? html`<div class="empty"><h2>작업 없음</h2><p>승인한 기획의 작업이 만들어지는 과정이 표시됨</p><a class="btn main" href=${link(game, 'meet')}>회의 보기</a></div>` : html`<div class=${`columns work ${turns === 0 ? 'no-mine' : ''}`}><div class="scroll">
      ${loop.stopped && html`<p class="notice mark stuck long"><${Icon} of="■" /> ${loop.stopped}</p>`}
      ${still ? html`<${Finished} game=${game} state=${state} done=${done} />` : html`<${Flow} game=${game} mine=${mine} work=${work} done=${done} />`}
      ${log.length > 0 && html`<${LoopLog} lines=${log} names=${names} />`}</div>
      ${turns > 0 && html`<aside class="pane mine" aria-label="확인 필요"><h2>확인 필요 <b class="badge">${turns}</b>${away.length > 0 && html`<small>${[...new Set(away.map(({ what }) => what.split(' ')[0]))].join(', ')} 포함</small>`}</h2>
        ${mine.map((task, index) => html`<details class="my-turn" key=${task.id} open=${index === 0}><summary><b>${task.title}</b><span><${Mark} status=${task.status} /></span></summary><${Needs} game=${game} task=${task} /></details>`)}
        ${mine.length > 0 && !loop.running && !loop.starting && html`<p class="quiet">루프 꺼짐. 답변 후 루프를 시작하면 재개</p>`}
        ${away.length > 0 && html`<ul class="turns">${away.map((one) => html`<li key=${`${one.what} ${one.title}`}><a class="turn-row" href=${one.to}><b>${one.title}</b><span class="mark ask"><${Icon} of=${one.what.endsWith('승인') ? 'plan' : one.what.startsWith('플레이') ? 'play' : '?'} /> ${one.what}</span><${Icon} of="›" /></a></li>`)}</ul>`}</aside>`}</div>`}</div>`;
}
