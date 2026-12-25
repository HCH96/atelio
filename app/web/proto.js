// 아이디어를 HTML 하나로 바로 해 보는 화면
import { useEffect, useState } from './vendor/preact.js';
import { ago, api, Button, go, html, link, Say } from './core.js';
import { Stage } from './play.js';

const STATE = { thinking: ['▶', '만드는 중', 'run'], ready: ['✓', '해 볼 수 있음', 'done'], failed: ['■', '멈춤', 'stuck'], dropped: ['·', '버림', 'wait'], real: ['✓', '진짜로 만듦', 'done'] };
const Tag = ({ status }) => { const [sign, name, tone] = STATE[status]; return html`<span class=${`mark ${tone}`}><i aria-hidden="true">${sign}</i> ${name}</span>`; };

function One({ item, games }) {
  const [url, setUrl] = useState();
  const [version, setVersion] = useState();
  const [naming, setNaming] = useState(false);
  const [again, setAgain] = useState(0);
  const path = `proto/${item.id}`;
  const shown = version ?? item.version;
  useEffect(() => { setVersion(undefined); }, [item.version]);
  useEffect(() => { if (shown > 0) api(`${path}/play`, { version: shown }).then((made) => setUrl(made.url)); }, [item.id, shown]);
  const real = async (name) => { const made = await api(`${path}/real`, { name }); go(made.game, 'plan', made.talk); };
  const can = item.status === 'ready';
  return html`<div class="play"><section class="desk">${url && item.version > 0 ? html`<${Stage} url=${url} version=${again} hint="예: 더 빨리 떨어졌으면 좋겠어" sendLabel="고치기" send=${(body) => api(`${path}/say`, body)} note=${html`<${Button} run=${() => setAgain(again + 1)}>처음부터 다시</${Button}><span class="quiet">${item.how}</span>`} />`
      : html`<div class="stage"><div class="frame off"><div class="start">${item.status === 'failed' ? html`<p>${item.error}</p><${Button} kind="main" run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}>` : html`<h1>만들고 있어요</h1><p>${item.progress ?? ''}</p><p>보통 1~3분 걸려요</p>`}</div></div></div>`}</section>
    <aside class="paper"><header><h2>${item.title}</h2><${Tag} status=${item.status} /></header>
      ${can && html`<div class="decide">${naming ? html`<${Say} rows=${1} focus placeholder="새 게임의 이름" label="만들기" send=${real} />` : html`<div class="row-buttons"><${Button} kind="main" run=${() => (item.game ? real('') : setNaming(true))}>진짜로 만들기</${Button}><${Button} run=${async () => { await api(`${path}/drop`, {}); history.back(); }}>버리기</${Button}></div>`}<p class="quiet">${item.game ? `${games.find(({ id }) => id === item.game)?.name ?? item.game}에 넣을 기획으로 넘어가요` : '새 게임을 만들고 기획으로 넘어가요'}</p></div>`}
      ${item.talk && html`<div class="decide"><a class="btn main" href=${link(item.talk.game, 'plan', item.talk.id)}>이어진 기획 보기</a></div>`}
      <div class="said pad">${item.said.map((line, index) => (line.who === 'me' ? html`<blockquote class="slip long" key=${index}>${line.text}${line.image && html`<img src=${`/proto-file/${item.id}/${line.image}`} alt="찍은 화면" />`}</blockquote>` : html`<div class="ai" key=${index}><p>${line.text}</p>${item.version > 1 && html`<button type="button" class=${`btn small ${line.version === shown ? 'on' : ''}`} onClick=${() => setVersion(line.version)}>${line.version}번째 판 해 보기</button>`}</div>`))}
        ${item.status === 'thinking' && html`<p class="mark run"><i>▶</i> ${item.progress}</p>`}${item.status === 'failed' && item.version > 0 && html`<p class="mark stuck"><i>■</i> ${item.error}</p><${Button} run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}>`}</div>
      ${shown !== item.version && can && html`<div class="pad"><${Button} run=${() => api(`${path}/restore`, { version: shown })}>${shown}번째 판부터 다시 고치기</${Button}></div>`}
      ${can && html`<div class="pad"><${Say} kind="" rows=${2} placeholder="바꾸고 싶은 점" label="고치기" send=${(text) => api(`${path}/say`, { text })} keep=${path} /></div>`}
      ${item.decided.length > 0 && html`<details class="pad"><summary>지금까지 정해진 것 ${item.decided.length}개</summary><ul>${item.decided.map(({ what, why }) => html`<li><b>${what}</b><br /><span class="quiet">${why}</span></li>`)}</ul></details>`}</aside></div>`;
}

export function Protos({ game, home, id }) {
  const [into, setInto] = useState(game ?? '');
  const [old, setOld] = useState(false);
  const item = home.protos.find((one) => one.id === id);
  if (id) return item ? html`<${One} key=${id} item=${item} games=${home.games} />` : html`<div class="empty">이 프로토타입은 없어요</div>`;
  const live = home.protos.filter(({ status }) => status !== 'dropped');
  const dropped = home.protos.filter(({ status }) => status === 'dropped');
  const Item = ({ one }) => html`<li key=${one.id}><a href=${link(game ?? '-', 'proto', one.id)}><b>${one.title}</b><small>${one.said[0].text}</small><span><${Tag} status=${one.status} /> <small>${ago(one.startedAt)}</small></span></a></li>`;
  return html`<div class="page"><div class="paper begin"><h1>떠오른 것을 바로 해 봐요</h1><p>HTML 하나로 빨리 만들어요. 재미없으면 버리고, 재미있으면 그때 진짜로 만들어요.</p>
      <${Say} focus rows=${3} placeholder="예: 줄에 매달려 흔들리다가 손을 놓으면 날아가는 게임" label="만들어 보기" keep="proto" send=${async (text) => { const made = await api('proto', { text, game: into }); go(game ?? '-', 'proto', made.id); }} />
      <fieldset class="into"><legend class="sr">어디에 쓸 것인지</legend>${[['', '새 게임'], ...home.games.map((one) => [one.id, `${one.name}의 새 기능`])].map(([value, name]) => html`<label class=${into === value ? 'on' : ''}><input type="radio" name="into" checked=${into === value} onChange=${() => setInto(value)} />${name}</label>`)}</fieldset></div>
    ${live.length > 0 && html`<section class="paper"><h2>만들어 본 것</h2><ul class="protos">${live.map((one) => html`<${Item} one=${one} />`)}</ul></section>`}
    ${dropped.length > 0 && (old ? html`<section class="paper"><h2>버린 것</h2><ul class="protos">${dropped.map((one) => html`<${Item} one=${one} />`)}</ul></section>` : html`<${Button} small run=${() => setOld(true)}>버린 것 ${dropped.length}개 보기</${Button}>`)}</div>`;
}
