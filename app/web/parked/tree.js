// 게임, 큰 기능, 작은 기능을 나눠 보는 화면
import { useState } from './vendor/preact.js';
import { ago, api, Button, causeText, flow, html, Icon, inGame, link, Mark, named, Say, Text, useData, Wait } from './core.js';

/** 명세를 제목별로 나눈다. 규칙은 하나씩 눌러 고칠 수 있게 따로 꺼낸다. */
function parts(spec = '') {
  const [head, ...rest] = spec.replace(/\r/g, '').split(/^## /m);
  const sections = rest.map((part) => { const at = part.indexOf('\n'); return { name: part.slice(0, at).trim(), body: part.slice(at + 1).trim() }; });
  const rules = sections.find(({ name }) => name === '규칙')?.body.split(/\n(?=- |#)/).map((line) => /^- (?:(R\d+) )?([\s\S]*)/.exec(line)).filter(Boolean).map(([, id, text]) => ({ id, text: text.replace(/\s*\n\s*/g, ' ') })) ?? [];
  return { about: head.split('\n').slice(1).join('\n').trim(), rules, others: sections.filter(({ name }) => name !== '규칙') };
}

function Rule({ game, feature, rule }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const send = async (text) => { await api(inGame(game, 'feedback'), { text: `「${feature}」의 규칙 "${rule.text}"을 바꾸고 싶어. ${text}` }); setOpen(false); setSent(true); };
  return html`<li class=${open ? 'open' : ''}><button type="button" onClick=${() => setOpen(!open)} aria-expanded=${open}><span>${rule.text}</span><small>${open ? '닫기' : '바꾸기'}</small></button>
    ${open && html`<div class="slip"><${Say} focus rows=${1} placeholder="어떻게 바꿀까요?" label="보내기" send=${send} /></div>`}${sent && html`<p class="mark run"><${Icon} of="▶" /> 고칠 방법을 찾고 있어요. 다 찾으면 위에 ‘답할 것’으로 알려 줘요</p>`}</li>`;
}

function Feature({ game, id, open, names }) {
  const { data, error } = useData(inGame(game, `feature/${id}`));
  if (!data) return html`<${Wait} error=${error} text='읽는 중' />`;
  if (data.missing) return html`<div class="empty">이 기능은 없어요</div>`;
  const read = parts(data.specText);
  const { others } = read;
  const rules = read.rules.map((rule) => ({ ...rule, text: named(rule.text, names) }));
  const picture = data.tasks.filter(({ shots, status }) => shots.length > 0 && status !== 'reverted').sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))[0]?.shots[0].after;
  const story = [...data.changes.filter(({ what }) => !data.tasks.some(({ title }) => what.includes(title))).map(({ at, what, why }) => ({ at, what: what.replace(/^F\d+(-\d+)? /, ''), why })), ...data.tasks.filter(({ helper }) => !helper).map((task) => ({ at: task.doneAt ?? task.since ?? Date.now(), what: task.title, why: causeText(task.cause), task }))].sort((a, b) => b.at - a.at);
  return html`<article class="feature"><header>${picture && html`<img src=${flow(game, picture)} alt="" />`}<div><p class="quiet">${data.category}</p><h1>${data.name}</h1>${data.about && html`<p class="lead">${data.about}</p>`}</div></header>
    ${rules.length > 0 ? html`<section><h2>${data.tasks.some(({ status }) => !['done', 'reverted'].includes(status)) ? '규칙' : '지금 규칙'}</h2>${data.tasks.some(({ status }) => !['done', 'reverted'].includes(status)) && html`<p class="quiet">아직 만드는 중이라 게임에 안 들어간 것도 있어요</p>`}<ul class="rules">${rules.map((rule) => html`<${Rule} key=${rule.text} game=${game} feature=${data.name} rule=${rule} />`)}</ul></section>` : html`<p class="quiet">아직 적힌 규칙이 없어요.</p>`}
    ${story.length > 0 && html`<section><h2>지나온 일</h2><ul class="story">${story.map(({ at, what, why, task }) => html`<li><small>${ago(at)}</small><div>${task ? html`<button type="button" onClick=${() => open(task.id)}><b>${what}</b></button>${task.status !== 'done' && html` <${Mark} status=${task.status} />`}` : html`<b>${what}</b>`}${why && html`<p class="quiet long">${why}</p>`}</div></li>`)}</ul></section>`}
    <section class="folded">${data.designText && html`<details><summary>기획에서 고른 이유</summary><${Text} source=${data.designText} skipTitle /></details>`}${others.map(({ name, body }) => html`<details key=${name}><summary>${name}</summary><${Text} source=${body} /></details>`)}</section></article>`;
}

export function Tree({ game, state, id, open }) {
  const { data, error } = useData(inGame(game, 'tree'));
  if (!data) return html`<${Wait} error=${error} text='읽는 중' />`;
  if (data.length === 0) {
    const { map } = state;
    return html`<div class="page"><div class="paper begin"><h1>아직 적힌 기능이 없어요</h1>
      ${map?.status === 'thinking' ? html`<p class="mark run"><${Icon} of="▶" /> 게임을 읽고 있어요</p><p class="quiet">${map.progress}</p>` : html`<p>이미 만든 게임이면 코드를 읽어 기능과 지금 규칙을 정리해 줘요. 게임은 바뀌지 않아요.</p>${map?.error && html`<p class="mark stuck long"><${Icon} of="■" /> ${map.error}</p>`}
      <div class="row-buttons"><${Button} kind="main" run=${() => api(inGame(game, 'map'), {})}>지금 게임을 읽어 정리하기</${Button}><a class="btn" href=${link(game, 'ideas')}>새 기능 떠올리기</a></div>`}</div></div>`;
  }
  const chosen = id ?? (data.find(({ needs, running }) => needs + running > 0) ?? data.find(({ waiting }) => waiting > 0))?.id ?? data[0].id;
  const groups = Map.groupBy(data, ({ category }) => category || '기타');
  return html`<div class="split tree"><nav class="paper list" aria-label="기능"><h2>${state.name}</h2>${[...groups].map(([name, own]) => html`<details open key=${name}><summary>${name} <small>${own.length}</small></summary><ul>${own.map((feature) => html`<li key=${feature.id}><a class=${feature.id === chosen ? 'on' : ''} href=${link(game, 'features', feature.id)}>${feature.name}
      ${feature.needs > 0 ? html`<${Mark} status="ask" />` : feature.running > 0 ? html`<${Mark} status="running" text="만드는 중" />` : feature.waiting > 0 ? html`<small>할 일 ${feature.waiting}</small>` : feature.fixes > 0 ? html`<small>고친 것 ${feature.fixes}</small>` : ''}</a></li>`)}</ul></details>`)}</nav>
    <div class="paper body"><${Feature} key=${chosen} game=${game} id=${chosen} open=${open} names=${state.names} /></div></div>`;
}
