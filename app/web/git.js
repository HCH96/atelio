// 깃. 브랜치마다 커밋 기록을 보고, 무엇이 바뀌었는지 보고, 되돌린다. 해시보다 어떤 작업인지가 먼저다.
import { useEffect, useState } from './vendor/preact.js';
import { api, Button, go, Head, html, Icon, inGame, link, Mark, Say, useData, Wait, when } from './core.js';
import { Commit } from './task.js';

const KIND = { task: '작업', revert: '되돌림', doc: '문서', other: '커밋' };

/** 되돌리기. 뒤에 합쳐진 것이 같은 곳을 바꿨으면 AI가 그것만 빼게 맡긴다. */
function Undo({ game, commit }) {
  const [asking, setAsking] = useState(false);
  const [overlap, setOverlap] = useState();
  const [done, setDone] = useState('');
  if (done) return html`<p class="mark run"><${Icon} of="▶" /> ${done}</p>`;
  if (commit.undone) return html`<span class="mark wait"><${Icon} of="↩" /> 되돌렸음</span>`;
  if (overlap !== undefined) return html`<div class="notice"><p>뒤에 합쳐진 작업이 같은 곳을 또 바꿔서 그냥 되돌릴 수 없어요. 이 작업만 빼는 수정 작업을 만들 수 있어요.</p><div class="row-buttons"><${Button} small kind="main" run=${async () => { await api(inGame(game, `task/${commit.task}/handle`), { way: 'out', reason: overlap }); setDone('이 작업만 빼는 중이에요'); }}>AI가 이것만 빼기</${Button}><${Button} small run=${() => setOverlap(undefined)}>그대로 두기</${Button}></div></div>`;
  if (!commit.can) return html`<small>${commit.cannot}</small>`;
  return asking ? html`<${Say} kind="main" rows=${1} focus empty placeholder="되돌리는 까닭 (안 적어도 돼요)" label="되돌리기" cancel=${() => setAsking(false)} send=${async (reason) => { const { overlaps } = await api(inGame(game, `commit/${commit.hash}/revert`), { reason }); setAsking(false); if (overlaps) setOverlap(reason); }} />`
    : html`<button type="button" class="btn small" onClick=${() => setAsking(true)}><${Icon} of="↩" />되돌리기</button>`;
}

function One({ game, commit }) {
  return html`<section class="main-pane commit"><header><p><span class=${`kind ${commit.kind}`}>${KIND[commit.kind]}</span>${commit.task && html`<a href=${link(game, 'work', commit.task)}><span class="id">${commit.task}</span></a>`}<code>${commit.short}</code><small>${when(commit.at)}</small></p><h2>${commit.title}</h2>
      ${commit.featureName && html`<p class="quiet"><a href=${link(game, 'features', commit.feature)}>${commit.featureName}</a></p>`}${commit.title !== commit.subject && html`<p class="quiet">${commit.subject}</p>`}<${Undo} key=${commit.hash} game=${game} commit=${commit} /></header>
    <${Commit} key=${commit.hash} game=${game} hash=${commit.hash} /></section>`;
}

export function GitLog({ game, id }) {
  const { data, error } = useData(inGame(game, 'git'));
  const [branch, setBranch] = useState();
  const [more, setMore] = useState(60);
  const now = data?.branches.find(({ name }) => name === branch) ?? data?.branches[0];
  const { data: log } = useData(now ? inGame(game, `git/${encodeURIComponent(now.name)}`) : undefined);
  const commits = log?.commits ?? [];
  const chosen = commits.find(({ hash }) => hash === id) ?? commits[0];
  useEffect(() => { setMore(60); }, [branch]);
  if (!data) return html`<${Wait} error=${error} />`;
  const label = (one) => (one.main ? one.name : `${one.task} ${one.title}`);
  return html`<div class="screen"><${Head} title="깃" note=${html`<code>${now?.name}</code>`}><select class="narrow" aria-label="브랜치 고르기" value=${now?.name} onChange=${(event) => { setBranch(event.target.value); go(game, 'git'); }}>${data.branches.map((one) => html`<option value=${one.name}>${label(one)}</option>`)}</select></${Head}>
    <div class="columns git"><nav class="list" aria-label="브랜치"><h2>브랜치 <small>${data.branches.length}</small></h2><ul>${data.branches.map((one) => html`<li key=${one.name}><button type="button" class=${one.name === now.name ? 'on' : ''} onClick=${() => { setBranch(one.name); go(game, 'git'); }}><b>${one.title}</b><small><code>${one.name}</code></small>${one.main ? html`<span class="quiet">메인</span>` : one.status && html`<${Mark} status=${one.status} />`}</button></li>`)}</ul></nav>
      <section class="pane commits" aria-label="커밋">${!log ? html`<${Wait} />` : commits.length === 0 ? html`<div class="empty"><p>메인에서 갈라진 뒤 아직 커밋이 없어요. 고치는 중인 것은 작업의 로그에서 볼 수 있어요.</p></div>` : html`<ul>${commits.slice(0, more).map((commit) => html`<li key=${commit.hash}><a href=${link(game, 'git', commit.hash)} class=${`${commit.hash === chosen?.hash ? 'on' : ''} ${commit.undone ? 'undone' : ''}`}><b>${commit.title}</b><small><span class=${`kind ${commit.kind}`}>${KIND[commit.kind]}</span>${commit.task && html`<span class="id">${commit.task}</span>`}<code>${commit.short}</code>${when(commit.at)}${commit.undone && html`<span>되돌렸음</span>`}</small></a></li>`)}</ul>${commits.length > more && html`<p class="pad"><button type="button" class="btn small" onClick=${() => setMore(more + 100)}>${commits.length - more}개 더</button></p>`}`}</section>
      ${chosen ? html`<${One} key=${chosen.hash} game=${game} commit=${chosen} />` : html`<section class="main-pane"></section>`}</div></div>`;
}
