// 회의. 클로드와 자유롭게 이야기하고, 정해진 것은 옆에 모아 하나씩 넘긴다. 기능이나 작업 옆에 여는 대화도 같은 것이다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, answersText, api, Ask, Button, clock, go, Head, html, Icon, inGame, Lines, link, Say, Turn, useData, Wait } from './core.js';
import { Proto, ProtoCard } from './proto.js';

const TONE = { thinking: ['▶', 'run', '답하는 중'], asking: ['?', 'ask', '질문'], failed: ['■', 'stuck', '멈춤'] };
export const Dot = ({ status }) => { const [sign, tone, name] = TONE[status] ?? []; return sign ? html`<span class=${`mark ${tone}`} title=${name}><${Icon} of=${sign} /> ${name}</span>` : null; };
const TO = { feature: '새 기능', fix: '수정', note: '기록만' };
const TELL = { feature: '기획으로 넘겨 명세와 작업을 만들어요', fix: '기획으로 넘겨 원인을 찾고 수정 작업을 만들어요', note: '만들지 않고 기획 문서에만 남겨요' };
const SENT = { feature: '새 기능으로 넘김', fix: '수정으로 넘김', note: '기록으로 남김' };

/** 정해진 것 하나. 넘길 곳을 고르거나 그냥 둔다. */
function Decided({ game, meet, item }) {
  const path = inGame(game, `meet/${meet}/decided/${item.id}`);
  const [text, setText] = useState();
  const target = item.to === 'note' ? link(game, 'features', item.target || 'notes') : link(game, 'plan', item.target);
  const [open, setOpen] = useState(false);
  // 넘긴 것은 한 줄로 줄인다. 어디로 갔는지만 알면 된다.
  if (item.to) return html`<li class="decided sent"><a href=${target} title=${item.text}><span class="mark done"><${Icon} of="✓" /><span class="sr">${SENT[item.to]}</span></span><span class="kind">${TO[item.to]}</span><b><span class="id">${item.id}</span> ${item.text}</b><${Icon} of="›" /></a></li>`;
  return html`<li class="decided">
    ${text === undefined ? html`<p class="decided-top"><span class="id">${item.id}</span><span class="grow"></span><button type="button" class="icon" title="고치기" aria-label="고치기" onClick=${() => setText(item.text)}><${Icon} of="edit" /></button><button type="button" class="icon" title="빼기" aria-label="빼기" onClick=${() => api(`${path}/drop`, {})}><${Icon} of="×" /></button></p><p class=${`decided-text ${open ? 'open' : ''}`}>${item.text}</p>${open && item.why && html`<small>${item.why}</small>`}${(item.text.length > 40 || item.why) && html`<button type="button" class="text-button quiet" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? '접기' : '자세히'}</button>`}` : html`<textarea rows="4" aria-label="정해진 것 고치기" value=${text} onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => event.stopPropagation()}></textarea>`}
    ${text !== undefined ? html`<div class="row-buttons"><${Button} small kind="main" run=${async () => { await api(path, { text }); setText(undefined); }}>저장</${Button}><button type="button" class="btn small" onClick=${() => setText(undefined)}>취소</button></div>`
      : html`<div class="hand"><small>바로 넘기기</small>${Object.entries(TO).map(([to, name]) => html`<${Button} small kind=${item.hint === to ? 'hint' : ''} title=${item.hint === to ? `클로드가 고른 갈래. ${TELL[to]}` : TELL[to]} run=${() => api(`${path}/hand`, { to })}>${name}${item.hint === to && html`<em>추천</em>`}</${Button}>`)}</div>`}</li>`;
}

export function DecidedList({ game, talk }) {
  const open = talk.decided.filter(({ to }) => !to);
  const sent = talk.decided.filter(({ to }) => to);
  return html`<section class="decided-list"><header><h2>정해진 것</h2>${open.length > 0 && html`<small>${open.length}</small>`}</header>
    ${talk.decided.length === 0 && html`<p class="quiet">이야기하다가 정해진 것이 여기 모여요. 골라서 넘기거나 그냥 두면 돼요.</p>`}
    ${open.length > 0 && html`<ul>${open.map((item) => html`<${Decided} key=${item.id} game=${game} meet=${talk.id} item=${item} />`)}</ul>`}${sent.length > 0 && html`<h3>넘긴 것 <small>${sent.length}</small></h3><ul class="sent-list">${sent.map((item) => html`<${Decided} key=${item.id} game=${game} meet=${talk.id} item=${item} />`)}</ul>`}</section>`;
}

/** 대화 칸. 회의 화면과 옆에 여는 대화가 함께 쓴다. */
export function Talking({ game, talk, placeholder = '무엇이든 이야기하세요' }) {
  const path = inGame(game, `meet/${talk.id}`);
  const say = (text) => api(`${path}/say`, { text });
  const asks = talk.status === 'asking' ? talk.said.at(-1)?.questions ?? [] : [];
  return html`<div class="talking"><div class="talk-body"><${Lines} said=${talk.said} status=${talk.status} live=${talk.live} progress=${talk.progress}>
      ${asks.length > 0 && html`<${Ask} key=${talk.said.length} keep=${talk.id} questions=${asks} send=${(answers) => say(answersText(answers))} />`}
      ${talk.status === 'failed' && html`<div class="notice"><p class="mark stuck"><${Icon} of="■" /> ${talk.error}${talk.retryAt ? ` (${clock(talk.retryAt)}쯤)` : ''}</p><${Button} small run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}></div>`}</${Lines}></div>
    <footer>${talk.status === 'thinking' ? html`<${Say} disabled rows=${2} kind="" placeholder="답하는 중이에요. 적어 두면 끝난 뒤 보낼 수 있어요" label="보내기" keep=${`meet ${talk.id}`} send=${say} />` : html`<${Say} key="on" rows=${2} focus=${asks.length === 0} kind=${asks.length > 0 ? '' : 'main'} placeholder=${placeholder} label="보내기" keep=${`meet ${talk.id}`} send=${say} />`}</footer></div>`;
}

export function Meet({ game, state, id, more: which }) {
  const now = id ?? undefined;
  const { data: talk, error } = useData(now && now !== 'new' ? inGame(game, `meet/${now}`) : undefined);
  const { meets } = state;
  const { data: known } = useData(meets.length === 0 ? inGame(game, 'features') : undefined);
  const blank = known?.groups.length === 0;
  // 처음 열면 하던 회의가 바로 나온다.
  useEffect(() => { if (!id && meets.length > 0) go(game, 'meet', meets[0].id); }, [id, meets.length]);
  const waiting = meets.filter((one) => ['asking', 'failed'].includes(one.status) && !one.retryAt && one.id !== id);
  const fresh = id === 'new' || meets.length === 0;
  const pick = html`<select class="narrow" aria-label="회의 고르기" value=${id} onChange=${(event) => go(game, 'meet', event.target.value)}><option value="new">새 회의</option>${meets.map((one) => html`<option value=${one.id}>${one.title}</option>`)}</select>`;
  return html`<div class="screen"><${Head} title="회의" note=${talk?.about && !which ? html`<a class="about-tag" href=${talk.about.kind === 'feature' ? link(game, 'features', talk.about.id) : link(game, 'work', talk.about.id)}>${talk.about.id} ${talk.about.title}</a>` : which && talk ? html`<span class="same">${talk.title}</span>` : ''}>${talk?.protos?.length > 0 && html`<span class="seg" role="group" aria-label="보기"><a class=${which ? '' : 'on'} href=${link(game, 'meet', id)}>이야기</a><a class=${which ? 'on' : ''} href=${link(game, 'meet', id, which ?? talk.protos.at(-1).id)}>프로토타입</a></span>`}<${Turn} to=${link(game, 'meet', waiting[0]?.id ?? '')} count=${waiting.length} />${pick}<button type="button" class="btn small" disabled=${fresh} title="Ctrl+N" onClick=${() => go(game, 'meet', 'new')}><${Icon} of="plus" />새 회의</button></${Head}>
    ${which ? html`<${Proto} key=${which} game=${game} meet=${id} id=${which} />` : html`<div class=${`columns meet ${meets.length === 0 ? 'first' : ''}`}><nav class="list" aria-label="회의 목록"><ul>${meets.map((one) => html`<li key=${one.id}><a href=${link(game, 'meet', one.id)} class=${one.id === id ? 'on' : ''}><b>${one.title}</b><small>${one.about && html`<span class="id">${one.about.id}</span>`}${ago(one.at)}${one.open > 0 && html`<span>정해진 것 ${one.open}</span>`}</small>${one.proto === 'thinking' && one.status !== 'asking' ? html`<${Dot} status="thinking" />` : TONE[one.status] ? html`<${Dot} status=${one.status} />` : one.proto === 'ready' && html`<span class="quiet" title="해 볼 프로토타입이 있어요"><${Icon} of="proto" /></span>`}</a></li>`)}</ul></nav>
      ${fresh ? html`<section class="main-pane first-word"><div><h2>${blank ? '어떤 게임을 만들까요?' : '무엇을 이야기할까요?'}</h2><p class="quiet">${blank ? '한 줄이면 돼요. 이야기하며 정해진 것을 넘기면 기획이 돼요.' : '게임 문서와 코드를 읽고 대답해요. 여기서는 아무것도 고치지 않아요.'}</p>
          <${Say} focus rows=${4} label="시작" placeholder=${blank ? '예: 어두운 숲에서 등불 하나로 버티는 게임. 빛이 곧 체력이면 좋겠어' : '예: 보스전이 지루해. 무엇을 바꾸면 좋을까?'} keep="meet new" send=${async (text) => { const made = await api(inGame(game, 'meet'), { text }); go(game, 'meet', made.id); }} /></div></section>`
        : !talk ? html`<${Wait} error=${error} />` : html`<section class="main-pane"><${Talking} key=${talk.id} game=${game} talk=${talk} /></section><aside class="pane"><${DecidedList} game=${game} talk=${talk} /><${ProtoCard} game=${game} talk=${talk} /></aside>`}</div>`}</div>`;
}

/** 기능이나 작업을 보다가 그 자리에서 여는 대화. 회의 목록에도 남는다. */
export function SideTalk({ game, state, about, close }) {
  const known = state.meets.filter((one) => one.about?.id === about.id);
  const [id, setId] = useState(() => known[0]?.id);
  const { data: talk } = useData(id ? inGame(game, `meet/${id}`) : undefined);
  const box = useRef();
  return html`<aside class="side-talk" ref=${box} aria-label=${`${about.title} 이야기`}><header><div><b>${about.kind === 'feature' ? '이 기능' : '이 작업'} 이야기</b></div>
      ${id && html`<button type="button" class="icon" title="새 대화" aria-label="새 대화" onClick=${() => setId(undefined)}><${Icon} of="plus" /></button>`}<button type="button" class="icon" title="이야기 접기" aria-label="이야기 접기" onClick=${close}><${Icon} of=${about.kind === 'feature' ? '›' : '←'} /></button></header>
    ${!id ? html`<div class="talk-first"><p class="quiet">${about.kind === 'feature' ? '이 기능의 문서와 코드를' : '이 작업의 문서와 기록을'} 읽고 대답해요. 나눈 말은 회의 목록에도 남아요.</p><${Say} focus rows=${3} label="보내기" placeholder="이것에 대해 물어보거나 이야기하세요" send=${async (text) => { const made = await api(inGame(game, 'meet'), { text, about }); setId(made.id); }} />${known.length > 0 && html`<ul class="old-talks">${known.map((one) => html`<li key=${one.id}><button type="button" class="link" onClick=${() => setId(one.id)}>${one.title}</button></li>`)}</ul>`}</div>`
      : !talk ? html`<${Wait} />` : html`<${Talking} key=${id} game=${game} talk=${talk} placeholder="이어서 이야기하기" />${talk.decided.length > 0 && html`<${DecidedList} game=${game} talk=${talk} />`}`}</aside>`;
}
