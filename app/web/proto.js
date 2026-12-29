// 회의에서 만든 HTML 프로토타입. 그 자리에서 해 보고, 말로 고치고, 마음에 들면 새 기능으로 넘긴다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { api, Button, Erase, go, html, Icon, inGame, link, LOBBY, Say, span, Told, useData, useSeat, Wait } from './core.js';
import { Engines, Split } from './home.js';
import { Stage } from './play.js';

/** 프로젝트 없이 만든 것을 진짜로 만들 때, 무엇으로 만들지 묻는다. */
function Start({ title, make, cancel }) {
  const { data, error } = useData('start');
  const [name, setName] = useState(title);
  const [picked, pick] = useState();
  const [split, setSplit] = useState(true);
  if (!data) return html`<p class="quiet">${error ?? '불러오는 중'}</p>`;
  const engine = data.engines.find(({ id }) => id === picked?.engine) ?? data.engines[0];
  const version = picked?.version ?? engine.versions[0]?.id;
  const cannot = Boolean(engine.missing) && engine.versions.length === 0;
  return html`<form class="real" onSubmit=${(event) => event.preventDefault()}><h3>새 프로젝트</h3><${Engines} engines=${data.engines} engine=${engine.id} version=${version} pick=${(id, next) => pick({ engine: id, version: next })} />
    <label><b>이름</b><input type="text" value=${name} onFocus=${(event) => event.target.select()} onInput=${(event) => setName(event.target.value)} onKeyDown=${(event) => event.stopPropagation()} /></label>
    <${Split} on=${split} change=${setSplit} />
    <div class="row-buttons"><${Button} kind="main" disabled=${cannot || !name.trim()} run=${() => make({ name: name.trim(), engine: engine.id, version, split })}>생성</${Button}><${Button} run=${cancel}>취소</${Button}></div></form>`;
}

/** 만드는 데 얼마나 지났는지. 멈춘 것처럼 보이지 않게 한다. */
function Since({ at }) { const [, tick] = useState(0); useEffect(() => { const beat = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(beat); }, []); return html`<span class="number">${span(Date.now() - at)}</span>`; }

/** 회의나 기획에서 만든 것. 넘기는 곳만 다르다: 회의는 새 기능으로, 기획은 그 명세에 */
export function Proto({ game, meet, plan, id }) {
  const back = () => (plan ? go(game, 'plan', plan) : go(game, 'meet', meet));
  const [problem, setProblem] = useState('');
  const { data: item, error } = useData(`proto/${id}`);
  const Seat = useSeat('web'); // 프로토타입은 어느 게임이든 HTML이다.
  const [url, setUrl] = useState();
  const [version, setVersion] = useState();
  const [again, setAgain] = useState(0);
  const [starting, setStarting] = useState(false);
  const path = `proto/${id}`;
  const shown = version ?? item?.version ?? 0;
  const end = useRef();
  useEffect(() => { setVersion(undefined); }, [item?.version]);
  useEffect(() => { if (shown > 0) api(`${path}/play`, { version: shown }).then((made) => { setProblem(''); setUrl(made.url); }, (failed) => setProblem(failed.message)); }, [id, shown]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [item?.said.length, item?.status]);
  if (!item) return html`<${Wait} error=${error} />`;
  const can = item.status === 'ready';
  const busy = item.status === 'thinking';
  const asked = item.said.findLast(({ who }) => who === 'me')?.at ?? item.startedAt;
  const hand = async (made = {}) => { const { game: owner, target } = await api(inGame(game, `meet/${meet}/proto/${id}/hand`), made); go(owner, 'plan', target); };
  const working = html`<p class="mark run"><${Icon} of="▶" /> ${item.progress ?? '생성 중'} <${Since} at=${asked} /></p>`;
  return html`<div class="columns proto"><section class="desk" style=${{ '--r': item.ratio.split(':').reduce((w, h) => w / h) }}>${url && Seat && item.version > 0 ? html`<${Stage} seats=${Seat} url=${url} version=${again} hint="예: 더 빨리 떨어졌으면 좋겠어" sendLabel="보내기" quiet send=${can ? (body) => api(`${path}/say`, body) : undefined} note=${html`<${Button} run=${() => setAgain(again + 1)}>재시작</${Button}><span class="quiet">${item.how}</span>`} />`
      : html`<div class="stage"><div class="frame off"><div class="start">${item.status === 'failed' ? html`<p>${item.error}</p><${Button} kind="main" run=${() => api(`${path}/retry`, {})}>재시도</${Button}>` : problem ? html`<p class="mark stuck long" role="alert"><${Icon} of="■" /> ${problem}</p>` : item.version > 0 ? html`<p class="quiet">불러오는 중</p>` : html`<h2>${item.title}</h2>${working}<p class="quiet">${item.kind === 'copy' ? '게임 사본에 추가 중. 원래 게임 변경 없음' : '보통 1~3분'}. ${plan ? '다른 화면 사용 가능' : '회의 계속 가능'}</p>`}</div></div></div>`}</section>
    <aside class="pane proto-side"><header><h2>${item.title}</h2>${item.version > 1 && html`<span class="seg" role="group" aria-label="판 선택">${Array.from({ length: item.version }, (_, at) => at + 1).slice(-6).map((one) => html`<button type="button" class=${one === shown ? 'on' : ''} aria-pressed=${one === shown} title=${`${one}판 플레이`} onClick=${() => setVersion(one)}>${one}판</button>`)}</span>`}</header>
      <div class="proto-said"><ol class="versions">${item.said.map((line, index) => (line.who === 'me' ? html`<li key=${index} class="asked"><${Told} text=${line.text} />${line.image && html`<img src=${`/proto-file/${id}/${line.image}`} alt="표시한 화면" />`}</li>` : html`<li key=${index}><span class="no">${line.version}판</span><p>${line.text}</p></li>`))}</ol>
        ${busy && item.version > 0 && working}${item.status === 'failed' && item.version > 0 && html`<div class="notice"><p class="mark stuck long"><${Icon} of="■" /> ${item.error}</p><${Button} small run=${() => api(`${path}/retry`, {})}>재시도</${Button}></div>`}
        ${item.decided.length > 0 && html`<details class="fold"><summary><b>결정 사항</b> <small>${item.decided.length}</small></summary><ul class="bullets">${item.decided.map(({ what, why }) => html`<li>${what}<small>${why}</small></li>`)}</ul></details>`}<div ref=${end}></div></div>
      <footer>${item.status === 'real' ? html`<a class="btn main" href=${link(item.talk.game, 'plan', item.talk.id)}>기획 보기</a>`
        : busy ? html`<${Button} small run=${async () => { await api(`${path}/drop`, {}); if (item.version === 0) back(); }}>${item.version > 0 ? '수정 중지' : '생성 중지'}</${Button}>`
          : starting ? html`<${Start} title=${item.title} make=${hand} cancel=${() => setStarting(false)} />` : item.version > 0 && html`${shown !== item.version ? html`<${Button} run=${() => api(`${path}/restore`, { version: shown })}>${shown}판으로 복원</${Button}>` : html`<${Say} kind="" rows=${2} placeholder="변경 요청 입력" label="수정 요청" send=${(text) => api(`${path}/say`, { text })} keep=${path} />`}
            <div class="row-buttons" data-enter>${plan ? html`<${Button} kind="main" disabled=${!can || (item.applied ?? 1) >= item.version} title=${(item.applied ?? 1) >= item.version ? '명세와 달라진 점 없음' : '바뀐 점으로 명세와 작업 수정. 승인은 그다음'} run=${async () => { await api(inGame(game, `plan/${plan}/proto/${id}/apply`), {}); back(); }}>명세 반영</${Button}>` : game === LOBBY ? html`<${Button} kind="main" disabled=${!can} title="새 프로젝트 폴더로 프로토타입을 옮기고 기획 시작" run=${() => setStarting(true)}>새 프로젝트로 시작</${Button}>` : html`<${Button} kind="main" disabled=${!can} title="HTML, 수정 내역, 회의 내용을 기획에 전달" run=${() => hand()}>새 기능 전달</${Button}>`}<${Erase} name="삭제" gone=${`${item.version}판까지의 ${item.kind === 'copy' ? '게임 사본' : 'HTML'}과 수정 내역 삭제`} run=${async () => { await api(`${path}/drop`, {}); back(); }} /></div>`}</footer></aside></div>`;
}

/** 회의 옆에 보이는 칸. 아직 없으면 만드는 단추, 있으면 어디까지 됐는지 */
export function ProtoCard({ game, talk }) {
  const now = talk.protos?.at(-1);
  const bases = talk.bases ?? [];
  const [picked, setFrom] = useState('');
  const from = bases.some(({ id }) => id === picked) ? picked : ''; // 고른 것이 그사이 지워졌으면 처음부터
  const make = async () => { const made = await api(inGame(game, `meet/${talk.id}/proto`), { from }); go(game, 'meet', talk.id, made.id); };
  const fresh = !now || now.status === 'real';
  return html`<section class="proto-card"><h2>프로토타입</h2>
    ${now && html`<a class="proto-link" href=${link(game, 'meet', talk.id, now.id)}><${Icon} of=${now.status === 'thinking' ? '▶' : 'play'} /><span><b>${now.title}</b><small>${{ thinking: now.version > 0 ? `${now.version}판 수정 중` : '생성 중', ready: `${now.version}판 준비됨`, failed: '생성 실패', real: '새 기능으로 전달됨' }[now.status]}</small></span><${Icon} of="›" /></a>`}
    ${fresh && bases.length > 0 && html`<label class="proto-base"><small>바탕</small><select value=${from} onChange=${(event) => setFrom(event.target.value)}><option value="">처음부터</option>${bases.map(({ id, title, version }) => html`<option value=${id}>${title} · ${version}판</option>`)}</select></label>`}
    ${fresh && html`<${Button} small disabled=${talk.status === 'thinking'} run=${make}><${Icon} of="proto" />${from ? '이어서 생성' : now ? '새로 생성' : '프로토타입 생성'}</${Button}>${from ? html`<p class="quiet">바탕을 복사해 회의에서 더한 것만 추가. 바탕은 그대로</p>` : !now && html`<p class="quiet">회의 내용으로 HTML 하나 생성</p>`}`}</section>`;
}
