// 앱의 틀: 게임 고르기, 여섯 화면, 알림
import { render, useEffect, useRef, useState } from './vendor/preact.js';
import { api, Button, go, html, inGame, link, listen, Say, Usage, useData } from './core.js';
import { Loop } from './loop.js';
import { Plan } from './plan.js';
import { Play } from './play.js';
import { Protos } from './proto.js';
import { TaskSheet } from './task.js';
import { Time } from './time.js';
import { Tree } from './tree.js';

const PAGES = { play: '플레이', loop: '루프', plan: '기획', proto: '프로토타입', features: '기능', time: '시간' };
const read = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);

function useRoute() {
  const [route, set] = useState(read);
  useEffect(() => { const change = () => set(read()); addEventListener('hashchange', change); return () => removeEventListener('hashchange', change); }, []);
  return route;
}

/** 내가 할 일이 새로 생기면 알린다. 창을 보고 있으면 앱이 띄우지 않는다. 작업의 알림은 루프가 직접 보낸다. */
function useNews(game, state) {
  const seen = useRef();
  useEffect(() => {
    if (!state) return;
    const now = new Map([...state.feedback.map((item) => [`feedback ${item.id}`, item.status]), ...state.talks.map((item) => [`talk ${item.id}`, item.status])]);
    const old = seen.current?.game === game ? seen.current.now : undefined;
    seen.current = { game, now };
    if (!old) return;
    const turned = (key, ...kinds) => old.get(key) === 'thinking' && kinds.includes(now.get(key));
    for (const item of state.feedback) if (turned(`feedback ${item.id}`, 'ready')) window.atelio?.notify({ title: '원인을 찾았어요', body: item.proposal.understood, to: link(game, 'play') });
    for (const item of state.talks) if (turned(`talk ${item.id}`, 'asking', 'ready')) window.atelio?.notify({ title: item.status === 'asking' ? '기획에서 정할 것이 있어요' : '기획을 승인해 주세요', body: item.title, to: link(game, 'plan', item.id) });
  }, [state]);
}

function Home({ home }) {
  const [making, setMaking] = useState(false);
  return html`<div class="page"><div class="paper begin"><h1>${home.games.length > 0 ? '어떤 게임을 만들까요?' : '첫 게임을 만들어 봐요'}</h1>
    ${home.games.length > 0 && html`<ul class="protos">${home.games.map((game) => html`<li key=${game.id}><a href=${link(game.id, 'play')}><b>${game.name}</b><span>${game.problem ? html`<span class="mark stuck"><i>■</i> 읽지 못함</span>` : game.needs > 0 ? html`<span class="mark ask"><i>?</i> 답할 것 ${game.needs}개</span>` : game.running ? html`<span class="mark run"><i>▶</i> 만드는 중</span>` : game.left > 0 ? html`<span class="mark wait"><i>·</i> 할 일 ${game.left}개</span>` : ''}</span></a></li>`)}</ul>`}
    <div class="row-buttons"><a class="btn main" href=${link('-', 'proto')}>아이디어로 시작하기</a><${Button} run=${() => setMaking(true)}>빈 게임 만들기</${Button}><${Button} run=${async () => { const folder = await window.atelio.pickFolder(); if (folder) go((await api('games', { folder })).id, 'play'); }}>만들던 웹 게임 가져오기</${Button}></div>
    ${making && html`<${Say} rows=${1} focus placeholder="게임 이름" label="만들기" send=${async (name) => go((await api('games', { name })).id, 'plan')} />`}<p class="quiet">가져오기는 폴더를 복사해서 써요. 원래 폴더는 그대로예요.</p></div></div>`;
}

function Game({ game, page, id, home }) {
  const { data: state, error } = useData(inGame(game));
  const [task, setTask] = useState();
  const [replays, setReplays] = useState(0);
  useNews(game, state);
  useEffect(() => { setTask(undefined); }, [game, page]);
  if (!state) return html`<div class="empty">${error ?? '읽는 중'}</div>`;
  const replay = () => { setReplays(replays + 1); go(game, 'play'); };
  return html`${{
    play: () => html`<${Play} key=${game} game=${game} state=${state} open=${setTask} replays=${replays} replay=${replay} />`, loop: () => html`<${Loop} key=${game} game=${game} state=${state} open=${setTask} />`,
    plan: () => html`<${Plan} game=${game} state=${state} id=${id} />`, proto: () => html`<${Protos} game=${game} home=${home} id=${id} />`,
    features: () => html`<${Tree} game=${game} state=${state} id=${id} open=${setTask} />`, time: () => html`<${Time} key=${game} game=${game} />`,
  }[page]()}${task && html`<${TaskSheet} key=${task} game=${game} id=${task} close=${() => setTask(undefined)} replay=${replay} />`}`;
}

function App() {
  const [game, page = 'play', id] = useRoute();
  const [linked, setLinked] = useState(true);
  const { data: home } = useData('home');
  useEffect(() => { listen(setLinked); window.atelio?.onGo((to) => { location.hash = to; }); }, []);
  useEffect(() => { if (game && game !== '-') localStorage.setItem('game', game); }, [game]);
  useEffect(() => {
    if (!home || game) return;
    const last = localStorage.getItem('game');
    if (home.games.some((one) => one.id === last)) go(last, 'play');
  }, [home]);
  if (!home) return html`<div class="empty">${linked ? '여는 중' : 'Atelio 서버와 연결이 끊겼어요. 다시 켜는 중이에요'}</div>`;
  const real = home.games.find((one) => one.id === game);
  const known = PAGES[page] ? page : 'play';
  return html`<header class="app-bar"><a class="logo" href="#/" onClick=${() => localStorage.removeItem('game')}>Atelio</a>
      ${real && html`<select aria-label="게임" value=${game} onChange=${(event) => { if (event.target.value) go(event.target.value, known); else { localStorage.removeItem('game'); location.hash = '#/'; } }}>${home.games.map((one) => html`<option value=${one.id}>${one.name}</option>`)}<option value="">다른 게임…</option></select>
      <nav>${Object.entries(PAGES).map(([name, title]) => html`<a class=${name === known ? 'on' : ''} aria-current=${name === known ? 'page' : undefined} href=${link(game, name)}>${title}${name === 'loop' && (real.needs > 0 ? html`<span class="mark ask"><i>?</i>${real.needs}</span>` : real.running ? html`<span class="mark run"><i>▶</i><span class="sr">도는 중</span></span>` : '')}</a>`)}</nav>`}
      <${Usage} usage=${home.usage} /></header>
    ${!linked && html`<p class="offline" role="alert">연결이 끊겨 다시 잇는 중이에요. 하던 작업은 그대로 남아 있어요.</p>`}
    <main>${real ? html`<${Game} key=${game} game=${game} page=${known} id=${id} home=${home} />` : page === 'proto' && game === '-' ? html`<${Protos} home=${home} id=${id} />` : html`<${Home} home=${home} />`}</main>`;
}

render(html`<${App} />`, document.getElementById('app'));
