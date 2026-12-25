// 작업 하나를 자세히 보고, 답하고, 승인하고, 되돌리는 종이
import { useState } from './vendor/preact.js';
import { ago, api, Button, causeText, flow, GRADES, html, inGame, Mark, Say, Sheet, Shots, Stages, useData } from './core.js';

/** 질문, 계획 승인, 막힘. 그 자리에서 답한다. */
export function Needs({ game, task }) {
  const { data } = useData(inGame(game, `task/${task.id}`));
  if (!data || data.missing) return html`<p class="quiet">읽는 중</p>`;
  const path = inGame(game, `task/${task.id}`);
  const answer = (text) => api(`${path}/answer`, { text });
  if (data.planToApprove) return html`<${Plan} plan=${data.planToApprove} raised=${data.raised} />
    <div class="row-buttons"><${Button} kind="main" run=${() => api(`${path}/approve`, {})}>이 계획으로 만들기</${Button}></div>
    <${Say} kind="" placeholder="계획에서 바꿀 점" label="다시 계획하기" rows=${1} send=${answer} keep=${`answer ${task.id}`} />`;
  const [first] = data.questions;
  const failed = data.questions.some(({ aiError }) => aiError);
  return html`${data.questions.map(({ content, recommendation, handed, plain, plainChoice, aiError }) => (aiError ? html`<div class="question"><p>Claude가 연달아 오류를 내서 멈췄어요. 잠깐의 문제면 다시 하면 돼요.</p><details><summary>오류 내용</summary><p class="long">${content}</p></details></div>`
      : html`<div class="question"><p class="long lead">${plain ?? content}</p>${(plainChoice ?? recommendation) && html`<p>추천: <b>${plainChoice ?? recommendation}</b></p>`}
        ${(plain || handed) && html`<details><summary>만들던 AI가 한 말</summary>${plain && html`<p class="long">${content}</p><p class="long">${recommendation}</p>`}${handed && html`<p class="quiet">다른 AI가 정하지 않고 넘긴 까닭: ${handed}</p>`}</details>`}</div>`))}
    <div class="row-buttons">${failed ? html`<${Button} kind="main" run=${() => answer('다시 해 봐')}>다시 해 보기</${Button}>`
      : first?.recommendation && html`<${Button} kind="main" run=${() => answer(data.questions.length > 1 ? '모두 추천대로 해' : `추천대로 해: ${first.recommendation}`)}>추천대로 하기</${Button}>`}</div>
    <${Say} kind="" placeholder=${task.status === 'stuck' ? '어떻게 할지 알려 주기' : '다르게 답하기'} label="보내기" rows=${1} send=${answer} keep=${`answer ${task.id}`} />`;
}

const Plan = ({ plan, raised }) => html`${raised && html`<p>되돌리기 어려운 곳을 건드려서 무거움으로 올라갔어요. ${raised}</p>`}
  <dl class="plan">${Object.entries({ approach: '방법', files: '바꾸는 파일', steps: '순서', risks: '조심할 것', testChanges: '기대값이 바뀌는 테스트' }).map(([key, name]) => {
    const value = plan[key];
    if (!value || value.length === 0) return null;
    return html`<dt>${name}</dt><dd>${Array.isArray(value) ? html`<ul>${value.map((line) => html`<li>${typeof line === 'string' ? line : Object.values(line).join(': ')}</li>`)}</ul>` : value}</dd>`;
  })}</dl>`;

export function TaskSheet({ game, id, close, replay, compare }) {
  const { data: task, error } = useData(inGame(game, `task/${id}`));
  const [asking, setAsking] = useState(false);
  const [big, setBig] = useState(false);
  if (!task) return html`<${Sheet} title=${id} close=${close}><p class="quiet">${error ?? '읽는 중'}</p></${Sheet}>`;
  if (task.missing) return html`<${Sheet} title=${id} close=${close}><p>이 작업은 지금 없어요.</p></${Sheet}>`;
  const said = task.said;
  const needs = ['ask', 'plan', 'stuck'].includes(task.status);
  return html`<${Sheet} title=${task.title} close=${close}>
    ${said && html`<blockquote class="slip told">${said.image && html`<a href=${flow(game, said.image)} onClick=${(event) => { event.preventDefault(); setBig(!big); }}><img src=${flow(game, said.image)} alt="찍은 화면" class=${big ? 'big' : ''} /></a>`}<div>${[said.text, ...said.said].map((line) => html`<p>${line}</p>`)}</div></blockquote>`}
    ${said?.proposal && html`<section>${said.proposal.changes?.length > 0 && html`<table class="change big">${said.proposal.changes.map(({ what, before, after }) => html`<tr><th>${what}</th><td>${before}</td><td aria-hidden="true">→</td><td><b>${after}</b></td></tr>`)}</table>`}<p class="quiet">${causeText(said.proposal.cause)}. ${said.proposal.why}</p></section>`}
    <p><${Mark} status=${task.status} text=${task.line} />${task.activity && html`<span class="quiet"> · ${task.activity}</span>`}</p>
    ${!['done', 'reverted'].includes(task.status) && html`<${Stages} stages=${task.stages} />`}
    ${task.status === 'done' && html`<section class="row-buttons">
      ${replay && html`<${Button} kind="main" run=${() => { close(); replay(); }}>다시 해 보기</${Button}>`}
      ${compare && html`<${Button} run=${() => compare(task)}>고치기 전 게임 해 보기</${Button}>`}
      ${asking ? html`<${Say} kind="" rows=${1} focus placeholder="되돌리는 까닭" label="이 작업만 되돌리기" send=${async (reason) => { await api(`${inGame(game, `task/${id}`)}/revert`, { reason }); setAsking(false); }} />` : html`<${Button} run=${() => setAsking(true)}>되돌리기</${Button}>`}</section>`}
    ${needs && html`<section><${Needs} game=${game} task=${task} /></section>`}
    ${task.shots.length > 0 && html`<section><${Shots} game=${game} shots=${task.shots} /></section>`}
    ${task.notes.length > 0 && html`<section><h3>바뀐 것</h3><ul>${task.notes.map((line) => html`<li>${line}</li>`)}</ul></section>`}
    <section><h3>다 됐다고 보는 기준</h3><ul class="conditions">${task.conditions.map(({ id: number, mark, text }) => html`<li><span class="no">${mark}</span>${text}<span class="sr"> ${number}</span></li>`)}</ul></section>
    ${task.answered.length > 0 && html`<section><h3>도중에 정한 것</h3><ul>${task.answered.map(({ content, answer, by }) => html`<li>${content}<br /><b>${by === 'me' ? '나' : '다른 AI'}</b>: ${answer}</li>`)}</ul></section>`}
    <details><summary>자세한 기록</summary>
      <p>${GRADES[task.grade]}: ${task.gradeReason}</p>
      ${task.depends.length > 0 && html`<p>먼저 끝나야 하는 작업: ${task.depends.join(', ')}</p>`}
      <h3>맡긴 내용</h3><p class="long">${task.scope}</p>
      ${task.approvedPlan && html`<h3>승인한 계획</h3><p class="long">${task.approvedPlan}</p>`}
      ${task.steps.length > 0 && html`<h3>거친 단계</h3><ul>${task.steps.map(({ step, ok, at, reason }) => html`<li>${ok ? '✓' : '×'} ${step} · ${ago(at)}${!ok && reason ? html`<br /><span class="quiet long">${reason.slice(0, 600)}</span>` : ''}</li>`)}</ul>`}
      ${task.changedFiles.length > 0 && html`<h3>바뀐 파일</h3><pre>${task.changedFiles.join('\n')}</pre>`}
      <p class="quiet">${task.id}</p></details>
  </${Sheet}>`;
}
