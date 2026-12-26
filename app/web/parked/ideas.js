// 떠오른 것을 적는 곳. 먼저 해 볼 수도 있고, 바로 기획할 수도 있다. 지금까지의 아이디어가 그림과 함께 모인다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, api, Button, flow, go, html, Icon, inGame, link } from './core.js';

const PROTO = { thinking: ['▶', '만드는 중', 'run'], ready: ['✓', '해 볼 수 있어요', 'done'], failed: ['■', '멈췄어요', 'stuck'], dropped: ['·', '버렸어요', 'wait'], real: ['✓', '게임으로 넘겼어요', 'done'] };
const TALK = { thinking: ['▶', '기획하는 중', 'run'], asking: ['?', '정할 것이 있어요', 'ask'], ready: ['?', '승인해 주세요', 'ask'], approved: ['✓', '승인했어요', 'done'], making: ['▶', '만드는 중', 'run'], made: ['✓', '게임에 들어갔어요', 'done'], failed: ['■', '멈췄어요', 'stuck'] };
const tagOf = (table) => ({ status }) => { const [sign, name, tone] = table[status]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${name}</span>`; };
const stageOf = (made, tasks) => { const own = tasks.filter(({ id }) => made.includes(id)); return own.length === 0 ? 'approved' : own.every(({ status }) => status === 'done') ? 'made' : own.every(({ status }) => status === 'reverted') ? 'approved' : 'making'; };
export const ProtoTag = tagOf(PROTO);
export const TalkTag = tagOf(TALK);

function Write({ game, name }) {
  const keep = `idea ${game ?? ''}`;
  const [text, setText] = useState(() => sessionStorage.getItem(keep) ?? '');
  const [fresh, setFresh] = useState(!game);
  const box = useRef();
  useEffect(() => { box.current?.focus(); }, []);
  const type = (value) => { setText(value); sessionStorage.setItem(keep, value); };
  const tryIt = async () => { const made = await api('proto', { text, game: fresh ? '' : game }); type(''); go(game ?? '-', 'proto', made.id); };
  const planIt = async () => { const made = await api(inGame(game, 'talk'), { text }); type(''); go(game, 'plan', made.id); };
  const ask = (work) => async () => { if (!text.trim()) return void box.current.focus(); await work(); };
  return html`<section class="write"><h1>${game && !fresh ? `${name}에 무엇을 더하고 싶어요?` : '어떤 게임이 떠올랐어요?'}</h1>
    <textarea ref=${box} rows="3" value=${text} aria-label="떠오른 것" placeholder=${game && !fresh ? '예: 열 번 연달아 성공하면 잠깐 두 배로 세진다' : '예: 줄에 매달려 흔들리다가 손을 놓으면 날아가는 게임'} onInput=${(event) => type(event.target.value)}
      onKeyDown=${(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); box.current.form ?? document.querySelector('.write .btn.main')?.click(); } }}></textarea>
    <div class="choices"><div><${Button} kind="main" run=${ask(tryIt)}>먼저 해 보기</${Button}><small>2분쯤 뒤에 바로 해 볼 수 있어요. 재미없으면 버려요</small></div>
      ${game && !fresh && html`<div><${Button} run=${ask(planIt)}>바로 기획하기</${Button}><small>몇 가지만 묻고, 승인하면 게임에 만들어요</small></div>`}
      ${game && html`<label class="fresh-game"><input type="checkbox" checked=${fresh} onChange=${(event) => setFresh(event.target.checked)} />이 게임 말고 새 게임으로</label>`}</div></section>`;
}

const Card = ({ to, picture, title, tag, at, text }) => { const [bad, setBad] = useState(false); return html`<li><a href=${to}><span class="picture">${picture && !bad ? html`<img src=${picture} alt="" onError=${() => setBad(true)} />` : html`<q>${text}</q>`}</span><b>${title}</b><span>${tag} <small>${ago(at)}</small></span></a></li>`; };

export function Ideas({ game, state, home }) {
  const [old, setOld] = useState(false);
  const own = home.protos.filter((item) => (game ? item.game === game || item.talk?.game === game : !item.game));
  const kept = own.filter(({ status }) => status !== 'dropped');
  const dropped = own.filter(({ status }) => status === 'dropped');
  const tried = new Map(kept.filter(({ talk }) => talk).map((item) => [item.talk.id, item]));
  const picture = (item) => item?.cover && `/proto-file/${item.id}/.workflow/screens/cover.png?${item.cover}`;
  // 해 보지 않고 만든 것은 게임에 들어간 뒤의 화면을 보여 준다.
  const made = ({ tasks = [] }) => { const shot = state.tasks.filter(({ id, status }) => tasks.includes(id) && status === 'done').flatMap(({ shots }) => shots ?? []).findLast(({ after }) => after); return shot && flow(game, shot.after); };
  const protoCard = (item) => ({ key: item.id, at: item.startedAt, to: link(game ?? '-', 'proto', item.id), picture: picture(item), title: item.title, text: item.said[0].text, tag: html`<${ProtoTag} status=${item.status} />` });
  // 해 본 것이 기획으로 넘어갔으면 카드 하나로 보여 준다.
  const cards = [...(state?.talks ?? []).map((item) => ({ key: item.id, at: item.startedAt, to: link(game, 'plan', item.id), picture: picture(tried.get(item.id)) ?? made(item), title: item.name ?? item.title.split(': 프로토타입을')[0], text: item.title, tag: html`<${TalkTag} status=${item.status === 'approved' && item.tasks?.length > 0 ? stageOf(item.tasks, state.tasks) : item.status} />` })),
    ...kept.filter((item) => !(item.talk && state?.talks.some(({ id }) => id === item.talk.id))).map(protoCard)].sort((a, b) => b.at - a.at);
  return html`<div class="ideas">${!game && html`<p><a href="#/"><${Icon} of="←" /> 프로젝트</a></p>`}<${Write} key=${game} game=${game} name=${state?.name} />
    ${cards.length > 0 && html`<section class="shelf"><h2>${game ? '이 게임의 아이디어' : '해 본 것'}</h2><ul>${cards.map((card) => html`<${Card} ...${card} />`)}</ul></section>`}
    ${dropped.length > 0 && html`<section class="shelf">${old ? html`<h2>버린 것</h2><ul>${dropped.map((item) => html`<${Card} ...${protoCard(item)} />`)}</ul>` : html`<p><${Button} small run=${() => setOld(true)}>버린 것 ${dropped.length}개 보기</${Button}></p>`}</section>`}</div>`;
}
