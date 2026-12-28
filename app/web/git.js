// 깃. 브랜치가 갈라지고 합쳐진 그래프 옆에 커밋이 있고, 무엇이 바뀌었는지 보고, 되돌린다. 해시보다 어떤 작업인지가 먼저다.
import { useState } from './vendor/preact.js';
import { api, Button, Head, html, Icon, inGame, link, Mark, Say, useData, Wait, when } from './core.js';
import { BranchLines } from './draw.js';
import { Commit } from './task.js';

const KIND = { task: '작업', revert: '되돌림', doc: '문서', other: '커밋' };

/** 되돌리기. 뒤에 합쳐진 것이 같은 곳을 바꿨으면 AI가 그것만 빼게 맡긴다. */
function Undo({ game, commit }) {
  const [asking, setAsking] = useState(false);
  const [overlap, setOverlap] = useState();
  const [done, setDone] = useState('');
  if (done) return html`<p class="mark run"><${Icon} of="▶" /> ${done}</p>`;
  if (commit.undone) return html`<span class="mark wait"><${Icon} of="↩" /> 되돌림</span>`;
  if (overlap !== undefined) return html`<div class="notice"><p>이후 병합된 작업과 충돌. 바로 되돌릴 수 없음. AI가 이 작업만 빼는 수정 작업 추가 가능</p><div class="row-buttons"><${Button} small kind="main" run=${async () => { await api(inGame(game, `task/${commit.task}/handle`), { way: 'out', reason: overlap }); setDone('AI로 되돌리는 중'); }}>AI로 되돌리기</${Button}><${Button} small run=${() => setOverlap(undefined)}>취소</${Button}></div></div>`;
  if (!commit.can) return html`<small>${commit.cannot}</small>`;
  return asking ? html`<div class="undo"><p class="quiet">이 커밋의 변경만 main에서 제거. 기록은 유지</p><${Say} kind="main" rows=${1} focus empty placeholder="이유 (선택)" label="되돌리기" cancel=${() => setAsking(false)} send=${async (reason) => { const { overlaps } = await api(inGame(game, `commit/${commit.hash}/revert`), { reason }); setAsking(false); if (overlaps) setOverlap(reason); }} /></div>`
    : html`<button type="button" class="btn small" title="이 커밋의 변경만 main에서 제거" onClick=${() => setAsking(true)}><${Icon} of="↩" />되돌리기</button>`;
}

const Files = ({ count }) => html`<span class="files-count"><${Icon} of="plan" />파일 ${count}개</span>`;

function One({ game, commit }) {
  return html`<section class="main-pane commit"><header><p><span class=${`kind ${commit.kind}`}>${KIND[commit.kind]}</span><code>${commit.short}</code><small>${when(commit.at)}</small></p><h2>${commit.task ? html`<a href=${link(game, 'work', commit.task)}><span class="id">${commit.task}</span> ${commit.title}</a>` : commit.title}</h2>
      ${commit.featureName && html`<p class="quiet"><a href=${link(game, 'features', commit.feature)}>${commit.featureName}</a></p>`}<${Undo} key=${commit.hash} game=${game} commit=${commit} /></header>
    <${Commit} key=${commit.hash} game=${game} hash=${commit.hash} /></section>`;
}

/** 아직 합치지 않은 브랜치에 쌓인 커밋 */
function Live({ game, branch }) {
  const { data } = useData(inGame(game, `git/${encodeURIComponent(branch.name)}`));
  return html`<section class="main-pane commit"><header><p><code class="branch"><${Icon} of="git" />${branch.name}</code>${branch.status && html`<${Mark} status=${branch.status} />`}</p><h2>${branch.task ? html`<a href=${link(game, 'work', branch.task)}><span class="id">${branch.task}</span> ${branch.title}</a>` : branch.title}</h2><p class="quiet">main에 병합 전 · 커밋 ${branch.ahead}개</p></header>
    <div class="changes">${!data ? html`<p class="quiet">불러오는 중</p>` : data.commits.length === 0 ? html`<p class="quiet">커밋 없음. 진행 내용은 작업 로그에 있음</p>` : data.commits.map((one) => html`<details class="file" key=${one.hash}><summary><b>${one.title}</b><${Files} count=${one.files} /><small>${when(one.at)}</small></summary><${Commit} game=${game} hash=${one.hash} /></details>`)}</div></section>`;
}

const ROW = 60;
const TONES = { running: 'run', ask: 'ask', plan: 'ask', stuck: 'stuck' };
/** 위가 새것. 왼쪽 선은 메인, 옆으로 나온 선은 작업마다 갈라졌다가 합쳐진 브랜치다. */
export function GitLog({ game, id }) {
  const { data, error } = useData(inGame(game, 'git'));
  const main = data?.branches[0];
  const { data: log } = useData(main ? inGame(game, `git/${encodeURIComponent(main.name)}`) : undefined);
  const [more, setMore] = useState(60);
  if (!data || !log) return html`<${Wait} error=${error} />`;
  const live = data.branches.slice(1);
  const commits = log.commits.slice(0, more);
  const rows = [...live.map((one) => ({ key: one.name, from: one.base, tone: TONES[one.status] ?? 'wait' })), ...commits.map((one) => ({ key: one.hash, main: true, from: one.from, tone: one.kind === 'task' ? 'task' : '', off: one.undone }))];
  const branch = live.find(({ name }) => name === id);
  const chosen = branch ? undefined : log.commits.find(({ hash }) => hash === id) ?? log.commits[0];
  const now = branch?.name ?? chosen?.hash;
  return html`<div class="screen"><${Head} title="깃" note=${html`<code>${main.name}</code> 커밋 ${log.commits.length}개${live.length > 0 ? ` · 병합 전 브랜치 ${live.length}개` : ''}`} />
    <div class="columns git"><section class="commits list" aria-label="커밋">${commits.some(({ from }) => from) && html`<p class="graph-key"><span><i class="task"></i>작업 커밋</span><span><i></i>기타 커밋</span>${commits.some(({ undone }) => undone) && html`<span><i class="off"></i>취소된 커밋</span>`}${live.length > 0 && html`<span><i class="open"></i>병합 전</span>`}<span>곡선: 작업 브랜치</span></p>`}<div class="graph-rows"><${BranchLines} rows=${rows} height=${ROW} chosen=${now} /><ul>
        ${live.map((one) => html`<li key=${one.name}><a href=${link(game, 'git', one.name)} class=${one.name === now ? 'on' : ''}><b>${one.title}</b><small><code>${one.name}</code></small>${one.status && html`<${Mark} status=${one.status} />`}</a></li>`)}
        ${commits.map((commit) => html`<li key=${commit.hash}><a href=${link(game, 'git', commit.hash)} title=${commit.title} class=${`${commit.hash === now ? 'on' : ''} ${commit.undone ? 'undone' : ''}`}><b>${commit.kind === 'revert' ? '되돌림: ' : ''}${commit.title}</b><small>${commit.task ? html`<span class="id">${commit.task}</span>` : html`<span>${KIND[commit.kind]}</span>`}<span>${when(commit.at)}</span>${commit.undone && html`<span>취소됨</span>`}</small><span class="quiet file-number">파일 ${commit.files}</span></a></li>`)}</ul></div>
        ${log.commits.length > more && html`<p class="pad"><button type="button" class="btn small" onClick=${() => setMore(more + 100)}>${log.commits.length - more}개 더</button></p>`}</section>
      ${branch ? html`<${Live} key=${branch.name} game=${game} branch=${branch} />` : chosen ? html`<${One} key=${chosen.hash} game=${game} commit=${chosen} />` : html`<section class="main-pane"></section>`}</div></div>`;
}
