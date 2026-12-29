// 회의. 클로드와 자유롭게 이야기하고, 정해진 것은 옆에 모아 하나씩 넘긴다. 기능이나 작업 옆에 여는 대화도 같은 것이다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, answersText, api, Ask, Button, clock, go, Head, html, Icon, inGame, Lines, link, LOBBY, Say, Text, Turn, useData, Wait } from './core.js';
import { Proto, ProtoCard } from './proto.js';

const TONE = { thinking: ['▶', 'run', '답변 중'], asking: ['?', 'ask', '질문'], failed: ['■', 'stuck', '멈춤'] };
export const Dot = ({ status }) => { const [sign, tone, name] = TONE[status] ?? []; return sign ? html`<span class=${`mark ${tone}`} title=${name}><${Icon} of=${sign} /> ${name}</span>` : null; };
const TO = { feature: '새 기능', fix: '수정', note: '기록' };
const NEXT = { feature: '새 기능 기획', fix: '수정 기획', note: '기록만' };
const TELL = { feature: '기획에서 명세와 작업 작성', fix: '기획에서 원인 확인 후 수정 작업 작성', note: '기획 문서에만 기록' };
const SENT = { feature: '새 기능으로 전달됨', fix: '수정으로 전달됨', note: '기록됨' };

/** 정해진 것 하나. 넘길 곳을 고르거나 그냥 둔다. */
function Decided({ game, meet, item }) {
  const path = inGame(game, `meet/${meet}/decided/${item.id}`);
  const [text, setText] = useState();
  const target = item.to === 'note' ? link(game, 'features', item.target || 'notes') : link(game, 'plan', item.target);
  const [open, setOpen] = useState(false);
  // 넘긴 것은 한 줄로 줄인다. 어디로 갔는지만 알면 된다.
  if (item.to) return html`<li class="decided sent"><a href=${target} title=${item.text}><span class="mark done"><${Icon} of="✓" /><span class="sr">${SENT[item.to]}</span></span><span class="kind">${TO[item.to]}</span><b><span class="id">${item.id}</span> ${item.text}</b><${Icon} of="›" /></a></li>`;
  return html`<li class="decided">
    ${text === undefined ? html`<p class="decided-top"><span class="id">${item.id}</span><span class="grow"></span><button type="button" class="icon" title="편집" aria-label="편집" onClick=${() => setText(item.text)}><${Icon} of="edit" /></button><button type="button" class="icon" title="삭제. 이 결정만 목록에서 사라지고 대화는 유지" aria-label="삭제" onClick=${() => api(`${path}/drop`, {})}><${Icon} of="×" /></button></p>${open ? html`<${Text} source=${item.text.replace(/ - (?=[^ ]{1,12}: )/g, '\n- ')} />` : html`<p class="decided-text">${item.text}</p>`}${open && item.why && html`<small>${item.why}</small>`}${(item.text.length > 40 || item.why) && html`<button type="button" class="text-button quiet" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? '접기' : '자세히'}</button>`}` : html`<textarea rows="4" aria-label="결정 사항 수정" value=${text} onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => event.stopPropagation()}></textarea>`}
    ${text !== undefined ? html`<div class="row-buttons"><${Button} small kind="main" run=${async () => { await api(path, { text }); setText(undefined); }}>저장</${Button}><button type="button" class="btn small" onClick=${() => setText(undefined)}>취소</button></div>`
      : game !== LOBBY && html`<div class="hand"><small>다음 단계</small>${Object.entries(NEXT).map(([to, name]) => html`<${Button} small kind=${item.hint === to ? 'hint' : ''} title=${item.hint === to ? `AI 추천. ${TELL[to]}` : TELL[to]} run=${() => api(`${path}/hand`, { to })}>${name}${item.hint === to && html`<em>추천</em>`}</${Button}>`)}</div>`}</li>`;
}

export function DecidedList({ game, talk }) {
  const open = talk.decided.filter(({ to }) => !to);
  const sent = talk.decided.filter(({ to }) => to);
  return html`<section class="decided-list"><header><h2>결정 사항</h2>${open.length > 0 && html`<small>${open.length}</small>`}</header>
    ${talk.decided.length === 0 && html`<p class="quiet">회의에서 결정한 내용이 표시됨</p>`}
    ${open.length > 0 && html`<ul>${open.map((item) => html`<${Decided} key=${item.id} game=${game} meet=${talk.id} item=${item} />`)}</ul>`}${sent.length > 0 && html`<h3>전달됨 <small>${sent.length}</small></h3><ul class="sent-list">${sent.map((item) => html`<${Decided} key=${item.id} game=${game} meet=${talk.id} item=${item} />`)}</ul>`}</section>`;
}

const KINDS = { rule: '규칙', check: '검사', criteria: '기준' };
/** 규칙 대화에서 AI가 올린 변경. 적용을 눌러야 파일이 바뀐다. */
function OfferBox({ game, talk }) {
  const { changes, state, failed } = talk.offer;
  const path = inGame(game, `meet/${talk.id}`);
  if (state !== 'open') return html`<p class=${`mark ${state === 'applied' ? 'done' : 'wait'}`}><${Icon} of=${state === 'applied' ? '✓' : '×'} /> 변경 ${changes.length}개 ${state === 'applied' ? '적용됨. 다음 작업부터 반영' : '취소됨'}</p>`;
  const busy = talk.status === 'thinking';
  return html`<section class="offer-box"><h3>변경 사항 ${changes.length}개</h3><ul>${changes.map(({ kind, action, target, text, stops, code }) => html`<li><em>${KINDS[kind]}</em><div>${action !== 'add' && html`<small>${action === 'edit' ? '편집' : '삭제'}</small>`}${action === 'edit' && kind !== 'check' && html`<del>${target.replaceAll('`', '')}</del>`}<${Text} source=${action === 'drop' ? target : text || target} />
      ${stops.length > 0 && html`<ul>${stops.map((one) => html`<li><${Text} source=${one.text} /></li>`)}</ul>`}${code && html`<details><summary>검사 코드 ${code.trimEnd().split('\n').length}줄</summary><pre>${code}</pre></details>`}</div></li>`)}</ul>
    ${failed && html`<div class="offer-failed"><p class="mark stuck long"><${Icon} of="■" /> ${failed.check ? `현재 게임에서 ‘${failed.check}’ 검사 실패` : failed.text}</p>${failed.check && html`<pre>${failed.text}</pre>`}<${Button} small disabled=${busy} run=${() => api(`${path}/say`, { text: '실행 결과를 보고, 현재 게임이 통과하게 변경을 조정해 줘.' })}>통과하도록 수정</${Button}></div>`}
    <div class="row-buttons"><${Button} small kind="main" disabled=${busy} run=${() => api(`${path}/offer/apply`, {})}>${failed ? '다시 적용' : '적용'}</${Button}><${Button} small disabled=${busy} run=${() => api(`${path}/offer/drop`, {})}>취소</${Button}>${talk.offer.passed && html`<small class="mark done"><${Icon} of="✓" /> 현재 게임 통과</small>`}</div></section>`;
}

/** 대화 칸. 회의 화면과 옆에 여는 대화가 함께 쓴다. */
export function Talking({ game, talk, placeholder = '메시지 입력' }) {
  const path = inGame(game, `meet/${talk.id}`);
  const say = (text) => api(`${path}/say`, { text });
  const asks = talk.status === 'asking' ? talk.said.at(-1)?.questions ?? [] : [];
  return html`<div class="talking"><div class="talk-body"><${Lines} said=${talk.said} status=${talk.status} live=${talk.live} progress=${talk.progress}>
      ${asks.length > 0 && html`<${Ask} key=${talk.said.length} keep=${talk.id} questions=${asks} send=${(answers) => say(answersText(answers))} />`}
      ${talk.offer && html`<${OfferBox} game=${game} talk=${talk} />`}
      ${talk.status === 'failed' && html`<div class="notice"><p class="mark stuck"><${Icon} of="■" /> ${talk.error}${talk.retryAt ? ` (${clock(talk.retryAt)}쯤)` : ''}</p><${Button} small run=${() => api(`${path}/retry`, {})}>재시도</${Button}></div>`}</${Lines}></div>
    <footer>${talk.status === 'thinking' ? html`<${Say} disabled rows=${2} kind="" placeholder="답변 중. 미리 작성 가능" label="보내기" keep=${`meet ${talk.id}`} send=${say} />` : html`<${Say} key="on" rows=${2} focus=${asks.length === 0} kind=${asks.length > 0 ? '' : 'main'} placeholder=${placeholder} label="보내기" keep=${`meet ${talk.id}`} send=${say} />`}</footer></div>`;
}

export function Meet({ game, state, id, more: which }) {
  const now = id ?? undefined;
  const { data: talk, error } = useData(now && now !== 'new' ? inGame(game, `meet/${now}`) : undefined);
  const { meets } = state;
  const { data: known } = useData(meets.length === 0 && game !== LOBBY ? inGame(game, 'features') : undefined);
  const blank = game === LOBBY || known?.groups.length === 0;
  // 처음 열면 하던 회의가 바로 나온다.
  useEffect(() => { if (!id && meets.length > 0) go(game, 'meet', meets[0].id); }, [id, meets.length]);
  const waiting = meets.filter((one) => ['asking', 'failed'].includes(one.status) && !one.retryAt && one.id !== id);
  const fresh = id === 'new' || meets.length === 0;
  const pick = html`<select class="narrow" aria-label="회의 선택" value=${id} onChange=${(event) => go(game, 'meet', event.target.value)}><option value="new">새 회의</option>${meets.map((one) => html`<option value=${one.id}>${one.title}</option>`)}</select>`;
  return html`<div class="screen"><${Head} title="회의" note=${talk?.about && !which ? html`<a class="about-tag" href=${talk.about.kind === 'rules' ? link(game, 'rules') : link(game, talk.about.kind === 'feature' ? 'features' : 'work', talk.about.id)}>${talk.about.id} ${talk.about.title}</a>` : talk ? html`<span class="same">${talk.title}</span>` : game === LOBBY ? '프로젝트 없음' : ''}>${talk?.protos?.length > 0 && html`<span class="seg" role="group" aria-label="보기"><a class=${which ? '' : 'on'} href=${link(game, 'meet', id)}>대화</a><a class=${which ? 'on' : ''} href=${link(game, 'meet', id, which ?? talk.protos.at(-1).id)}>프로토타입</a></span>`}<${Turn} to=${link(game, 'meet', waiting[0]?.id ?? '')} count=${waiting.length} />${pick}<button type="button" class="btn small" disabled=${fresh} title="Ctrl+N" onClick=${() => go(game, 'meet', 'new')}><${Icon} of="plus" />새 회의</button></${Head}>
    ${which ? html`<${Proto} key=${which} game=${game} meet=${id} id=${which} />` : html`<div class=${`columns meet ${meets.length === 0 ? 'first' : ''}`}><nav class="list" aria-label="회의 목록"><ul>${meets.map((one) => html`<li key=${one.id}><a href=${link(game, 'meet', one.id)} class=${one.id === id ? 'on' : ''}><b>${one.title}</b><small>${one.about && html`<span class="id">${one.about.id}</span>`}${ago(one.at)}${one.open > 0 && html`<span>결정 ${one.open}</span>`}</small>${one.proto === 'thinking' && one.status !== 'asking' ? html`<${Dot} status="thinking" />` : TONE[one.status] ? html`<${Dot} status=${one.status} />` : one.proto === 'ready' && html`<span class="quiet" title="프로토타입 준비됨"><${Icon} of="proto" /></span>`}</a></li>`)}</ul></nav>
      ${fresh ? html`<section class="main-pane first-word"><div><h2>${blank ? '새 게임' : '새 회의'}</h2><p class="quiet">${blank ? `만들 게임을 한 줄로 입력. ${game === LOBBY ? '프로토타입을 해 본 뒤 새 프로젝트로 시작 가능' : '결정한 내용은 기획으로 전달'}` : '게임 문서와 코드를 읽고 답변. 파일 변경 없음'}</p>
          <${Say} focus rows=${4} label="시작" placeholder=${blank ? '예: 어두운 숲에서 등불 하나로 버티는 게임. 빛이 곧 체력이면 좋겠어' : '예: 보스전이 지루함. 패턴을 늘릴지 시간을 줄일지'} keep="meet new" send=${async (text) => { const made = await api(inGame(game, 'meet'), { text }); go(game, 'meet', made.id); }} /></div></section>`
        : !talk ? html`<${Wait} error=${error} back=${[link(game, 'meet'), '최근 회의']} />` : html`<section class="main-pane"><${Talking} key=${talk.id} game=${game} talk=${talk} /></section><aside class="pane"><${DecidedList} game=${game} talk=${talk} /><${ProtoCard} game=${game} talk=${talk} /></aside>`}</div>`}</div>`;
}

/** 규칙 대화를 처음 열었을 때 고르는 일. 누르면 입력칸의 머리말이 된다. */
const STARTS = [['plus', '규칙 추가', '예: 적 능력치는 데이터 파일에만 작성'], ['script', '자동 검사 만들기', '예: 이미지 파일 이름 규칙 확인'], ['edit', '기존 규칙 수정', '예: 너무 엄격한 기준 완화']];
const ASIDE = { feature: ['이 기능', '이 기능의 문서와 코드를 읽고 답변', '›'], task: ['이 작업', '이 작업의 문서와 기록을 읽고 답변', '←'], rules: ['규칙', 'AI가 변경안 작성. 적용 전까지 반영 안 됨', '›'] };
/** 기능이나 작업, 규칙을 보다가 그 자리에서 여는 대화. 기능과 작업의 대화는 회의 목록에도 남고, 규칙 대화는 고치고 나면 끝난다. */
export function SideTalk({ game, state, about, close }) {
  const [name, hint, arrow] = ASIDE[about.kind];
  const rules = about.kind === 'rules';
  const known = (rules ? state.ruleTalks : state.meets).filter((one) => one.about?.id === about.id && !one.about.make);
  const [id, setId] = useState(() => (rules ? undefined : known[0]?.id));
  const { data: talk } = useData(id ? inGame(game, `meet/${id}`) : undefined);
  const box = useRef();
  const [start, setStart] = useState();
  // 고친 결과를 잠깐 보인 뒤 닫는다.
  const over = rules && talk?.ended !== undefined;
  useEffect(() => { if (!over) return; const wait = setTimeout(close, 1500); return () => clearTimeout(wait); }, [over]);
  // 답을 다 봤고 바꿀 것도 없는 규칙 대화는 자리를 뜨면 끝난다.
  const seen = useRef();
  if (talk) seen.current = talk;
  useEffect(() => () => { const last = seen.current; if (rules && id && last?.id === id && last.ended === undefined && last.status === 'ready' && last.offer?.state !== 'open') api(inGame(game, `meet/${id}/end`), { idle: true }).catch(() => {}); }, [id]);
  const more = rules ? '새 대화, 진행 중인 대화' : '새 대화, 지난 대화';
  return html`<aside class="side-talk" ref=${box} aria-label=${`${about.title} 대화`}><header><div><b>${name} 대화</b></div>
      ${rules && talk && !over && html`<${Button} small disabled=${talk.status === 'thinking'} title=${talk.offer?.state === 'open' ? '적용하지 않은 변경은 취소됨' : ''} run=${async () => { await api(inGame(game, `meet/${id}/end`), {}); close(); }}>대화 종료</${Button}>`}${id && html`<button type="button" class="icon" title=${more} aria-label=${more} onClick=${() => { setStart(undefined); setId(undefined); }}><${Icon} of="plus" /></button>`}<button type="button" class="icon" title="대화 접기" aria-label="대화 접기" onClick=${close}><${Icon} of=${arrow} /></button></header>
    ${!id ? html`<div class="talk-first"><div class="talk-start"><div><h2>${rules ? '무엇을 바꿀지 선택' : '새 대화'}</h2><p class="quiet">${hint}</p></div>
        ${rules && html`<ul class="starts">${STARTS.map(([icon, title, example]) => html`<li key=${title}><button type="button" aria-pressed=${start === title} onClick=${() => setStart(start === title ? '' : title)}><${Icon} of=${icon} /><span><b>${title}</b><small>${example}</small></span></button></li>`)}</ul>`}
        ${known.length > 0 && html`<section class="old-talks"><h3>${rules ? '진행 중' : '지난 대화'}<small>${known.length}</small></h3><ul>${known.map((one) => html`<li key=${one.id}><button type="button" onClick=${() => setId(one.id)}><span><b>${one.title}</b>${one.last && html`<small>${one.last}</small>`}</span>${TONE[one.status] ? html`<${Dot} status=${one.status} />` : one.offer > 0 ? html`<span class="mark ask">적용 대기 ${one.offer}</span>` : rules ? html`<span class="mark done">답변 도착</span>` : html`<time>${ago(one.at)}</time>`}</button></li>`)}</ul></section>`}</div>
      <footer><${Say} focus rows=${3} label="보내기" note=${rules ? '적용하면 대화 종료' : '회의 목록에도 저장됨'} placeholder=${rules ? '바꾸고 싶은 규칙이나 검사 입력' : '메시지 입력'} head=${start === undefined ? undefined : start && `${start}: `} send=${async (text) => { const made = await api(inGame(game, 'meet'), { text, about }); setId(made.id); }} /></footer></div>`
      : !talk ? html`<${Wait} />` : html`<${Talking} key=${id} game=${game} talk=${talk} placeholder="메시지 입력" />${talk.decided.length > 0 && html`<${DecidedList} game=${game} talk=${talk} />`}`}</aside>`;
}
