// 앱의 틀: 게임 고르기, 여섯 화면, 알림
import { render, useEffect, useRef, useState } from './vendor/preact.js';
import { api, flow, go, html, Icon, inGame, link, listen, Mark, Sheet, Usage, useData, Wait } from './core.js';
import { Home, NewProject, OpenProject, Settings } from './home.js';
import { Ideas } from './ideas.js';
import { Loop } from './loop.js';
import { Plan } from './plan.js';
import { Play, Slip } from './play.js';
import { Proto } from './proto.js';
import { Needs, TaskSheet } from './task.js';
import { Time } from './time.js';
import { Tree } from './tree.js';

/** 새 소식이 와서 단추가 방금 밀렸으면, 그 자리를 누른 것은 다른 것을 누르려던 것이다. 잠깐 동안은 듣지 않는다. */
let slid = [];
new PerformanceObserver((list) => {
  for (const { hadRecentInput, sources, startTime } of list.getEntries()) {
    if (hadRecentInput) continue;
    slid = sources.filter(({ node, previousRect: from, currentRect: to }) => node && Math.hypot(from.x - to.x, from.y - to.y) > 8).map(({ node }) => ({ node, at: startTime }));
  }
}).observe({ type: 'layout-shift' });
addEventListener('click', (event) => {
  if (!event.detail || !event.target.closest('button, a, summary')) return; // 자판으로 누른 것은 밀려도 그대로다.
  if (slid.some(({ node, at }) => performance.now() - at < 400 && (node.contains(event.target) || event.target.contains(node)))) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);

const PAGES = { play: '플레이', loop: '만드는 중', ideas: '아이디어', features: '기능' };
/** 아이디어 하나를 연 화면 */
const INSIDE = { plan: 'ideas', proto: 'ideas', time: 'loop' };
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

/** 어느 화면에 있든 내가 답할 것을 모아 그 자리에서 답한다. */
const waitingFor = (state) => ({
  tasks: state.tasks.filter(({ status }) => ['ask', 'plan', 'stuck'].includes(status)),
  // 한도가 풀리면 알아서 다시 하는 것은 내가 할 일이 아니다.
  fixes: state.feedback.filter(({ status, retryAt }) => ['ready', 'failed'].includes(status) && !retryAt),
  talks: state.talks.filter(({ status, retryAt }) => ['asking', 'ready', 'failed'].includes(status) && !retryAt),
});
/** 해 볼 것이 다 만들어지면 어느 화면에 있든 알린다. */
function useTried(protos) {
  const [ready, setReady] = useState();
  const seen = useRef();
  useEffect(() => {
    if (!protos) return;
    const old = seen.current;
    seen.current = new Map(protos.map(({ id, status }) => [id, status]));
    const made = old && protos.find(({ id, status }) => status === 'ready' && old.get(id) === 'thinking');
    if (!made || location.hash.includes(`/proto/${made.id}`)) return;
    const to = link(made.game || '-', 'proto', made.id);
    setReady({ title: made.title, to });
    window.atelio?.notify({ title: '해 볼 수 있어요', body: made.title, to });
  }, [protos]);
  return [ready, () => setReady(undefined)];
}

/** 위쪽 목록에는 최근에 연 것 열 개만. 나머지는 모든 프로젝트에 있다. */
function nearby({ games, projects }, now) {
  const at = (id) => { const found = projects.findIndex((one) => one.id === id); return found < 0 ? projects.length : found; };
  const sorted = games.toSorted((a, b) => at(a.id) - at(b.id));
  return sorted.filter(({ id }, index) => index < 10 || id === now);
}

function Inbox({ game, state, close, open, tune }) {
  const { tasks, fixes, talks } = waitingFor(state);
  const left = tasks.length + fixes.length + talks.length;
  // 다 답했으면 하던 화면으로 바로 돌아간다.
  useEffect(() => { if (left > 0) return undefined; const wait = setTimeout(close, 900); return () => clearTimeout(wait); }, [left]);
  return html`<${Sheet} title="내가 답할 것" close=${close}>${left === 0 && html`<p class="mark done"><${Icon} of="✓" /> 다 답했어요</p>`}
    ${talks.map((item) => html`<section key=${item.id}><h3>${item.title}</h3><p><${Mark} status=${item.status === 'failed' ? 'stuck' : 'ask'} text=${{ asking: '기획에서 정할 것이 있어요', ready: '기획을 승인해 주세요', failed: '기획하다가 멈췄어요' }[item.status]} /></p><p><a class="btn main" href=${link(game, 'plan', item.id)} onClick=${close}>보러 가기</a></p></section>`)}
    ${tasks.map((task) => html`<section key=${task.id}><h3>${task.title}</h3><p><${Mark} status=${task.status} text=${task.line} /></p><${Needs} game=${game} task=${task} /></section>`)}
    ${fixes.length > 0 && html`<ul class="fixes">${fixes.map((item) => html`<${Slip} key=${item.id} game=${game} item=${item} open=${open} tuning=${{ start: (one) => { close(); tune(one); } }} />`)}</ul>`}</${Sheet}>`;
}

function Game({ game, page, id, home, state, error, inbox, closeInbox }) {
  const [task, setTask] = useState();
  const [replays, setReplays] = useState(0);
  const [past, setPast] = useState();
  const [trying, setTrying] = useState(); // 해 보기로 켠 것과, 무엇을 하면 달라진 것이 보이는지
  useEffect(() => { setTrying(undefined); }, [game]);
  const [trip, setTrip] = useState();
  const [scene, setScene] = useState(); // 자동 검사가 만든 장면에서 바로 시작하는 중
  const [wanted, setWanted] = useState(); // 다른 화면에서 막대로 맞추겠다고 한 것
  // 다른 화면을 보고 와도 하던 판이 그대로 있게, 한 번 켠 게임은 숨겨만 둔다.
  const [played, setPlayed] = useState(page === 'play');
  useEffect(() => { if (page === 'play') setPlayed(true); }, [page]);
  useNews(game, state);
  useEffect(() => { setTask(undefined); }, [game, page]);
  useEffect(() => { api(inGame(game, 'touch'), {}).catch(() => {}); }, [game]);
  if (!state) return html`<${Wait} error=${error} text='읽는 중' />`;
  const replay = (next) => { setTrip(next?.tape && next); setScene(next?.scene && next); setReplays((all) => all + 1); go(game, 'play'); };
  const tapeOf = async (item) => (await fetch(flow(game, item.tape))).json();
  /** 달라진 것이 보이는 장면을 바로 만들어 켠다. */
  const showScene = async (one) => {
    const { steps } = await (await fetch(`/api/${inGame(game, `task/${one.id}/scene`)}`)).json();
    await api(inGame(game, 'tune'), {});
    setTask(undefined);
    if (past?.on) setPast({ ...past, on: false });
    replay({ scene: steps, title: one.title });
  };
  /** 고친 것을 해 본다. 찍은 장면이 있으면 거기서부터, 고치기 전 게임과 번갈아. */
  const tryOut = async (one) => {
    const item = !state.engine.can.scene ? undefined : one.said?.tape ? one.said : state.feedback.find(({ task, tape }) => task === one.id && tape);
    await api(inGame(game, 'tune'), {});
    const tape = item && await tapeOf(item);
    const next = tape && !tape.bent && { id: item.id, tape, ...await api(inGame(game, `feedback/${item.id}/back`), {}) };
    setTask(undefined);
    const check = (one.said ?? state.feedback.find(({ task }) => task === one.id))?.proposal?.check;
    setTrying(!state.engine.can.past && check ? { title: one.title, check } : undefined);
    if (state.engine.can.past) setPast({ id: one.id, title: one.title, check, scene: one.scene, on: false, bent: tape?.bent });
    replay(next || undefined);
  };
  return html`${(played || page === 'play') && html`<div class="keep" key="play" hidden=${page !== 'play'}><${Play} game=${game} state=${state} open=${setTask} trying=${trying} stopTrying=${() => setTrying(undefined)} replays=${replays} replay=${replay} past=${past} setPast=${setPast} trip=${trip} tryOut=${tryOut} scene=${scene} showScene=${showScene} tapeOf=${tapeOf} wanted=${wanted} setWanted=${setWanted} away=${page !== 'play'} /></div>`}${{
    play: () => null, loop: () => html`<${Loop} key=${game} game=${game} state=${state} open=${setTask} replay=${replay} home=${home} />`,
    ideas: () => html`<${Ideas} game=${game} state=${state} home=${home} />`, plan: () => html`<${Plan} key=${id} game=${game} state=${state} id=${id} />`, proto: () => html`<${Proto} home=${home} id=${id} />`,
    features: () => html`<${Tree} game=${game} state=${state} id=${id} open=${setTask} />`, time: () => html`<${Time} key=${game} game=${game} />`, settings: () => html`<${Settings} key=${game} game=${game} />`,
  }[page]()}${task && html`<${TaskSheet} key=${task} game=${game} id=${task} close=${() => setTask(undefined)} replay=${replay} tryOut=${tryOut} showScene=${showScene} can=${state.engine.can} />`}${inbox && html`<${Inbox} game=${game} state=${state} close=${closeInbox} tune=${(item) => { setWanted(item); go(game, 'play'); }} open=${(one) => { closeInbox(); setTask(one); }} />`}`;
}

function App() {
  const [game, page = 'play', id] = useRoute();
  const [linked, setLinked] = useState(true);
  const { data: home } = useData('home');
  const { data: state, error } = useData(home?.games.some((one) => one.id === game) ? inGame(game) : undefined);
  const [inbox, setInbox] = useState(false);
  const [tried, forgetTried] = useTried(home?.protos);
  useEffect(() => { listen(setLinked); window.atelio?.onGo((to) => { location.hash = to; }); }, []);
  // 막 만든 게임은 목록이 새로 올 때까지 잠깐 없다. 그동안 첫 화면을 번쩍 보이지 않는다.
  const [fresh, setFresh] = useState(true);
  useEffect(() => { setFresh(true); const wait = setTimeout(() => setFresh(false), 2500); return () => clearTimeout(wait); }, [game]);
  if (!home) return html`<${Wait} text=${linked ? '여는 중' : 'Atelio 서버와 연결이 끊겼어요. 다시 켜는 중이에요'} />`;
  const real = home.games.find((one) => one.id === game);
  const known = INSIDE[page] ? (id || page === 'time' ? page : INSIDE[page]) : PAGES[page] || page === 'settings' ? page : 'play';
  const { tasks = [], fixes = [], talks = [] } = state ? waitingFor(state) : {};
  const thinking = state?.talks.some(({ status }) => status === 'thinking') || home.protos.some((item) => item.game === game && item.status === 'thinking');
  const waiting = tasks.length + fixes.length + talks.length;
  const Page = { new: NewProject, open: OpenProject }[page];
  return html`<header class="app-bar"><a class="logo" href="#/" title="프로젝트 고르기">Atelio</a>
      ${real && html`<select aria-label="게임" value=${game} onChange=${(event) => { if (event.target.value) go(event.target.value, known); else location.hash = '#/'; }}>${nearby(home, game).map((one) => html`<option value=${one.id}>${one.name}${home.games.some((other) => other.id !== one.id && other.name === one.name) ? ` (${one.id})` : ''}</option>`)}<option value="">모든 프로젝트…</option></select>
      <nav>${Object.entries(PAGES).map(([name, title]) => html`<a class=${name === (INSIDE[known] ?? known) ? 'on' : ''} aria-current=${name === (INSIDE[known] ?? known) ? 'page' : undefined} href=${link(game, name)}><${Icon} of=${name} />${title}${name === 'loop' && real.running && html`<span class="mark run"><${Icon} of="▶" /><span class="sr">도는 중</span></span>`}${name === 'ideas' && thinking && html`<span class="mark run"><${Icon} of="▶" /><span class="sr">생각하는 중</span></span>`}</a>`)}</nav>`}
      ${waiting > 0 && html`<button type="button" class="inbox" onClick=${() => setInbox(true)}><${Icon} of="?" /> 답할 것 ${waiting}</button>`}<${Usage} usage=${home.usage} />${real && html`<a class=${`gear ${known === 'settings' ? 'on' : ''}`} href=${link(game, 'settings')}><${Icon} of="settings" />설정</a>`}</header>
    ${tried && html`<p class="news"><span class="mark done"><${Icon} of="✓" /> 「${tried.title}」을 해 볼 수 있어요</span><a class="btn small main" href=${tried.to} onClick=${forgetTried}>해 보기</a><button type="button" class="btn small" onClick=${forgetTried}>나중에</button></p>`}
    ${!linked && html`<p class="offline" role="alert">연결이 끊겨 다시 잇는 중이에요. 하던 작업은 그대로 남아 있어요.</p>`}
    <main>${real ? html`<${Game} key=${game} game=${game} page=${known} id=${id} home=${home} state=${state} error=${error} inbox=${inbox} closeInbox=${() => setInbox(false)} />` : ['proto', 'ideas'].includes(page) && game === '-' ? (id ? html`<${Proto} home=${home} id=${id} />` : html`<${Ideas} home=${home} />`) : Page && game === '-' ? html`<${Page} />` : game && game !== '-' && fresh ? html`<${Wait} text="여는 중" />` : html`<${Home} home=${home} />`}</main>`;
}

render(html`<${App} />`, document.getElementById('app'));
