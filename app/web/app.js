// 앱의 틀: 게임 고르기, 여섯 화면, 알림
import { render, useEffect, useRef, useState } from './vendor/preact.js';
import { api, go, html, inGame, link, listen, Usage, useData } from './core.js';
import { Home, NewProject, OpenProject, Settings } from './home.js';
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

function Game({ game, page, id, home }) {
  const { data: state, error } = useData(inGame(game));
  const [task, setTask] = useState();
  const [replays, setReplays] = useState(0);
  useNews(game, state);
  useEffect(() => { setTask(undefined); }, [game, page]);
  useEffect(() => { api(inGame(game, 'touch'), {}).catch(() => {}); }, [game]);
  if (!state) return html`<div class="empty">${error ?? '읽는 중'}</div>`;
  const replay = () => { setReplays(replays + 1); go(game, 'play'); };
  return html`${{
    play: () => html`<${Play} key=${game} game=${game} state=${state} open=${setTask} replays=${replays} replay=${replay} />`, loop: () => html`<${Loop} key=${game} game=${game} state=${state} open=${setTask} />`,
    plan: () => html`<${Plan} game=${game} state=${state} id=${id} />`, proto: () => html`<${Protos} game=${game} home=${home} id=${id} />`,
    features: () => html`<${Tree} game=${game} state=${state} id=${id} open=${setTask} />`, time: () => html`<${Time} key=${game} game=${game} />`, settings: () => html`<${Settings} key=${game} game=${game} />`,
  }[page]()}${task && html`<${TaskSheet} key=${task} game=${game} id=${task} close=${() => setTask(undefined)} replay=${replay} />`}`;
}

function App() {
  const [game, page = 'play', id] = useRoute();
  const [linked, setLinked] = useState(true);
  const { data: home } = useData('home');
  useEffect(() => { listen(setLinked); window.atelio?.onGo((to) => { location.hash = to; }); }, []);
  if (!home) return html`<div class="empty">${linked ? '여는 중' : 'Atelio 서버와 연결이 끊겼어요. 다시 켜는 중이에요'}</div>`;
  const real = home.games.find((one) => one.id === game);
  const known = PAGES[page] || page === 'settings' ? page : 'play';
  const Page = { new: NewProject, open: OpenProject }[page];
  return html`<header class="app-bar"><a class="logo" href="#/" title="프로젝트 고르기">Atelio</a>
      ${real && html`<select aria-label="게임" value=${game} onChange=${(event) => { if (event.target.value) go(event.target.value, known); else location.hash = '#/'; }}>${home.games.map((one) => html`<option value=${one.id}>${one.name}</option>`)}<option value="">모든 프로젝트…</option></select>
      <nav>${Object.entries(PAGES).map(([name, title]) => html`<a class=${name === known ? 'on' : ''} aria-current=${name === known ? 'page' : undefined} href=${link(game, name)}>${title}${name === 'loop' && (real.needs > 0 ? html`<span class="mark ask"><i>?</i>${real.needs}</span>` : real.running ? html`<span class="mark run"><i>▶</i><span class="sr">도는 중</span></span>` : '')}</a>`)}</nav>`}
      <${Usage} usage=${home.usage} />${real && html`<a class=${`gear ${known === 'settings' ? 'on' : ''}`} href=${link(game, 'settings')}>설정</a>`}</header>
    ${!linked && html`<p class="offline" role="alert">연결이 끊겨 다시 잇는 중이에요. 하던 작업은 그대로 남아 있어요.</p>`}
    <main>${real ? html`<${Game} key=${game} game=${game} page=${known} id=${id} home=${home} />` : page === 'proto' && game === '-' ? html`<${Protos} home=${home} id=${id} />` : Page && game === '-' ? html`<${Page} />` : html`<${Home} home=${home} />`}</main>`;
}

render(html`<${App} />`, document.getElementById('app'));
