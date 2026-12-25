// 보고서 화면. 파일 하나로 열리고 인터넷이 필요 없다.
import { CAUSES, GRADE_NAMES } from './tasks.ts';
import { SCRIPT_STEPS, STEP_NAMES, type Feature, type Kind, type Report, type StepStat, type Usage } from './report.ts';

const NAMES: Record<Kind, string> = {
  ai: 'AI가 일한 시간', human: '나를 기다린 시간', script: '검사와 합치기', ready: '시작 대기', 'merge-wait': '합치기 대기', talk: '기획하며 대화', off: '루프가 꺼진 시간',
};
/** 막대에 그리는 순서. 꺼진 시간은 막대를 다 차지할 수 있어 글로만 적는다. */
const BAR: Kind[] = ['ai', 'human', 'script', 'ready', 'merge-wait', 'talk'];
const CAUSE_NAMES = Object.fromEntries(Object.entries(CAUSES).map(([name, cause]) => [cause, name]));
const NONE = '<span class="none">기록 없음</span>';
const NEVER = '<span class="none">없었음</span>';

const escape = (text: string): string => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);
const count = (value: number): string => value.toLocaleString('ko-KR');
const percent = (value: number): string => `${Math.round(value * 100)}%`;

export function duration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}초`;
  const all = Math.round(seconds);
  const [days, hours, minutes] = [Math.floor(all / 86400), Math.floor(all / 3600) % 24, Math.floor(all / 60) % 60];
  if (days) return `${days}일 ${hours}시간`;
  return hours ? `${hours}시간 ${minutes}분` : `${minutes}분 ${all % 60}초`;
}

const time = (ms: number | undefined): string => (ms === undefined ? NONE : ms === 0 ? NEVER : duration(ms));

function tokenCells({ calls, tokens, unknown }: Usage, usesAi = true): string {
  if (!usesAi) return '<td colspan="3" class="none">AI를 쓰지 않음</td>';
  if (!tokens) return `<td colspan="3">${NONE}${calls > 0 ? ` <small>(호출 ${count(calls)}번)</small>` : ''}</td>`;
  const note = unknown > 0 ? ` <small>+ 기록 없음 ${count(unknown)}번</small>` : '';
  return `<td>${count(tokens.input)}${note}</td><td>${count(tokens.cached)}</td><td>${count(tokens.output)}</td>`;
}

function stepTable(steps: StepStat[], label: string): string {
  const seen = steps.filter(({ ms, calls, results }) => ms !== undefined || calls > 0 || results);
  const unseen = steps.filter((step) => !seen.includes(step)).map(({ step }) => STEP_NAMES[step]);
  const rows = seen.map((step) => `<tr><th scope="row">${STEP_NAMES[step.step]}</th><td>${time(step.ms)}</td>
<td>${step.results ? (step.results.failed ? `${count(step.results.total)}번 중 ${count(step.results.failed)}번` : NEVER) : NONE}</td>${tokenCells(step, !SCRIPT_STEPS.includes(step.step))}</tr>`);
  return `<div class="scroll"><table aria-label="${escape(label)}"><thead><tr><th>단계</th><th>시간</th><th>실패</th><th>입력 토큰</th><th>그중 캐시</th><th>출력 토큰</th></tr></thead>
<tbody>${rows.join('\n')}</tbody></table></div>${unseen.length > 0 ? `<p class="note">기록 없음: ${unseen.join(', ')}</p>` : ''}`;
}

const barTotal = ({ times }: Feature): number => (times ? BAR.reduce((total, kind) => total + times[kind], 0) : 0);

function featureCard(feature: Feature, longest: number, open: boolean): string {
  const { times } = feature;
  const total = barTotal(feature);
  const bar = times && total > 0
    ? `<div class="bar" style="width:${(total / longest) * 100}%">${BAR.filter((kind) => times[kind] > 0).map((kind) => {
      const text = `${NAMES[kind]} ${duration(times[kind])} (${percent(times[kind] / total)})`;
      return `<span class="part ${kind}" style="flex-grow:${times[kind]}" tabindex="0" role="img" aria-label="${text}" data-tip="${text}"></span>`;
    }).join('')}</div>`
    : `<p>${NONE}: 상태가 바뀐 시각이 없어 막대를 그릴 수 없음</p>`;
  const summary = (['ai', 'human'] as const).map((kind) => `<span><i class="${kind}"></i>${NAMES[kind]} <b>${time(times?.[kind])}</b></span>`).join('');
  const tasks = feature.tasks.map(({ name, title, grade, done, turnaround }) => (
    `<li>${escape(name)} ${escape(title)} <small>${GRADE_NAMES[grade]} · ${done ? `시작부터 합치기까지 ${duration(turnaround!)}` : '아직 합치지 않음'}</small></li>`
  )).join('');
  const rest = times ? [...BAR.slice(2), 'off' as const].filter((kind) => times[kind] > 0).map((kind) => `${NAMES[kind]} ${duration(times[kind])}`).join(' · ') : '';
  return `<section class="card"><h3>${escape(feature.name)}</h3><p class="split">${summary}</p>${bar}
${rest ? `<p class="note">${rest}</p>` : ''}
<details${open ? ' open' : ''}><summary>작업과 단계별 토큰</summary>${tasks ? `<ul>${tasks}</ul>` : `<p>작업: ${NONE}</p>`}${stepTable(feature.steps, `${feature.id} 단계별 시간과 토큰`)}</details></section>`;
}

function headline({ bottleneck }: Report): string {
  if (!bottleneck) return '가장 큰 병목: 기록 없음';
  const { kind, step, share, ms, worst, worstMs } = bottleneck;
  const name = step ? STEP_NAMES[step] : NAMES[kind];
  return `가장 큰 병목: ${name}. 전체의 ${percent(share)}인 ${duration(ms)}이고, ${escape(worst)}에서 ${duration(worstMs)}로 가장 길었음`;
}

const tile = (label: string, value: string, note: string): string => `<div class="card tile"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
const list = (title: string, items: string[], empty: string): string => `<h2>${title}</h2>${items.length > 0 ? `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : `<p>${empty}</p>`}`;

const STYLE = `
:root{color-scheme:light dark;--page:light-dark(#f9f9f9,#0b0b0b);--card:light-dark(#fff,#191919);--ink:light-dark(#191919,#efefef);--sub:light-dark(#666,#9c9c9c);--line:light-dark(#e7e7e7,#303030);
--ai:light-dark(#257de0,#338ced);--human:light-dark(#f47230,#e76624);--script:light-dark(#00b894,#00a888);--ready:light-dark(#f2a600,#d28e05);--merge:light-dark(#ee7fac,#e24d8b);--talk:light-dark(#008a17,#0aac23)}
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:15px/1.6 system-ui,"Segoe UI","Malgun Gothic",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:960px;margin:auto;padding:24px 16px 64px}h1{font-size:22px;line-height:1.45;margin:0 0 4px}h2{font-size:18px;margin:36px 0 10px}h3{font-size:16px;margin:0 0 4px}p{margin:6px 0}ul{padding-left:20px;margin:8px 0}
small,.note,.none{color:var(--sub)}.note{font-size:13px}.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px;margin:0 0 12px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:20px 0 0}.tile{margin:0;display:flex;flex-direction:column}.tile strong{font-size:22px;font-weight:600}.tile span{color:var(--sub)}
.legend,.split{display:flex;flex-wrap:wrap;gap:4px 18px;margin:0 0 10px}i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
.bar{display:flex;gap:2px;height:22px;min-width:12px}.part{min-width:3px;flex-basis:0}.part:last-child{border-radius:0 4px 4px 0}.part:hover,.part:focus{filter:brightness(1.12);outline:2px solid var(--ink);outline-offset:1px}
.ai{background:var(--ai)}.human{background:var(--human)}.script{background:var(--script)}.ready{background:var(--ready)}.merge-wait{background:var(--merge)}.talk{background:var(--talk)}
details{margin-top:10px}summary{cursor:pointer}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:6px 10px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}th:first-child{text-align:left}thead th{color:var(--sub);font-weight:400}tbody th{font-weight:500}
#tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--card);padding:4px 10px;border-radius:6px;font-size:13px;max-width:90vw}`;

const SCRIPT = `
const tip=document.querySelector('#tip');
const show=(part,x,y)=>{tip.textContent=part.dataset.tip;tip.hidden=false;tip.style.left=Math.max(4,Math.min(x+12,innerWidth-tip.offsetWidth-4))+'px';tip.style.top=Math.max(4,y-38)+'px'};
for(const part of document.querySelectorAll('.part')){
part.addEventListener('pointermove',e=>show(part,e.clientX,e.clientY));
part.addEventListener('focus',()=>{const r=part.getBoundingClientRect();show(part,r.left,r.top)});
for(const name of ['pointerleave','blur'])part.addEventListener(name,()=>{tip.hidden=true})}`;

export function reportHtml(report: Report): string {
  const { features, firstTry, humanStops, slotUse } = report;
  const longest = Math.max(...features.map(barTotal), 1);
  const finished = features.flatMap(({ tasks }) => tasks.flatMap(({ turnaround }) => (turnaround === undefined ? [] : [turnaround])));
  const stamp = (value: string): string => new Date(value).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>작업 시간과 토큰</title><style>${STYLE}</style></head><body><main>
<h1>${headline(report)}</h1>
<p class="note">${report.from ? `${stamp(report.from)} ~ ${stamp(report.to!)} 기록` : NONE}${report.broken ? ` · 읽을 수 없는 줄 ${count(report.broken)}개는 뺐음` : ''}</p>
<div class="tiles">
${tile('첫 시도 통과', firstTry ? `${count(firstTry.done)}개 중 ${count(firstTry.passed)}개` : NONE, '재시도 없이 합친 작업')}
${tile('합치기까지 평균', finished.length > 0 ? duration(finished.reduce((a, b) => a + b, 0) / finished.length) : NONE, '작업이 등록된 때부터')}
${tile('나를 찾은 횟수', humanStops === undefined ? NONE : humanStops ? `${count(humanStops)}번` : NEVER, '질문, 승인, 실패')}
${tile('슬롯 사용률', slotUse === undefined ? NONE : percent(slotUse), '루프가 켜진 동안 슬롯이 일한 비율')}
</div>
${report.waitingNow.length > 0 ? list('지금 나를 기다리는 작업', report.waitingNow.map(({ task, reason, ms }) => `${escape(task)} · ${duration(ms)}째 · ${escape(reason)}`), '') : ''}
<h2>기능별 시간</h2>
<p class="legend">${BAR.map((kind) => `<span><i class="${kind}"></i>${NAMES[kind]}</span>`).join('')}</p>
<p class="note">작업마다 걸린 시간을 더한 값이다. 동시에 돈 시간은 각각 센다. 막대에 마우스를 올리면 값이 나온다.</p>
${features.map((feature) => featureCard(feature, longest, features.length <= 5)).join('\n') || `<p>${NONE}</p>`}
<h2>단계별 합계</h2><div class="card">${stepTable(report.steps, '전체 단계별 시간과 토큰')}</div>
<h2>모델별 토큰</h2><div class="card"><div class="scroll"><table aria-label="모델별 토큰"><thead><tr><th>모델</th><th>호출</th><th>입력 토큰</th><th>그중 캐시</th><th>출력 토큰</th></tr></thead>
<tbody>${report.models.map((model) => `<tr><th scope="row">${escape(model.name)}</th><td>${count(model.calls)}번</td>${tokenCells(model)}</tr>`).join('') || `<tr><td colspan="5">${NONE}</td></tr>`}</tbody></table></div></div>
${list('AI가 대신 답한 질문', report.answers.map(({ task, question, answer, reason }) => `${escape(task)} ${escape(question)} → ${escape(answer)} <small>${escape(reason)}</small>`), NEVER)}
${list('평소보다 오래 걸린 단계', report.slow.map(({ task, step, ms, median }) => `${escape(task)} ${STEP_NAMES[step]} ${duration(ms)} <small>보통 ${duration(median)}</small>`), '<span class="none">없었음. 같은 단계의 기록이 5번 이상 쌓이면 비교한다.</span>')}
${list('수정한 원인', Object.entries(report.causes).sort((a, b) => b[1] - a[1]).map(([cause, value]) => `${CAUSE_NAMES[cause]} ${count(value)}번`), NONE)}
</main><div id="tip" hidden></div><script>${SCRIPT}</script></body></html>
`;
}
