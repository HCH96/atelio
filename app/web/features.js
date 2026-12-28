// 기능. 카테고리별로 어디까지 됐는지 보고, 누르면 규칙과 작업과 결정 이유가 나온다. 문서도 여기서 고친다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { api, Doc, go, Head, html, Icon, inGame, link, Mark, Tabs, Text, Track, useData, useDoc, Wait, when } from './core.js';
import { SideTalk } from './meet.js';

const STATE = { planned: ['기획됨', 'wait', '·'], making: ['구현 중', 'run', '▶'], done: ['완료', 'done', '✓'] };
const Tag = ({ state }) => { const [name, tone, sign] = STATE[state]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${name}</span>`; };

function Detail({ game, id, state }) {
  const { data: feature, error } = useData(inGame(game, `feature/${id}`));
  const [talking, setTalking] = useState(false);
  if (!feature) return html`<section class="main-pane"><${Wait} error=${error} /></section>`;
  if (feature.missing) return html`<section class="main-pane"><${Wait} error="기능 없음. 문서에서 빠졌거나 주소가 다름" back=${[link(game, 'features'), '첫 기능 열기']} /></section>`;
  return html`<${Page} game=${game} feature=${feature} talk=${!talking && (() => setTalking(true))} />
    ${talking && html`<${SideTalk} key=${id} game=${game} state=${state} about=${{ kind: 'feature', id: feature.id, title: feature.name }} close=${() => setTalking(false)} />`}`;
}

/** 명세에서 첫 문단은 이름 아래로, 코드 위치는 접어서 맨 아래로 보낸다. 나머지는 적힌 순서 그대로 */
export function pieces(source) {
  const text = source.replace(/^\s*# .*\n+/, '');
  const [, lead = ''] = /^((?![#|`>-]|\d+\.)[^\n]+(?:\n(?![#|`>-]|\d+\.)[^\n]+)*)/.exec(text) ?? [];
  const parts = text.slice(lead.length).split(/^(?=## )/m);
  const code = parts.filter((part) => part.startsWith('## 코드 위치'));
  return { lead, body: parts.filter((part) => !code.includes(part)).join('').trim().replace(/^## 규칙\n+/, ''), code: code.join('\n').replace(/^## .*\n+/gm, '').trim() };
}

function Page({ game, feature, talk }) {
  const [tab, setTab] = useState('rules');
  const save = (doc) => (text, was) => api(inGame(game, 'doc'), { path: doc.path, text, was });
  const of = (kind) => feature.docs.filter((doc) => doc.kind === kind);
  const [[spec, ...specs], designs] = [of('spec'), of('design')];
  const main = useDoc({ doc: spec ?? { path: '', title: '', text: '' }, save: spec && save(spec) });
  const { lead, body, code } = pieces(main.source);
  const rules = main.source.match(/^\s*- R\d+ /gm)?.length;
  return html`<section class="main-pane feature"><header class="feature-head"><div><small>${feature.category}</small><h2>${feature.name}</h2></div><span class="row-buttons">${tab === 'rules' && main.buttons}
        ${talk && html`<button type="button" class="btn small" onClick=${talk}><${Icon} of="meet" />대화</button>`}</span>
        ${lead && html`<${Text} source=${lead} />`}<p><${Tag} state=${feature.state} />${feature.total > 0 && html`<span class="quiet">작업 ${feature.done}/${feature.total}</span>`}<span class="id" title=${spec?.path}>${feature.id}</span>${feature.needs > 0 && html`<a class="mark ask" href=${link(game, 'work')}>확인 필요 <b class="badge">${feature.needs}</b></a>`}</p></header>
      <${Tabs} label="기능" now=${tab} pick=${setTab} items=${[['rules', '규칙', rules], ['tasks', '작업', feature.tasks.length], ['why', '결정 이유', designs.length + feature.changes.length]]} />
      <div class="papers">${tab === 'rules' ? (spec ? html`<article class="rules" data-path=${spec.path}>${main.writing || html`<${Text} source=${body} />${code && html`<details><summary>코드 위치</summary><${Text} source=${code} /></details>`}`}</article>${specs.map((doc) => html`<${Doc} key=${doc.path} doc=${doc} save=${save(doc)} />`)}` : html`<p class="quiet">명세 없음. 기획 문서만 있음</p>`)
        : tab === 'tasks' ? (feature.tasks.length > 0 ? html`<ul class="rows">${feature.tasks.map((task) => html`<li key=${task.id}><a href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b>${task.cause && html`<small>수정</small>`}<${Track} grade=${task.grade} /><${Mark} status=${task.status} /></a></li>`)}</ul>` : html`<p class="quiet">작업 없음</p>`)
          : html`${designs.map((doc) => html`<${Doc} key=${doc.path} doc=${doc} save=${save(doc)} />`)}${feature.changes.length > 0 && html`<section><h3>규칙 변경 기록</h3><ol class="story">${feature.changes.map(({ at, what, why }) => html`<li><time>${when(at)}</time><div><b>${what}</b>${why && html`<${Text} source=${why} />`}</div></li>`)}</ol></section>`}${designs.length + feature.changes.length === 0 && html`<p class="quiet">기록 없음</p>`}`}</div></section>`;
}

/** 카테고리 하나가 어디까지 됐는지. 기능이 몇 개든 막대 하나 */
const Bar = ({ features }) => html`<span class="part-bar" aria-hidden="true">${['done', 'making', 'planned'].map((key) => [key, features.filter(({ state }) => state === key).length]).filter(([, count]) => count > 0).map(([key, count]) => html`<i key=${key} class=${key} style=${{ flex: count }}></i>`)}</span>`;
const Count = ({ features }) => html`<small class="number" title="완료한 기능">${features.filter(({ state }) => state === 'done').length}/${features.length}</small>`;
const Items = ({ game, features, id }) => html`<ul>${features.map((one) => html`<li key=${one.id}><a href=${link(game, 'features', one.id)} class=${one.id === id ? 'on' : ''} aria-current=${one.id === id ? 'page' : undefined}><b>${one.name}</b>${one.needs > 0 && html`<span class="mark ask" title="확인 필요">${one.needs}</span>`}<span class=${`mark ${STATE[one.state][1]}`} title=${STATE[one.state][0]}><${Icon} of=${STATE[one.state][2]} /><span class="sr">${STATE[one.state][0]}</span></span></a></li>`)}</ul>`;

const VIEWS = { three: '세 칸', fold: '접는 목록' };
const VIEW = 'features-view'; // 보기 방식은 게임이 아니라 사람의 취향이라 이 컴퓨터에 남긴다.

export function Features({ game, state, id }) {
  const { data, error } = useData(inGame(game, 'features'));
  const [only, setOnly] = useState('');
  const [word, setWord] = useState('');
  const [view, setView] = useState(() => (localStorage.getItem(VIEW) === 'fold' ? 'fold' : 'three'));
  const [open, setOpen] = useState({});
  const list = useRef();
  const all = data?.groups.flatMap(({ features }) => features) ?? [];
  const first = all[0]?.id;
  const mine = data?.groups.find(({ features }) => features.some((one) => one.id === id))?.category;
  useEffect(() => { if (!id && first) go(game, 'features', first); }, [id, first]);
  useEffect(() => { if (mine) setOpen((old) => ({ ...old, [mine]: true })); }, [mine, id]);
  useEffect(() => { list.current?.querySelectorAll('.on').forEach((one) => one.scrollIntoView({ block: 'nearest' })); }, [id, view, Boolean(data)]);
  if (!data) return html`<${Wait} error=${error} />`;
  const real = all.filter(({ category }) => category !== '기록');
  const numbers = Object.fromEntries(Object.keys(STATE).map((key) => [key, real.filter((one) => one.state === key).length]));
  const asked = word.trim().toLowerCase();
  const fits = (one) => (!only || one.state === only) && (!asked || `${one.id} ${one.name} ${one.category}`.toLowerCase().includes(asked));
  const groups = data.groups.map((group) => ({ ...group, shown: group.features.filter(fits) })).filter(({ shown }) => shown.length > 0);
  const now = groups.find(({ category }) => category === mine) ?? groups[0];
  const change = (next) => { localStorage.setItem(VIEW, next); setView(next); };
  const enter = ({ shown }) => go(game, 'features', shown[0].id);
  const none = groups.length === 0 && html`<p class="quiet none">맞는 기능 없음</p>`;
  const finder = html`<div class="finder"><label><${Icon} of="find" /><input type="search" placeholder="기능 찾기" aria-label="기능 찾기" value=${word} onInput=${(event) => setWord(event.target.value)} onKeyDown=${(event) => { if (event.key === 'Escape') setWord(''); if (event.key === 'Enter' && groups[0]) enter(groups[0]); }} /></label><span class="seg" role="group" aria-label="보기 방식">${Object.entries(VIEWS).map(([key, name]) => html`<button type="button" key=${key} class=${view === key ? 'on' : ''} aria-pressed=${view === key} aria-label=${name} title=${name} onClick=${() => change(key)}><${Icon} of=${key} /></button>`)}</span></div>`;
  return html`<div class="screen"><${Head} title="기능" note=${real.length > 0 && `완료 ${numbers.done}/${real.length}`}>${all.length > 0 && html`<span class="seg" role="group" aria-label="상태 필터">${[['', '전체', real.length], ...Object.entries(STATE).map(([key, [name]]) => [key, name, numbers[key]])].map(([key, name, count]) => html`<button type="button" class=${only === key ? 'on' : ''} aria-pressed=${only === key} onClick=${() => setOnly(key)}>${name} <small>${count}</small></button>`)}</span>`}</${Head}>
    ${all.length === 0 ? html`<div class="empty"><h2>기능 없음</h2><p>승인된 기획이 카테고리별로 표시됨</p><a class="btn main" href=${link(game, 'meet')}>회의 보기</a></div>`
      : html`<div class=${`columns features ${view}`} ref=${list}>${view === 'fold' ? html`<nav class="folds" aria-label="기능 목록">${finder}${none}${groups.map((group) => { const shut = !asked && !open[group.category]; return html`<section key=${group.category} class=${shut ? '' : 'open'}><button type="button" aria-expanded=${!shut} onClick=${() => setOpen({ ...open, [group.category]: shut })}><${Icon} of="›" /><b>${group.category}</b><${Bar} features=${group.features} /><${Count} features=${group.features} /></button>${!shut && html`<${Items} game=${game} features=${group.shown} id=${id} />`}</section>`; })}</nav>`
        : html`<nav class="cats" aria-label="카테고리"><h2>카테고리 <small>${groups.length}</small></h2>${groups.map((group) => html`<button type="button" key=${group.category} class=${group === now ? 'on' : ''} aria-pressed=${group === now} onClick=${() => enter(group)}><b>${group.category}</b><${Count} features=${group.features} /><${Bar} features=${group.features} /></button>`)}</nav>
          <nav class="items" aria-label="기능 목록">${finder}${none}${now && !asked && html`<select aria-label="카테고리" value=${now.category} onChange=${(event) => enter(groups.find(({ category }) => category === event.target.value))}>${groups.map(({ category, features }) => html`<option value=${category}>${category} (${features.length})</option>`)}</select>`}${(asked ? groups : now ? [now] : []).map((group) => html`<h2>${group.category} <small>${group.shown.length}</small></h2><${Items} game=${game} features=${group.shown} id=${id} />`)}</nav>`}
        ${id && html`<${Detail} key=${id} game=${game} id=${id} state=${state} />`}</div>`}</div>`;
}
