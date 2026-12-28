// 기능. 카테고리별로 어디까지 됐는지 보고, 누르면 규칙과 작업과 결정 이유가 나온다. 문서도 여기서 고친다.
import { useEffect, useState } from './vendor/preact.js';
import { api, Doc, go, Head, html, Icon, inGame, link, Mark, Tabs, Text, Track, useData, Wait, when } from './core.js';
import { SideTalk } from './meet.js';

const STATE = { planned: ['기획됨', 'wait', '·'], making: ['구현 중', 'run', '▶'], done: ['완료', 'done', '✓'] };
const Tag = ({ state }) => { const [name, tone, sign] = STATE[state]; return html`<span class=${`mark ${tone}`}><${Icon} of=${sign} /> ${name}</span>`; };

function Detail({ game, id, state }) {
  const { data: feature, error } = useData(inGame(game, `feature/${id}`));
  const [tab, setTab] = useState('rules');
  const [talking, setTalking] = useState(false);
  if (!feature) return html`<section class="main-pane"><${Wait} error=${error} /></section>`;
  if (feature.missing) return html`<section class="main-pane"><${Wait} error="기능 없음. 문서에서 빠졌거나 주소가 다름" back=${[link(game, 'features'), '첫 기능 열기']} /></section>`;
  const save = (doc) => (text, was) => api(inGame(game, 'doc'), { path: doc.path, text, was });
  const of = (kind) => feature.docs.filter((doc) => doc.kind === kind);
  const [specs, designs] = [of('spec'), of('design')];
  return html`<section class="main-pane feature"><header class="feature-head"><div><h2>${feature.name}</h2><p><span class="id">${feature.id}</span><span class="quiet">${feature.category}</span><${Tag} state=${feature.state} />${feature.total > 0 && html`<span class="quiet">작업 ${feature.done}/${feature.total}</span>`}${feature.needs > 0 && html`<a class="mark ask" href=${link(game, 'work')}>확인 필요 <b class="badge">${feature.needs}</b></a>`}</p></div>
        ${!talking && html`<button type="button" class="btn small" onClick=${() => setTalking(true)}><${Icon} of="meet" />대화</button>`}</header>
      <${Tabs} label="기능" now=${tab} pick=${setTab} items=${[['rules', '규칙'], ['tasks', '작업', feature.tasks.length], ['why', '결정 이유', designs.length + feature.changes.length]]} />
      <div class="papers">${tab === 'rules' ? (specs.length > 0 ? specs.map((doc) => html`<${Doc} key=${doc.path} doc=${doc} save=${save(doc)} />`) : html`<p class="quiet">명세 없음. 기획 문서만 있음</p>`)
        : tab === 'tasks' ? (feature.tasks.length > 0 ? html`<ul class="rows">${feature.tasks.map((task) => html`<li key=${task.id}><a href=${link(game, 'work', task.id)}><span class="id">${task.id}</span><b>${task.title}</b>${task.cause && html`<small>수정</small>`}<${Track} grade=${task.grade} /><${Mark} status=${task.status} /></a></li>`)}</ul>` : html`<p class="quiet">작업 없음</p>`)
          : html`${designs.map((doc) => html`<${Doc} key=${doc.path} doc=${doc} save=${save(doc)} />`)}${feature.changes.length > 0 && html`<section><h3>규칙 변경 기록</h3><ol class="story">${feature.changes.map(({ at, what, why }) => html`<li><time>${when(at)}</time><div><b>${what}</b>${why && html`<${Text} source=${why} />`}</div></li>`)}</ol></section>`}${designs.length + feature.changes.length === 0 && html`<p class="quiet">기록 없음</p>`}`}</div></section>
    ${talking && html`<${SideTalk} key=${id} game=${game} state=${state} about=${{ kind: 'feature', id: feature.id, title: feature.name }} close=${() => setTalking(false)} />`}`;
}

/** 카테고리마다 기능 하나가 칸 하나. 채워진 만큼 완료된 것이고, 누르면 그 기능이 나온다. */
const Chart = ({ game, groups, id, all }) => html`<div class="map" aria-label="카테고리별 진행률"><section class="all"><b>${all.filter(({ state }) => state === 'done').length}/${all.length}</b><small>완료</small></section><div>${groups.filter(({ category }) => category !== '기록').map(({ category, features }) => { const done = features.filter(({ state }) => state === 'done').length; return html`<section key=${category} class=${done === features.length ? 'whole' : ''}><p><b>${category}</b><small class="number">${done}/${features.length}</small></p><div>${features.map((one) => html`<a key=${one.id} href=${link(game, 'features', one.id)} class=${`cell ${one.state} ${one.id === id ? 'on' : ''}`} title=${`${one.name}: ${STATE[one.state][0]}${one.total > 0 ? `, 작업 ${one.done}/${one.total}` : ''}`} aria-label=${`${one.name} ${STATE[one.state][0]}`}>${one.state === 'making' && html`<i style=${{ width: `${(one.done / Math.max(1, one.total)) * 100}%` }}></i><span>${one.name}${one.total > 0 ? ` ${one.done}/${one.total}` : ''}</span>`}</a>`)}</div></section>`; })}</div></div>`;

export function Features({ game, state, id }) {
  const { data, error } = useData(inGame(game, 'features'));
  const [only, setOnly] = useState('');
  const all = data?.groups.flatMap(({ features }) => features) ?? [];
  const first = all[0]?.id;
  useEffect(() => { if (!id && first) go(game, 'features', first); }, [id, first]);
  if (!data) return html`<${Wait} error=${error} />`;
  const numbers = Object.fromEntries(Object.keys(STATE).map((key) => [key, all.filter((one) => one.state === key).length]));
  const groups = data.groups.map((group) => ({ ...group, features: group.features.filter((one) => !only || one.state === only) })).filter(({ features }) => features.length > 0);
  const pick = html`<select class="narrow" aria-label="기능 선택" value=${id} onChange=${(event) => go(game, 'features', event.target.value)}>${data.groups.map(({ category, features }) => html`<optgroup label=${category}>${features.map((one) => html`<option value=${one.id}>${one.name}</option>`)}</optgroup>`)}</select>`;
  return html`<div class="screen"><${Head} title="기능">${all.length > 0 && html`${pick}<span class="seg" role="group" aria-label="상태 필터">${[['', '전체', all.length], ...Object.entries(STATE).map(([key, [name]]) => [key, name, numbers[key]])].map(([key, name, count]) => html`<button type="button" class=${only === key ? 'on' : ''} aria-pressed=${only === key} onClick=${() => setOnly(key)}>${name} <small>${count}</small></button>`)}</span>`}</${Head}>
    ${all.length === 0 ? html`<div class="empty"><h2>기능 없음</h2><p>승인된 기획이 카테고리별로 표시됨</p><a class="btn main" href=${link(game, 'meet')}>회의 보기</a></div>`
      : html`<${Chart} game=${game} groups=${data.groups} all=${all} id=${id} /><div class="columns features"><nav class="list" aria-label="기능 목록">${groups.map(({ category, features }) => html`<h2>${category} <small>${features.length}</small></h2><ul>${features.map((one) => html`<li key=${one.id}><a href=${link(game, 'features', one.id)} class=${one.id === id ? 'on' : ''}><b>${one.name}</b><small>${one.id.startsWith('F') && html`<span class="id">${one.id}</span>`}${one.needs > 0 && html`<span class="mark ask">확인 필요 ${one.needs}</span>`}</small><span class=${`mark ${STATE[one.state][1]}`} title=${STATE[one.state][0]}><${Icon} of=${STATE[one.state][2]} /><span class="sr">${STATE[one.state][0]}</span></span></a></li>`)}</ul>`)}${groups.length === 0 && html`<p class="quiet">없음</p>`}</nav>
        ${id && html`<${Detail} key=${id} game=${game} id=${id} state=${state} />`}</div>`}</div>`;
}
