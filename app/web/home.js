// 앱을 켜면 처음 보는 화면: 최근 프로젝트, 새 프로젝트, 기존 게임 열기, 프로젝트 설정
import { useEffect, useState } from './vendor/preact.js';
import { ago, api, Button, go, Head, html, Icon, inGame, link, useData, Wait } from './core.js';

const flowCover = ({ id, cover }) => `/flow/${encodeURIComponent(id)}/cover.png?${cover}`;
/** 긴 위치는 앞을 줄인다. 중요한 것은 끝이다. */
const tail = (path) => { const parts = path.split(/[\\/]/); return path.length > 48 && parts.length > 4 ? `… \\ ${parts.slice(-3).join(' \\ ')}` : path; };
const State = ({ game }) => (!game ? '' : game.problem ? html`<span class="mark stuck"><${Icon} of="■" /> 설정을 읽지 못함</span>` : game.needs > 0 ? html`<span class="mark ask">내 차례 <b class="badge">${game.needs}</b></span>` : game.running ? html`<span class="mark run"><${Icon} of="▶" /> 루프 실행 중</span>` : game.left > 0 ? html`<small>남은 작업 ${game.left}개</small>` : '');

const Project = ({ item, game, twin }) => (item.found ? html`<a title=${item.root} class="project" href=${link(item.id, 'meet')}>
    <span class="cover">${item.cover ? html`<img src=${flowCover(item)} alt="" />` : html`<b>${item.name.slice(0, 1)}</b>`}</span>
    <span class="about"><b>${item.name}${twin && html` <small>${item.root.split(/[\\/]/).at(-1)}</small>`}</b><${State} game=${game} /><small>${tail(item.root)}</small>${item.openedAt > 0 && html`<small>${ago(item.openedAt)}</small>`}</span></a>`
  : html`<div class="project lost"><span class="about"><b>${item.name}</b><span class="mark stuck"><${Icon} of="■" /> 폴더 없음</span><small>${item.root}</small><${Button} small run=${() => api('projects/forget', { id: item.id })}>목록에서 빼기</${Button}></span></div>`);

/** 무엇으로 만들지. 버전이 여럿이면 버전도 고른다. */
export function Engines({ engines, engine, version, pick }) {
  const one = engines.find(({ id }) => id === engine);
  const now = one.versions.find(({ id }) => id === version);
  return html`<div class="engines">${engines.length > 1 && html`<span class="flip" role="group" aria-label="엔진">${engines.map(({ id, name, versions }) => html`<button type="button" class=${id === engine ? 'on' : ''} aria-pressed=${id === engine} onClick=${() => pick(id, versions[0]?.id)}>${name}</button>`)}</span>`}
    ${one.versions.length > 0 && html`<label><span>버전</span><select value=${version} onChange=${(event) => pick(engine, event.target.value)}>${one.versions.map(({ id, name, tested }) => html`<option value=${id}>${name}${tested ? '' : ' (확인 안 함)'}</option>`)}</select></label>`}
    ${now && !now.tested && html`<p class="quiet">동작 확인이 안 된 버전</p>`}${one.missing && one.versions.length === 0 && html`<p class="mark stuck long"><${Icon} of="■" /> ${one.missing}</p>`}${one.note && html`<p class="quiet">${one.note}</p>`}</div>`;
}

export function Home({ home }) {
  const games = new Map(home.games.map((game) => [game.id, game]));
  return html`<div class="screen"><${Head} title="프로젝트"><a class="btn small" href=${link('-', 'open')}><${Icon} of="folder" />기존 게임 열기</a><a class="btn small main" href=${link('-', 'new')}><${Icon} of="plus" />새 프로젝트</a></${Head}>
    <div class="scroll">${home.projects.length === 0 ? html`<div class="empty"><h2>프로젝트 없음</h2><p>새로 만들거나 기존 게임 폴더 열기</p></div>` : html`<div class="projects">${home.projects.map((item) => html`<${Project} key=${item.id} item=${item} game=${games.get(item.id)} twin=${home.projects.filter(({ name }) => name === item.name).length > 1} />`)}</div>`}</div></div>`;
}

// ---- 자세히: 새 프로젝트와 프로젝트 설정이 함께 쓴다 ----

const ROLES = { implement: '구현', writeTests: '테스트 작성', checkTests: '테스트 점검', review: '리뷰', answer: '질문 답변' };
const MODELS = [['opus', 'Opus: 꼼꼼함'], ['sonnet', 'Sonnet: 빠름'], ['haiku', 'Haiku: 아주 빠름, 간단한 일']];

function Options({ value, change }) {
  const set = (part) => change({ ...value, ...part });
  return html`<div class="options">
    <label><b>슬롯</b><select value=${value.slots} onChange=${(event) => set({ slots: Number(event.target.value) })}>${[1, 2, 3, 4].map((count) => html`<option value=${count}>${count}개</option>`)}</select><small>동시 실행 작업 수. 많을수록 빠르고 사용량도 큼</small></label>
    <fieldset><legend><b>에이전트별 모델</b></legend>${Object.entries(ROLES).map(([role, name]) => { const choice = value.roles[role]; return html`<label class="role"><span>${name}</span><select value=${choice.model} onChange=${(event) => set({ roles: { ...value.roles, [role]: { ...choice, model: event.target.value } } })}>${MODELS.map(([model, title]) => html`<option value=${model}>${title}</option>`)}${!MODELS.some(([model]) => model === choice.model) && html`<option value=${choice.model}>${choice.model}</option>`}</select></label>`; })}</fieldset>
    <label><b>무거움 트랙 파일</b><textarea rows="3" value=${value.heavy.join('\n')} onInput=${(event) => set({ heavy: event.target.value.split('\n') })}></textarea><small>한 줄에 하나. 해당 파일을 바꾸는 작업은 무거움 트랙, 계획부터 승인</small></label>
    <label><b>알림</b><select value=${value.notify} onChange=${(event) => set({ notify: event.target.value })}><option value="windows">윈도우 알림</option><option value="discord">디스코드</option><option value="none">끄기</option></select>${value.notify === 'discord' && html`<small>환경 변수 ${value.webhookEnv ?? 'ATELIO_DISCORD_WEBHOOK'}의 웹훅으로 전송. 내 차례, 완료, 중단 시 알림</small>`}</label></div>`;
}
const clean = (options) => ({ ...options, heavy: options.heavy.map((line) => line.trim()).filter(Boolean) });

const Folder = ({ value, change, label, title, kind }) => { const [typing, setTyping] = useState(false); return html`<label class="folder"><b>${label}</b><span><input type="text" title=${value} onFocus=${() => setTyping(true)} onBlur=${() => setTyping(false)} value=${typing ? value : tail(value)} spellcheck="false" onInput=${(event) => change(event.target.value)} /><${Button} kind=${kind} run=${async () => { const picked = await window.atelio.pickFolder(title); if (picked) change(picked); }}>폴더 선택</${Button}></span></label>`; };

export function NewProject() {
  const { data, error } = useData('start');
  const [form, setForm] = useState();
  useEffect(() => { if (data && !form) setForm({ name: data.name, location: data.location, engine: data.engines[0].id, version: data.engines[0].versions[0]?.id, template: data.engines[0].templates[0].id, options: data.options }); }, [data]);
  if (!form) return html`<${Wait} error=${error} text='여는 중' />`;
  const set = (part) => setForm({ ...form, ...part });
  const engine = data.engines.find(({ id }) => id === form.engine);
  const make = async () => { const made = await api('projects/new', { ...form, options: clean(form.options) }); go(made.id, 'meet'); };
  return html`<div class="screen"><${Head} title="새 프로젝트"><a class="btn small" href="#/">취소</a></${Head}><form class="page new" onSubmit=${(event) => event.preventDefault()} onKeyDown=${(event) => { if (event.key === 'Escape') location.hash = '#/'; }}>
    <${Engines} engines=${data.engines} engine=${form.engine} version=${form.version} pick=${(id, version) => { const next = data.engines.find((one) => one.id === id); set(id === form.engine ? { version } : { engine: id, version, template: next.templates[0].id, options: next.options }); }} />
    <fieldset class="templates"><legend class="sr">시작 템플릿</legend>${engine.templates.map(({ id, name, about, cover }) => html`<label class=${form.template === id ? 'on' : ''}><input type="radio" class="sr" name="template" checked=${form.template === id} onChange=${() => set({ template: id })} />
      <span class="cover">${id === 'empty' ? html`<${Icon} of="plus" />` : cover && html`<img src=${`/template/${form.engine}/${id}`} alt="" />`}</span><span class="about"><b>${name}</b><small>${about}</small></span></label>`)}</fieldset>
    <div class="paper make"><label><b>이름</b><input type="text" value=${form.name} onFocus=${(event) => event.target.select()} onInput=${(event) => set({ name: event.target.value })} /></label>
      <${Folder} label="만들 위치" title="프로젝트를 만들 위치" value=${form.location} change=${(location) => set({ location })} />
      <details><summary>자세히</summary><${Options} value=${form.options} change=${(options) => set({ options })} /></details>
      <div class="row-buttons"><${Button} kind="main big" run=${make}>만들기</${Button}></div></div></form></div>`;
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
  const open = async () => { const made = await api('projects/open', { folder, options: options ? clean(options) : {} }); go(made.id, 'meet'); };
  const groups = plan && !plan.ready ? [...Map.groupBy(plan.add, ({ why }) => why)] : [];
  return html`<div class="screen"><${Head} title="기존 게임 열기"><a class="btn small" href="#/">취소</a></${Head}><div class="page"><div class="paper make"><${Folder} label="게임 폴더" title="게임 폴더 선택" kind=${folder ? '' : 'main'} value=${folder} change=${setFolder} />
      ${problem && html`<p class="mark stuck long" role="alert"><${Icon} of="■" /> ${problem}</p>`}
      ${!folder && html`<p class="quiet">추가할 파일을 먼저 표시. 승인 전에는 변경 없음</p>`}
      ${!plan && data && html`<section class="kinds"><h2>열 수 있는 폴더</h2><ul>${data.engines.map(({ id, name, hint, templates }) => html`<li key=${id}><span class="cover"><img src=${`/template/${id}/${templates[0].id}`} alt="" /></span><span class="about"><b>${name}</b><small>${hint}${/[가-힣]$/.test(hint) && (hint.charCodeAt(hint.length - 1) - 0xac00) % 28 === 0 ? '가' : '이'} 있는 폴더</small></span></li>`)}</ul></section>`}
      ${plan?.ready && html`<p><b>${plan.name}</b> · 준비됨, 추가할 파일 없음</p>`}
      ${plan && !plan.ready && html`<h2>${plan.name}</h2><p>파일 ${plan.add.length}개 추가 · 기존 파일 변경 없음</p>
        <ul class="adds">${groups.map(([why, files]) => html`<li><b>${why}</b><span>${files.map(({ file }) => file).filter((file) => !file.endsWith('.gitkeep')).join(', ')}</span></li>`)}</ul>
        <dl class="facts"><dt>엔진</dt><dd>${plan.engine}${plan.version ? ` ${plan.version}` : ''}</dd><dt>실행 방법</dt><dd>${plan.how}</dd><dt>자동 검사</dt><dd>${plan.checks.join(', ')}</dd>
          <dt>깃</dt><dd>${plan.commits ? `${plan.branch}에 추가한 파일만 커밋` : '저장소 새로 만들고 현재 상태를 첫 커밋'}</dd></dl>
        ${plan.changed > 0 && html`<p class="mark ask"><${Icon} of="?" /> 커밋 안 된 변경 ${plan.changed}개. 그대로 유지되지만 AI는 커밋된 내용만 읽음</p>`}
        ${plan.kept.length > 0 && html`<p class="quiet">유지되는 기존 파일: ${plan.kept.join(', ')}</p>`}
        ${data && html`<details><summary>자세히</summary><${Options} value=${options ?? data.options} change=${setOptions} /></details>`}`}
      ${plan && html`<div class="row-buttons"><${Button} kind="main big" run=${open}>${plan.ready ? '열기' : '추가하고 열기'}</${Button}></div>`}</div></div></div>`;
}

/** 세팅이 끝나면 제대로 됐는지 하나씩 확인한 결과 */
export function Setup({ game, setup, always }) {
  if (!setup) return null;
  const bad = setup.checks.filter(({ state }) => state === 'bad');
  if (setup.done && bad.length === 0 && !always) return null;
  const SIGN = { wait: ['·', 'wait'], now: ['▶', 'run'], ok: ['✓', 'done'], bad: ['■', 'stuck'] };
  return html`<section class="setup" aria-live="polite"><h2>점검 <small>${!setup.done ? '진행 중' : bad.length > 0 ? `문제 ${bad.length}개` : setup.checks.length > 0 ? '모두 정상' : '기록 없음'}</small></h2>
    <ul>${setup.checks.map(({ name, state, problem }) => html`<li><span class=${`mark ${SIGN[state][1]}`}><${Icon} of=${SIGN[state][0]} /> ${name}</span>${problem && html`<p class="long">${problem.split('\n')[0]}</p>${problem.includes('\n') && html`<details><summary>자세한 내용</summary><pre>${problem.split('\n').slice(1).join('\n')}</pre></details>`}`}</li>`)}</ul>
    ${setup.done && html`<${Button} small run=${() => api(inGame(game, 'verify'), {})}>${setup.checks.length > 0 ? '다시 점검하기' : '점검하기'}</${Button}>`}</section>`;
}

export function Settings({ game }) {
  const { data, error } = useData(inGame(game, 'settings'));
  const [form, setForm] = useState();
  const [saved, setSaved] = useState(false);
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (data && !form) setForm({ name: data.name, options: data.options }); }, [data]);
  if (!form) return html`<${Wait} error=${error} text='읽는 중' />`;
  const change = (part) => { setForm({ ...form, ...part }); setSaved(false); setTouched(true); };
  return html`<div class="screen"><${Head} title="설정" /><div class="page settings"><div class="paper make"><label><b>이름</b><input type="text" value=${form.name} onInput=${(event) => change({ name: event.target.value })} /></label>
      <${Options} value=${form.options} change=${(options) => change({ options })} />
      <div class="row-buttons"><${Button} kind="main" disabled=${!touched} run=${async () => { await api(inGame(game, 'settings'), { ...form, options: clean(form.options) }); setSaved(true); setTouched(false); }}>저장하기</${Button}>${saved && html`<span class="mark done"><${Icon} of="✓" /> 저장됨${data.running ? '. 실행 중인 루프는 다음 시작부터 적용' : ''}</span>`}</div></div>
    <div class="paper make"><${Setup} game=${game} setup=${data.setup ?? { done: true, checks: [] }} always /><section><h2>게임 폴더</h2><p class="quiet long">${data.root.split(/(?<=[\\/])/).map((part) => html`${part}<wbr />`)}</p></section></div></div></div>`;
}
