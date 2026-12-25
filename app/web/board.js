// 숫자 판. 게임을 하면서 속도나 뛰는 힘 같은 숫자를 막대로 만진다.
import { useEffect } from './vendor/preact.js';
import { api, Button, html, inGame, useData } from './core.js';

const decimals = (step) => (String(step).split('.')[1] ?? '').length;

export function Board({ game, values, start, change, close, done, restart }) {
  const { data } = useData(inGame(game, 'board'));
  const numbers = data?.numbers ?? [];
  const working = data?.status === 'thinking';
  const scan = () => api(inGame(game, 'board/scan'), {});
  useEffect(() => { if (data?.status === 'none') scan(); }, [data?.status]);
  useEffect(() => { if (numbers.length > 0 && !values && !working) start(numbers.map(({ now }) => now)); }, [numbers.length, working]);
  const set = (index, value) => change(values.map((old, at) => (at === index ? Number(value.toFixed(Math.max(decimals(numbers[index].step), decimals(numbers[index].now)))) : old)));
  const back = () => document.querySelector('.frame iframe')?.focus();
  const moved = values ? numbers.filter(({ now }, index) => values[index] !== now).length : 0;
  const groups = Object.entries(Object.groupBy(numbers.map((item, index) => ({ ...item, index })), ({ group }) => group));
  return html`<header class="board-head"><h2>숫자 판</h2><${Button} small run=${close}>닫기</${Button}></header>
    ${numbers.length === 0 && (data?.status === 'failed' ? html`<div class="pad"><p class="mark stuck"><i>■</i> ${data.error}</p><${Button} run=${scan}>다시 찾기</${Button}></div>`
      : html`<div class="pad"><p class="mark run"><i>▶</i> 이 게임의 숫자를 찾는 중</p><p class="quiet">처음 한 번만 1분쯤 걸려요. 게임은 계속해도 돼요</p></div>`)}
    ${values && groups.map(([group, items]) => html`<section class="numbers" key=${group}><h3>${group}</h3>${items.map(({ name, unit, now, min, max, step, index }) => html`<div class=${`one ${values[index] === now ? '' : 'moved'}`} key=${index}>
        <span><label for=${`number-${index}`}>${name}</label> ${values[index] !== now && html`<button type="button" class="link" onClick=${() => { set(index, now); back(); }}>원래 ${now}${unit}</button>`}</span><span class="number"><input type="number" aria-label=${`${name} 숫자로 적기`} step="any" value=${values[index]} onChange=${(event) => { set(index, Math.min(max, Math.max(min, Number(event.target.value) || 0))); back(); }} />${unit}</span>
        <input id=${`number-${index}`} type="range" min=${min} max=${max} step=${step} value=${values[index]} onInput=${(event) => set(index, Number(event.target.value))} onChange=${back} /></div>`)}</section>`)}
    ${values && html`<footer class="board-foot">${moved > 0 ? html`<${Button} kind="main" run=${async () => { await api(inGame(game, 'board/settle'), { values }); done(); }}>바꾼 것 ${moved}개 게임에 넣기</${Button}>` : html`<p>막대를 움직이면 게임이 바로 달라져요.</p>`}
      <p class="quiet"><button type="button" class="link" onClick=${restart}>처음부터 다시 켜기</button>${working ? ' · 숫자를 다시 찾는 중' : html` · <button type="button" class="link" onClick=${scan}>숫자 다시 찾기</button>`}</p></footer>`}`;
}
