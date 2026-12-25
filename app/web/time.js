// 시간과 토큰을 어디에 썼는지, 무엇을 기다렸는지 보는 화면
import { useState } from './vendor/preact.js';
import { Button, clock, count, html, Icon, inGame, link, span, useData, Wait } from './core.js';

const STEPS = { design: '기획', spec: '규칙 적기', split: '작업 나누기', prepare: '준비', plan: '계획', 'write-tests': '테스트 쓰기', 'check-tests': '테스트 점검', implement: '만들기', checks: '자동 검사', review: '검토', merge: '합치기', answer: '질문에 답하기' };
const KINDS = { ai: ['AI가 일함', 'k-ai'], script: ['자동 검사', 'k-script'], human: ['나를 기다림', 'k-human'], wait: ['차례를 기다림', 'k-wait'] };
const kindOf = (kind) => (kind === 'talk' ? 'ai' : ['ready', 'merge-wait'].includes(kind) ? 'wait' : kind);
const total = (tokens) => (tokens ? tokens.input + tokens.output : undefined);

/** 작업마다 한 줄. 겹친 구간이 동시에 돈 시간이다. 비어 있는 긴 시간은 접는다. */
function Lanes({ slices, titles }) {
  const parts = slices.filter(({ kind, end, start }) => kind !== 'off' && end > start);
  const sessions = [];
  for (const part of [...parts].filter(({ kind }) => !['human', 'ready'].includes(kind)).sort((a, b) => a.start - b.start)) {
    const last = sessions.at(-1);
    if (last && part.start - last.end < 10 * 60_000) last.end = Math.max(last.end, part.end);
    else sessions.push({ start: part.start, end: part.end });
  }
  // 처음에는 여러 작업이 함께 돈 가장 최근 때를 보여 준다.
  const [at, setAt] = useState(() => { const busy = sessions.findLastIndex(({ start, end }) => new Set(parts.filter((part) => part.end > start && part.start < end).map(({ task }) => task)).size > 1); return busy < 0 ? sessions.length - 1 : busy; });
  const [tip, setTip] = useState();
  const now = sessions[Math.min(at, sessions.length - 1)];
  if (!now) return null;
  const own = parts.filter(({ start, end }) => end > now.start && start < now.end);
  // 기다린 때가 아니라 일을 시작한 때의 차례로 세운다.
  const begun = (list) => Math.min(...list.map(({ kind, start }) => (['ai', 'script'].includes(kindOf(kind)) ? start : Infinity)));
  const lanes = [...Map.groupBy(own, ({ task }) => task)].sort((a, b) => (begun(a[1]) < begun(b[1]) ? -1 : 1));
  const long = now.end - now.start || 1;
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 240].map((minutes) => minutes * 60_000).find((size) => long / size <= 6) ?? 480 * 60_000;
  const ticks = [];
  for (let time = Math.ceil(now.start / step) * step; time < now.end; time += step) ticks.push(time);
  const place = (time) => `${Math.max(0, Math.min(100, ((time - now.start) / long) * 100))}%`;
  const say = ({ kind, step: name, start, end, reason }) => `${name ? STEPS[name] : KINDS[kindOf(kind)][0]}, ${clock(start)}~${clock(end)}, ${span(end - start)}${reason ? `, ${reason.slice(0, 80)}` : ''}`;
  return html`<section class="paper"><header class="bar"><h2>언제 무엇이 겹쳐 돌았나</h2><div class="row-buttons"><${Button} small disabled=${at <= 0} run=${() => setAt(at - 1)}><${Icon} of="←" /> 이전</${Button}><span>${new Date(now.start).getMonth() + 1}월 ${new Date(now.start).getDate()}일 ${clock(now.start)}~${clock(now.end)}</span><${Button} small disabled=${at >= sessions.length - 1} run=${() => setAt(at + 1)}>다음 <${Icon} of="›" /></${Button}></div></header>
    <div class="lanes">${lanes.map(([task, list]) => html`<div class="lane" key=${task}><span title=${titles[task]}>${titles[task] ?? '기획'}</span><div class="track">${ticks.filter((time) => (time - now.start) / long < .97).map((time) => html`<u style=${{ left: place(time) }}></u>`)}
      ${list.map((part) => html`<i tabindex="0" role="img" aria-label=${say(part)} class=${KINDS[kindOf(part.kind)][1]} style=${{ left: `min(100% - 3px, ${place(part.start)})`, width: `max(3px, calc(${place(part.end)} - ${place(part.start)} - 2px))` }} onMouseEnter=${() => setTip(say(part))} onFocus=${() => setTip(say(part))} onMouseLeave=${() => setTip()} onBlur=${() => setTip()}></i>`)}</div></div>`)}
      <div class="lane axis"><span></span><div class="track">${ticks.filter((time) => (time - now.start) / (now.end - now.start) < .97).map((time) => html`<b style=${{ left: place(time) }}>${clock(time)}</b>`)}</div></div></div>
    <p class="tip" aria-live="polite">${tip ?? html`<span class="legend">${Object.values(KINDS).map(([name, tone]) => html`<span><i class=${tone}></i>${name}</span>`)}</span>`}</p></section>`;
}

const Bars = ({ rows }) => {
  const most = Math.max(...rows.map(({ ms }) => ms ?? 0), 1);
  return html`<table class="bars"><thead><tr><th>단계</th><th>시간</th><th></th><th title="AI가 읽고 쓴 양. 사용 한도가 이만큼 줄어요">AI가 쓴 양</th><th>다시 한 횟수</th></tr></thead><tbody>${rows.map(({ name, ms, tokens, failed, tone = 'k-ai' }) => html`<tr key=${name}><th>${name}</th><td class="bar-cell"><i class=${tone} style=${{ width: `${((ms ?? 0) / most) * 100}%` }}></i></td><td>${span(ms)}</td><td>${tokens === undefined ? '' : count(tokens)}</td><td>${failed || ''}</td></tr>`)}</tbody></table>`;
};

export function Time({ game }) {
  const { data, error } = useData(inGame(game, 'time'));
  if (!data) return html`<${Wait} error=${error} text='읽는 중' />`;
  const { report, slices, titles, names } = data;
  const steps = report.steps.filter(({ ms, calls }) => ms || calls);
  if (steps.length === 0) return html`<div class="page"><div class="paper begin"><h1>아직 잰 시간이 없어요</h1><p>루프가 한 번 돌면 어디에 시간과 토큰을 썼는지 여기에 나와요.</p></div></div>`;
  const sum = (features, kind) => features.reduce((all, { times }) => all + (times?.[kind] ?? 0), 0);
  const human = sum(report.features, 'human');
  // 차례를 기다린 시간은 겹쳐서 더해지므로 앞세우지 않는다. 내가 줄일 수 있는 것부터 말한다.
  const slow = report.steps.filter(({ ms }) => ms).sort((a, b) => b.ms - a.ms)[0];
  const worst = titles[/F\d+-\d+/.exec(report.bottleneck?.kind === 'human' ? report.bottleneck.worst : '')?.[0]];
  const queue = sum(report.features, 'ready') + sum(report.features, 'merge-wait');
  const rows = steps.map(({ step, ms, tokens, results }) => ({ name: STEPS[step], ms, tokens: total(tokens), failed: results?.failed, tone: ['checks', 'merge'].includes(step) ? 'k-script' : 'k-ai' }));
  const features = report.features.map((feature) => ({ id: feature.id, name: names[feature.id] ?? (feature.id === 'F00' ? '기능 정리' : feature.name), work: ['ai', 'script', 'talk'].reduce((all, kind) => all + (feature.times?.[kind] ?? 0), 0), human: feature.times?.human ?? 0, tokens: feature.steps.reduce((all, { tokens }) => all + (total(tokens) ?? 0), 0) })).sort((a, b) => b.work - a.work);
  return html`<div class="page"><p><a href=${link(game, 'loop')}><${Icon} of="←" /> 만드는 중</a></p><header class="top"><div><h1>${human > 60_000 ? `AI가 내 답을 ${span(human)} 기다렸어요` : 'AI가 내 답을 기다린 적은 거의 없어요'}</h1><p>${worst ? `가장 오래 기다린 것은 「${worst}」. ` : ''}${slow ? `AI는 ${STEPS[slow.step]}에 가장 오래 걸렸어요 (${span(slow.ms)})` : ''}</p></div></header>
    <${Lanes} slices=${slices} titles=${titles} />
    <section class="paper"><h2>단계마다 쓴 시간</h2><p class="quiet pad-side">AI가 쓴 양은 읽고 쓴 글의 길이(토큰)예요. 많을수록 사용 한도가 빨리 줄어요.</p><${Bars} rows=${[...rows, { name: '나를 기다림', ms: human, tone: 'k-human' }, { name: '차례를 기다림 (겹친 것도 더함)', ms: queue, tone: 'k-wait' }]} /></section>
    <section class="paper"><h2>기능마다</h2><table class="bars plain"><thead><tr><th>기능</th><th>일한 시간</th><th>나를 기다림</th><th>AI가 쓴 양</th></tr></thead><tbody>${features.map(({ id, name, work, human: waited, tokens }) => html`<tr key=${id}><th>${name}</th><td>${span(work)}</td><td>${waited ? span(waited) : ''}</td><td>${tokens ? count(tokens) : ''}</td></tr>`)}</tbody></table></section>
    ${Object.keys(report.causes).length > 0 && html`<section class="paper"><h2>고친 원인</h2><ul class="causes">${Object.entries(report.causes).map(([cause, times]) => html`<li>${{ 'unclear-spec': '모호한 명세', mistake: '구현 실수', 'missed-by-tests': '테스트가 못 잡음', 'not-considered': '처음에 생각하지 못함', environment: '실제 환경 문제' }[cause]} <b>${times}번</b></li>`)}</ul></section>`}</div>`;
}
