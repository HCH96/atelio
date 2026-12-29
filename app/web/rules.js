// 규칙. 게임 전체 규칙과, 작업이 게임에 합쳐지기까지 무엇을 확인하는지 보고 고친다. 말로 고칠 때는 오른쪽에 대화를 연다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, answersText, api, Ask, Button, clock, go, Head, html, Icon, inGame, link, Say, Sheet, span, Text, useData, useDoc, Wait } from './core.js';
import { SideTalk } from './meet.js';
import { Box, firstOf, parse, Rich } from './paper.js';

const same = (a, b) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
/** AI가 판단하는 단계와 스크립트만 도는 단계 */
const SCRIPT = ['checks', 'merge'];
const WHAT = {
  'write-tests': '완료 조건별 테스트 코드 작성', 'check-tests': '테스트와 완료 조건 대조', implement: '게임 코드 작성',
  review: '변경 코드와 명세 대조', merge: '최신 버전에 합친 뒤 재검사',
};
const LEAD = {
  'write-tests': '구현 전 단계. 테스트할 조건이 없는 작업은 생략', 'check-tests': '테스트를 작성한 AI와 별도 대화에서 검토', implement: '게임 전체 규칙과 명세 기준',
  checks: '실패 시 합치기 중단', review: '구현한 AI와 별도 대화에서 검토. 가벼운 작업은 생략', merge: '한 번에 하나씩, 최신 버전 기준',
};
const MERGE = ['최신 버전에 작업 반영', '자동 검사 재실행', '실패나 충돌 시 구현 단계로 복귀', '커밋 하나로 합치기'].map((text) => ({ text }));
const By = ({ step }) => (SCRIPT.includes(step) ? html`<span class="by script"><${Icon} of="script" />스크립트</span>` : html`<span class="by">AI</span>`);
/** 기준을 더할 수 있는 단계와 그 이름 */
const MORE = { 'write-tests': ['writeTests', '추가 규칙', '예: 난수는 고정값 사용'], 'check-tests': ['checkTests', '추가 실패 기준', '예: 난수를 고정하지 않은 테스트'], review: ['review', '추가 실패 기준', '예: 전투 계산과 그리기를 한 함수에서 처리'] };
const change = (values) => ({ kind: 'rule', action: 'add', target: '', text: '', section: '', step: '', about: '', run: '', stops: [], file: '', code: '', ...values });

/** 그 단계가 지금까지 얼마나 막았는지 */
const Passed = ({ runs, stopped }) => (runs === 0 ? html`<span class="tally-line">실행 기록 없음</span>`
  : stopped > 0 ? html`<span class="tally-line caught"><${Icon} of="ban" />${runs}번 중 ${stopped}번 실패</span>` : html`<span class="tally-line"><${Icon} of="✓" />${runs}번 모두 통과</span>`);

const Title = ({ over, name, tag, lead, children }) => html`<header class="paper-head"><div><small>${over}</small><h2>${name}${tag}</h2></div><span class="row-buttons">${children}</span></header><p class="paper-lead">${lead}</p>`;
const Told = ({ text }) => { const [first, rest] = firstOf(text); return html`<strong><${Rich} text=${first} /></strong>${rest && html`<span><${Rich} text=${rest} /></span>`}`; };

/** 한 줄을 더하거나 고치는 칸 */
function LineForm({ value = '', placeholder, save, drop, close }) {
  const [text, setText] = useState(value);
  return html`<div class="line-form"><textarea rows="2" aria-label=${placeholder} placeholder=${placeholder} value=${text} ref=${(box) => { if (box && !box.dataset.on) { box.dataset.on = '1'; box.focus(); } }} onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => event.stopPropagation()}></textarea>
    <div class="row-buttons"><${Button} small kind="main" disabled=${!text.trim() || text === value} run=${async () => { await save(text); close(); }}>저장</${Button}><button type="button" class="btn small" onClick=${close}>취소</button>${drop && html`<span class="grow"></span><${Button} small run=${async () => { await drop(); close(); }}>삭제</${Button}>`}</div></div>`;
}

// ---- 게임 전체 규칙 ----

/** 맨 앞에 적은 파일 이름은 오른쪽으로 뺀다. */
const placed = (text) => { const [, file, rest] = /^`([^`]+)`\s+(.+)$/s.exec(text) ?? []; return file ? [rest, file] : [text, '']; };

function RulesLeaf({ game, view, put, talkButton }) {
  const { buttons, writing } = useDoc({ doc: { path: 'AGENTS.md', title: '게임 전체 규칙', text: view.text }, save: (text, was) => api(inGame(game, 'rules'), { text, was }) });
  const [adding, setAdding] = useState(false);
  const { lead, parts } = parse(view.text);
  const guards = view.checks.flatMap(({ name, stops }) => stops.filter(({ rule }) => rule).map(({ rule, text }) => ({ name, text, rule: rule.replace(/\s+/g, '') })))
    .concat(view.standard.filter(({ rule }) => rule).map(({ name, text, rule }) => ({ name, text, rule: rule.replace(/\s+/g, ''), compiler: true })));
  const guardOf = (text) => { const flat = text.replace(/\s+/g, ''); return guards.find(({ rule }) => flat.includes(rule)); };
  const coming = (view.offer?.changes ?? []).filter(({ kind }) => kind === 'rule');
  const isPlace = ({ name }) => name === '구조';
  const rows = ({ rows: all }) => all.filter(({ kind }) => kind === 'item');
  const rules = parts.filter((part) => !isPlace(part));
  const all = rules.flatMap(rows);
  const main = rules.find(({ name }) => name === '지킬 것') ?? rules.find((part) => rows(part).length > 0);
  const Rule = ({ text }) => {
    const guard = guardOf(text);
    const next = coming.find(({ action, target }) => action !== 'add' && target && (same(target, text) || text.replace(/\s+/g, '').startsWith(target.replace(/\s+/g, ''))));
    return html`<li class=${next ? 'coming' : ''}><p><${Told} text=${text} />${next?.action === 'edit' && html`<span>→ <${Rich} text=${next.text} /></span>`}</p>${next ? html`<span class="keeper soon">${next.action === 'edit' ? '바뀔 규칙' : '삭제될 규칙'}</span>`
      : guard ? html`<span class="keeper on" title=${`${guard.name} 검사: ${guard.text.replaceAll('`', '')}`}><${Icon} of="script" />${guard.compiler ? '컴파일러 차단' : '자동 검사'}</span>` : html`<span class="keeper" title="스크립트 없음. AI가 읽고 따름">검사 없음</span>`}</li>`;
  };
  return html`<article class="leaf"><${Title} over="모든 작업에 적용" name="게임 전체 규칙" lead="작업 전 AI가 읽는 문서">${buttons}${!writing && talkButton}</${Title}>
    ${writing || html`<div class="paper-facts"><span>지킬 것 <b>${all.length}</b></span><span>자동 검사 <b>${all.filter(({ text }) => guardOf(text) && !guardOf(text).compiler).length}</b></span></div>
    ${rules.length === 0 && html`<${Box} title="지킬 것"><p class="loose quiet">적힌 규칙 없음</p></${Box}>`}
    ${rules.map((part) => html`<section class="box" key=${part.name}><h3>${part.name || '지킬 것'}<small>${rows(part).length || ''}</small><span class="grow"></span>${part === main && !adding && html`<button type="button" class="btn small" onClick=${() => setAdding(true)}><${Icon} of="plus" />추가</button>`}</h3>
      ${part === main && adding && html`<${LineForm} placeholder="예: 적 능력치는 데이터 파일에만 작성" save=${(text) => put({ section: part.name, text })} close=${() => setAdding(false)} />`}
      <ul>${part === main && coming.filter(({ action, section }) => action === 'add' && section !== '구조').map(({ text }) => html`<li class="coming"><p><${Told} text=${text} /></p><span class="keeper soon">추가될 규칙</span></li>`)}${rows(part).map(({ text }) => html`<${Rule} text=${text} />`)}</ul>
      ${part.rows.filter(({ kind }) => kind !== 'item').map(({ text }) => html`<p class="box-foot"><${Rich} text=${text} /></p>`)}</section>`)}
    ${parts.filter(isPlace).map((part) => html`<section class="box" key="구조"><h3>구조<small>${rows(part).length}</small></h3><ul>${rows(part).map(({ text }) => { const [what, file] = placed(text); return html`<li><p><${Told} text=${what} /></p>${file && html`<code>${file}</code>`}</li>`; })}</ul>${part.rows.filter(({ kind }) => kind !== 'item').map(({ text }) => html`<p class="box-foot"><${Rich} text=${text} /></p>`)}</section>`)}
    ${lead && html`<section class="box"><h3>게임 소개</h3><p class="loose"><${Rich} text=${lead.replace(/^무엇을 만드는지:\s*/, '')} /></p></section>`}`}</article>`;
}

// ---- 전체 순서 ----

const OrderLeaf = ({ game, view, talkButton }) => html`<article class="leaf"><${Title} over="검증 절차" name="전체 순서" lead=${`실패한 단계는 자동 재시도. ${view.maxAttempts}번 실패하면 확인 필요로 이동`}>${talkButton}</${Title}>
  <ol class="order">${view.steps.map(({ step, name, ...counts }, index) => html`<li key=${step}><a href=${link(game, 'rules', step)}><i>${index + 1}</i><div><b>${name}</b><p>${step === 'checks' ? view.checks.map(nameOf).join(', ') : WHAT[step]}</p></div><${By} step=${step} /><${Passed} ...${counts} /></a></li>`)}</ol>
  <${Box} title="작업 등급별 차이" count=${3}><ul class="weights"><li><i>가벼움</i><p><strong>리뷰 생략</strong></p></li><li><i>보통</i><p><strong>전체 단계 진행</strong></p></li><li><i>무거움</i><p><strong>시작 전 구현 계획 승인</strong>${view.heavy.length > 0 && html`<span>${view.heavy.map((path, index) => html`${index > 0 && ', '}<code>${path}</code>`)} 변경 시 항상 적용</span>`}</p></li></ul></${Box}></article>`;

// ---- 자동 검사 ----

/** 묶음 제목과 겹치는 짧은 이름만 화면에서 풀어 쓴다. */
const nameOf = ({ name }) => ({ 규칙: '규칙 검사', 테스트: '전체 테스트' })[name] ?? name;

/** 이름, 찾는 문제, 명령, 코드를 직접 적는 칸 */
function CheckForm({ check, put, close }) {
  const [form, setForm] = useState({ name: check?.name ?? '', run: check?.run ?? '', stops: check?.stops.map(({ text }) => text).join('\n') ?? '', code: check?.code ?? '' });
  const [dropping, setDropping] = useState(false);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const keep = (event) => { if (event.key !== 'Escape') event.stopPropagation(); };
  const save = async () => {
    const lines = form.stops.split('\n').map((line) => line.trim()).filter(Boolean);
    // 규칙과 이어진 것은 글을 다듬어도 이어 둔다.
    const stops = lines.map((text, index) => ({ text, rule: (check?.stops.find((one) => one.text === text) ?? (lines.length === check?.stops.length ? check.stops[index] : undefined))?.rule ?? '' }));
    await put({ kind: 'check', action: check ? 'edit' : 'add', target: check?.name ?? '', text: form.name, about: check?.about ?? '', run: form.run, stops, code: check?.code !== undefined && form.code !== check.code ? form.code : '' });
    close();
  };
  return html`<div class="check-form"><label><b>이름</b><input type="text" value=${form.name} onInput=${set('name')} onKeyDown=${keep} /></label><label><b>실행 명령</b><input type="text" class="command" placeholder="node checks/이름.mjs" value=${form.run} onInput=${set('run')} onKeyDown=${keep} /></label>
    <label><b>검사 항목</b><textarea rows=${Math.max(3, form.stops.split('\n').length)} placeholder="한 줄에 하나" value=${form.stops} onInput=${set('stops')} onKeyDown=${keep}></textarea></label>
    ${check?.code !== undefined && html`<label><b>스크립트</b><textarea class="code" rows="14" spellcheck="false" value=${form.code} onInput=${set('code')} onKeyDown=${keep}></textarea></label>`}
    <p class="quiet">명령이나 스크립트 변경 시 현재 게임에서 먼저 실행. 실패하면 저장 안 함</p>
    ${dropping ? html`<div class="notice"><p>${nameOf(check)} 제거. 다음 작업부터 실행 안 함</p><div class="row-buttons"><${Button} small run=${async () => { await put({ kind: 'check', action: 'drop', target: check.name }); close(); }}>검사 제거</${Button}><button type="button" class="btn small" onClick=${() => setDropping(false)}>취소</button></div></div>`
      : html`<div class="row-buttons"><${Button} kind="main" disabled=${!form.name.trim() || !form.run.trim()} run=${save}>저장</${Button}><button type="button" class="btn" onClick=${close}>취소</button>${check && html`<span class="grow"></span><button type="button" class="btn" onClick=${() => setDropping(true)}>제거</button>`}</div>`}</div>`;
}

/** 말로 부탁해 검사를 만드는 창. 만든 것은 현재 게임에 돌려 본 결과와 함께 보이고, 추가를 눌러야 들어간다. 닫아도 계속 만든다. */
function Maker({ game, name, ask = '', id: known, put, close }) {
  const [id, setId] = useState(known);
  const [text, setText] = useState(ask);
  const [typing, setTyping] = useState(false);
  const box = useRef();
  const { data: talk, error } = useData(id ? inGame(game, `meet/${id}`) : undefined);
  const path = inGame(game, `meet/${id}`);
  const applied = talk?.offer?.state === 'applied';
  useEffect(() => { if (applied) close(); }, [applied]);
  useEffect(() => { box.current?.focus(); }, []);
  const say = (words) => api(`${path}/say`, { text: words });
  const title = name ? `${/터$|검사$/.test(name) ? name : `${name} 검사`} 만들기` : '검사 추가';
  const make = async () => setId((await api(inGame(game, 'meet'), { text, about: { kind: 'rules', id: '규칙', title: '자동 검사', make: name || '새 검사' } })).id);
  const drop = async () => { await api(`${path}/offer/drop`, {}); close(); };
  const Steps = ({ now = -1 }) => html`<ol class="make-steps">${['스크립트 작성', '현재 게임에서 실행', '결과 확인 후 추가'].map((step, index) => html`<li class=${index === now ? 'now' : index < now ? 'past' : ''}><i>${index < now ? html`<${Icon} of="✓" />` : index + 1}</i><b>${step}</b>${index === now && html`<span class="mark run"><${Icon} of="▶" /> ${talk?.progress ?? '준비 중'}</span>`}</li>`)}</ol>`;
  if (typing) return html`<${Sheet} kind="small" title="검사 추가" close=${close}><${CheckForm} put=${put} close=${close} /></${Sheet}>`;
  if (!id) return html`<${Sheet} kind="small" title=${title} close=${close} foot=${html`<button type="button" class="link" onClick=${() => setTyping(true)}>명령 직접 입력</button><span class="grow"></span><button type="button" class="btn" onClick=${close}>취소</button><${Button} kind="main" disabled=${!text.trim()} run=${make}>만들기</${Button}>`}>
    <section><h3>찾을 문제</h3><textarea ref=${box} rows="4" aria-label="찾을 문제" placeholder="예: 데이터 파일 밖에 적힌 적 능력치" value=${text} onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => { if (event.key !== 'Escape') event.stopPropagation(); }}></textarea></section>
    <section><h3>진행 순서</h3><${Steps} /></section></${Sheet}>`;
  if (!talk) return html`<${Sheet} kind="small" title=${title} close=${close}><${Wait} error=${error} /></${Sheet}>`;
  const { status, offer, said } = talk;
  const asked = said.findLast(({ who }) => who === 'me');
  const answer = said.findLast(({ who }) => who === 'ai');
  const busy = status === 'thinking';
  const open = !busy && offer?.state === 'open' ? offer : undefined;
  const checks = open?.changes.filter(({ kind, action }) => kind === 'check' && action !== 'drop') ?? [];
  const others = open?.changes.filter((one) => !checks.includes(one)) ?? [];
  const failed = open?.failed;
  const foot = busy ? html`<span class="quiet">창을 닫아도 계속 진행</span><span class="grow"></span><button type="button" class="btn" onClick=${close}>닫기</button>`
    : html`<span class="grow"></span><${Button} run=${drop}>삭제</${Button}>${failed ? html`<${Button} kind="main" run=${() => say('실행 결과를 보고, 현재 게임이 통과하게 검사를 조정해 줘.')}>통과하도록 수정</${Button}>` : open && html`<${Button} kind="main" run=${() => api(`${path}/offer/apply`, {})}>검사 추가</${Button}>`}`;
  return html`<${Sheet} kind="small" title=${title} close=${close} foot=${foot}>
    <section><h3>요청</h3><${Text} source=${asked.text} /></section>
    ${busy && html`<section><h3>진행 순서</h3><${Steps} now=${/검사 실행/.test(talk.progress ?? '') ? 1 : 0} /></section>`}
    ${status === 'failed' && html`<div class="notice"><p class="mark stuck"><${Icon} of="■" /> ${talk.error}${talk.retryAt ? ` (${clock(talk.retryAt)}쯤)` : ''}</p><${Button} small run=${() => api(`${path}/retry`, {})}>재시도</${Button}></div>`}
    ${open && html`<section><h3>현재 게임 실행 결과</h3>${failed ? html`<div class="made-run bad"><p class="mark stuck long"><${Icon} of="■" /> ${failed.check ? '실패' : failed.text}</p>${failed.check && html`<pre>${failed.text}</pre>`}</div>` : open.passed ? html`<p class="made-run mark done"><${Icon} of="✓" /> 통과<small>${span(open.passed.took)}</small></p>` : html`<p class="made-run quiet">추가할 때 실행</p>`}</section>
      ${checks.map(({ text: made, target, stops, run, file, code }) => html`<section><h3>${made || target}</h3><ul class="made-stops">${stops.map((one) => html`<li><${Rich} text=${one.text} /></li>`)}</ul>${code ? html`<details class="made-code"><summary><code>${file}</code></summary><pre>${code}</pre></details>` : html`<p class="made-code"><code>${run}</code></p>`}</section>`)}
      ${others.length > 0 && html`<section><h3>함께 변경</h3><ul class="made-stops">${others.map(({ kind, action, target, text: next }) => html`<li><small>${{ rule: '규칙', check: '검사', criteria: '기준' }[kind]} ${{ add: '추가', edit: '편집', drop: '제거' }[action]}</small> <${Rich} text=${action === 'drop' ? target : next} /></li>`)}</ul></section>`}`}
    ${!busy && answer && html`<section><h3>AI 설명</h3><${Text} source=${answer.text} /></section>`}
    ${status === 'asking' ? html`<${Ask} key=${said.length} keep=${id} questions=${answer.questions} send=${(answers) => say(answersText(answers))} />` : !busy && html`<${Say} key=${said.length} rows=${1} kind="" label="보내기" placeholder="수정할 내용 입력" send=${say} />`}</${Sheet}>`;
}

function Check({ game, check, edit }) {
  const { tried } = check;
  return html`<li class="check"><p><strong>${nameOf(check)}</strong><span>${check.stops.length > 0 ? html`<${Rich} text=${check.stops.map(({ text }) => text).join(', ')} />` : '검사 항목 미입력'}</span><code>${check.run}</code></p><${Passed} ...${check} />
    <${Button} small disabled=${tried?.running} title="현재 게임에서 실행" run=${() => api(inGame(game, 'rules/try'), { name: check.name })}><${Icon} of=${tried?.running ? '▶' : 'play'} />${tried?.running ? '실행 중' : '실행'}</${Button}><button type="button" class="btn small" onClick=${edit}><${Icon} of="edit" />편집</button>
    ${tried && !tried.running && html`<div class=${`trial ${tried.ok ? '' : 'bad'}`}><p class=${`mark ${tried.ok ? 'done' : 'stuck'}`}><${Icon} of=${tried.ok ? '✓' : '■'} /> 현재 게임 ${tried.ok ? '통과' : '실패'}<small>${ago(tried.at)}${tried.took ? ` · ${span(tried.took)}` : ''}</small></p>${tried.text && html`<pre>${tried.text}</pre>`}</div>`}</li>`;
}

/** 검사 스크립트가 따로 없는 린터와 화면 분리. 컴파일러가 막는지, 다른 검사에 들어 있는지, 쓰지 않는지 */
const Standard = ({ name, text, by, check, files }) => html`<li class="check"><p><strong>${name}</strong><span>${text}</span>${files && html`<code>${files.join(', ')}</code>`}</p>
  <span class="tally-line">${by === 'none' ? '사용 안 함' : html`<${Icon} of="✓" />${by === 'compiler' ? '컴파일러가 빌드할 때 차단' : `‘${check}’ 검사에 포함`}`}</span></li>`;
const GROUPS = [['static', '정적 검사', '코드만 분석'], ['build', '빌드', ''], ['test', '테스트', '게임 코드 실행']];
const MAKING = { thinking: ['▶', 'run', '만드는 중'], asking: ['?', 'ask', '답변 필요'], failed: ['■', 'stuck', '멈춤'], ready: ['?', 'ask', '확인 필요'] };
function ChecksLeaf({ game, view, step, put, talkButton }) {
  const [sheet, setSheet] = useState(); // { edit } | { name, ask, id }
  const close = () => setSheet(undefined);
  const making = (one) => { const [sign, tone, word] = MAKING[one.status]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${word}</span><button type="button" class="btn small" onClick=${() => setSheet({ name: one.name === '새 검사' ? '' : one.name, id: one.id })}>열기</button>`; };
  const when = [['구현 직후', '실패 시 AI가 수정 후 재검사'], ['합치기 직전', '최신 버전에서 재검사']];
  return html`<article class="leaf"><${Title} over="검증 절차 · 4단계" name=${step.name} tag=${html`<${By} step="checks" />`} lead=${LEAD.checks}><button type="button" class="btn small main" onClick=${() => setSheet({})}><${Icon} of="plus" />검사 추가</button>${talkButton}</${Title}>
    ${GROUPS.map(([type, title, note]) => { const own = view.checks.filter((check) => check.type === type); return (own.length > 0 || type === 'static') && html`<section class="box checks" key=${type}><h3>${title}<small>${note}</small></h3><ul>${own.map((check) => html`<${Check} key=${check.name} game=${game} check=${check} edit=${() => setSheet({ edit: check })} />`)}
      ${type === 'static' && view.making.map((one) => html`<li key=${one.id}><p><strong>${one.name}</strong></p>${making(one)}</li>`)}
      ${type === 'static' && view.standard.map((one) => html`<${Standard} key=${one.name} ...${one} />`)}</ul></section>`; })}
    <section class="box checks"><h3>실행 시점</h3><ul>${when.map(([name, text]) => html`<li><p><strong>${name}</strong><span>${text}</span></p><span class="tally-line"><${Icon} of="✓" />항상 실행</span></li>`)}
      <li><p><strong>직접 커밋</strong><span>${view.hook === 'other' ? '다른 커밋 훅 사용 중' : '터미널, 다른 깃 프로그램. 실패 시 커밋 중단'}</span></p><span class="tally-line">${view.hook === 'on' ? html`<${Icon} of="✓" />켜짐` : '꺼짐'}</span>${view.hook !== 'other' && html`<${Button} small run=${() => api(inGame(game, 'rules/hook'), { on: view.hook !== 'on' })}>${view.hook === 'on' ? '끄기' : '켜기'}</${Button}>`}</li></ul></section>
    <${Blocked} game=${game} step=${step} />
    ${sheet?.edit ? html`<${Sheet} kind="small" title=${`${nameOf(sheet.edit)} 편집`} close=${close}><${CheckForm} check=${sheet.edit} put=${put} close=${close} /></${Sheet}>` : sheet && html`<${Maker} game=${game} ...${sheet} put=${put} close=${close} />`}</article>`;
}

// ---- 나머지 단계 ----

/** 최근에 막은 것. 무엇을 잡아냈는지 보면 기준이 쓸모 있는지 안다. */
const Blocked = ({ game, step }) => step.blocked.length > 0 && html`<section class="box"><h3>최근 실패<small>${step.stopped}</small></h3><ul>${step.blocked.map(({ task, title, gone, at, reason }) => html`<li key=${`${task}${at}`} class="stopped-row"><p><strong>${gone ? title : html`<a href=${link(game, 'work', task)}>${title}</a>`}</strong>${reason && (reason.length > 90 ? html`<details><summary>${reason.replaceAll('`', '').slice(0, 90)}…</summary><${Rich} text=${reason} /></details>` : html`<span><${Rich} text=${reason} /></span>`)}</p><small>${ago(at)}</small></li>`)}</ul></section>`;

function Criteria({ title, example, list, step, put }) {
  const [open, setOpen] = useState(); // 고치는 줄의 글. 새 줄은 빈 글자
  const close = () => setOpen(undefined);
  const send = (action, target) => (text) => put({ kind: 'criteria', step, action, target, text: action === 'drop' ? '' : text });
  return html`<section class="box"><h3>${title}<small>${list.length || ''}</small><span class="grow"></span>${open === undefined && html`<button type="button" class="btn small" onClick=${() => setOpen('')}><${Icon} of="plus" />추가</button>`}</h3>
    ${open === '' && html`<${LineForm} placeholder=${example} save=${send('add', '')} close=${close} />`}
    ${list.length === 0 && open === undefined && html`<p class="loose quiet">추가한 기준 없음</p>`}
    ${list.length > 0 && html`<ul>${list.map((text) => (open === text ? html`<li class="editing" key=${text}><${LineForm} value=${text} placeholder="기준" save=${send('edit', text)} drop=${send('drop', text)} close=${close} /></li>` : html`<li key=${text}><p><${Told} text=${text} /></p><button type="button" class="btn small" onClick=${() => setOpen(text)}><${Icon} of="edit" />편집</button></li>`))}</ul>`}</section>`;
}

const MODELS = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' };
function StepLeaf({ game, view, step, number, put, talkButton }) {
  const basics = step.step === 'merge' ? MERGE : view.basics[step.step];
  const more = MORE[step.step];
  const judges = ['check-tests', 'review'].includes(step.step);
  return html`<article class="leaf"><${Title} over=${`검증 절차 · ${number}단계`} name=${step.name} tag=${html`<${By} step=${step.step} />`} lead=${LEAD[step.step]}>${talkButton}</${Title}>
    <div class="paper-facts">${step.model && html`<span title="설정에서 변경">모델 <b><a href=${link(game, 'settings')}>${MODELS[step.model] ?? step.model}</a></b></span>`}<span>실행 <b>${step.runs}번</b></span><span>실패 <b>${step.stopped}번</b></span></div>
    <section class="box"><h3>${judges ? '실패 기준' : step.step === 'merge' ? '진행 순서' : '기본 규칙'}<small>${basics.length}</small></h3><ul>${basics.map(({ text }, index) => html`<li key=${text}><i>${index + 1}</i><p><strong><${Rich} text=${text} /></strong></p></li>`)}</ul>${basics[0].full && html`<details class="box-foot"><summary>AI 지시문 원문</summary><ol class="full">${basics.map(({ full }) => html`<li><${Rich} text=${full} /></li>`)}</ol></details>`}</section>
    ${more && html`<${Criteria} title=${more[1]} example=${more[2]} list=${view.criteria[more[0]] ?? []} step=${more[0]} put=${put} />`}
    ${step.step === 'implement' && html`<section class="box"><h3>추가 규칙</h3><ul><li><p><strong>게임 전체 규칙</strong></p><a class="btn small" href=${link(game, 'rules')}>규칙 보기</a></li></ul></section>`}
    <${Blocked} game=${game} step=${step} /></article>`;
}

// ---- 화면 ----

export function RulesPage({ game, state, id = 'rules' }) {
  const { data: view, error } = useData(inGame(game, 'rules'));
  const [talking, setTalking] = useState(); // { key }
  useEffect(() => { setTalking(undefined); }, [game]);
  if (!view) return html`<div class="screen"><${Head} title="규칙" /><${Wait} error=${error} /></div>`;
  const now = id === 'rules' || id === 'order' || view.steps.some(({ step }) => step === id) ? id : 'rules';
  const index = view.steps.findIndex(({ step }) => step === now);
  const name = now === 'rules' ? '게임 전체 규칙' : now === 'order' ? '전체 순서' : view.steps[index].name;
  const about = { kind: 'rules', id: '규칙', title: name };
  const put = (values) => api(inGame(game, 'rules/change'), { change: change(values), stamp: view.stamp });
  const going = state.ruleTalks.filter((one) => !one.about.make).length;
  const talkButton = !talking && html`<button type="button" class="btn small" title=${going > 0 ? `진행 중인 대화 ${going}개` : ''} onClick=${() => setTalking({ key: Date.now() })}><${Icon} of="meet" />대화${going > 0 && html` <b>${going}</b>`}</button>`;
  const structure = parse(view.text).parts;
  const items = (test) => structure.filter(({ name: part }) => test(part)).reduce((sum, { rows }) => sum + rows.filter(({ kind }) => kind === 'item').length, 0);
  const places = items((part) => part === '구조');
  const entries = [['rules', '게임 전체 규칙', `${places > 0 ? `구조 ${places} · ` : ''}지킬 것 ${items((part) => part !== '구조')}`], ['order', '전체 순서', `${view.steps.length}단계`], ...view.steps.map(({ step, name: title }, at) => [step, title, html`<${By} step=${step} />`, at + 1])];
  const pick = (key) => (key === 'rules' ? go(game, 'rules') : go(game, 'rules', key));
  const tab = ([key, title, note, number]) => html`<div key=${key}><button type="button" class=${key === now ? 'on' : ''} aria-current=${key === now ? 'true' : undefined} onClick=${() => pick(key)}><b>${number && html`<i>${number}</i>`}${title}</b><small>${note}</small></button></div>`;
  return html`<div class="screen"><${Head} title="규칙" note="게임 전체 규칙과 검증 절차">${view.running && html`<span class="quiet">루프 실행 중. 변경 내용은 다음 실행부터 적용</span>`}</${Head}>
    <div class="rules-body">
      <div class="rules-seat"><div class="paper-list"><select aria-label="규칙과 단계 선택" value=${now} onChange=${(event) => pick(event.target.value)}>${entries.map(([key, title, note, number]) => html`<option value=${key}>${number ? `${number} ` : ''}${title} ${typeof note === 'string' ? `(${note})` : SCRIPT.includes(key) ? '(스크립트)' : '(AI)'}</option>`)}</select>
        <nav class="paper-nav rules-nav" aria-label="규칙 목차">${tab(entries[0])}<h3>검증 절차</h3>${entries.slice(1).map(tab)}</nav>
        ${now === 'rules' ? html`<${RulesLeaf} key=${game} game=${game} view=${view} put=${put} talkButton=${talkButton} />` : now === 'order' ? html`<${OrderLeaf} key="order" game=${game} view=${view} talkButton=${talkButton} />`
          : now === 'checks' ? html`<${ChecksLeaf} key="checks" game=${game} view=${view} step=${view.steps[index]} put=${put} talkButton=${talkButton} />`
            : html`<${StepLeaf} key=${now} game=${game} view=${view} step=${view.steps[index]} number=${index + 1} put=${put} talkButton=${talkButton} />`}</div></div>${talking && html`<${SideTalk} key=${talking.key} game=${game} state=${state} about=${about} close=${() => setTalking(undefined)} />`}</div></div>`;
}
