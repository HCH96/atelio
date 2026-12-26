// 기획. 회의에서 넘어온 것을 AI가 평가하고, 명세를 쓰고, 작업으로 쪼개고, 트랙을 정한다. 왼쪽은 대화, 오른쪽은 문서.
import { useEffect, useState } from './vendor/preact.js';
import { ago, answersText, api, Ask, Button, clock, Doc, go, GRADES, Head, html, Icon, inGame, Lines, link, Mark, Say, Tabs, Track, useData, Wait } from './core.js';

const TAG = { thinking: ['▶', 'run', '쓰는 중'], asking: ['?', 'ask', '질문'], ready: ['?', 'ask', '승인 대기'], approved: ['✓', 'done', '승인함'], failed: ['■', 'stuck', '멈춤'], dropped: ['·', 'wait', '그만둠'] };
const Tag = ({ status }) => { const [sign, tone, name] = TAG[status]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${name}</span>`; };
const KIND = { feature: '새 기능', fix: '수정' };

/** 작업 표. 트랙은 그 자리에서 바꾼다. */
function Tasks({ game, plan, open }) {
  const change = plan.status === 'ready';
  const [problem, setProblem] = useState('');
  const pick = async (task, grade) => { setProblem(''); try { await api(inGame(game, `plan/${plan.id}/track`), { task, grade }); } catch (error) { setProblem(error.message); } };
  return html`<table class="grid tasks"><thead><tr><th>작업</th><th>트랙</th><th>선행</th><th>건드릴 파일</th></tr></thead><tbody>${plan.tasks.map((task) => html`<tr key=${task.id}>
      <td><button type="button" class="link" onClick=${() => open(task.id)}><span class="id">${task.id}</span> ${task.title}</button></td>
      <td title=${task.gradeReason}>${change ? html`<select class="small" aria-label=${`${task.id} 트랙`} value=${GRADES[task.grade]} onChange=${(event) => pick(task.id, event.target.value)}>${['가벼움', '보통', '무거움'].map((name) => html`<option value=${name}>${name}</option>`)}</select>` : html`<${Track} grade=${task.grade} />`}</td>
      <td class="quiet">${task.depends.join(', ') || '-'}</td><td><div class="files">${task.files.map((file) => html`<code>${file}</code>`)}</div></td></tr>`)}</tbody></table>${problem && html`<p class="problem long" role="alert">${problem}</p>`}`;
}

function Papers({ game, plan, tasks }) {
  const [tab, setTab] = useState('sum');
  const change = plan.status === 'ready';
  const of = (kind) => plan.docs.filter((doc) => doc.kind === kind);
  const [specs, designs, works] = [of('spec'), of('design'), of('task')];
  const save = (doc) => (change ? (text, was) => api(inGame(game, `plan/${plan.id}/doc`), { path: doc.path, text, was }) : undefined);
  const [wanted, setWanted] = useState();
  useEffect(() => { if (wanted) document.querySelector(`.papers [data-path*="${wanted}_"]`)?.scrollIntoView({ block: 'start' }); }, [wanted, tab]);
  const made = plan.made?.map((id) => tasks.find((task) => task.id === id)).filter(Boolean) ?? [];
  const list = (docs) => docs.map((doc) => html`<${Doc} key=${doc.path} doc=${doc} save=${save(doc)} />`);
  return html`<${Tabs} label="문서" now=${tab} pick=${(key) => { setWanted(undefined); setTab(key); }} items=${[['sum', '요약'], ['spec', '명세', specs.length], ['task', '작업', works.length], ...(designs.length > 0 ? [['design', '정한 이유', designs.length]] : [])]} />
    <div class="papers">${tab === 'spec' ? (specs.length > 0 ? list(specs) : html`<p class="quiet">바뀌는 명세가 없어요.</p>`) : tab === 'task' ? list(works) : tab === 'design' ? list(designs) : html`
      ${plan.review && html`<section class="review"><h2>평가</h2><p class="lead">${plan.review.verdict}</p>${plan.review.points.length > 0 && html`<ul>${plan.review.points.map((line) => html`<li>${line}</li>`)}</ul>`}</section>`}
      ${plan.changes?.length > 0 && html`<section><h2>바뀌는 것</h2><table class="grid"><tbody>${plan.changes.map(({ what, before, after }) => html`<tr><th>${what}</th><td class="quiet">${before}</td><td aria-hidden="true"><${Icon} of="→" /></td><td><b>${after}</b></td></tr>`)}</tbody></table></section>`}
      <section><h2>${made.length > 0 ? '작업' : `작업 ${plan.tasks.length}개`}</h2>${made.length > 0 ? html`<ul class="rows">${made.map((task) => html`<li key=${task.id}><a href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b><${Track} grade=${task.grade} /><${Mark} status=${task.status} /></a></li>`)}</ul>` : html`<${Tasks} game=${game} plan=${plan} open=${(id) => { setTab('task'); setWanted(id); }} />`}
        ${plan.reviewed && html`<p class="quiet">무거움 트랙이 있어서 다른 AI가 계획을 한 번 검토했어요.</p>`}</section>
      ${plan.decided.length > 0 && html`<section><h2>AI가 정한 것</h2><ul class="bullets">${plan.decided.map((line) => html`<li>${line}</li>`)}</ul></section>`}
      ${plan.leftOut.length > 0 && html`<section><h2>뺀 것</h2><ul class="bullets">${plan.leftOut.map((line) => html`<li>${line}</li>`)}</ul></section>`}
      ${plan.playCheck.length > 0 && html`<section><h2>합쳐진 뒤 해볼 것</h2><ul class="bullets">${plan.playCheck.map((line) => html`<li>${line}</li>`)}</ul></section>`}`}</div>
    ${change && html`<footer class="approve"><${Button} kind="main" run=${async () => { await api(inGame(game, `plan/${plan.id}/approve`), {}); go(game, 'work'); }}>승인하고 루프로</${Button}><span class="quiet">문서 ${plan.docs.length}개를 커밋하고 작업 ${plan.tasks.length}개를 넘겨요. 루프가 꺼져 있으면 켜요.</span></footer>`}`;
}

function One({ game, plan, tasks }) {
  const path = inGame(game, `plan/${plan.id}`);
  const say = (text) => api(`${path}/say`, { text });
  const asks = plan.status === 'asking' ? plan.said.at(-1)?.questions ?? [] : [];
  return html`<section class="main-pane talk-pane"><div class="talking"><div class="talk-body"><${Lines} said=${plan.said} status=${plan.status} progress=${plan.progress}>
        ${asks.length > 0 && html`<${Ask} key=${plan.said.length} keep=${plan.id} questions=${asks} send=${(answers) => say(answersText(answers))} />`}
        ${plan.error && html`<div class="notice"><p class="mark stuck long"><${Icon} of="■" /> ${plan.error}${plan.retryAt ? ` (${clock(plan.retryAt)}쯤)` : ''}</p><${Button} small run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}></div>`}</${Lines}></div>
      ${['asking', 'ready'].includes(plan.status) && html`<footer><${Say} rows=${2} kind="" placeholder=${plan.status === 'ready' ? '바꿀 것만 말하세요' : '다른 하고 싶은 말'} label="보내기" keep=${`plan ${plan.id}`} send=${say} /></footer>`}
      ${!['approved', 'dropped'].includes(plan.status) && html`<p class="quit"><${Button} small kind="plain" run=${async () => { await api(`${path}/drop`, {}); go(game, 'plan'); }}>이 기획 그만두기</${Button}></p>`}</div></section>
    <section class="pane doc-pane">${plan.docs.length > 0 ? html`<${Papers} key=${plan.id} game=${game} plan=${plan} tasks=${tasks} />` : html`<div class="empty"><p>${plan.status === 'thinking' ? '문서를 쓰면 여기 나와요' : plan.status === 'asking' ? '답하면 명세와 작업을 써요' : '아직 쓴 문서가 없어요'}</p></div>`}</section>`;
}

export function Plan({ game, state, id }) {
  const { plans } = state;
  const { data: plan, error } = useData(id ? inGame(game, `plan/${id}`) : undefined);
  const live = plans.filter(({ status }) => !['approved', 'dropped'].includes(status));
  const old = plans.filter(({ status }) => status === 'approved');
  useEffect(() => { if (!id && plans.length > 0) go(game, 'plan', (live[0] ?? plans[0]).id); }, [id, plans.length]);
  const row = (one) => html`<li key=${one.id}><a href=${link(game, 'plan', one.id)} class=${one.id === id ? 'on' : ''}><b>${one.title}</b><small><span>${KIND[one.kind]}</span>${ago(one.at)}</small><${Tag} status=${one.status} /></a></li>`;
  return html`<div class="screen"><${Head} title="기획" note=${plan ? html`<span class="kind">${KIND[plan.kind]}</span> ${plan.title}` : ''}>${plans.length > 0 && html`<select class="narrow" aria-label="기획 고르기" value=${id} onChange=${(event) => go(game, 'plan', event.target.value)}>${plans.map((one) => html`<option value=${one.id}>${one.title}</option>`)}</select>`}</${Head}>
    ${plans.length === 0 ? html`<div class="empty"><h2>넘어온 것이 없어요</h2><p>회의에서 정해진 것을 새 기능이나 수정으로 넘기면 여기서 문서가 돼요.</p><a class="btn main" href=${link(game, 'meet')}>회의로 가기</a></div>`
      : html`<div class="columns plan"><nav class="list" aria-label="기획 목록">${live.length > 0 && html`<h2>진행 중 <small>${live.length}</small></h2><ul>${live.map(row)}</ul>`}${old.length > 0 && html`<h2>승인함 <small>${old.length}</small></h2><ul>${old.map(row)}</ul>`}</nav>
        ${plan ? html`<${One} key=${plan.id} game=${game} plan=${plan} tasks=${state.tasks} />` : html`<${Wait} error=${error} />`}</div>`}</div>`;
}
