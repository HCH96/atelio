// 창이 따로 뜨는 게임이 보이는 자리. 게임 창을 앱의 이 자리에 꼭 맞춰 붙이고, 멈추면 찍은 그림으로 바꿔 놓는다.
// 하는 일의 이름은 web/seat.js와 같다. 플레이 화면은 둘을 구별하지 않는다.
import { useEffect, useRef, useState } from '/vendor/preact.js';
import { api, html, inGame, Icon } from '/core.js';

export function Seat({ seat, game, opening, url, version, hear }) {
  const place = useRef();
  const [still, setStill] = useState(); // 게임 창 대신 보일 그림
  const [busy, showBusy] = useState('');
  const [gone, setGone] = useState('');
  const now = useRef({}).current; // frozen: 멈춤, hidden: 창을 숨김, marks: F2를 누른 횟수, live: 이 자리가 살아 있는지
  now.hear = hear;
  now.url ??= url;
  if (now.given !== url) { now.given = url; now.url = url; }
  const setBusy = (text) => { now.busy = Boolean(text); showBusy(text); };
  const ask = (name, query = {}) => api(inGame(game, 'window'), { url: now.url, name, query });

  /** 앱에서 이 자리가 보이고, 위에 덮인 것이 없는지 */
  const clear = () => Boolean(place.current?.offsetParent) && !document.querySelector('dialog[open]');
  const sit = async () => {
    if (!place.current?.offsetParent) return;
    const { left, top, width, height } = place.current.getBoundingClientRect();
    const { shown, ...query } = await window.atelio.place({ x: left, y: top, width, height });
    if (!shown || width < 10) return;
    const key = JSON.stringify(query);
    if (now.sat === key) return;
    now.sat = key;
    await ask('seat', query);
  };
  const picture = async () => (await ask('shot')).image;
  /** 게임 창을 숨기고 그 자리에 마지막 장면을 둔다. */
  const hide = async (image) => {
    if (now.hidden) return;
    now.hidden = true;
    setStill(image ?? await picture().catch(() => undefined));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await ask('hide').catch(() => {});
  };
  const wake = async () => {
    now.frozen = false;
    if (!clear() || now.busy) { now.later = true; return; }
    now.later = false;
    await sit();
    await ask('thaw').catch((error) => setGone(error.message));
    now.hidden = false;
    setTimeout(() => { if (!now.hidden) setStill(undefined); }, 120);
  };
  seat.current = {
    freeze: async () => { now.frozen = true; if (!now.hidden) { now.shot = ask('freeze').then(picture); now.shot.catch(() => {}); } const state = await ask('freeze').catch(() => undefined); return state && { ...state, url: `맵 ${state.map}` }; },
    thaw: wake,
    focus: () => { if (now.frozen || now.hidden) return; ask('focus').catch(() => {}); },
    shoot: async () => { const image = now.hidden && still ? still : await (now.shot ?? picture()); now.shot = undefined; if (now.frozen) { await hide(image); window.atelio.front(); } const size = new Image(); size.src = image; await size.decode(); return { image, w: size.width, h: size.height }; },
    watch: (on) => { ask('film', { on: on ? 1 : 0 }).catch(() => {}); },
    film: async () => { const { frames } = await ask('frames').catch(() => ({ frames: [] })); return frames.map(({ at, image }) => ({ at, image: `data:image/jpeg;base64,${image}` })); },
    look: async (x, y) => { const { width, height } = await sizeOf(still); return (await ask('look', { x: x / width, y: y / height }).catch(() => undefined))?.elements ?? []; },
    tune: (values) => { now.values = values; if (now.tuning) return; now.tuning = true; (async () => { while (now.values) { const next = now.values; now.values = undefined; await ask('tune', { values: JSON.stringify(next) }); } })().catch(() => {}).finally(() => { now.tuning = false; }); },
    replay: () => {},
    ready: () => Boolean(place.current),
    shown: () => Boolean(place.current?.offsetParent) && !now.hidden,
  };

  // 켜지면 자리에 앉힌다. 처음부터 다시 할 때는 코드가 바뀌었으면 새로 빌드해 켠다.
  useEffect(() => {
    now.live = true;
    now.dead = false;
    now.sat = undefined;
    now.marks = undefined;
    let mine = true;
    (async () => {
      setGone('');
      if (now.version !== undefined && now.version !== version) {
        setBusy('다시 켜는 중');
        await hide().catch(() => {});
        try { const { url: next } = await api(inGame(game, 'play'), { again: true }); now.url = next; } catch (error) { if (mine) { setBusy(''); setGone(error.message); } return; }
        if (!mine) return;
      }
      now.version = version;
      setBusy('');
      await sit();
      await ask('film', { on: 1 }).catch(() => {});
      now.frozen = false;
      if (clear()) { await ask('thaw').catch(() => {}); now.hidden = false; setStill(undefined); } else now.later = true;
      now.hear({ atelio: 'loaded' });
    })().catch((error) => { if (mine) setGone(error.message); });
    return () => { mine = false; };
  }, [url, version]);

  useEffect(() => {
    const look = async () => {
      if (now.looking || !now.live || now.busy || now.dead) return;
      now.looking = true;
      try {
        // 서랍이 열리거나 다른 화면으로 가면 게임 창이 그 위를 덮지 않게 비켜 준다.
        if (!clear() && !now.hidden) { now.covered = !now.frozen; if (now.covered) await ask('freeze'); await hide(); } else if (clear() && now.hidden && (now.covered || now.later) && !now.frozen) { now.covered = false; await wake(); }
        if (!now.hidden) {
          await sit();
          const { marks } = await ask('state');
          if (now.marks !== undefined && marks > now.marks) now.hear({ atelio: 'mark' });
          now.marks = marks;
        }
        now.lost = 0;
      } catch (error) { now.lost = (now.lost ?? 0) + 1; if (now.lost === 8) { now.dead = true; setGone(error.message); } } finally { now.looking = false; }
    };
    const timer = setInterval(look, 50);
    const off = window.atelio.onWindow((name) => { if (name === 'hide') { ask('freeze').then(() => hide()).then(() => { now.covered = true; }).catch(() => {}); } else look(); });
    return () => { now.live = false; clearInterval(timer); off(); ask('freeze').then(() => ask('hide')).catch(() => {}); };
  }, []);

  const again = async () => { now.dead = false; setGone(''); setBusy('다시 켜는 중'); try { const { url: next } = await api(inGame(game, 'play'), {}); now.url = next; now.sat = undefined; now.lost = 0; now.hidden = true; setBusy(''); await wake(); now.hear({ atelio: 'loaded' }); } catch (error) { setBusy(''); setGone(error.message); } };
  return html`<div class="window-seat" ref=${place} onClick=${() => seat.current.focus()}>${still && html`<img src=${still} alt="" />`}${busy && html`<p class="mark run"><${Icon} of="▶" /> ${opening ?? busy}</p>`}${gone && html`<div class="lost"><p class="mark stuck long" role="alert"><${Icon} of="■" /> ${gone}</p><button type="button" class="btn main" onClick=${again}>다시 켜기</button></div>`}</div>`;
}
const sizeOf = async (image) => { if (!image) return { width: 1280, height: 720 }; const one = new Image(); one.src = image; await one.decode(); return one; };
