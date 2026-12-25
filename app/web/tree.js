// 게임, 큰 기능, 작은 기능을 나눠 보는 화면
import { useState } from './vendor/preact.js';
import { ago, api, Button, GRADES, html, inGame, link, Mark, Text, useData } from './core.js';

function Feature({ game, id, open }) {
  const { data, error } = useData(inGame(game, `feature/${id}`));
  const [tab, setTab] = useState('명세');
  if (!data) return html`<div class="empty">${error ?? '읽는 중'}</div>`;
  if (data.missing) return html`<div class="empty">이 기능은 없어요</div>`;
  const tabs = { 명세: data.specText ? 1 : 0, 기획: data.designText ? 1 : 0, 작업: data.tasks.length, '바뀐 이유': data.changes.length + data.tasks.filter(({ cause }) => cause).length };
  return html`<article class="feature"><header><p class="quiet">${data.category}</p><h1>${data.name}</h1>${data.about && html`<p>${data.about}</p>`}</header>
    <div class="tabs" role="tablist">${Object.entries(tabs).map(([name, size]) => html`<button type="button" role="tab" aria-selected=${tab === name} onClick=${() => setTab(name)}>${name}${['작업', '바뀐 이유'].includes(name) && size > 0 ? ` ${size}` : ''}</button>`)}</div>
    <div role="tabpanel">
      ${tab === '명세' && (data.specText ? html`<${Text} source=${data.specText.replace(/^# .*\n+[^\n#]*\n/, '')} skipTitle />` : html`<p class="quiet">아직 명세가 없어요.</p>`)}
      ${tab === '기획' && (data.designText ? html`<${Text} source=${data.designText} skipTitle />` : html`<p class="quiet">기획 대화 없이 만든 기능이에요.</p>`)}
      ${tab === '작업' && (data.tasks.length > 0 ? html`<ul class="tasks">${data.tasks.map((task) => html`<li key=${task.id} class="task"><button type="button" class="line two" onClick=${() => open(task.id)}><span class="what"><b>${task.title}</b><small>${GRADES[task.grade]}</small></span><${Mark} status=${task.status} text=${task.doneAt && task.status === 'done' ? ago(task.doneAt) : task.line} /></button></li>`)}</ul>` : html`<p class="quiet">아직 작업이 없어요.</p>`)}
      ${tab === '바뀐 이유' && html`<ul class="reasons">${[...data.changes, ...data.tasks.filter(({ cause }) => cause).map((task) => ({ at: task.doneAt ?? task.since ?? 0, what: task.title, why: `원인: ${task.cause}`, id: task.id }))].sort((a, b) => b.at - a.at).map(({ at, what, why, id: task }) => html`<li><small>${at ? ago(at) : ''}</small><b>${what.replace(/^F\d+(-\d+)? /, '')}</b>${why && html`<p class="long">${why}</p>`}${task && html`<${Button} small run=${() => open(task)}>작업 보기</${Button}>`}</li>`)}</ul>`}
    </div></article>`;
}

export function Tree({ game, state, id, open }) {
  const { data, error } = useData(inGame(game, 'tree'));
  if (!data) return html`<div class="empty">${error ?? '읽는 중'}</div>`;
  if (data.length === 0) {
    const { map } = state;
    return html`<div class="page"><div class="paper begin"><h1>아직 적힌 기능이 없어요</h1>
      ${map?.status === 'thinking' ? html`<p class="mark run"><i>▶</i> 게임을 읽고 있어요</p><p class="quiet">${map.progress}</p>` : html`<p>이미 만든 게임이면 코드를 읽어 기능과 지금 규칙을 정리해 줘요. 게임은 바뀌지 않아요.</p>${map?.error && html`<p class="mark stuck long"><i>■</i> ${map.error}</p>`}
      <div class="row-buttons"><${Button} kind="main" run=${() => api(inGame(game, 'map'), {})}>지금 게임을 읽어 정리하기</${Button}><a class="btn" href=${link(game, 'plan')}>새 기능 기획하기</a></div>`}</div></div>`;
  }
  const groups = Map.groupBy(data, ({ category }) => category || '기타');
  return html`<div class=${`split tree ${id ? 'chosen' : ''}`}><nav class="paper list" aria-label="기능"><h2>${state.name}</h2>${[...groups].map(([name, own]) => html`<details open key=${name}><summary>${name} <small>${own.length}</small></summary><ul>${own.map((feature) => html`<li key=${feature.id}><a class=${feature.id === id ? 'on' : ''} href=${link(game, 'features', feature.id)}>${feature.name}
      ${feature.needs > 0 ? html`<${Mark} status="ask" />` : feature.running > 0 ? html`<${Mark} status="running" text=${`${feature.done}/${feature.total}`} />` : feature.fixes > 0 ? html`<small>고친 것 ${feature.fixes}</small>` : ''}</a></li>`)}</ul></details>`)}</nav>
    <div class="paper body">${id ? html`<${Feature} key=${id} game=${game} id=${id} open=${open} />` : html`<div class="empty"><p>기능을 누르면 지금 규칙, 정한 이유, 한 작업이 나와요.</p></div>`}</div></div>`;
}
