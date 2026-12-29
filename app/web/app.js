// 앱의 틀: 왼쪽 메뉴, 여덟 화면, 알림
import { render, useEffect, useRef, useState } from './vendor/preact.js';
import { api, flow, go, html, Icon, inGame, link, listen, LOBBY, Usage, useData, Wait } from './core.js';
import { Features } from './features.js';
import { GitLog } from './git.js';
import { Home, NewProject, OpenProject, Settings } from './home.js';
import { Meet } from './meet.js';
import { Plan } from './plan.js';
import { Play } from './play.js';
import { Profile } from './profile.js';
import { RulesPage } from './rules.js';
import { TaskSheet } from './task.js';
import { Work } from './work.js';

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

const PAGES = { meet: '회의', plan: '기획', work: '작업', play: '플레이', features: '기능', rules: '규칙', git: '깃', profile: '프로파일링' };
/** 예전 주소. 이미 띄운 알림을 눌러도 맞는 곳으로 간다. */
const OLD = { loop: 'work', time: 'profile', ideas: 'meet' };
const read = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);

function useRoute() {
  const [route, set] = useState(read);
  useEffect(() => { const change = () => set(read()); addEventListener('hashchange', change); return () => removeEventListener('hashchange', change); }, []);
  return route;
}

/** 화면마다 확인이 필요한 것. 한도가 풀리면 알아서 다시 하는 것은 세지 않는다. 하나는 한 화면에서만 센다. */
const mineIn = (state) => ({
  meet: state.meets.filter(({ status, retryAt }) => ['asking', 'failed'].includes(status) && !retryAt).length,
  rules: state.ruleTalks.filter(({ status, retryAt }) => ['asking', 'failed'].includes(status) && !retryAt).length,
  plan: state.plans.filter(({ status, retryAt }) => ['asking', 'ready', 'failed'].includes(status) && !retryAt).length,
  work: state.tasks.filter(({ status }) => ['ask', 'plan', 'stuck'].includes(status)).length,
  play: (state.toTry?.length ?? 0) + state.feedback.filter(({ status, retryAt, from }) => from !== 'meet' && ['ready', 'failed'].includes(status) && !retryAt).length,
});
const busyIn = (state) => ({ meet: state.meets.some(({ status, proto }) => status === 'thinking' || proto === 'thinking'), rules: state.ruleTalks.some(({ status }) => status === 'thinking'), plan: state.plans.some(({ status }) => status === 'thinking'), work: state.tasks.some(({ status }) => status === 'running') });

/** 내가 할 일이 새로 생기면 알린다. 창을 보고 있으면 앱이 띄우지 않는다. 작업의 알림은 루프가 직접 보낸다. */
function useNews(game, state) {
  const seen = useRef();
  useEffect(() => {
    if (!state) return;
    const now = new Map([...state.feedback.filter(({ from }) => from !== 'meet').map((item) => [`feedback ${item.id}`, item.status]), ...state.plans.map((item) => [`plan ${item.id}`, item.status]), ...state.meets.flatMap((item) => [[`meet ${item.id}`, item.status], [`proto ${item.id}`, item.proto]]), ...state.ruleTalks.map((item) => [`meet ${item.id}`, item.status])]);
    const old = seen.current?.game === game ? seen.current.now : undefined;
    seen.current = { game, now };
    if (!old || state.notify !== 'windows') return;
    const turned = (key, ...kinds) => old.get(key) === 'thinking' && kinds.includes(now.get(key));
    for (const item of state.feedback) if (turned(`feedback ${item.id}`, 'ready')) window.atelio?.notify({ title: '원인 확인, 승인 대기', body: item.proposal.understood, to: link(game, 'play') });
    for (const item of state.meets) if (turned(`proto ${item.id}`, 'ready', 'failed')) window.atelio?.notify({ title: item.proto === 'ready' ? '프로토타입 준비됨' : '프로토타입 생성 실패', body: item.title, to: link(game, 'meet', item.id) });
    for (const item of state.plans) if (turned(`plan ${item.id}`, 'asking', 'ready', 'failed')) window.atelio?.notify({ title: { asking: '기획 질문', ready: '기획 승인 대기', failed: '기획 중단됨' }[item.status], body: item.title, to: link(game, 'plan', item.id) });
    for (const item of state.meets) if (turned(`meet ${item.id}`, 'asking', 'ready')) window.atelio?.notify({ title: item.status === 'asking' ? '회의 질문' : '회의 답변 도착', body: item.title, to: link(game, 'meet', item.id) });
    for (const item of state.ruleTalks) if (turned(`meet ${item.id}`, 'asking', 'ready')) window.atelio?.notify({ title: item.status === 'asking' ? '규칙 대화 질문' : '규칙 대화 답변 도착', body: item.title, to: link(game, 'rules') });
  }, [state]);
}

function Game({ game, page, id, more, state, error }) {
  const [task, setTask] = useState();
  const [replays, setReplays] = useState(0);
  const [past, setPast] = useState();
  const [trying, setTrying] = useState(); // 해 보기로 켠 것과, 무엇을 하면 달라진 것이 보이는지
  const [trip, setTrip] = useState();
  const [scene, setScene] = useState(); // 자동 검사가 만든 장면에서 바로 시작하는 중
  // 다른 화면을 보고 와도 하던 판이 그대로 있게, 한 번 켠 게임은 숨겨만 둔다.
  const [played, setPlayed] = useState(page === 'play');
  useEffect(() => { if (page === 'play') setPlayed(true); }, [page]);
  useNews(game, state);
  useEffect(() => { setTask(undefined); }, [page]);
  useEffect(() => { api(inGame(game, 'touch'), {}).catch(() => {}); }, [game]);
  if (!state) return html`<${Wait} error=${error} />`;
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
  const sheet = task ?? (page === 'work' ? id : undefined);
  return html`${(played || page === 'play') && html`<div class="keep" key="play" hidden=${page !== 'play'}><${Play} game=${game} state=${state} open=${setTask} trying=${trying} stopTrying=${() => setTrying(undefined)} replays=${replays} replay=${replay} past=${past} setPast=${setPast} trip=${trip} tryOut=${tryOut} scene=${scene} showScene=${showScene} tapeOf=${tapeOf} away=${page !== 'play'} /></div>`}${{
    play: () => null, meet: () => html`<${Meet} game=${game} state=${state} id=${id} more=${more} />`, plan: () => html`<${Plan} game=${game} state=${state} id=${id} more=${more} />`, work: () => html`<${Work} game=${game} state=${state} />`,
    features: () => html`<${Features} game=${game} state=${state} id=${id} />`, rules: () => html`<${RulesPage} game=${game} state=${state} id=${id} />`, git: () => html`<${GitLog} game=${game} id=${id} />`, profile: () => html`<${Profile} game=${game} id=${id} />`, settings: () => html`<${Settings} game=${game} />`,
  }[page]()}${sheet && html`<${TaskSheet} key=${sheet} game=${game} state=${state} id=${sheet} close=${() => { if (task) setTask(undefined); else if (read()[1] === 'work') go(game, 'work'); }} tryOut=${tryOut} showScene=${showScene} />`}`;
}

/** 프로젝트 없이 여는 회의. 만들 게임을 정하고 프로토타입까지 해 본다. */
function Lobby({ id, more }) {
  const { data: state, error } = useData('lobby');
  useNews(LOBBY, state);
  return state ? html`<${Meet} game=${LOBBY} state=${state} id=${id} more=${more} />` : html`<${Wait} error=${error} />`;
}

/** 손을 옮기지 않고 하는 것. Ctrl+1~8 화면, Ctrl+N 새 회의, Ctrl+Enter 그 화면의 가장 중요한 단추, 위아래 화살표로 목록 옮기기 */
function useKeys(game) {
  useEffect(() => {
    const key = (event) => {
      if (document.querySelector('dialog[open]') || event.altKey || event.isComposing) return;
      const typing = event.target.matches?.('input, textarea, select');
      const page = event.ctrlKey && Object.keys(PAGES)[Number(event.key) - 1];
      if (page && game) go(game, page);
      else if (event.ctrlKey && event.key.toLowerCase() === 'n' && game) go(game, 'meet', 'new');
      else if (event.ctrlKey && event.key === 'Enter') { if (event.target.matches?.('textarea') && event.target.value.trim()) return; const main = document.querySelector('main > :not([hidden]) [data-enter] .btn.main:not(:disabled)'); if (!main) return; main.click(); }
      else if (!typing && !event.ctrlKey && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        const all = [...document.querySelectorAll('.columns > .list li > a')].filter((one) => one.offsetParent);
        const next = all[all.findIndex((one) => one.classList.contains('on')) + (event.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return;
        location.hash = next.getAttribute('href');
        next.scrollIntoView({ block: 'nearest' });
      } else return;
      event.preventDefault();
    };
    // 입력칸은 게임으로 키가 새지 않게 붙잡으므로 그보다 먼저 듣는다.
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [game]);
}

function Menu({ home, game, page, state, linked }) {
  const mine = state ? mineIn(state) : {};
  const busy = state ? busyIn(state) : {};
  return html`<nav class=${`menu ${page === 'play' && game ? 'slim' : ''}`} aria-label="메뉴"><a class="logo" href="#/" title="프로젝트 목록">A<span>telio</span></a>
    <select aria-label="프로젝트" value=${game ?? ''} onChange=${(event) => { if (event.target.value) go(event.target.value, PAGES[page] ? page : 'meet'); else location.hash = '#/'; }}>${!game && html`<option value="">프로젝트 선택</option>`}${home.games.map((one) => html`<option value=${one.id}>${one.name}${one.id !== game && home.games.some((other) => other.id !== one.id && other.name === one.name) ? ` (${one.id})` : ''}</option>`)}${game && html`<option value="">모든 프로젝트…</option>`}</select>
    ${game && html`<ul>${Object.entries(PAGES).map(([name, title]) => html`<li key=${name}><a class=${name === page ? 'on' : ''} aria-current=${name === page ? 'page' : undefined} href=${link(game, name)} title=${`${title} (Ctrl+${Object.keys(PAGES).indexOf(name) + 1})`}><${Icon} of=${name} /><span>${title}</span>${busy[name] && html`<span class="mark run"><${Icon} of="▶" /><span class="sr">실행 중</span></span>`}${mine[name] > 0 && html`<b class="badge" title=${`확인 필요 ${mine[name]}개`}>${mine[name]}</b>`}</a></li>`)}</ul>`}
    <div class="menu-foot">${!linked && html`<p class="mark stuck" role="alert" title="서버에 다시 연결 중"><${Icon} of="■" /> <span>서버에 다시 연결 중</span></p>`}<${Usage} usage=${home.usage} />${game && html`<a class=${page === 'settings' ? 'on' : ''} href=${link(game, 'settings')} title="설정"><${Icon} of="gear" /><span>설정</span></a>`}</div></nav>`;
}

function App() {
  const [game, asked = 'meet', id, more] = useRoute();
  const [linked, setLinked] = useState(true);
  const { data: home } = useData('home');
  useKeys(home?.games.some((one) => one.id === game) ? game : undefined);
  const { data: state, error } = useData(home?.games.some((one) => one.id === game) ? inGame(game) : undefined);
  useEffect(() => { listen(setLinked); window.atelio?.onGo((to) => { location.hash = to; }); }, []);
  // 막 만든 게임은 목록이 새로 올 때까지 잠깐 없다. 그동안 첫 화면을 번쩍 보이지 않는다.
  const [fresh, setFresh] = useState(true);
  useEffect(() => { setFresh(true); const wait = setTimeout(() => setFresh(false), 2500); return () => clearTimeout(wait); }, [game]);
  if (!home) return html`<div class="strip"></div><${Wait} text=${linked ? '불러오는 중' : '서버 연결 끊김. 재시작 중'} />`;
  const real = home.games.find((one) => one.id === game);
  const page = OLD[asked] ?? (PAGES[asked] || asked === 'settings' ? asked : 'meet');
  const Page = { new: NewProject, open: OpenProject }[asked];
  return html`<${Menu} home=${home} game=${real?.id} page=${page} state=${state} linked=${linked} /><div class="strip" aria-hidden="true"></div>
    <main class=${window.atelio ? 'windowed' : ''}>${real ? html`<${Game} key=${game} game=${game} page=${page} id=${OLD[asked] ? undefined : id} more=${more} state=${state} error=${error} />` : Page && game === LOBBY ? html`<${Page} />` : game === LOBBY && asked === 'meet' ? html`<${Lobby} id=${id} more=${more} />` : game && game !== LOBBY && fresh ? html`<${Wait} />` : html`<${Home} home=${home} />`}</main>`;
}

render(html`<${App} />`, document.getElementById('app'));
