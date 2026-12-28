// 기획. 회의에서 넘어온 것을 AI가 평가하고, 명세를 쓰고, 작업으로 쪼개고, 트랙을 정한다. 왼쪽은 대화, 오른쪽은 문서.
import { useEffect, useState } from './vendor/preact.js';
import { ago, answersText, api, Ask, Button, clock, Erase, go, GRADES, Head, html, Icon, inGame, Lines, link, Say, Tabs, Track, Turn, useData, Wait } from './core.js';
import { TaskGraph, TaskHead } from './draw.js';
import { PaperList } from './paper.js';
import { Proto } from './proto.js';

const TAG = { thinking: ['▶', 'run', '작성 중'], asking: ['?', 'ask', '질문'], ready: ['plan', 'ask', '승인 대기'], approved: ['✓', 'done', '승인됨'], failed: ['■', 'stuck', '멈춤'], dropped: ['·', 'wait', '취소됨'] };
const Tag = ({ status }) => { const [sign, tone, name] = TAG[status]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${name}</span>`; };
const KIND = { feature: '새 기능', fix: '수정' };

/** 작업이 어떻게 나뉘고 이어지는지. 승인하기 전에는 트랙을 그 자리에서 바꾸고, 누르면 작업 문서가 나온다. */
function Tasks({ game, plan, known, open }) {
  const change = plan.status === 'ready';
  const [problem, setProblem] = useState('');
  const pick = async (task, grade) => { setProblem(''); try { await api(inGame(game, `plan/${plan.id}/track`), { task, grade }); } catch (error) { setProblem(error.message); } };
  return html`<${TaskGraph} tasks=${plan.tasks} known=${known} card=${(task) => html`<span class="node-head"><span class="id">${task.id}</span>${change ? html`<select class="small" aria-label=${`${task.id} 트랙`} title=${task.gradeReason} value=${GRADES[task.grade]} onChange=${(event) => pick(task.id, event.target.value)}>${['가벼움', '보통', '무거움'].map((name) => html`<option value=${name}>${name}</option>`)}</select>` : html`<${Track} grade=${task.grade} reason=${task.gradeReason} />`}</span>
      <button type="button" class="node-name" onClick=${() => open(task.id)}><b>${task.title}</b></button><small title=${task.files.join('\n')}>파일 ${task.files.length}개: ${task.files.map((file) => file.split('/').at(-1)).join(', ')}</small>`} />${problem && html`<p class="problem long" role="alert">${problem}</p>`}`;
}

/** 긴 목록은 앞의 몇 개만 보이고 나머지는 접어 둔다. */
const Fold = ({ title, items, show = 0 }) => (items.length === 0 ? null : html`<section class="fold">${show > 0 && html`<h2>${title}</h2><ul class="bullets">${items.slice(0, show).map((line) => html`<li>${line}</li>`)}</ul>`}
  ${items.length > show && html`<details><summary>${show > 0 ? `${items.length - show}개 더` : html`<b>${title}</b> <small>${items.length}</small>`}</summary><ul class="bullets">${items.slice(show).map((line) => html`<li>${line}</li>`)}</ul></details>`}</section>`);

/** 평가는 첫 문장이 결론이다. 까닭은 그 아래 한 줄, 살핀 것은 접어 둔다. */
function Review({ review, reviewed }) {
  const [, first, rest] = /^([\s\S]{4,}?[.!?])\s+([\s\S]+)$/.exec(review.verdict) ?? [undefined, review.verdict, ''];
  const more = [...(first.length > 45 && rest ? [rest] : []), ...review.points, ...(reviewed ? ['무거움 트랙 포함. 다른 에이전트가 계획 리뷰함'] : [])];
  return html`<section class="review"><p class=${`verdict ${first.length > 45 ? 'wordy' : ''}`}>${first.length > 45 ? first : first.replace(/\.$/, '')}</p>${rest && first.length <= 45 && html`<p>${rest}</p>`}${more.length > 0 && html`<details><summary>평가 근거 <small>${more.length}</small></summary><ul class="bullets">${more.map((line) => html`<li>${line}</li>`)}</ul></details>`}</section>`;
}

const home = (game, proto) => (proto.plan ? link(game, 'plan', proto.plan, proto.id) : link(game, 'meet', proto.meet ?? '', proto.id));
/** 승인하기 전에 해 보기. 게임이 있으면 게임의 사본에, 없거나 웹이 아니면 HTML 하나로 */
const WAYS = { whole: '기획 내용으로 게임 흐름을 HTML로 생성', copy: '게임 사본에 새 기능 추가. 원래 게임 변경 없음', page: '새 기능만 HTML로 생성' };
function TryFirst({ game, plan }) {
  const now = plan.protos?.[0];
  if (now) return html`<a class="btn" href=${link(game, 'plan', plan.id, now.id)}><${Icon} of=${now.status === 'thinking' ? '▶' : now.status === 'failed' ? '■' : 'proto'} />프로토타입 <small>${{ thinking: now.version > 0 ? '수정 중' : '생성 중', failed: '생성 실패' }[now.status] ?? `${now.version}판`}</small></a>`;
  return html`<${Button} title=${WAYS[plan.way]} run=${async () => { const made = await api(inGame(game, `plan/${plan.id}/proto`), {}); go(game, 'plan', plan.id, made.id); }}><${Icon} of="proto" />프로토타입 생성</${Button}>`;
}

/** 회의에서 해 보고 넘긴 HTML과, 판마다 고친 내용 */
const FromProto = ({ game, proto }) => html`<section class="from-proto"><a class="thumb" href=${home(game, proto)}>${proto.cover ? html`<img src=${`/proto-file/${proto.id}/.workflow/screens/cover.png?${proto.cover}`} alt="" />` : html`<${Icon} of="play" />`}</a>
  <div><small>프로토타입</small><b>${proto.title}</b><details><summary>수정 내역 <small>${proto.version}판</small></summary><ol class="versions">${proto.changes.map(({ version, asked, made }) => html`<li key=${version}><span class="no">${version}판</span><div><p>${asked}</p><p class="quiet">${made}</p></div></li>`)}</ol></details></div><a class="btn small" href=${home(game, proto)}><${Icon} of="proto" />프로토타입</a></section>`;

function Papers({ game, plan, tasks, names, settled }) {
  const [tab, setTab] = useState('sum');
  const change = plan.status === 'ready';
  const of = (kind) => plan.docs.filter((doc) => doc.kind === kind);
  const [specs, designs, works] = [of('spec'), of('design'), of('task')];
  const save = (doc) => (change ? (text, was) => api(inGame(game, `plan/${plan.id}/doc`), { path: doc.path, text, was }) : undefined);
  const [wanted, setWanted] = useState();
  const taskOf = (doc) => tasks.find(({ id }) => plan.made?.includes(id) && doc.path.includes(`/${id}_`));
  // 아직 승인하지 않은 기능은 게임의 문서에 없어서 초안에서 이름을 읽는다.
  const refs = { game, names: { ...Object.fromEntries(specs.flatMap(({ path, title }) => { const id = /\/(F\d+)_/.exec(path)?.[1]; return id ? [[id, { name: title }]] : []; })), ...names } };
  const made = plan.made?.map((id) => tasks.find((task) => task.id === id)).filter(Boolean) ?? [];
  const list = (docs) => html`<${PaperList} key=${docs[0].kind} docs=${docs} wanted=${wanted} saveOf=${save} refs=${refs} taskOf=${taskOf} tried=${plan.proto && home(game, plan.proto)} />`;
  return html`<${Tabs} label="문서" now=${tab} pick=${(key) => { setWanted(undefined); setTab(key); }} items=${[['sum', '요약'], ['spec', '명세', specs.length], ['task', '작업', works.length], ...(designs.length > 0 ? [['design', '결정 이유', designs.length]] : []), ...(settled ? [['said', '대화', plan.said.length]] : [])]} />
    <div class=${`papers ${{ sum: settled ? 'sum' : '', said: '' }[tab] ?? 'docs'}`}>${tab === 'said' && settled ? html`<${Lines} said=${plan.said} />` : tab === 'spec' ? (specs.length > 0 ? list(specs) : html`<p class="quiet pad">명세 변경 없음</p>`) : tab === 'task' ? (works.length > 0 ? list(works) : html`<p class="quiet pad">작업 없음</p>`) : tab === 'design' ? list(designs) : html`
      <div class="sum-main">${plan.review && html`<${Review} review=${plan.review} reviewed=${plan.reviewed} />`}
      ${plan.proto && html`<${FromProto} game=${game} proto=${plan.proto} />`}
      ${plan.changes?.length > 0 && html`<section><h2>변경 사항</h2><table class="grid"><tbody>${plan.changes.map(({ what, before, after }) => html`<tr><th>${what}</th><td class="quiet">${before}</td><td aria-hidden="true"><${Icon} of="→" /></td><td><b>${after}</b></td></tr>`)}</tbody></table></section>`}
      <section><h2>작업 <small>${made.length || plan.tasks.length}</small></h2>${made.length > 0 ? html`<${TaskGraph} tasks=${made} known=${tasks} card=${(task) => html`<${TaskHead} task=${task} /><a class="node-name" href=${link(game, 'work', task.id)}><b>${task.title}</b></a><${Track} grade=${task.grade} reason=${task.gradeReason} />`} />` : html`<${Tasks} game=${game} plan=${plan} known=${tasks} open=${(id) => { setTab('task'); setWanted(id); }} />`}</section></div>
      <div class="sum-side"><${Fold} title="AI 결정" items=${plan.decided} show=${5} />
      <${Fold} title="제외" items=${plan.leftOut} />
      <${Fold} title="완료 후 확인 항목" items=${plan.playCheck} show=${3} /></div>`}</div>
    ${change && html`<footer class="approve" data-enter><${Button} kind="main" run=${async () => { await api(inGame(game, `plan/${plan.id}/approve`), {}); go(game, 'work'); }}>승인 <kbd>Ctrl Enter</kbd></${Button}>${plan.kind === 'feature' && html`<${TryFirst} game=${game} plan=${plan} />`}<span class="quiet">문서 ${plan.docs.length}개 커밋 · 작업 ${plan.tasks.length}개 추가 · 루프 시작</span>
      <${Say} rows=${1} kind="" placeholder="변경 요청 입력" label="보내기" keep=${`plan ${plan.id}`} send=${(text) => api(inGame(game, `plan/${plan.id}/say`), { text })} /><${Erase} name="기획 취소" gone="초안과 대화 삭제. 게임 변경 없음" run=${async () => { await api(inGame(game, `plan/${plan.id}/drop`), {}); go(game, 'plan'); }} /></footer>`}
    ${plan.status === 'approved' && html`<footer class="approve"><span class="mark done"><${Icon} of="✓" /> 승인됨</span><span class="quiet">${made.length > 0 ? made.every(({ status }) => status === 'done') ? `작업 ${made.length}개 완료` : `작업 ${made.filter(({ status }) => status === 'done').length}/${made.length} 완료` : '문서 커밋됨'}</span><a class="btn small" href=${link(game, 'work')}>작업 보기</a></footer>`}`;
}

/** 초안이 나와 더 나눌 말이 없을 때. 대화는 탭으로 접고 문서가 너비를 다 쓴다. */
const settledOf = (plan) => ['ready', 'approved', 'dropped'].includes(plan.status) && plan.docs.length > 0;
function One({ game, plan, tasks, names }) {
  const path = inGame(game, `plan/${plan.id}`);
  const say = (text) => api(`${path}/say`, { text });
  const asks = plan.status === 'asking' ? plan.said.at(-1)?.questions ?? [] : [];
  if (settledOf(plan)) return html`<section class="main-pane doc-pane"><${Papers} key=${plan.id} game=${game} plan=${plan} tasks=${tasks} names=${names} settled /></section>`;
  return html`<section class="main-pane talk-pane"><div class="talking"><div class="talk-body"><${Lines} said=${plan.said} status=${plan.status} progress=${plan.progress}>
        ${asks.length > 0 && html`<${Ask} key=${plan.said.length} keep=${plan.id} questions=${asks} send=${(answers) => say(answersText(answers))} />`}
        ${plan.error && html`<div class="notice"><p class="mark stuck long"><${Icon} of="■" /> ${plan.error}${plan.retryAt ? ` (${clock(plan.retryAt)}쯤)` : ''}</p><${Button} small run=${() => api(`${path}/retry`, {})}>재시도</${Button}></div>`}</${Lines}></div>
      ${plan.status === 'asking' && html`<footer><${Say} rows=${2} kind="" placeholder="변경 요청 입력" label="보내기" keep=${`plan ${plan.id}`} send=${say} /></footer>`}
      ${!['approved', 'dropped'].includes(plan.status) && html`<p class="quit"><${Erase} name="기획 취소" gone="초안과 대화 삭제. 게임 변경 없음" run=${async () => { await api(`${path}/drop`, {}); go(game, 'plan'); }} /></p>`}</div></section>
    ${plan.docs.length > 0 && html`<section class="pane doc-pane"><${Papers} key=${plan.id} game=${game} plan=${plan} tasks=${tasks} names=${names} /></section>`}`;
}

export function Plan({ game, state, id, more }) {
  const { plans } = state;
  const { data: plan, error } = useData(id ? inGame(game, `plan/${id}`) : undefined);
  const which = plan && plan.protos?.some((one) => one.id === more) ? more : undefined;
  const [word, setWord] = useState('');
  const [only, setOnly] = useState('');
  const asked = word.trim().toLowerCase();
  const groups = [...new Set(plans.map(({ category }) => category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const kept = groups.includes(only) ? only : ''; // 고른 카테고리의 기획이 모두 없어졌으면 전체
  const fits = plans.filter(({ title, category }) => (!kept || category === kept) && (!asked || `${title} ${category}`.toLowerCase().includes(asked)));
  const isLive = ({ status }) => !['approved', 'dropped'].includes(status);
  const isMine = (one) => ['asking', 'ready', 'failed'].includes(one.status) && !one.retryAt;
  const live = plans.filter(isLive);
  const waiting = plans.filter((one) => isMine(one) && one.id !== id);
  const [open, old] = [fits.filter(isLive), fits.filter(({ status }) => status === 'approved')];
  useEffect(() => { if (!id && plans.length > 0) go(game, 'plan', (live[0] ?? plans[0]).id); }, [id, plans.length]);
  const row = (one) => html`<li key=${one.id} class=${!isLive(one) ? '' : isMine(one) ? 'needs-me' : 'busy'}><a href=${link(game, 'plan', one.id)} class=${one.id === id ? 'on' : ''} aria-current=${one.id === id ? 'page' : undefined}><b>${one.title}</b><small>${[one.category && html`<span class="cat">${one.category}</span>`, KIND[one.kind], ago(one.at)].filter(Boolean).map((part, index) => html`${index > 0 && ' · '}${part}`)}</small>${isLive(one) && html`<${Tag} status=${one.status} />`}</a></li>`;
  const choice = (one) => html`<option value=${one.id}>${one.title}${one.category && ` (${one.category})`}</option>`;
  const finder = html`<div class="finder"><label><${Icon} of="find" /><input type="search" placeholder="기획 찾기" aria-label="기획 찾기" value=${word} onInput=${(event) => setWord(event.target.value)} onKeyDown=${(event) => { if (event.key === 'Escape') setWord(''); if (event.key === 'Enter' && !event.isComposing && fits[0]) go(game, 'plan', (open[0] ?? old[0]).id); }} /></label>${groups.length > 0 && html`<select aria-label="카테고리" value=${kept} onChange=${(event) => setOnly(event.target.value)}><option value="">전체</option>${groups.map((name) => html`<option value=${name}>${name}</option>`)}</select>`}</div>`;
  return html`<div class="screen"><${Head} title="기획" note=${plan ? html`<span class="kind">${KIND[plan.kind]}</span> <span class="same">${plan.title}</span>` : ''}>${which && html`<a class="btn small" href=${link(game, 'plan', id)}><${Icon} of="←" />기획 보기</a>`}<${Turn} to=${link(game, 'plan', waiting[0]?.id ?? '')} count=${waiting.length} />${plans.length > 0 && html`<select class="narrow" aria-label="기획 선택" value=${id} onChange=${(event) => go(game, 'plan', event.target.value)}>${[['진행 중', live], ['승인됨', plans.filter((one) => !isLive(one))]].filter(([, list]) => list.length > 0).map(([name, list]) => html`<optgroup label=${name}>${list.map(choice)}</optgroup>`)}</select>`}</${Head}>
    ${plans.length === 0 ? html`<div class="empty"><h2>기획 없음</h2><p>회의에서 넘긴 내용이 명세와 작업으로 작성됨</p><a class="btn main" href=${link(game, 'meet')}>회의 보기</a></div>`
      : which ? html`<${Proto} key=${which} game=${game} plan=${id} id=${which} />` : html`<div class=${`columns plan ${plan?.docs.length > 0 && !settledOf(plan) ? '' : 'no-doc'}`}><nav class="list plans" aria-label="기획 목록">${finder}${fits.length === 0 && html`<p class="quiet none">맞는 기획 없음</p>`}${open.length > 0 && html`<h2 class="live"><${Icon} of="▶" />진행 중 <small>${open.length}</small></h2><ul>${open.map(row)}</ul>`}${old.length > 0 && html`<h2 class="past-plans"><${Icon} of="✓" />승인됨 <small>${old.length}</small></h2><ul class="old">${old.map(row)}</ul>`}</nav>
        ${plan ? html`<${One} key=${plan.id} game=${game} plan=${plan} tasks=${state.tasks} names=${state.names} />` : html`<${Wait} error=${error} back=${[link(game, 'plan'), '최근 기획']} />`}</div>`}</div>`;
}
