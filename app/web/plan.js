// 대화로 기획하고, 명세와 작업을 한 번에 승인하는 화면
import { useEffect, useRef, useState } from './vendor/preact.js';
import { ago, api, Button, GRADES, go, html, inGame, link, Say, Text, useData } from './core.js';

const NAMES = { thinking: ['▶', '생각하는 중', 'run'], asking: ['?', '답 필요', 'ask'], ready: ['?', '승인 필요', 'ask'], approved: ['✓', '승인함', 'done'], failed: ['■', '멈춤', 'stuck'] };
const Tag = ({ status }) => { const [sign, name, tone] = NAMES[status]; return html`<span class=${`mark ${tone}`}><i aria-hidden="true">${sign}</i> ${name}</span>`; };

/** 질문마다 보기를 고르고 한 번에 보낸다. */
function Questions({ questions, send }) {
  const [picks, setPicks] = useState(questions.map(({ recommended, options }) => (options[recommended] ? recommended : 0)));
  const [words, setWords] = useState(questions.map(() => ''));
  const answer = () => send(questions.map(({ question, options }, index) => `${index + 1}. ${question}\n→ ${picks[index] < 0 ? words[index].trim() || '알아서 정해' : options[picks[index]].label}`).join('\n'));
  const pick = (index, value) => setPicks(picks.map((old, at) => (at === index ? value : old)));
  return html`<div class="questions">${questions.map(({ question, why, options, recommended }, index) => html`<fieldset key=${question}><legend>${question}</legend><p class="quiet">${why}</p>
      ${options.map(({ label, result }, at) => html`<label class=${picks[index] === at ? 'on' : ''}><input type="radio" name=${`q${index}`} checked=${picks[index] === at} onChange=${() => pick(index, at)} /><span><b>${label}</b>${at === recommended && html` <em>추천</em>`}<br />${result}</span></label>`)}
      <label class=${picks[index] < 0 ? 'on' : ''}><input type="radio" name=${`q${index}`} checked=${picks[index] < 0} onChange=${() => pick(index, -1)} /><span class="own"><b>직접 적기</b>${picks[index] < 0 && html`<input type="text" aria-label="직접 적은 답" value=${words[index]} onInput=${(event) => setWords(words.map((old, spot) => (spot === index ? event.target.value : old)))} />`}</span></label></fieldset>`)}
    <${Button} kind="main" run=${answer}>${questions.length > 1 ? `${questions.length}개 모두 이렇게 답하기` : '이렇게 답하기'}</${Button}></div>`;
}

function Draft({ talk, approve }) {
  const { draft, old } = talk;
  return html`<div class="draft"><h2>이렇게 만들어요</h2>
    ${draft.features.map(({ id, name, spec, design }) => html`<section key=${id}><h3>${name}${old[id] ? ' (고침)' : ''}</h3>${design && html`<${Text} source=${design} skipTitle />`}<details><summary>명세 전체</summary><${Text} source=${spec} skipTitle /></details></section>`)}
    <section><h3>작업 ${draft.tasks.length}개</h3><ol class="draft-tasks">${draft.tasks.map((task) => html`<li key=${task.id}><details><summary><b>${task.title}</b><span class="quiet">${GRADES[task.grade]}${task.depends.length > 0 ? ` · ${task.depends.map((id) => `${draft.tasks.findIndex((item) => item.id === id) + 1 || id}`).join(', ')}번 다음` : ''}</span></summary>
      <p class="quiet">${GRADES[task.grade]}: ${task.gradeReason}</p><p class="long">${task.scope}</p>${task.plan && html`<h4>구현 계획</h4><p class="long">${task.plan}</p>`}${task.testChanges && html`<h4>기대값이 바뀌는 테스트</h4><p class="long">${task.testChanges}</p>`}</details></li>`)}</ol></section>
    ${draft.decided.length > 0 && html`<section><h3>묻지 않고 정한 것</h3><ul>${draft.decided.map((line) => html`<li>${line}</li>`)}</ul></section>`}
    ${draft.leftOut.length > 0 && html`<details><summary>이번에 뺀 것 ${draft.leftOut.length}개</summary><ul>${draft.leftOut.map((line) => html`<li>${line}</li>`)}</ul></details>`}
    ${draft.tasks.some(({ grade }) => grade === 'heavy') && html`<p class="quiet">${talk.reviewed ? '무거운 작업이 있어 다른 AI가 계획을 미리 검토했어요.' : '다른 AI의 검토를 받지 못했어요. 무거운 작업의 계획을 한 번 읽어 봐 주세요.'}</p>`}
    ${approve && html`<div class="row-buttons"><${Button} kind="main" run=${approve}>승인하고 만들기 시작</${Button}></div>`}</div>`;
}

function Talk({ game, id }) {
  const { data: talk, error } = useData(inGame(game, `talk/${id}`));
  const end = useRef();
  const lines = talk?.said.length;
  // 새 답은 처음부터 읽을 수 있게 그 첫 줄을 맨 위로 올린다.
  useEffect(() => { if (talk?.status === 'thinking') end.current?.scrollIntoView({ block: 'nearest' }); else end.current?.parentElement.querySelector('.latest')?.scrollIntoView({ block: 'start' }); }, [lines, talk?.status]);
  if (!talk) return html`<div class="empty">${error ?? '읽는 중'}</div>`;
  const path = inGame(game, `talk/${id}`);
  const say = (text) => api(`${path}/say`, { text });
  const last = talk.said.at(-1);
  const asks = talk.status === 'asking' && last?.who === 'ai' ? last.questions : [];
  return html`<article class="talk"><header><h1>${talk.title}</h1><${Tag} status=${talk.status} /></header>
    <div class="said">${talk.said.map((line, index) => (line.who === 'me' ? html`<blockquote class="slip long" key=${index}>${line.text}</blockquote>` : html`<div class=${`ai ${line === last ? 'latest' : ''}`} key=${index}><p class="long">${line.text}</p>${line !== last && line.questions.length > 0 && html`<p class="quiet">질문 ${line.questions.length}개를 물었어요</p>`}</div>`))}
      ${talk.status === 'thinking' && html`<p><span class="mark run"><i>▶</i> ${talk.progress}</span></p>`}
      ${talk.status === 'failed' && html`<p class="mark stuck long"><i>■</i> ${talk.error}</p><${Button} kind="main" run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}>`}
      ${asks.length > 0 && html`<${Questions} key=${lines} questions=${asks} send=${say} />`}
      ${talk.draft && ['ready', 'approved'].includes(talk.status) && html`<${Draft} talk=${talk} approve=${talk.status === 'ready' && (async () => { await api(`${path}/approve`, {}); go(game, 'loop'); })} />`}
      ${talk.status === 'approved' && html`<p><a class="btn main" href=${link(game, 'loop')}>만드는 것 보기</a></p>`}<div ref=${end}></div></div>
    ${['asking', 'ready'].includes(talk.status) && html`<footer><${Say} kind=${asks.length === 0 && talk.status === 'asking' ? 'main' : ''} rows=${1} placeholder=${talk.status === 'ready' ? '바꾸고 싶은 점' : '다른 하고 싶은 말'} label="보내기" send=${say} keep=${`talk ${id}`} /></footer>`}
    ${talk.status !== 'approved' && html`<p class="drop"><${Button} small run=${async () => { await api(`${path}/drop`, {}); go(game, 'plan'); }}>이 기획 그만두기</${Button}></p>`}</article>`;
}

export function Plan({ game, state, id }) {
  const start = async (text) => { const made = await api(inGame(game, 'talk'), { text }); go(game, 'plan', made.id); };
  return html`<div class="split"><nav class="paper list" aria-label="기획 목록"><a class=${`btn ${id ? '' : 'on'}`} href=${link(game, 'plan')}>새 기획</a>
      <ul>${state.talks.map((talk) => html`<li key=${talk.id}><a class=${talk.id === id ? 'on' : ''} href=${link(game, 'plan', talk.id)}><b>${talk.title}</b><span><${Tag} status=${talk.status} /> <small>${ago(talk.startedAt)}</small></span></a></li>`)}</ul></nav>
    <div class="paper body">${id ? html`<${Talk} key=${id} game=${game} id=${id} />` : html`<div class="begin"><h1>무엇을 만들고 싶어요?</h1><p>한두 줄이면 돼요. 느낌이 달라지는 것만 물어보고, 나머지는 알아서 정해서 보여 줘요.</p>
      <${Say} focus rows=${4} placeholder="예: 적을 연달아 쓰러뜨리면 등불이 잠깐 커지는 기능" label="기획 시작" send=${start} keep=${`plan ${game}`} /><p class="quiet">재미있을지 모르겠으면 <a href=${link(game, 'proto')}>프로토타입</a>으로 먼저 해 볼 수 있어요.</p></div>`}</div></div>`;
}
