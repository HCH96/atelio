// 프로파일링. 제일 큰 병목 한 줄이 먼저, 그다음 단계별과 기능별 시간과 토큰, 다시 한 이유. 나를 기다린 시간은 따로 센다.
import { useState } from './vendor/preact.js';
import { count, Head, html, inGame, link, span, Tabs, useData, Wait } from './core.js';
import { Days, Lanes, sessionsOf, Share } from './draw.js';

const Bar = ({ value, most, tone }) => html`<span class="bar"><i class=${tone} style=${{ width: `${most > 0 ? Math.max(value > 0 ? 1 : 0, (value / most) * 100) : 0}%` }}></i></span>`;

/** 시간과 토큰을 나란히. 단위가 달라서 막대를 따로 둔다. */
function Table({ rows, name, to }) {
  const most = (key) => Math.max(...rows.map((row) => row[key]), 1);
  const [time, tokens] = [most('time'), most('tokens')];
  return html`<table class="grid measure"><thead><tr><th>${name}</th><th class="number">시간</th><th></th><th class="number">토큰</th><th></th><th>횟수</th></tr></thead><tbody>${rows.map((row) => html`<tr key=${row.id} title=${`${row.name}: ${span(row.time)}, 토큰 ${row.tokens.toLocaleString('ko')}, ${row.count}번`}>
    <th>${to && row.link !== false ? html`<a href=${to(row)}>${row.name}</a>` : row.name}${row.note && html`<small>${row.note}</small>`}</th><td class="number">${span(row.time)}</td><td class="wide"><${Bar} value=${row.time} most=${time} tone="time-bar" /></td><td class="number">${row.tokens ? count(row.tokens) : '-'}</td><td class="wide"><${Bar} value=${row.tokens} most=${tokens} tone="token-bar" /></td><td class="number">${row.count}</td></tr>`)}</tbody></table>`;
}

const Waited = ({ items }) => html`<table class="grid"><tbody>${items.map((one) => html`<tr><th>${one.what}<small>${one.title}</small></th><td class="number">${span(one.time)}</td></tr>`)}</tbody></table>`;

export function Profile({ game }) {
  const { data, error } = useData(inGame(game, 'profile'));
  const [by, setBy] = useState('step');
  const [at, setAt] = useState();
  if (!data) return html`<${Wait} error=${error} />`;
  if (!data.headline) return html`<div class="screen"><${Head} title="프로파일링" /><div class="empty"><h2>아직 잰 것이 없어요</h2><p>루프가 작업을 돌리면 단계마다 걸린 시간과 토큰이 쌓여요.</p></div></div>`;
  const { headline, total, steps, features, tasks, redo, human, lanes, days } = data;
  const jump = (day) => { const found = sessionsOf(lanes).findLastIndex(({ start }) => { const one = new Date(start); return day === `${one.getFullYear()}-${String(one.getMonth() + 1).padStart(2, '0')}-${String(one.getDate()).padStart(2, '0')}`; }); if (found < 0) return; setAt(found); document.querySelector('.lanes-box')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
  const to = by === 'feature' ? (row) => link(game, 'features', row.id) : by === 'task' ? (row) => link(game, 'work', row.id) : undefined;
  const rows = { step: steps, feature: features, task: tasks }[by];
  return html`<div class="screen"><${Head} title="프로파일링" note=${data.since} />
    <div class="scroll profile"><section class="headline"><p class="quiet">제일 큰 병목</p><h2>${headline.text}</h2>${headline.why && html`<details><summary>자세히</summary><p>${headline.why}</p></details>`}</section>
      <dl class="totals"><div><dt>에이전트와 검사가 돈 시간</dt><dd>${span(total.time)}</dd></div><div><dt>나를 기다린 시간</dt><dd>${human.total ? span(human.total) : '없음'}</dd></div><div><dt>토큰</dt><dd>${count(total.tokens)}</dd></div><div><dt>합친 작업</dt><dd>${total.merged}개</dd></div><div><dt>다시 한 횟수</dt><dd>${redo.length}번</dd></div></dl>
      <${Lanes} game=${game} lanes=${lanes} at=${at} pick=${setAt} />
      <section><header class="section-head"><${Tabs} label="무엇별로" now=${by} pick=${setBy} items=${[['step', '단계별'], ['feature', '기능별'], ['task', '작업별']]} /><small>나를 기다린 시간은 넣지 않았어요</small></header><${Share} rows=${rows.filter(({ inside }) => !inside)} to=${to} />
        <${Table} rows=${rows} name=${{ step: '단계', feature: '기능', task: '작업' }[by]} to=${to} /></section>
      ${days.length > 1 && html`<section><h2>날짜별</h2><${Days} days=${days} pick=${jump} /></section>`}
      <div class="two"><section><h2>다시 한 이유 <small>${redo.length}</small></h2>${redo.length === 0 ? html`<p class="quiet">한 번에 다 통과했어요.</p>` : html`<ul class="redo">${redo.map((one) => html`<li><p><a href=${link(game, 'work', one.task)}><span class="id">${one.task}</span> ${one.title}</a></p><p><b>${one.step}</b>에서 걸림${one.time > 0 && html` <span class="quiet">다시 하는 데 ${span(one.time)}</span>`}</p><details><summary>까닭</summary><p class="quiet long">${one.reason}</p></details></li>`)}</ul>`}</section>
        <section class="human"><h2>나를 기다린 시간 <small>${span(human.total)}</small></h2>${human.items.length === 0 ? html`<p class="quiet">기다린 적이 없어요.</p>` : html`<${Waited} items=${human.items.slice(0, 5)} />${human.items.length > 5 && html`<details><summary>${human.items.length - 5}개 더</summary><${Waited} items=${human.items.slice(5)} /></details>`}`}</section></div></div></div>`;
}
