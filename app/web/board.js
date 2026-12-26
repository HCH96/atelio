// 직접 맞추기. 게임을 하면서 속도나 뛰는 힘 같은 숫자를 막대로 만진다.
// 불평을 적고 열면 AI가 고른 숫자와 추천이, 그냥 열면 이 게임의 숫자가 모두 나온다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { api, Button, html, Icon, inGame, useData } from './core.js';

const decimals = (value) => (String(value).split('.')[1] ?? '').length;

/** 치는 동안 화면이 다시 그려져도 치던 글자를 지킨다. */
function Typed({ label, value, done }) {
  const [text, setText] = useState();
  const end = () => { if (text !== undefined) done(text); setText(undefined); };
  return html`<input type="number" aria-label=${label} step="any" value=${text ?? value} onFocus=${(event) => event.target.select()} onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => { if (event.key === 'Enter') end(); }} onBlur=${end} />`;
}

export function Board({ game, item, said, numbers: held, at, values, start, change, close, done, applied, more }) {
  const { data } = useData(item ? undefined : inGame(game, 'board'));
  const numbers = item ? item.proposal.knobs : held ?? []; // 연 뒤에 게임이 바뀌어도 줄과 값이 어긋나지 않게, 열 때 받은 것을 쓴다.
  const found = data?.numbers?.length > 0;
  const working = !item && data?.status === 'thinking';
  const scan = () => api(inGame(game, 'board/scan'), {});
  const looked = useRef(false);
  useEffect(() => {
    if (item || !data || looked.current || working) return;
    if (data.status === 'none' || data.old) { looked.current = true; scan(); }
  }, [data?.status, data?.old]);
  useEffect(() => { if (!item && found && !held) start(); }, [found, working]);
  const newer = !item && held && data?.status === 'ready' && data.at !== at;
  const set = (index, value) => change(values.map((old, at) => (at === index ? Number(value.toFixed(Math.max(decimals(numbers[index].step), decimals(numbers[index].now)))) : old)));
  const back = () => window.dispatchEvent(new Event('to-game'));
  const pick = (index, value) => { set(index, value); back(); };
  const moved = values ? numbers.filter(({ now }, index) => values[index] !== now).length : 0;
  const missing = item && applied && applied.length < numbers.length;
  const groups = Object.entries(Object.groupBy(numbers.map((one, index) => ({ ...one, index })), ({ group }) => group ?? ''));
  return html`<header class="board-head"><h2>직접 맞추기</h2><${Button} small run=${close}>그만 맞추기</${Button}></header>
    ${said && html`<div class="pad"><p class="mine-said">${said}</p></div>`}
    ${numbers.length === 0 && (data?.status === 'failed' ? html`<div class="pad"><p class="mark stuck"><${Icon} of="■" /> ${data.error}</p><${Button} run=${scan}>다시 찾기</${Button}></div>`
      : html`<div class="pad"><p class="mark run"><${Icon} of="▶" /> 이 게임의 숫자를 찾는 중</p><p class="quiet">처음 한 번만 1분쯤 걸려요. 게임은 계속해도 돼요</p></div>`)}
    ${values && groups.map(([group, items]) => html`<section class="numbers" key=${group}>${group && html`<h3>${group}</h3>`}${items.map(({ name, unit, now, next, min, max, step, index }) => html`<div class=${`one ${values[index] === now ? '' : 'moved'}`} key=${index}>
        <span><label for=${`number-${index}`}>${name}</label> ${!item && values[index] !== now && html`<button type="button" class="link" onClick=${() => pick(index, now)}>원래 ${now}${unit}</button>`}</span><span class="number"><${Typed} label=${`${name} 숫자로 적기`} value=${values[index]} done=${(text) => pick(index, Math.min(max, Math.max(min, text === '' ? now : Number(text))))} />${unit}</span>
        <input id=${`number-${index}`} type="range" min=${min} max=${max} step=${step} value=${values[index]} onInput=${(event) => set(index, Number(event.target.value))} onChange=${back} />
        <small class="range">${min} ~ ${max}</small>
        ${item && html`<p class="picks">${[[now, '지금'], [next, 'AI 추천']].map(([value, word]) => html`<button type="button" class="link" aria-pressed=${values[index] === value} onClick=${() => pick(index, value)}>${word} ${value}${unit}</button>`)}</p>`}</div>`)}</section>`)}
    ${values && html`<footer class="board-foot">${missing ? html`<p>이 값은 여기서 바로 바꿔 볼 수 없어요. 그만 맞추고 ‘이대로 고치기’를 눌러 주세요.</p>`
        : item || moved > 0 ? html`<${Button} kind="main" run=${async () => { await api(inGame(game, item ? `feedback/${item.id}/settle` : 'board/settle'), item ? { values } : { held: numbers.map((one, index) => ({ ...one, value: values[index] })) }); done(); }}>${item ? '이 값으로 고치기' : `바꾼 것 ${moved}개 게임에 넣기`}</${Button}>` : html`<p>막대를 움직이면 게임이 바로 달라져요.</p>`}
      <p class="quiet">바로 안 달라지면 게임 아래 ‘처음부터 다시’를 눌러 보세요</p>
      <p class="quiet">${item ? html`<button type="button" class="link" onClick=${() => more(numbers.map((one, index) => ({ ...one, value: values[index] })))}>다른 숫자도 만지기</button>` : working ? html`<span class="mark run"><${Icon} of="▶" /> 게임이 바뀌어서 숫자를 다시 찾는 중</span>` : newer ? html`<button type="button" class="link" onClick=${start}>새로 찾은 숫자 보기</button>` : html`찾는 숫자가 없으면 <button type="button" class="link" onClick=${scan}>숫자 다시 찾기</button>`}</p></footer>`}`;
}
