// 앱을 켜면 처음 보는 화면: 최근 프로젝트, 새 프로젝트, 기존 게임 열기, 프로젝트 설정
import { useEffect, useState } from './vendor/preact.js';
import { ago, api, Button, flow, go, html, Icon, inGame, link, useData, Wait } from './core.js';

const flowCover = ({ id, cover }) => `/flow/${encodeURIComponent(id)}/cover.png?${cover}`;
/** 위치는 끝의 두 칸만 보여 주고, 올려 두면 전체가 나온다. */
const where = (root) => { const parts = root.split(/[\\/]/); return parts.length > 4 ? `… \\ ${parts.slice(-3, -1).join(' \\ ')}` : root; };
/** 긴 위치는 앞을 줄인다. 중요한 것은 끝이다. */
const tail = (path) => { const parts = path.split(/[\\/]/); return path.length > 48 && parts.length > 4 ? `… \\ ${parts.slice(-3).join(' \\ ')}` : path; };
const State = ({ game }) => (!game ? '' : game.problem ? html`<span class="mark stuck"><${Icon} of="■" /> 설정을 읽지 못함</span>` : game.needs > 0 ? html`<span class="mark ask"><${Icon} of="?" /> 답할 것 ${game.needs}개</span>` : game.running ? html`<span class="mark run"><${Icon} of="▶" /> 만드는 중</span>` : game.left > 0 ? html`<small>할 일 ${game.left}개</small>` : '');

const Project = ({ item, game, big, twin, proto }) => (item.found ? html`<a title=${item.root} class=${`project ${big ? 'big' : ''}`} href=${link(item.id, 'play')}>
    <span class="cover">${proto || item.cover ? html`<img src=${proto ?? flowCover(item)} alt="" />` : html`<b>${item.name.slice(0, 1)}</b>`}</span>
    <span class="about"><b>${item.name}</b><${State} game=${game} />${item.openedAt > 0 && html`<small>${ago(item.openedAt)}</small>`}${twin && !big && html`<small>${item.root.split(/[\\/]/).at(-1)} 폴더</small>`}${big && html`<small title=${item.root}>${where(item.root)}</small><span class="btn main big">이어서 하기</span>`}</span></a>`
  : html`<div class="project lost"><span class="about"><b>${item.name}</b><span class="mark stuck"><${Icon} of="■" /> 폴더를 찾을 수 없어요</span><small>${item.root}</small><${Button} small run=${() => api('projects/forget', { id: item.id })}>목록에서 빼기</${Button}></span></div>`);

/** 무엇으로 만들지. 버전이 여럿이면 버전도 고른다. */
export function Engines({ engines, engine, version, pick }) {
  const one = engines.find(({ id }) => id === engine);
  const now = one.versions.find(({ id }) => id === version);
  return html`<div class="engines">${engines.length > 1 && html`<span class="flip" role="group" aria-label="무엇으로 만들까요">${engines.map(({ id, name, versions }) => html`<button type="button" class=${id === engine ? 'on' : ''} aria-pressed=${id === engine} onClick=${() => pick(id, versions[0]?.id)}>${name}</button>`)}</span>`}
    ${one.versions.length > 0 && html`<label><span>버전</span><select value=${version} onChange=${(event) => pick(engine, event.target.value)}>${one.versions.map(({ id, name, tested }) => html`<option value=${id}>${name}${tested ? '' : ' (확인 안 함)'}</option>`)}</select></label>`}
    ${now && !now.tested && html`<p class="quiet">이 버전으로는 Atelio가 끝까지 되는지 아직 확인하지 않았어요.</p>`}${one.missing && one.versions.length === 0 && html`<p class="mark stuck long"><${Icon} of="■" /> ${one.missing}</p>`}${one.note && html`<p class="quiet">${one.note}</p>`}</div>`;
}

/** 게임이 하나도 없을 때. 그림을 누르면 기본값으로 바로 만들고 플레이한다. */
function First() {
  const { data, error } = useData('start');
  const [making, setMaking] = useState('');
  const [picked, setPicked] = useState();
  const [problem, setProblem] = useState('');
  if (!data) return html`<${Wait} error=${error} text='여는 중' />`;
  const engine = data.engines.find(({ id }) => id === picked?.engine) ?? data.engines[0];
  const make = async ({ id, name }) => {
    if (making) return;
    setMaking(id);
    setProblem('');
    try { const made = await api('projects/new', { name: id === 'empty' ? '새 게임' : name, location: data.location, engine: engine.id, template: id, options: engine.options, version: picked?.version ?? engine.versions[0]?.id }); go(made.id, 'play'); } catch (failure) { setProblem(failure.message); setMaking(''); }
  };
  return html`<div class="first"><header><h1>하나 눌러서 바로 시작하세요</h1><p>움직여 보다가 이상하거나 아쉬운 곳을 찍고 한마디 하면, AI가 고쳐서 다시 보여 줘요.</p></header>
    <${Engines} engines=${data.engines} engine=${engine.id} version=${picked?.version ?? engine.versions[0]?.id} pick=${(id, version) => { setPicked({ engine: id, version }); setProblem(''); }} />
    <ul>${engine.templates.map((one) => html`<li key=${one.id}><button type="button" onClick=${() => make(one)} disabled=${Boolean(making) || Boolean(engine.missing && engine.versions.length === 0)} class=${making === one.id ? 'on' : ''}><span class="picture"><img src=${`/template/${engine.id}/${one.id}`} alt="" />${making === one.id && html`<em>만드는 중</em>`}</span><b>${one.name}</b><small>${one.about}</small></button></li>`)}</ul>
    ${problem && html`<p class="problem" role="alert">${problem}</p>`}
    <footer><a class="btn" href=${link('-', 'open')}>만들던 게임 열기</a><a class="btn" href=${link('-', 'ideas')}>떠오른 게임을 말로 만들어 보기</a><a class="btn" href=${link('-', 'new')}>이름과 위치 정해서 만들기</a></footer></div>`;
}

export function Home({ home }) {
  const [first, ...rest] = home.projects;
  // 켜고 엔터를 누르면 하던 게임이 바로 열린다.
  useEffect(() => { const key = (event) => { if (event.key === 'Enter' && first?.found && document.activeElement === document.body) go(first.id, 'play'); }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, [first?.id]);
  const games = new Map(home.games.map((game) => [game.id, game]));
  // 프로토타입에서 온 게임은 첫 작업이 들어간 뒤 한 번 켜기 전까지 표지가 빈 화면이라, 해 본 그림을 보여 준다.
  const proto = (id) => {
    const { firstDone } = games.get(id) ?? {};
    if (firstDone && home.projects.find((item) => item.id === id)?.cover > firstDone) return undefined;
    const one = home.protos.find(({ cover, game, talk }) => cover && !game && talk?.game === id);
    return one && `/proto-file/${one.id}/.workflow/screens/cover.png?${one.cover}`;
  };
  if (!first) return html`<${First} />`;
  return html`<div class="home"><nav class="paper" aria-label="시작">
      <a class="btn" href=${link('-', 'new')}><${Icon} of="plus" />새 프로젝트</a><a class="btn" href=${link('-', 'open')}><${Icon} of="folder" />기존 게임 열기</a>
      <a class="btn" href=${link('-', 'ideas')}><${Icon} of="ideas" />아이디어만 먼저 해 보기</a><p class="quiet">떠오른 것을 HTML 하나로 바로 만들어 해 보고, 재미있으면 그때 프로젝트로 만들어요.</p></nav>
    <section><h1>최근 프로젝트</h1><div class="projects"><${Project} item=${first} game=${games.get(first.id)} proto=${proto(first.id)} big />${rest.map((item) => html`<${Project} key=${item.id} item=${item} game=${games.get(item.id)} proto=${proto(item.id)} twin=${home.projects.some((one) => one !== item && one.name === item.name)} />`)}</div></section></div>`;
}

// ---- 자세히: 새 프로젝트와 프로젝트 설정이 함께 쓴다 ----

const ROLES = { implement: '만들기', writeTests: '테스트 쓰기', checkTests: '테스트 점검', review: '검토', answer: '질문에 답하기' };
const MODELS = [['opus', 'Opus: 꼼꼼함'], ['sonnet', 'Sonnet: 빠름'], ['haiku', 'Haiku: 아주 빠름, 간단한 일']];

function Options({ value, change }) {
  const set = (part) => change({ ...value, ...part });
  return html`<div class="options">
    <label><b>동시에 만들 작업 수</b><select value=${value.slots} onChange=${(event) => set({ slots: Number(event.target.value) })}>${[1, 2, 3, 4].map((count) => html`<option value=${count}>${count}개</option>`)}</select><small>많을수록 빨리 끝나지만 사용 한도도 빨리 써요</small></label>
    <fieldset><legend><b>역할마다 쓸 AI</b></legend>${Object.entries(ROLES).map(([role, name]) => { const choice = value.roles[role]; return html`<label class="role"><span>${name}</span><select value=${choice.model} onChange=${(event) => set({ roles: { ...value.roles, [role]: { ...choice, model: event.target.value } } })}>${MODELS.map(([model, title]) => html`<option value=${model}>${title}</option>`)}${!MODELS.some(([model]) => model === choice.model) && html`<option value=${choice.model}>${choice.model}</option>`}</select></label>`; })}</fieldset>
    <label><b>조심해서 고칠 곳</b><textarea rows="3" value=${value.heavy.join('\n')} onInput=${(event) => set({ heavy: event.target.value.split('\n') })}></textarea><small>한 줄에 하나. 여기 적은 파일을 고칠 때는 먼저 계획을 보여 주고 물어봐요. 예: 저장 파일을 다루는 폴더. 잘 모르겠으면 그대로 두세요</small></label>
    <label><b>알림</b><select value=${value.notify} onChange=${(event) => set({ notify: event.target.value })}><option value="windows">윈도우 알림 받기</option><option value="none">받지 않기</option></select></label></div>`;
}
const clean = (options) => ({ ...options, heavy: options.heavy.map((line) => line.trim()).filter(Boolean) });

const Folder = ({ value, change, label, title, kind }) => { const [typing, setTyping] = useState(false); return html`<label class="folder"><b>${label}</b><span><input type="text" title=${value} onFocus=${() => setTyping(true)} onBlur=${() => setTyping(false)} value=${typing ? value : tail(value)} spellcheck="false" onInput=${(event) => change(event.target.value)} /><${Button} kind=${kind} run=${async () => { const picked = await window.atelio.pickFolder(title); if (picked) change(picked); }}>폴더 고르기</${Button}></span></label>`; };

export function NewProject() {
  const { data, error } = useData('start');
  const [form, setForm] = useState();
  useEffect(() => { if (data && !form) setForm({ name: data.name, location: data.location, engine: data.engines[0].id, version: data.engines[0].versions[0]?.id, template: data.engines[0].templates[0].id, options: data.options }); }, [data]);
  if (!form) return html`<${Wait} error=${error} text='여는 중' />`;
  const set = (part) => setForm({ ...form, ...part });
  const engine = data.engines.find(({ id }) => id === form.engine);
  const make = async () => { const made = await api('projects/new', { ...form, options: clean(form.options) }); go(made.id, 'play'); };
  return html`<form class="page new" onSubmit=${(event) => event.preventDefault()} onKeyDown=${(event) => { if (event.key === 'Escape') location.hash = '#/'; }}><p><a href="#/"><${Icon} of="←" /> 프로젝트</a></p><h1>무엇에서 시작할까요?</h1>
    <${Engines} engines=${data.engines} engine=${form.engine} version=${form.version} pick=${(id, version) => { const next = data.engines.find((one) => one.id === id); set(id === form.engine ? { version } : { engine: id, version, template: next.templates[0].id, options: next.options }); }} />
    <fieldset class="templates"><legend class="sr">시작 템플릿</legend>${engine.templates.map(({ id, name, about, cover }) => html`<label class=${form.template === id ? 'on' : ''}><input type="radio" class="sr" name="template" checked=${form.template === id} onChange=${() => set({ template: id })} />
      <span class="cover">${cover && html`<img src=${`/template/${form.engine}/${id}`} alt="" />`}</span><span class="about"><b>${name}</b><small>${about}</small></span></label>`)}</fieldset>
    <div class="paper make"><label><b>이름</b><input type="text" value=${form.name} onFocus=${(event) => event.target.select()} onInput=${(event) => set({ name: event.target.value })} /></label>
      <${Folder} label="만들 위치" title="프로젝트를 만들 위치" value=${form.location} change=${(location) => set({ location })} />
      <details><summary>자세히</summary><${Options} value=${form.options} change=${(options) => set({ options })} /></details>
      <div class="row-buttons"><${Button} kind="main big" run=${make}>만들고 바로 플레이</${Button}></div></div></form>`;
}

export function OpenProject() {
  const [folder, setFolder] = useState('');
  const [plan, setPlan] = useState();
  const [problem, setProblem] = useState('');
  const { data } = useData('start');
  const [options, setOptions] = useState();
  useEffect(() => {
    setPlan(undefined);
    setProblem('');
    if (!folder.trim()) return undefined;
    let mine = true;
    const wait = setTimeout(() => fetch('/api/projects/inspect', { method: 'POST', headers: { 'content-type': 'application/json', 'x-atelio': '1' }, body: JSON.stringify({ folder }) }).then(async (answer) => { const value = await answer.json(); if (mine) { if (answer.ok) setPlan(value); else setProblem(value.error); } }), 250);
    return () => { mine = false; clearTimeout(wait); };
  }, [folder]);
  const open = async () => { const made = await api('projects/open', { folder, options: options ? clean(options) : {} }); go(made.id, 'play'); };
  const groups = plan && !plan.ready ? [...Map.groupBy(plan.add, ({ why }) => why)] : [];
  return html`<div class="page"><p><a href="#/"><${Icon} of="←" /> 프로젝트</a></p><h1>만들던 게임을 그 자리에서 열어요</h1><div class="paper make"><${Folder} label="게임 폴더" title="게임 폴더 고르기" kind=${folder ? '' : 'main'} value=${folder} change=${setFolder} />
      ${problem && html`<p class="mark stuck long" role="alert"><${Icon} of="■" /> ${problem}</p>`}
      ${!folder && html`<p class="quiet">고르면 이 게임에 새로 넣을 파일을 먼저 보여 줘요. 허락하기 전에는 아무것도 바뀌지 않아요.</p>`}
      ${!folder && data && html`<section class="kinds"><h2>이런 폴더를 고르면 돼요</h2><ul>${data.engines.map(({ id, name, hint, templates }) => html`<li key=${id}><span class="cover"><img src=${`/template/${id}/${templates[0].id}`} alt="" /></span><span class="about"><b>${name}</b><small>${hint}${/[가-힣]$/.test(hint) && (hint.charCodeAt(hint.length - 1) - 0xac00) % 28 === 0 ? '가' : '이'} 있는 폴더</small></span></li>`)}</ul></section>`}
      ${plan?.ready && html`<p><b>${plan.name}</b>은 이미 준비되어 있어요. 더할 것이 없어요.</p>`}
      ${plan && !plan.ready && html`<h2>${plan.name}</h2><p>있던 파일은 하나도 바꾸지 않고, 아래 ${plan.add.length}개만 더해요.</p>
        <ul class="adds">${groups.map(([why, files]) => html`<li><b>${why}</b><span>${files.map(({ file }) => file).filter((file) => !file.endsWith('.gitkeep')).join(', ')}</span></li>`)}</ul>
        <dl class="facts"><dt>엔진</dt><dd>${plan.engine}${plan.version ? ` ${plan.version}` : ''}</dd><dt>게임 띄우기</dt><dd>${plan.how}</dd><dt>자동 검사</dt><dd>${plan.checks.join(', ')}</dd>
          <dt>깃</dt><dd>${plan.commits ? `쓰던 기록에 이어서, ${plan.branch}에 더한 것만 커밋해요` : '아직 기록이 없어서, 지금 모습을 첫 기록으로 남기고 시작해요'}</dd></dl>
        ${plan.changed > 0 && html`<p class="mark ask"><${Icon} of="?" /> 아직 커밋하지 않은 변경이 ${plan.changed}개 있어요. 그대로 두지만, AI는 커밋된 것만 볼 수 있어요.</p>`}
        ${plan.kept.length > 0 && html`<p class="quiet">이미 있어서 그대로 두는 파일: ${plan.kept.join(', ')}</p>`}
        ${data && html`<details><summary>자세히</summary><${Options} value=${options ?? data.options} change=${setOptions} /></details>`}`}
      ${plan && html`<div class="row-buttons"><${Button} kind="main big" run=${open}>${plan.ready ? '열기' : '더하고 열기'}</${Button}></div>`}</div></div>`;
}

/** 세팅이 끝나면 제대로 됐는지 하나씩 확인한 결과 */
export function Setup({ game, setup, always }) {
  if (!setup) return null;
  const bad = setup.checks.filter(({ state }) => state === 'bad');
  if (setup.done && bad.length === 0 && !always) return null;
  const SIGN = { wait: ['·', 'wait'], now: ['▶', 'run'], ok: ['✓', 'done'], bad: ['■', 'stuck'] };
  return html`<section class="setup" aria-live="polite"><h3>${!setup.done ? '제대로 됐는지 확인하는 중이에요' : bad.length > 0 ? `손볼 것이 ${bad.length}개 있어요` : '모두 제대로 됐어요'}</h3>
    <ul>${setup.checks.map(({ name, state, problem }) => html`<li><span class=${`mark ${SIGN[state][1]}`}><${Icon} of=${SIGN[state][0]} /> ${name}</span>${problem && html`<p class="long">${problem.split('\n')[0]}</p>${problem.includes('\n') && html`<details><summary>자세한 내용</summary><pre>${problem.split('\n').slice(1).join('\n')}</pre></details>`}`}</li>`)}</ul>
    ${setup.done && html`<${Button} small run=${() => api(inGame(game, 'verify'), {})}>다시 확인하기</${Button}>`}</section>`;
}

export function Settings({ game }) {
  const { data, error } = useData(inGame(game, 'settings'));
  const [form, setForm] = useState();
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (data && !form) setForm({ name: data.name, options: data.options }); }, [data]);
  if (!form) return html`<${Wait} error=${error} text='읽는 중' />`;
  const change = (part) => { setForm({ ...form, ...part }); setSaved(false); };
  return html`<div class="page settings"><h1>프로젝트 설정</h1><img class="which" src=${flow(game, '.workflow/cover.png')} alt="" onError=${(event) => { event.target.hidden = true; }} /><div class="paper make"><label><b>이름</b><input type="text" value=${form.name} onInput=${(event) => change({ name: event.target.value })} /></label>
      <${Options} value=${form.options} change=${(options) => change({ options })} />
      <div class="row-buttons"><${Button} kind="main" run=${async () => { await api(inGame(game, 'settings'), { ...form, options: clean(form.options) }); setSaved(true); }}>저장하기</${Button}>${saved && html`<span class="mark done"><${Icon} of="✓" /> 저장했어요${data.running ? '. 지금 도는 루프는 다음에 켤 때부터 바뀌어요' : ''}</span>`}</div></div>
    <div class="paper make"><${Setup} game=${game} setup=${data.setup ?? { done: true, checks: [] }} always /><p class="quiet long">${data.root}</p></div></div>`;
}
