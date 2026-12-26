// 회의에서 만든 HTML 프로토타입. 그 자리에서 해 보고, 말로 고치고, 마음에 들면 새 기능으로 넘긴다.
import { useEffect, useRef, useState } from './vendor/preact.js';
import { api, Button, go, html, Icon, inGame, link, Say, span, Told, useData, useSeat, Wait } from './core.js';
import { Stage } from './play.js';

/** 만드는 데 얼마나 지났는지. 멈춘 것처럼 보이지 않게 한다. */
function Since({ at }) { const [, tick] = useState(0); useEffect(() => { const beat = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(beat); }, []); return html`<span class="number">${span(Date.now() - at)}</span>`; }

export function Proto({ game, meet, id }) {
  const { data: item, error } = useData(`proto/${id}`);
  const Seat = useSeat('web'); // 프로토타입은 어느 게임이든 HTML이다.
  const [url, setUrl] = useState();
  const [version, setVersion] = useState();
  const [again, setAgain] = useState(0);
  const path = `proto/${id}`;
  const shown = version ?? item?.version ?? 0;
  const end = useRef();
  useEffect(() => { setVersion(undefined); }, [item?.version]);
  useEffect(() => { if (shown > 0) api(`${path}/play`, { version: shown }).then((made) => setUrl(made.url)); }, [id, shown]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [item?.said.length, item?.status]);
  if (!item) return html`<${Wait} error=${error} />`;
  const can = item.status === 'ready';
  const busy = item.status === 'thinking';
  const asked = item.said.findLast(({ who }) => who === 'me')?.at ?? item.startedAt;
  const working = html`<p class="mark run"><${Icon} of="▶" /> ${item.progress ?? '만드는 중'} <${Since} at=${asked} /></p>`;
  return html`<div class="columns proto"><section class="desk">${url && Seat && item.version > 0 ? html`<${Stage} seats=${Seat} url=${url} version=${again} hint="예: 더 빨리 떨어졌으면 좋겠어" sendLabel="고치기" quiet send=${can ? (body) => api(`${path}/say`, body) : undefined} note=${html`<${Button} run=${() => setAgain(again + 1)}>처음부터 다시</${Button}><span class="quiet">${item.how}</span>`} />`
      : html`<div class="stage"><div class="frame off"><div class="start">${item.status === 'failed' ? html`<p>${item.error}</p><${Button} kind="main" run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}>` : item.version > 0 ? html`<p class="quiet">여는 중</p>` : html`<h2>${item.title}</h2>${working}<p class="quiet">보통 1~3분 걸려요. 회의로 돌아가 이야기해도 돼요.</p>`}</div></div></div>`}</section>
    <aside class="pane proto-side"><header><h2>${item.title}</h2>${item.version > 1 && html`<span class="seg" role="group" aria-label="판 고르기">${Array.from({ length: item.version }, (_, at) => at + 1).slice(-6).map((one) => html`<button type="button" class=${one === shown ? 'on' : ''} aria-pressed=${one === shown} title=${`${one}번째 판 해 보기`} onClick=${() => setVersion(one)}>${one}판</button>`)}</span>`}</header>
      <div class="proto-said"><ol class="versions">${item.said.map((line, index) => (line.who === 'me' ? html`<li key=${index} class="asked"><${Told} text=${line.text} />${line.image && html`<img src=${`/proto-file/${id}/${line.image}`} alt="표시한 화면" />`}</li>` : html`<li key=${index}><span class="no">${line.version}판</span><p>${line.text}</p></li>`))}</ol>
        ${busy && item.version > 0 && working}${item.status === 'failed' && item.version > 0 && html`<div class="notice"><p class="mark stuck long"><${Icon} of="■" /> ${item.error}</p><${Button} small run=${() => api(`${path}/retry`, {})}>다시 하기</${Button}></div>`}
        ${item.decided.length > 0 && html`<details class="fold"><summary><b>해 보며 정해진 것</b> <small>${item.decided.length}</small></summary><ul class="bullets">${item.decided.map(({ what, why }) => html`<li>${what}<small>${why}</small></li>`)}</ul></details>`}<div ref=${end}></div></div>
      <footer>${item.status === 'real' ? html`<a class="btn main" href=${link(game, 'plan', item.talk.id)}>넘긴 기획 보기</a>`
        : busy ? html`<${Button} small run=${async () => { await api(`${path}/drop`, {}); if (item.version === 0) go(game, 'meet', meet); }}>${item.version > 0 ? '고치기 멈춤' : '그만 만들기'}</${Button}>`
          : item.version > 0 && html`${shown !== item.version ? html`<${Button} run=${() => api(`${path}/restore`, { version: shown })}>${shown}판부터 다시 고치기</${Button}>` : html`<${Say} kind="" rows=${2} placeholder="바꾸고 싶은 점을 말하세요" label="고치기" send=${(text) => api(`${path}/say`, { text })} keep=${path} />`}
            <div class="row-buttons" data-enter><${Button} kind="main" disabled=${!can} title="HTML과 고친 내용, 회의에서 나눈 말이 기획으로 함께 가요" run=${async () => { const { target } = await api(inGame(game, `meet/${meet}/proto/${id}/hand`), {}); go(game, 'plan', target); }}>새 기능으로 넘기기</${Button}><${Button} kind="plain" run=${async () => { await api(`${path}/drop`, {}); go(game, 'meet', meet); }}>버리기</${Button}></div>`}</footer></aside></div>`;
}

/** 회의 옆에 보이는 칸. 아직 없으면 만드는 단추, 있으면 어디까지 됐는지 */
export function ProtoCard({ game, talk }) {
  const now = talk.protos?.at(-1);
  const make = async () => { const made = await api(inGame(game, `meet/${talk.id}/proto`), {}); go(game, 'meet', talk.id, made.id); };
  const fresh = !now || now.status === 'real';
  return html`<section class="proto-card"><h2>프로토타입</h2>
    ${now && html`<a class="proto-link" href=${link(game, 'meet', talk.id, now.id)}><${Icon} of=${now.status === 'thinking' ? '▶' : 'play'} /><span><b>${now.title}</b><small>${{ thinking: now.version > 0 ? `${now.version}판을 고치는 중` : '만드는 중', ready: `${now.version}판, 해 보고 고칠 수 있어요`, failed: '만들다가 멈췄어요', real: '새 기능으로 넘겼어요' }[now.status]}</small></span><${Icon} of="›" /></a>`}
    ${fresh && html`<${Button} small disabled=${talk.status === 'thinking'} run=${make}><${Icon} of="proto" />${now ? '새로 만들어 보기' : '얘기한 것으로 만들어 보기'}</${Button}>${!now && html`<p class="quiet">HTML 하나로 바로 해 볼 수 있어요. "만들어 봐"라고 말해도 돼요.</p>`}`}</section>`;
}
