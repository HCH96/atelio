// 대화로 기획하고, 명세와 작업을 한 번에 승인하는 화면
import { useEffect, useRef, useState } from './vendor/preact.js';
import { api, Button, flow, go, GRADES, html, Icon, inGame, inOrder, link, Mark, Say, Text, useData, Wait } from './core.js';
import { TalkTag } from './ideas.js';

/** 질문마다 보기를 고르고 한 번에 보낸다. */
function Questions({ questions, send }) {
  const [picks, setPicks] = useState(questions.map(({ recommended, options }) => (options[recommended] ? recommended : 0)));
  const [words, setWords] = useState(questions.map(() => ''));
  // 아직 화면에 나오지 않은 질문이 있으면 버튼 옆에 알려 준다.
  const [unseen, setUnseen] = useState(new Set(questions.map((_, index) => index)));
  const box = useRef();
  useEffect(() => {
    const watch = new IntersectionObserver((found) => setUnseen((all) => { const left = new Set(all); for (const { isIntersecting, target } of found) if (isIntersecting) left.delete(Number(target.dataset.n)); return left; }), { threshold: .3 });
    for (const one of box.current.querySelectorAll('fieldset')) watch.observe(one);
    return () => watch.disconnect();
  }, []);
  const answer = () => send(questions.map(({ question, options }, index) => `${index + 1}. ${question}\n→ ${picks[index] < 0 ? words[index].trim() || '알아서 정해' : options[picks[index]].label}`).join('\n'));
  const pick = (index, value) => setPicks(picks.map((old, at) => (at === index ? value : old)));
  return html`<div class="questions" ref=${box}>${questions.map(({ question, why, options, recommended }, index) => html`<fieldset key=${question} data-n=${index}><legend>${questions.length > 1 && html`<span class="nth">${index + 1}/${questions.length}</span>`}${question}</legend><p class="quiet">${why}</p>
      ${options.map(({ label, result }, at) => html`<label class=${picks[index] === at ? 'on' : ''}><input type="radio" name=${`q${index}`} checked=${picks[index] === at} onChange=${() => pick(index, at)} /><span><b>${label}</b>${at === recommended && html` <em>추천</em>`}<br />${result}</span></label>`)}
      <label class=${picks[index] < 0 ? 'on' : ''}><input type="radio" name=${`q${index}`} checked=${picks[index] < 0} onChange=${() => pick(index, -1)} /><span class="own"><b>직접 적기</b>${picks[index] < 0 && html`<input type="text" aria-label="직접 적은 답" ref=${(one) => { if (one && !one.dataset.seen) { one.dataset.seen = '1'; if (!words[index]) one.focus(); } }} value=${words[index]} onInput=${(event) => setWords(words.map((old, spot) => (spot === index ? event.target.value : old)))} />`}</span></label></fieldset>`)}
    <footer class="decision"><${Button} kind="main" run=${answer}>${questions.length > 1 ? `${questions.length}개 모두 이렇게 답하기` : '이렇게 답하기'}</${Button}>${unseen.size > 0 ? html`<button type="button" class="text-button" onClick=${() => box.current.querySelector(`[data-n="${Math.min(...unseen)}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' })}>아래에 안 본 질문이 ${unseen.size}개 있어요 ↓</button>` : html`<span class="quiet">추천을 미리 골라 뒀어요. 다르게 하고 싶은 것만 바꾸세요</span>`}</footer></div>`;
}

/** 묻지 않고 정한 것. 마음에 안 드는 것만 그 자리에서 고쳐 적는다. */
function Decided({ line, value, change }) {
  const open = value !== undefined;
  return html`<li class=${open ? 'open' : ''}><p>${line.replace(/\s*\(임시\)/, '')}${/\(임시\)/.test(line) && html` <small title="해 보고 어색하면 찍어서 말해 주세요">해 보며 맞출 값</small>`}</p>${open ? html`<textarea rows="1" class="slip" ref=${(box) => { if (box && !box.dataset.seen) { box.dataset.seen = '1'; box.focus(); } }} aria-label="바꾸고 싶은 점" placeholder="어떻게 바꿀까요?" value=${value} onInput=${(event) => change(event.target.value)}></textarea><button type="button" class="btn small" onClick=${() => change(undefined)}>그대로 두기</button>`
    : html`<button type="button" class="btn small" onClick=${() => change('')}>바꾸기</button>`}</li>`;
}

const about = (spec) => spec.split('\n').find((line) => line.trim() && !line.startsWith('#')) ?? '';

function Draft({ game, talk, tasks, say }) {
  const { draft, old, proto } = talk;
  const [edits, setEdits] = useState({});
  const ready = talk.status === 'ready';
  // 새로 만드는 것을 제목으로 삼는다. 함께 고치는 기존 기능이 먼저 적혀 있을 때가 있다.
  const main = draft.features.find(({ id }) => !old?.[id]) ?? draft.features[0];
  const others = draft.features.filter((one) => one !== main);
  const changes = Object.entries(edits).filter(([, text]) => text?.trim());
  const set = (line) => (text) => setEdits((all) => ({ ...all, [line]: text }));
  const send = () => say(`이것만 바꿔 줘.\n${changes.map(([line, text]) => `- "${line}"\n→ ${text.trim()}`).join('\n')}`);
  const approve = async () => { await api(inGame(game, `talk/${talk.id}/approve`), {}); go(game, 'loop'); };
  const numberOf = (id) => draft.tasks.findIndex((item) => item.id === id) + 1 || id;
  const made = new Map(tasks.map((task) => [task.id, task]));
  const live = inOrder(talk.tasks?.map((id) => made.get(id)).filter(Boolean) ?? []);
  const done = live.filter(({ status }) => status === 'done').length;
  // 꼭 볼 것 셋만 크게. 나머지는 접고 몇 개인지만 보인다.
  const rest = draft.decided.slice(3);
  const heavy = draft.tasks.filter(({ grade }) => GRADES[grade] === '무거움').length;
  const rules = draft.features.reduce((all, { spec }) => all + (spec.match(/^- R\d+ /gm)?.length ?? 0), 0);
  const decide = (line) => html`<${Decided} key=${line} line=${line} value=${edits[line]} change=${set(line)} />`;
  return html`<div class="draft"><section class="pitch">${proto && html`<a class="picture" href=${link(game, 'proto', proto.id)}><img src=${`/proto-file/${proto.id}/.workflow/screens/cover.png`} alt="" onError=${(event) => { event.target.parentElement.hidden = true; }} /><span>해 본 것 다시 하기</span></a>`}
      <div><h2>${main?.name}${main && ready && old[main.id] ? html` <small>고침</small>` : ''}</h2><p class="lead">${main && about(main.spec)}</p>${others.length > 0 && html`<p class="quiet">함께 고치는 것: ${others.map(({ name }) => name).join(', ')}</p>`}${live.length > 0 && html`<p class="how">${done === live.length ? html`<span class="mark done"><${Icon} of="✓" /> 모두 게임에 들어갔어요</span>` : `${live.length}개 중 ${done}개가 게임에 들어갔어요`}</p><p class="row-buttons"><a class="btn main" href=${link(game, done === live.length ? 'play' : 'loop')}>${done === live.length ? '해 보러 가기' : '만드는 것 보기'}</a></p>`}</div></section>
    ${live.length > 0 ? html`<section class="progress"><h2>만든 순서</h2>${done < live.length && html`<ol class="cells">${live.map((task) => html`<li key=${task.id} class=${task.status} title=${task.title}></li>`)}</ol>`}<ol class="steps">${live.map((task) => html`<li key=${task.id} class=${task.status}><b>${task.title}</b><${Mark} status=${task.status} text=${task.status === 'queued' ? '기다림' : task.status === 'done' ? html`<span class="sr">들어감</span>` : undefined} /></li>`)}</ol></section>`
      : html`${draft.decided.length > 0 && html`<section><h2>이렇게 정했어요. 마음에 안 드는 것만 바꾸세요</h2><ul class="decided">${draft.decided.slice(0, 3).map(decide)}</ul></section>`}`}
    <section class="folds">${live.length === 0 && html`${rest.length > 0 && html`<details class="fold" open=${rest.some((line) => edits[line] !== undefined)}><summary>작게 정한 것 <span class="count">${rest.length}개</span></summary><ul class="decided">${rest.map(decide)}</ul></details>`}
        <details class="fold"><summary>만드는 순서 <span class="count">${draft.tasks.length}개</span><small>${heavy ? `무거움 ${heavy}개${talk.reviewed ? '. 다른 AI가 계획을 검토했어요' : '. 계획을 한 번 읽어 봐 주세요'}` : ''}</small></summary><ol class="steps">${draft.tasks.map((task) => html`<li key=${task.id}><details><summary><b>${task.title}</b><small>${GRADES[task.grade]}${task.depends.length > 0 ? ` · ${task.depends.map(numberOf).join(', ')}번 다음` : ''}</small></summary>
          <p class="quiet">${GRADES[task.grade]}인 까닭: ${task.gradeReason}</p><p class="long">${task.scope}</p>${task.plan && html`<h4>구현 계획</h4><p class="long">${task.plan}</p>`}${task.testChanges && html`<h4>기대값이 바뀌는 테스트</h4><p class="long">${task.testChanges}</p>`}</details></li>`)}</ol></details>`}
      <details class="fold papers"><summary>규칙 전체와 고른 이유 <span class="count">${rules}개</span></summary>${draft.features.map(({ id, name, spec, design }) => html`<section key=${id}><h3>${name}</h3>${design && html`<${Text} source=${design} skipTitle />`}<${Text} source=${spec} skipTitle /></section>`)}</details>
      ${draft.leftOut.length > 0 && html`<details class="fold"><summary>이번에 뺀 것 <span class="count">${draft.leftOut.length}개</span></summary><div class="text"><ul>${draft.leftOut.map((line) => html`<li>${line}</li>`)}</ul></div></details>`}</section>
    ${ready && html`<footer class="decision">${changes.length > 0 ? html`<${Button} kind="main" run=${send}>바꿀 것 ${changes.length}개 보내기</${Button}><span class="quiet">반영한 초안을 다시 보여 줘요</span>` : html`<${Button} kind="main" run=${approve}>승인하고 만들기 시작</${Button}><span class="quiet">작업 하나에 보통 2~6분, 모두 ${draft.tasks.length * 2}~${draft.tasks.length * 6}분쯤 걸려요. 창을 닫아도 돼요</span>`}</footer>`}</div>`;
}

/** 기획이 어디까지 왔는지. 얼마나 기다릴지 짐작할 수 있게 걸린 시간도 같이 보여 준다. */
function Working({ game, talk }) {
  const [, tick] = useState(0);
  useEffect(() => { const beat = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(beat); }, []);
  const asked = talk.said.some(({ who }) => who === 'ai');
  const checking = /검토하는 중/.test(talk.progress ?? '');
  const at = !asked ? 0 : checking ? 3 : talk.draft ? 4 : 2;
  const names = ['게임 읽기', '정할 것 묻기', '초안 쓰기', '다른 AI가 검토', '고쳐 쓰기'];
  const minutes = Math.floor((Date.now() - (talk.said.findLast(({ who }) => who === 'me')?.at ?? talk.startedAt)) / 60_000);
  const shown = /줄째/.test(talk.progress ?? '') ? '문서를 쓰는 중' : talk.progress;
  return html`<div class="working"><h1>${['게임을 읽고 있어요', '', '초안을 쓰고 있어요', '다른 AI가 검토하고 있어요', talk.said.length > 3 && talk.said.at(-1).who === 'me' ? '말한 대로 고치고 있어요' : '검토한 것을 반영하고 있어요'][at]}</h1>
    <ol class="stages">${names.map((name, index) => html`<li key=${name} class=${index < at ? 'done' : index === at ? 'now' : 'todo'}><i></i><span>${name}</span></li>`)}</ol>
    <p><span class="mark run"><${Icon} of="▶" /> ${shown}</span> <span class="quiet">${minutes > 0 ? `${minutes}분째 · ` : ''}${asked ? '보통 2~8분 걸려요' : '보통 1분 안에 물어봐요'}</span></p>
    <p class="row-buttons"><a class="btn main" href=${link(game, 'play')}>기다리는 동안 플레이하기</a><span class="quiet">다 되면 위의 ‘답할 것’과 윈도우 알림으로 알려 줘요</span></p>
    <img class="scene" src=${talk.proto ? `/proto-file/${talk.proto.id}/.workflow/screens/cover.png` : flow(game, '.workflow/cover.png')} alt="" onError=${(event) => { event.target.hidden = true; }} /></div>`;
}

/** 물음에 한꺼번에 답한 말은 물음은 흐리게, 답은 굵게. */
const Answers = ({ text }) => (/^→ /m.test(text) ? text.split('\n').map((line) => html`<p class=${line.startsWith('→ ') ? 'picked' : 'asked'}>${line.replace(/^→ /, '')}</p>`) : text);

export function Plan({ game, state, id }) {
  const { data: talk, error } = useData(inGame(game, `talk/${id}`));
  const end = useRef();
  const lines = talk?.said.length;
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [lines, talk?.status]);
  if (!talk) return html`<${Wait} error=${error} text='읽는 중' />`;
  const path = inGame(game, `talk/${id}`);
  const say = (text) => api(`${path}/say`, { text });
  const last = talk.said.at(-1);
  const asks = talk.status === 'asking' && last?.who === 'ai' ? last.questions : [];
  // 왼쪽에 크게 나온 말은 오른쪽에 다시 적지 않는다.
  const story = talk.status === 'asking' ? talk.said.slice(0, -1) : talk.said;
  // 승인할 때는 초안이 먼저다. 이미 답한 것은 접고 마지막 말만 둔다.
  const early = talk.status === 'ready' ? story.slice(0, -1) : [];
  const tell = (line, index) => (line.who === 'me' ? html`<blockquote class="slip long" key=${index}><${Answers} text=${line.text} /></blockquote>` : html`<div class="ai" key=${index}><p class="long">${line.text}</p>${line.questions.length > 0 && html`<p class="quiet">질문 ${line.questions.length}개를 물었어요</p>`}</div>`);
  return html`<div class=${`plan-page ${talk.status}`}><article>
      <header><a href=${link(game, 'ideas')}><${Icon} of="←" /> 아이디어</a><${TalkTag} status=${talk.status} /></header>
      ${talk.status === 'thinking' && html`<${Working} game=${game} talk=${talk} />`}
      ${talk.status === 'failed' && html`<div class="working"><h1>기획하다가 멈췄어요</h1><p class="mark stuck long"><${Icon} of="■" /> ${talk.error}</p><${Button} kind="main" run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}></div>`}
      ${talk.status === 'asking' && html`<h1>${asks.length > 0 ? `${asks.length}가지만 정해 주세요` : '더 알려 주세요'}</h1><p class="long">${last.text}</p>`}
      ${asks.length > 0 && html`<${Questions} key=${lines} questions=${asks} send=${say} />`}
      ${talk.draft && ['ready', 'approved'].includes(talk.status) && html`<${Draft} key=${lines} game=${game} talk=${talk} tasks=${state.tasks} say=${say} />`}
      ${talk.status === 'approved' && html`<details class="fold papers"><summary>나눈 이야기 <span class="count">${talk.said.length}개</span></summary><div class="said">${talk.said.map((line, index) => (line.who === 'me' ? html`<blockquote class="slip long" key=${index}>${line.text}</blockquote>` : html`<div class="ai" key=${index}><p class="long">${line.text}</p></div>`))}</div></details>`}</article>
    ${talk.status !== 'approved' && html`<aside class="paper"><header><h2>나눈 이야기</h2></header><div class="said pad">${early.length > 0 && html`<details><summary>앞에 나눈 이야기 <span class="count">${early.length}개</span></summary><div class="said">${early.map(tell)}</div></details>`}${story.slice(early.length).map(tell)}<div ref=${end}></div></div>
      ${['asking', 'ready'].includes(talk.status) && html`<footer><${Say} kind="" rows=${2} placeholder=${talk.status === 'ready' ? '더 바꾸고 싶은 점' : '다른 하고 싶은 말'} label="보내기" send=${say} keep=${`talk ${id}`} /></footer>`}
      ${html`<p class="pad"><${Button} small run=${async () => { await api(`${path}/drop`, {}); go(game, 'ideas'); }}>이 기획 그만두기</${Button}></p>`}</aside>`}</div>`;
}
