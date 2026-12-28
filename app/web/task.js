// 작업 하나: 자세히 보고, 답하고, 되돌리고, 그 자리에서 이야기한다.
import { useState } from './vendor/preact.js';
import { api, Ask, Branch, Button, causeText, clock, DiffLines, Erase, flow, html, Icon, inGame, Left, link, Mark, Say, Sheet, Shots, span, Tabs, Told, Track, useData, Value, when } from './core.js';
import { SideTalk } from './meet.js';
import { Box, Conditions, ListBox, TextBox } from './paper.js';
import { saidOf } from './play.js';

const PLAN = { direction: '구현 순서', risks: '위험한 변경과 대비', source: '데이터 원본과 변경 주체', failure: '중단, 실패 시', alternatives: '대안과 선택 이유', weakest: '가장 약한 곳' };
const PlanText = ({ plan }) => html`<dl class="facts">${Object.entries(PLAN).map(([key, name]) => {
  const value = plan[key];
  if (!value || value.length === 0) return null;
  return html`<dt>${name}</dt><dd>${Array.isArray(value) ? html`<ul class="bullets">${value.map((line) => html`<li>${typeof line === 'string' ? line : Object.values(line).join(': ')}</li>`)}</ul>` : value}</dd>`;
})}</dl>`;

/** 질문, 계획 승인, 실패. 셋 다 같은 선택지로 답한다. */
export function Needs({ game, task }) {
  const { data } = useData(inGame(game, `task/${task.id}`));
  if (!data?.asks) return html`<p class="quiet">${data?.missing ? '없는 작업' : '불러오는 중'}</p>`;
  const asks = data.asks.map((ask) => ({ ...ask, more: ask.raw && html`<details><summary>에이전트 원문</summary><p class="long quiet">${ask.raw}</p></details>` }));
  return html`${data.planToApprove && html`<${PlanText} plan=${data.planToApprove} />`}
    <${Ask} key=${asks.map(({ question }) => question).join()} keep=${task.id} questions=${asks} send=${(answers) => api(inGame(game, `task/${task.id}/choose`), { answers: answers.map(({ question, direct, answer, option }) => ({ question, text: direct ? answer : '', option: option?.id })) })} />`;
}

/** 단계마다 AI가 한 일의 기록 */
function Log({ game, id }) {
  const [file, setFile] = useState('');
  const { data } = useData(inGame(game, `task/${id}/log/${encodeURIComponent(file || 'last')}`));
  if (!data) return html`<p class="quiet">불러오는 중</p>`;
  if (data.files.length === 0) return html`<p class="quiet">기록 없음</p>`;
  return html`<select aria-label="기록 선택" value=${data.file} onChange=${(event) => setFile(event.target.value)}>${data.files.map((one) => html`<option value=${one.file}>${one.name}, ${clock(one.at)}</option>`)}</select>
    <ol class="log">${data.lines.map(({ kind, text }) => html`<li class=${kind}>${text}</li>`)}</ol>`;
}

/** 단계마다 한 칸. 끝난 단계는 걸린 시간과 시각, 나머지는 지금 어떤지 */
function StepLine({ task, waiting }) {
  const cells = task.stages.map(({ name, state }) => {
    const last = task.steps.findLast(({ step }) => step === name);
    if (state === 'now') return { name, tone: 'run', sign: '▶', what: '진행 중' };
    if (state === 'wait') return waiting ? { name, tone: 'ask', sign: '?', what: '답변 대기' } : { name, tone: 'stuck', sign: '■', what: '실패' };
    if (state === 'todo') return { name, tone: 'todo', sign: '·', what: last && !last.ok ? '다시 할 차례' : '' };
    return { name, tone: 'done', sign: '✓', what: last?.took ? span(last.took) : '', at: last?.at };
  });
  // 실패했거나 되풀이한 것이 있을 때만 전부를 접어 둔다. 없으면 위의 칸이 전부다.
  const more = task.steps.some(({ ok }) => !ok) || task.steps.length > new Set(task.steps.map(({ step }) => step)).size;
  return html`<section class="step-box"><ol class="step-line" aria-label="단계 기록">${cells.map(({ name, tone, sign, what, at }) => html`<li key=${name} class=${tone}><b><${Icon} of=${sign} />${name}</b><span>${what}</span>${at && html`<small>${clock(at)}</small>`}</li>`)}</ol>
    ${more && html`<details><summary>전체 기록 <small>${task.steps.length}</small></summary><ul class="passed">${task.steps.map(({ step, ok, at, reason, took }) => html`<li><span class=${`mark ${ok ? 'done' : 'stuck'}`}><${Icon} of=${ok ? '✓' : '×'} /> ${step}</span><span class="quiet">${took ? span(took) : ''}</span><small>${clock(at)}</small>${!ok && reason && html`<p class="long quiet">${reason.slice(0, 600)}</p>`}</li>`)}</ul></details>`}</section>`;
}

export function TaskSheet({ game, state, id, close, tryOut, showScene }) {
  const { data: task, error } = useData(inGame(game, `task/${id}`));
  const [tab, setTab] = useState('now');
  const [talking, setTalking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [overlap, setOverlap] = useState();
  const [handed, setHanded] = useState('');
  if (!task || task.missing) return html`<${Sheet} title=${state.tasks.find((one) => one.id === id)?.title ?? id} close=${close}><p class="quiet">${task ? '작업 없음. 문서에서 빠졌거나 주소가 다름' : error ?? '불러오는 중'}</p></${Sheet}>`;
  const path = inGame(game, `task/${id}`);
  const refs = { game, names: state.names };
  const { said } = task;
  const needs = ['ask', 'plan', 'stuck'].includes(task.status);
  const [done, undone] = [task.status === 'done', task.status === 'reverted'];
  const conditions = html`<${Conditions} list=${task.conditions} refs=${refs} />`;
  const UNDO = '이 작업의 변경만 게임에서 제거. 기록 유지, 다시 적용 가능';
  const actions = html`${done && html`<${Button} kind="main" run=${() => tryOut(task)}><${Icon} of="play" />플레이</${Button}>${task.scene && html`<${Button} run=${() => showScene(task)}>변경 장면</${Button}>`}${!asking && overlap === undefined && !handed && html`<${Button} title=${UNDO} run=${() => setAsking(true)}><${Icon} of="↩" />되돌리기</${Button}>`}`}
    ${undone && !handed && html`<${Button} run=${async () => { const { working } = await api(`${path}/handle`, { way: 'in', reason: '' }); if (working) setHanded('다시 적용 중'); }}>다시 적용</${Button}>`}
    ${!done && !undone && html`<${Erase} name="작업 취소" gone="작업 문서와 브랜치 삭제" run=${async () => { await api(`${path}/cancel`, {}); close(); }} />`}
    ${!talking && html`<button type="button" class="btn" onClick=${() => setTalking(true)}><${Icon} of="meet" />대화</button>`}`;
  // 되돌리는 중에 묻는 것은 어느 탭에서나 맨 위에 보인다.
  const undo = html`${asking && html`<section class="notice undo"><p>${UNDO}</p><${Say} kind="main" rows=${2} focus empty placeholder="이유 (선택)" label="되돌리기" cancel=${() => setAsking(false)} send=${async (reason) => { const { overlaps } = await api(`${path}/revert`, { reason }); setAsking(false); if (overlaps) setOverlap(reason); }} /></section>`}
    ${overlap !== undefined && html`<section class="notice"><p>이후 완료된 작업과 충돌. 바로 되돌릴 수 없음. AI가 이 작업만 빼는 수정 작업 추가 가능</p><div class="row-buttons"><${Button} kind="main" run=${async () => { await api(`${path}/handle`, { way: 'out', reason: overlap }); setOverlap(undefined); setHanded('AI로 되돌리는 중'); }}>AI로 되돌리기</${Button}><${Button} run=${() => setOverlap(undefined)}>취소</${Button}></div></section>`}
    ${handed && html`<p class="mark run"><${Icon} of="▶" /> ${handed}</p>`}`;
  const now = html`
    ${needs && html`<section class="my-turn"><${Needs} game=${game} task=${task} /></section>`}
    ${(task.steps.length > 0 || !done) && html`<${StepLine} task=${task} waiting=${needs && task.status !== 'stuck'} />`}
    ${!done && !undone && !needs && html`<p class="quiet">${task.activity ?? task.line}</p>`}
    ${said && html`<${Box} title="플레이 요청"><blockquote class="told">${said.image && html`<img src=${flow(game, said.image)} alt="요청할 때 찍은 화면" />`}<div>${[saidOf(said), ...said.said].map((line) => html`<p class="long">${line}</p>`)}</div></blockquote></${Box}>`}
    ${said?.proposal?.changes?.length > 0 && html`<${Box} title="변경 사항" count=${said.proposal.changes.length}><table class="grid"><tbody>${said.proposal.changes.map(({ what, before, after }) => html`<tr><th>${what}</th><td class="quiet"><${Value} text=${before} /></td><td aria-hidden="true"><${Icon} of="→" /></td><td><b><${Value} text=${after} /></b></td></tr>`)}</tbody></table>${causeText(said.proposal.cause) && html`<p class="quiet loose">${causeText(said.proposal.cause)}. ${said.proposal.why}</p>`}</${Box}>`}
    ${task.shots.length > 0 ? html`<${Shots} game=${game} shots=${task.shots} conditions=${task.conditions} />` : conditions}
    ${task.notes.length > 0 && html`<${ListBox} title="구현 메모" lines=${task.notes} refs=${refs} />`}
    ${task.answered.length > 0 && html`<${Box} title="질문과 답변" count=${task.answered.length}><ul class="answered">${task.answered.map(({ content, answer, by }) => html`<li><div><div class="quiet"><${Told} text=${content} limit=${90} /></div><p><small>${by === 'me' ? '내 답변' : '에이전트 답변'}</small><b>${answer}</b></p></div></li>`)}</ul></${Box}>`}`;
  const paper = html`<div class="paper-two"><div>${conditions}${task.testChanges && html`<${TextBox} title="바뀌는 기존 테스트" source=${task.testChanges} refs=${refs} />`}</div>
    <div><${TextBox} title="할 일" source=${task.scope} refs=${refs} />${task.approvedPlan && html`<${TextBox} title="구현 계획" source=${task.approvedPlan} refs=${refs} />`}
      <${Box} title="작업 정보"><dl class="facts"><dt>트랙</dt><dd><${Track} grade=${task.grade} /> ${task.gradeReason}</dd>${causeText(task.cause) && html`<dt>원인</dt><dd>${causeText(task.cause)}</dd>`}
        ${task.depends.length > 0 && html`<dt>선행 작업</dt><dd>${task.depends.map((one) => html`<a class="ref" href=${link(game, 'work', one)} title=${one}>${state.tasks.find((item) => item.id === one)?.title ?? one}</a>`)}</dd>`}
        ${task.files.length > 0 && html`<dt>대상 파일</dt><dd class="files">${task.files.map((file) => html`<code>${file}</code>`)}</dd>`}</dl></${Box}></div></div>`;
  return html`<${Sheet} title=${task.title} close=${close} actions=${actions} beside=${talking && html`<${SideTalk} game=${game} state=${state} about=${{ kind: 'task', id: task.id, title: task.title }} close=${() => setTalking(false)} />`}
      note=${html`<${Mark} status=${task.status} />${(task.doneAt ?? task.revertedAt) && html`<span>${when(task.revertedAt ?? task.doneAt)}</span>`}${task.until && html`<${Left} until=${task.until} from=${task.from} />`}<${Track} grade=${task.grade} reason=${task.gradeReason} /><a class="ref" href=${link(game, 'features', task.feature)}>${state.names?.[task.feature]?.name ?? '기능 보기'}</a>${!done && !undone && html`<${Branch} name=${`atelio/${task.id}`} />`}<span class="id">${task.id}</span>`}
      tabs=${html`<${Tabs} label="작업" now=${tab} pick=${setTab} items=${[['now', '진행'], ['paper', '작업 문서'], ['log', '로그'], ...(task.commit ? [['code', '변경 코드']] : [])]} />`}>
    ${undo}${{ now: () => now, paper: () => paper, log: () => html`<${Log} game=${game} id=${id} />`, code: () => html`<${Commit} game=${game} hash=${task.commit} />` }[tab]()}</${Sheet}>`;
}

/** 커밋 하나에서 변경 코드. 파일 이름과 크기만 보이고, 누르면 코드가 나온다. */
export function Commit({ game, hash }) {
  const { data, error } = useData(inGame(game, `commit/${hash}`));
  if (!data) return html`<p class="quiet">${error ?? '불러오는 중'}</p>`;
  const { files } = data;
  const most = Math.max(...files.map(({ added, cut }) => added + cut), 1);
  return html`<div class="changes"><p class="changed"><b>변경 파일 ${files.length}개</b> <span class="plus">+${files.reduce((all, { added }) => all + added, 0)}</span> ${files.some(({ cut }) => cut > 0) && html`<span class="minus">-${files.reduce((all, { cut }) => all + cut, 0)}</span>`}</p>${data.body && html`<details><summary>커밋 메시지</summary><p class="long quiet">${data.body}</p></details>`}
    ${files.map((file, index) => html`<details key=${file.path} class="file" open=${files.length <= 3 || index === 0}><summary><code title=${file.path}><b>${file.path.split('/').at(-1)}</b> ${file.path.split('/').slice(0, -1).join('/')}</code><span class="plus">+${file.added}</span>${file.cut > 0 && html`<span class="minus">-${file.cut}</span>`}<span class="sizes" aria-hidden="true"><i class="add" style=${{ width: `${(file.added / most) * 100}%` }}></i><i class="cut" style=${{ width: `${(file.cut / most) * 100}%` }}></i></span></summary>${file.lines.length > 0 ? html`<${DiffLines} lines=${file.lines} />` : html`<p class="quiet">바이너리 파일</p>`}${file.more > 0 && html`<p class="quiet">${file.more}줄 더 있음</p>`}</details>`)}</div>`;
}
