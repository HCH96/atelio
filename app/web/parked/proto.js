// HTML 하나로 만든 아이디어를 해 보고, 고치고, 진짜로 만드는 화면
import { useEffect, useState } from './vendor/preact.js';
import { api, Button, go, html, Icon, link, Say, useData, useSeat } from './core.js';
import { Engines } from './home.js';
import { ProtoTag as Tag } from './ideas.js';
import { Stage } from './play.js';

function One({ item, games }) {
  const Seat = useSeat('web'); // 프로토타입은 어느 게임이든 HTML이다.
  const [url, setUrl] = useState();
  const [version, setVersion] = useState();
  const [naming, setNaming] = useState(false);
  const [picked, setPicked] = useState();
  const [again, setAgain] = useState(0);
  const path = `proto/${item.id}`;
  const shown = version ?? item.version;
  useEffect(() => { setVersion(undefined); }, [item.version]);
  useEffect(() => { if (shown > 0) api(`${path}/play`, { version: shown }).then((made) => setUrl(made.url)); }, [item.id, shown]);
  const real = async (name, chosen = {}) => { const made = await api(`${path}/real`, { name, ...chosen }); go(made.game, 'plan', made.talk); };
  const can = item.status === 'ready';
  return html`<div class="play"><section class="desk">${url && Seat && item.version > 0 ? html`<${Stage} seats=${Seat} url=${url} version=${again} hint="예: 더 빨리 떨어졌으면 좋겠어" sendLabel="고치기" send=${(body) => api(`${path}/say`, body)} note=${html`<${Button} run=${() => setAgain(again + 1)}>처음부터 다시</${Button}><span class="quiet">${item.how}</span>`} />`
      : html`<div class="stage"><div class="frame off"><div class="start">${item.status === 'failed' ? html`<p>${item.error}</p><${Button} kind="main" run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}>` : item.version > 0 ? html`${item.cover && html`<img class="dim" src=${`/proto-file/${item.id}/.workflow/screens/cover.png?${item.cover}`} alt="" />`}<p class="mark run"><${Icon} of="▶" /> ${item.title} 여는 중</p>` : html`<h1>만들고 있어요</h1><p>${item.progress ?? ''}</p><p>보통 1~3분 걸려요</p>`}</div></div></div>`}</section>
    <aside class="paper"><p class="back"><a href=${link(item.game || '-', 'ideas')}><${Icon} of="←" /> 아이디어</a></p><header><h2>${item.title}</h2><${Tag} status=${item.status} /></header>
      ${can && html`<div class="decide">${naming ? html`<${Real} picked=${picked} pick=${setPicked} title=${item.title} make=${real} cancel=${() => setNaming(false)} />` : html`<div class="row-buttons"><${Button} kind="main" run=${() => (item.game ? real('') : setNaming(true))}>진짜로 만들기</${Button}><${Button} run=${async () => { await api(`${path}/drop`, {}); history.back(); }}>버리기</${Button}></div>`}<p class="quiet">${item.game ? `${games.find(({ id }) => id === item.game)?.name ?? item.game}에 넣을 기획으로 넘어가요` : '새 게임을 만들고 기획으로 넘어가요'}</p></div>`}
      ${item.talk && html`<div class="decide bare"><a class="btn main" href=${link(item.talk.game, 'plan', item.talk.id)}>이어진 기획 보기</a></div>`}
      <div class="said pad">${item.said.map((line, index) => (line.who === 'me' ? html`<blockquote class="slip long" key=${index}>${line.text}${line.image && html`<img src=${`/proto-file/${item.id}/${line.image}`} alt="찍은 화면" />`}</blockquote>` : html`<div class="ai" key=${index}><p>${line.text}</p>${item.version > 1 && html`<button type="button" class=${`btn small ${line.version === shown ? 'on' : ''}`} onClick=${() => setVersion(line.version)}>${line.version}번째 판 해 보기</button>`}</div>`))}
        ${item.status === 'thinking' && html`<p class="mark run"><${Icon} of="▶" /> ${item.progress}</p>`}${item.status === 'failed' && item.version > 0 && html`<p class="mark stuck"><${Icon} of="■" /> ${item.error}</p><${Button} run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}>`}</div>
      ${shown !== item.version && can && html`<div class="pad"><${Button} run=${() => api(`${path}/restore`, { version: shown })}>${shown}번째 판부터 다시 고치기</${Button}></div>`}
      ${can && html`<div class="pad"><${Say} kind="" rows=${2} placeholder="바꾸고 싶은 점" label="고치기" send=${(text) => api(`${path}/say`, { text })} keep=${path} /></div>`}
      ${item.decided.length > 0 && html`<details class="pad"><summary>지금까지 정해진 것 ${item.decided.length}개</summary><ul>${item.decided.map(({ what, why }) => html`<li><b>${what}</b><br /><span class="quiet">${why}</span></li>`)}</ul></details>`}</aside></div>`;
}

/** 새 게임으로 만들 때만 무엇으로 만들지 묻는다. */
function Real({ picked, pick, title, make, cancel }) {
  const { data, error } = useData('start');
  const [name, setName] = useState(title);
  if (!data) return html`<p class="quiet">${error ?? '깔린 엔진을 찾는 중'}</p>`;
  const engine = data.engines.find(({ id }) => id === picked?.engine) ?? data.engines[0];
  const version = picked?.version ?? engine.versions[0]?.id;
  const cannot = engine.missing && engine.versions.length === 0;
  return html`<form class="real" onSubmit=${(event) => event.preventDefault()}><h3>무엇으로 만들까요?</h3><${Engines} engines=${data.engines} engine=${engine.id} version=${version} pick=${(id, next) => pick({ engine: id, version: next })} />
    <label><b>게임 이름</b><input type="text" value=${name} onFocus=${(event) => event.target.select()} onInput=${(event) => setName(event.target.value)} /></label>
    <div class="row-buttons"><${Button} kind="main" disabled=${Boolean(cannot) || !name.trim()} run=${() => make(name.trim(), { engine: engine.id, version })}>만들고 기획하기</${Button}><${Button} run=${cancel}>그만두기</${Button}></div></form>`;
}

export function Proto({ home, id }) {
  const item = home.protos.find((one) => one.id === id);
  return item ? html`<${One} key=${id} item=${item} games=${home.games} />` : html`<div class="empty">이 프로토타입은 없어요</div>`;
}
