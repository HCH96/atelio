// 프로파일링. 요약에서 고칠 것을 먼저 보고, 토큰, 병목, 검증에서 그 까닭을 본다. 작업을 누르면 단계별 시간이 뜬다.
import { useEffect, useState } from './vendor/preact.js';
import { ago, api, Button, clock, go, Head, html, Icon, inGame, link, Sheet, span, Tabs, useData, Wait } from './core.js';
import { Rich } from './paper.js';

const HOW = { fixed: ['good', '고침'], skipped: ['', '제외'], met: ['run', '회의'] };

const many = (value) => (value >= 1e8 ? `${(value / 1e8).toFixed(1)}억` : value >= 1e4 ? `${Math.round(value / 1e4).toLocaleString('ko')}만` : Math.round(value).toLocaleString('ko'));
/** 긴 시간은 분까지만 */
const about = (ms) => (ms < 600_000 ? span(ms) : span(Math.round(ms / 60_000) * 60_000));
const percent = (part, all) => { const value = all > 0 ? (part / all) * 100 : 0; return value > 0 && value < .5 ? '1% 미만' : `${Math.round(value)}%`; };
const day = (at) => { const date = new Date(at); return `${date.getMonth() + 1}월 ${date.getDate()}일`; };
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

// ---- 함께 쓰는 부품 ----

const Facts = ({ items }) => html`<dl class="pf-facts">${items.map(([name, value, note]) => html`<div key=${name}><dt>${name}</dt><dd>${value}</dd>${note && html`<small>${note}</small>`}</div>`)}</dl>`;
const Part = ({ title, note, tone = '', children }) => html`<section class=${`box pf-box ${tone}`}><h3>${title}${note !== undefined && html`<small>${note}</small>`}</h3>${children}</section>`;
const Id = ({ children }) => html`<span class="id">${children}</span>`;

/** 이름, 막대, 값 한 줄씩. press가 있으면 줄을 누를 수 있다. */
function Bars({ rows, value, all, open, most: limit }) {
  const [more, setMore] = useState(false);
  const top = Math.max(...rows.map((row) => row.size), 1);
  const shown = limit && !more ? rows.slice(0, limit) : rows;
  const inner = (row) => html`<span class="pf-name">${open && html`<${Id}>${row.id}</${Id}>`}${row.name}${row.note && html`<small>${row.note}</small>`}</span><span class="meter"><b class=${row.big ? 'hot' : ''} style=${{ width: `${(row.size / top) * 100}%` }}></b></span><strong>${value(row.size)}</strong>${open ? html`<${Icon} of="→" />` : html`<small>${percent(row.size, all)}</small>`}`;
  return html`<ul class=${`pf-bars ${open ? 'long' : ''}`}>${shown.map((row) => html`<li key=${row.id}>${open ? html`<button type="button" title="단계별 시간" onClick=${() => open(row.id)}>${inner(row)}</button>` : html`<div>${inner(row)}</div>`}</li>`)}</ul>${shown.length < rows.length && html`<p class="pf-more"><button type="button" class="link" onClick=${() => setMore(true)}>${rows.length - shown.length}개 더 보기</button></p>`}`;
}

// ---- 요약 ----

/** 파일 이름만 표시한다. 숫자까지 색을 넣으면 어수선하다. */
const Words = ({ text }) => text.split('`').map((part, index) => (index % 2 ? html`<code>${part}</code>` : part));
const PLACES = { runs: ['profile', 'runs'], slow: ['profile', 'slow'], tokens: ['profile', 'tokens'], check: ['profile', 'check'] };
const placeOf = (to) => PLACES[to] ?? to.split('/');
function Summary({ game, data, act, open }) {
  const { total: sums, todo, watch, fine, past } = data;
  const words = (one) => html`<span class="by">${one.where}</span><p><strong>${one.title}</strong><span><${Words} text=${one.note} /></span></p><b class="pf-big">${one.value}</b>`;
  return html`<${Facts} items=${[['토큰', many(sums.tokens), sums.tasks > 0 && `작업당 평균 ${many(sums.each.tokens)}`], ['루프 실행', about(sums.ran), sums.tasks > 0 && `작업당 평균 ${span(sums.each.time)}`], ['완료한 작업', `${sums.merged}개`, `실행한 작업 ${sums.tasks}개`]]} />
    <${Part} title="개선할 것" note=${todo.length || ''} tone=${todo.length > 0 ? 'warm' : ''}>${todo.length > 0 ? html`<ul>${todo.map((one) => html`<li key=${one.key}>${words(one)}<button type="button" class="btn small" onClick=${() => open(one.key)}>자세히</button><${Button} kind="plain" small title="제외" run=${() => act(one.key, 'skip')}><${Icon} of="×" /><span class="sr">제외</span></${Button}></li>`)}</ul>` : html`<p class="loose quiet">없음</p>`}</${Part}>
    ${watch.length > 0 && html`<${Part} title="지켜볼 것" note=${watch.length}><ul>${watch.map((one) => html`<li key=${one.title}>${words(one)}${one.trial ? html`<a class="btn small" href=${link(game, 'profile', 'check')}>작동 시험</a>` : one.to && html`<a class="btn small" href=${link(game, ...placeOf(one.to))}>${one.act}</a>`}</li>`)}</ul></${Part}>`}
    ${fine.length > 0 && html`<${Part} title="문제 없음"><ul class="pf-fine">${fine.map((one) => html`<li key=${one.title}><${Icon} of="✓" /><strong>${one.title}</strong><span>${one.note}</span></li>`)}</ul></${Part}>`}
    ${past.length > 0 && html`<details class="box pf-box pf-past"><summary>지난 개선 사항<small>${past.length}</small></summary><ul>${past.map((one) => html`<li key=${one.key}><${Judged} tone=${HOW[one.how][0]}>${HOW[one.how][1]}</${Judged}><p><strong>${one.title}</strong><span><${Words} text=${one.text ?? one.note} /></span></p><small>${day(one.at)}</small>${one.how === 'fixed' ? html`<a class="btn small" href=${link(game, 'rules')}>규칙 보기</a>` : html`<${Button} small run=${() => act(one.key, 'back')}>되돌리기</${Button}>`}</li>`)}</ul></details>`}`;
}

/** 개선할 것 하나. 무슨 일이 있었고 왜 그랬는지 읽고, 그 자리에서 고치거나 넘긴다. */
function Advice({ game, note, act, close }) {
  const { told, fix, table } = note;
  const [text, setText] = useState();
  // 틀린 테스트의 설명은 처음 열 때 한 번만 받아 둔다.
  useEffect(() => { if (note.ask && !told) act(note.key, 'tell').catch(() => {}); }, [note.key]);
  const writing = note.ask && (!told || told.running);
  const now = text ?? (told?.rule || fix?.draft || '');
  const run = async () => {
    if (fix.kind !== 'meet') { await act(note.key, 'fix', now); return close(); }
    const { id } = await api(inGame(game, 'meet'), { text: now, ...(fix.about === 'rules' ? { about: { kind: 'rules', id: '규칙', title: '자동 검사' } } : {}) });
    await act(note.key, 'met');
    go(game, 'meet', id);
  };
  const what = told?.what ? [told.what] : note.what;
  const why = told?.why ? [told.why] : note.why;
  return html`<${Sheet} kind="small advice" title=${note.title} note=${html`<span class="by">${note.where}</span>${note.task && html`<span><${Id}>${note.task}</${Id}> ${note.note}</span>`}`} close=${close} foot=${html`<${Button} run=${async () => { await act(note.key, 'skip'); close(); }}>제외</${Button}>${note.page && html`<a class="btn" href=${link(game, ...placeOf(note.page.to))}>${note.page.act}</a>`}${note.task && html`<a class="btn" href=${link(game, 'work', note.task)}>작업 보기</a>`}<span class="grow"></span>${fix && html`<${Button} kind="main" disabled=${writing || !now.trim()} run=${run}>${{ rule: '규칙에 추가', criteria: '기준에 추가', meet: '회의 시작' }[fix.kind]}</${Button}>`}`}>
    <section><h3>무슨 일</h3>${what.map((one) => html`<p key=${one}><${Words} text=${one} /></p>`)}${writing && html`<p class="mark run"><${Icon} of="▶" /> 설명 작성 중</p>`}${told?.problem && html`<p class="pf-again"><span class="mark stuck">설명 작성 실패: ${told.problem}</span><${Button} small run=${() => act(note.key, 'tell')}>재시도</${Button}></p>`}</section>
    ${(why.length > 0 || table || told?.before) && html`<section><h3>이유</h3>${why.map((one) => html`<p key=${one}><${Words} text=${one} /></p>`)}
      ${told?.before && html`<dl class="pf-code"><dt>수정 전</dt><dd class="minus">${told.before}</dd><dt>수정 후</dt><dd class="plus">${told.after}</dd></dl>`}
      ${table && html`<div class="pf-table pf-own"><table><thead><tr>${table.head.map((one) => html`<th key=${one}>${one}</th>`)}</tr></thead><tbody>${table.rows.map((row, at) => html`<tr key=${at} class=${row.dim ? 'dim' : ''}>${row.cells.map((cell, index) => html`<td key=${index} class=${row.hot.includes(index) ? 'hot' : ''}>${index === 0 && row.id && html`<${Id}>${row.id}</${Id}> `}<${Words} text=${cell} /></td>`)}</tr>`)}</tbody></table></div>`}</section>`}
    ${note.cost && html`<section><h3>더 쓴 비용</h3><p>${note.cost}</p></section>`}
    ${fix && html`<section class="pf-way"><h3>고치는 방법</h3><p><${Words} text=${fix.text} /></p><label><small>${fix.kind === 'meet' ? '회의에 보낼 첫 말' : '추가할 내용'}</small><textarea rows="2" value=${now} disabled=${writing} onInput=${(event) => setText(event.target.value)}></textarea></label></section>`}</${Sheet}>`;
}

// ---- 토큰 ----

function Tokens({ game, data, open }) {
  const { tokens } = data;
  return html`<${Facts} items=${[['전체', many(tokens.all), `기획 ${many(tokens.plan)} · 작업 ${many(tokens.work)}`], ['재작업', many(tokens.again), `전체의 ${percent(tokens.again, tokens.all)}`], ['재사용한 내용', `${tokens.reused}%`, '이미 읽은 내용을 다시 읽은 비율']]} />
    <${Part} title="사용한 단계"><${Bars} rows=${tokens.steps.map((one) => ({ ...one, size: one.tokens }))} value=${many} all=${tokens.all} /></${Part}>
    ${tokens.tasks.length > 0 && html`<${Part} title="많이 쓴 작업" note=${`작업 ${tokens.tasks.length}개, 보통 ${many(tokens.usual)}`}><${Bars} rows=${tokens.tasks.map((one) => ({ ...one, name: one.title, size: one.tokens }))} value=${many} open=${open} most=${5} /></${Part}>`}
    <${Part} title="재작업에 쓴 토큰" note=${tokens.redo.length > 0 ? many(tokens.again) : undefined}>${tokens.redo.length === 0 ? html`<p class="loose quiet">재작업 없음</p>` : html`<ul>${tokens.redo.map((one) => html`<li key=${`${one.task}${one.why}${one.tokens}`}><p><strong>${one.why}</strong><span><${Id}>${one.task}</${Id}>${one.title}, ${span(one.time)}</span></p><b class="pf-big">${many(one.tokens)}</b><button type="button" class="btn small" onClick=${() => open(one.task)}>단계 보기</button></li>`)}</ul>`}</${Part}>`;
}

// ---- 병목 ----

const idleName = (slots) => (slots === 2 ? '1개만 실행한 시간' : '자리가 남은 시간');
function Slow({ data, open }) {
  const { slow } = data;
  const main = { order: `${about(slow.idle)} 중 ${about(slow.main.time)}`, human: about(slow.main.time), files: about(slow.main.time), step: `작업 시간의 ${percent(slow.main.time, slow.time)}` }[slow.main.kind];
  return html`<${Facts} items=${[['루프 실행', about(slow.ran), `루프 ${slow.loops}번, 작업 ${slow.tasks.length}개`], slow.slots > 1 ? [idleName(slow.slots), about(slow.idle), `동시에 ${slow.slots}개까지 가능`] : ['동시 실행', '1개', '설정에서 변경'], ['가장 큰 병목', slow.main.name, main]]} />
    ${slow.slots > 1 && slow.why.length > 0 && html`<${Part} title=${slow.slots === 2 ? '1개만 실행한 이유' : '자리가 남은 이유'} note=${span(slow.idle)}><${Bars} rows=${slow.why.map((one, index) => ({ ...one, size: one.time, big: index === 0 && one.id !== 'none' }))} value=${span} all=${slow.idle} /></${Part}>`}
    <${Part} title="단계별 시간" note=${`작업 ${slow.tasks.length}개 합계, ${about(slow.time)}`}><${Bars} rows=${slow.steps.map((one) => ({ ...one, size: one.time }))} value=${span} all=${slow.time} /></${Part}>
    <${Part} title="오래 걸린 작업" note=${`작업 ${slow.tasks.length}개, 보통 ${span(slow.usual)}`}><${Bars} rows=${slow.tasks.map((one) => ({ ...one, name: one.title, size: one.time }))} value=${span} open=${open} most=${5} /></${Part}>`;
}

/** 줄 하나가 동시에 돌 수 있는 자리 하나. 빈 곳은 놀고 있던 시간이다. */
function Seats({ run, open }) {
  const all = run.end - run.start || 1;
  const place = (at) => ((at - run.start) / all) * 100;
  const minutes = [1, 2, 5, 10, 15, 30, 60, 120, 240].find((size) => all / (size * 60_000) <= 6) ?? 480;
  const ticks = Array.from({ length: Math.floor(all / (minutes * 60_000)) + 1 }, (_, index) => index * minutes).filter((at) => (at * 60_000) / all < .95);
  const gaps = (row) => [...row, { start: run.end }].flatMap((one, index) => { const start = index === 0 ? run.start : row[index - 1].end; return (one.start - start) / all > .03 ? [{ start, end: one.start }] : []; });
  return html`<div class="seats">${run.rows.map((row, index) => html`<div key=${index}><b>${index + 1}</b><div class="seat-row">
      ${gaps(row).map((one) => { const wide = (one.end - one.start) / all; return html`<span key=${`gap${one.start}`} class="seat-gap" style=${{ left: `${place(one.start)}%`, width: `calc(${wide * 100}% - 3px)` }} title=${`비어 있음 ${span(one.end - one.start)}`}>${wide > .2 ? `비어 있음 ${span(one.end - one.start)}` : wide > .09 ? '비어 있음' : ''}</span>`; })}
      ${row.map((one) => { const wide = (one.end - one.start) / all; return html`<button type="button" key=${one.start} style=${{ left: `${place(one.start)}%`, width: `calc(${wide * 100}% - 3px)` }} title=${`${one.id} ${one.title}, ${span(one.end - one.start)}`} aria-label=${`${one.id} ${one.title}, ${span(one.end - one.start)}`} onClick=${() => open(one.id)}>${wide > .055 && html`<b class=${wide > .14 ? '' : 'tight'}>${one.id}</b>`}${wide > .14 && html`<small>${one.title}</small>`}</button>`; })}</div></div>`)}
    <div><span></span><div class="seat-axis">${ticks.map((at) => html`<small key=${at} style=${{ left: `${(at * 60_000 / all) * 100}%` }}>${at < 60 ? `${at}분` : `${Math.floor(at / 60)}시간${at % 60 ? ` ${at % 60}분` : ''}`}</small>`)}</div></div></div>`;
}

const LOST = { order: '앞 작업 대기', human: '내 답 대기', files: '같은 파일 대기', none: '남은 작업 없음' };
const SHOWN = 6;
function Runs({ data, open }) {
  const { runs } = data.slow;
  const [picked, pick] = useState();
  const [more, setMore] = useState(false);
  const [all, setAll] = useState(false);
  // 처음에는 가장 오래 돈 루프를 보인다.
  const run = runs.find(({ start }) => start === picked) ?? runs.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a), runs[0]);
  if (!run) return html`<div class="empty"><h2>루프 기록 없음</h2></div>`;
  const shown = more ? runs : [...new Set([...runs.slice(0, SHOWN), run])];
  const long = run.end - run.start;
  return html`<div class="pf-runs" role="group" aria-label="루프 선택">${shown.map((one) => html`<button type="button" key=${one.start} class=${one === run ? 'on' : ''} aria-pressed=${one === run} onClick=${() => { pick(one.start); setAll(false); }}><strong>${day(one.start)} ${clock(one.start)}</strong><span>${about(one.end - one.start)}</span><small>작업 ${one.tasks}개</small></button>`)}${shown.length < runs.length && html`<button type="button" class="pf-rest" onClick=${() => setMore(true)}>${runs.length - shown.length}개 더</button>`}</div>
    <${Facts} items=${[['걸린 시간', about(long), `작업 ${run.tasks}개`], run.slots > 1 ? [idleName(run.slots), about(run.idle), run.idle > 0 ? (([key, time]) => `${LOST[key]} ${about(time)}`)(Object.entries(run.lost).sort(([, one], [, other]) => other - one)[0]) : ''] : ['동시 실행', '1개'], run.least ? ['작업에 순서가 없었다면', about(run.least), `최대 ${about(long - run.least)} 단축`] : ['앞 작업을 기다린 작업', run.waited.length > 0 ? `${run.waited.length}개` : '없음']]} />
    <${Part} title="동시 실행" note="작업 클릭 시 단계별 시간"><${Seats} run=${run} open=${open} /></${Part}>
    ${run.waited.length > 0 && html`<${Part} title="앞 작업을 기다린 작업" note=${run.waited.length}><ul class="pf-wait">${(all ? run.waited : run.waited.slice(0, 3)).map((one) => html`<li key=${one.id}><${Id}>${one.id}</${Id}><p><strong>${one.title}</strong><span><small>기다린 작업</small>${one.need.map((need) => html`<span key=${need.id}><${Id}>${need.id}</${Id}>${need.title}</span>`)}</span></p><b class="pf-big">${about(one.time)}</b></li>`)}</ul>${!all && run.waited.length > 3 && html`<p class="pf-more"><button type="button" class="link" onClick=${() => setAll(true)}>${run.waited.length - 3}개 더 보기</button></p>`}</${Part}>`}`;
}

/** 작업 하나가 어느 단계에서 오래 걸렸는지. 노란 줄은 다시 한 것이다. */
function Job({ game, job, close }) {
  const top = Math.max(...job.parts.map(({ time }) => time), 1);
  return html`<${Sheet} kind="small" title=${job.title} note=${html`<${Id}>${job.id}</${Id}>`} close=${close} foot=${html`<span class="grow"></span><a class="btn" href=${link(game, 'work', job.id)}>작업 보기</a>`}>
    <${Facts} items=${[['걸린 시간', span(job.time)], ['재작업', job.redo > 0 ? span(job.redo) : '없음'], ['토큰', many(job.tokens)]]} />
    <section><h3>진행 순서</h3><ol class="pf-steps">${job.parts.map((one, index) => html`${one.redo && !job.parts[index - 1]?.redo && html`<li class="pf-redo" key=${`why${index}`}><strong>재작업</strong><span>${job.why}</span></li>`}<li key=${index} class=${one.redo ? 'hot' : ''}><i>${index + 1}</i><strong>${one.name}</strong><span class="meter"><b class=${one.redo ? 'hot' : ''} style=${{ width: `${(one.time / top) * 100}%` }}></b></span><b>${span(one.time)}</b></li>`)}</ol></section>
    ${job.wait >= 10_000 && html`<section><h3>시작 전 대기</h3><p class="pf-need"><b>${span(job.wait)}</b>${job.need.map((one) => html`<span key=${one.id}><${Id}>${one.id}</${Id}>${one.title}</span>`)}</p></section>`}</${Sheet}>`;
}

// ---- 검증 ----

const Judged = ({ tone, children }) => html`<b class=${`judged ${tone}`}>${children}</b>`;
const caughtOf = (items) => items.filter(({ result }) => result === 'caught').length;
const RESULT = { caught: ['good', '잡음'], missed: ['bad', '못 잡음'], none: ['', '시험 코드 없음'] };
function TrialRow({ game, check }) {
  const { name, type, trial, able } = check;
  const known = trial?.items.filter(({ result }) => result !== 'none') ?? [];
  const state = !able ? html`<span class="tally-line">이 엔진은 지원 안 함</span>` : trial?.running ? html`<span class="mark run"><${Icon} of="▶" /> 시험 중</span>` : !trial ? html`<span class="tally-line">시험 안 함</span>` : trial.problem ? html`<span class="mark stuck"><${Icon} of="■" /> 시험 못 함</span>`
    : known.length === 0 ? html`<span class="tally-line">시험 코드 없음</span>` : html`<b class=${`mark ${caughtOf(known) === 0 ? 'stuck' : caughtOf(known) < known.length ? 'ask' : 'done'}`}>${known.length}${type === 'test' ? '곳' : '개'} 중 ${caughtOf(known)}${type === 'test' ? '곳' : '개'} 잡음</b>`;
  return html`<li><p><strong>${{ 규칙: '규칙 검사', 테스트: '전체 테스트' }[name] ?? name}</strong><span>${type === 'test' ? '게임 코드의 조건을 뒤집은 코드' : html`<${Rich} text=${check.stops.join(', ')} />`}</span></p>${state}
    ${able && html`<${Button} small disabled=${trial?.running} run=${() => api(inGame(game, 'profile/trial'), { name })}><${Icon} of="play" />${trial && !trial.running ? '다시 시험' : '시험'}</${Button}>`}
    ${trial?.shaky && html`<div class="trial bad"><b class="mark stuck">코드 변경 없이 ${trial.shaky.runs}번 중 ${trial.shaky.failed}번 실패</b><ul>${trial.shaky.tests.map((name) => html`<li key=${name}>${name}</li>`)}</ul></div>`}
    ${trial?.problem && html`<div class="trial bad"><pre>${trial.problem}</pre></div>`}
    ${trial?.items.length > 0 && html`<details class="trial"><summary>넣어 본 코드 ${trial.items.length}개<small>${ago(trial.at)}, ${span(trial.took)}</small></summary><ul class="pf-tried">${trial.items.map((one) => html`<li key=${one.what}><${Judged} tone=${RESULT[one.result][0]}>${RESULT[one.result][1]}</${Judged}><div><${Rich} text=${one.what} />${one.before && html`<code class="minus">${one.before}</code><code class="plus">${one.after}</code>`}</div></li>`)}</ul></details>`}</li>`;
}

function Checks({ game, data }) {
  const { check, tokens } = data;
  const [more, setMore] = useState(false);
  const items = more ? check.items : check.items.slice(0, 5);
  return html`<${Facts} items=${[['걸러낸 문제', `${check.caught}개`, '게임에 들어가기 전 발견'], ['놓친 문제', `${check.missed}개`, '다음 단계나 완성 후 발견'], ['검증 비용', about(check.time), `토큰 ${many(check.tokens)}, 전체의 ${percent(check.tokens, tokens.all)}`]]} />
    <${Part} title="검증 단계"><div class="pf-table"><table><thead><tr><th>단계</th><th>실행</th><th>걸러냄</th><th>놓침</th><th>시간</th><th>토큰</th><th>판단</th></tr></thead><tbody>${check.judges.map((one) => html`<tr key=${one.id}><th><a href=${link(game, 'rules', one.id)}>${one.name}</a>${one.id === 'checks' ? html`<span class="by script"><${Icon} of="script" />스크립트</span>` : html`<span class="by">AI</span>`}</th><td>${one.runs}번</td><td class=${one.caught > 0 ? 'good' : ''}>${one.caught}</td><td class=${one.missed > 0 ? 'bad' : ''}>${one.missed}</td><td>${span(one.time)}</td><td>${many(one.tokens)}</td><td><${Judged} tone=${one.tone}>${one.verdict}</${Judged}></td></tr>`)}</tbody></table></div></${Part}>
    <${Part} title="걸러낸 문제와 놓친 문제" note=${check.items.length || undefined}>${check.items.length === 0 ? html`<p class="loose quiet">없음</p>` : html`<ul>${items.map((one) => html`<li key=${`${one.task}${one.at}${one.step}`}><${Judged} tone=${one.caught ? 'good' : 'bad'}>${one.caught ? '걸러냄' : '놓침'}</${Judged}><p><strong>${one.title}</strong><span><${Id}>${one.task}</${Id}>${one.step}</span>${one.reason && html`<details><summary>이유</summary><${Rich} text=${one.reason} /></details>`}</p><a class="btn small" href=${link(game, 'work', one.task)}>작업 보기</a></li>`)}</ul>${items.length < check.items.length && html`<p class="pf-more"><button type="button" class="link" onClick=${() => setMore(true)}>${check.items.length - items.length}개 더 보기</button></p>`}`}</${Part}>
    <${Part} title="자동 검사 작동 시험" note="사본에 틀린 코드를 넣어 확인"><ul>${check.trials.map((one) => html`<${TrialRow} key=${one.name} game=${game} check=${one} />`)}</ul></${Part}>
    <${Part} title="완성 후 고친 이유" note=${check.fixes || undefined}><ul class="pf-why">${check.causes.map((one) => html`<li key=${one.name} class=${one.count === 0 ? 'zero' : ''}><strong>${one.name}</strong><b class="pf-big">${one.count}</b></li>`)}</ul></${Part}>`;
}

// ---- 화면 ----

const PERIODS = [['last', '마지막 실행'], ['week', '7일'], ['all', '전체']];
export function Profile({ game, id = 'summary' }) {
  const [period, setPeriod] = useState('all');
  const { data, error } = useData(inGame(game, `profile/${period}`));
  const [job, setJob] = useState();
  const [picked, setPicked] = useState();
  const act = (key, what, text = '') => api(inGame(game, 'profile/advice'), { period, key, act: what, text });
  const now = ['tokens', 'slow', 'runs', 'check'].includes(id) ? id : 'summary';
  const page = now === 'runs' ? 'slow' : now;
  const head = html`<${Head} title="프로파일링" note=${data?.since}><span class="seg pf-when" role="group" aria-label="기간">${PERIODS.map(([key, name]) => html`<button type="button" key=${key} class=${key === period ? 'on' : ''} aria-pressed=${key === period} onClick=${() => setPeriod(key)}>${name}</button>`)}</span></${Head}>`;
  if (!data) return html`<div class="screen">${head}<${Wait} error=${error} /></div>`;
  if (data.empty) return html`<div class="screen">${head}<div class="empty"><h2>${data.any ? '이 기간의 기록 없음' : '기록 없음'}</h2><p>루프 실행 후 토큰, 병목, 검증 표시</p></div></div>`;
  const pages = [['summary', '요약', data.todo.length > 0 ? `개선할 것 ${data.todo.length}` : '개선할 것 없음'], ['tokens', '토큰', many(data.tokens.all)], ['slow', '병목', data.slow.main.name], ['check', '검증', data.check.missed > 0 ? `놓침 ${data.check.missed}` : `걸러냄 ${data.check.caught}`]];
  const pick = (key) => (key === 'summary' ? go(game, 'profile') : go(game, 'profile', key));
  const note = data.todo.find(({ key }) => key === picked);
  const title = pages.find(([key]) => key === page)[1];
  return html`<div class="screen">${head}<div class="rules-body"><div class="rules-seat"><div class="paper-list"><select aria-label="화면 선택" value=${page} onChange=${(event) => pick(event.target.value)}>${pages.map(([key, name, note]) => html`<option value=${key}>${name} (${note})</option>`)}</select>
    <nav class="paper-nav rules-nav pf-nav" aria-label="프로파일링 목차">${pages.map(([key, name, note]) => html`<div key=${key}><button type="button" class=${key === page ? 'on' : ''} aria-current=${key === page ? 'true' : undefined} onClick=${() => pick(key)}><b>${name}</b><small>${note}</small></button></div>`)}</nav>
    <article class="leaf" key=${`${now}${period}`}><header class="paper-head"><div><h2>${title}</h2></div></header>
      ${page === 'slow' && html`<${Tabs} label="범위" now=${now} pick=${pick} items=${[['slow', '전체'], ['runs', '루프별']]} />`}
      ${now === 'summary' ? html`<${Summary} game=${game} data=${data} act=${act} open=${setPicked} />` : now === 'tokens' ? html`<${Tokens} game=${game} data=${data} open=${setJob} />` : now === 'slow' ? html`<${Slow} data=${data} open=${setJob} />` : now === 'runs' ? html`<${Runs} data=${data} open=${setJob} />` : html`<${Checks} game=${game} data=${data} />`}</article></div></div></div>
    ${job && data.jobs[job] && html`<${Job} key=${job} game=${game} job=${data.jobs[job]} close=${() => setJob(undefined)} />`}
    ${note && html`<${Advice} key=${note.key} game=${game} note=${note} act=${act} close=${() => setPicked(undefined)} />`}</div>`;
}
