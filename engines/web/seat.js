// 웹 게임이 보이는 자리. 틀(iframe) 안에서 켜고, 안에 끼워 넣은 bridge.js와 말을 주고받는다.
// 자리마다 seat.current에 같은 일을 하는 함수를 둔다. 플레이 화면은 어떤 엔진인지 모르고 이 함수만 부른다.
import { useEffect, useRef } from '/vendor/preact.js';
import { html } from '/core.js';

export function Seat({ seat, url, version, trip, scene, hear }) {
  const frame = useRef();
  const wait = useRef({});
  const listener = useRef(hear);
  listener.current = hear;
  const talk = (atelio, more = {}) => frame.current?.contentWindow?.postMessage({ atelio, ...more }, '*');
  const once = (name, ms) => new Promise((done) => { wait.current[name] = done; setTimeout(() => done(undefined), ms); });
  const place = () => { const { left, top, width, height } = frame.current.getBoundingClientRect(); return { x: left, y: top, width, height }; };
  seat.current = {
    /** 멈추고 화면 크기와 오류를 알려 준다. 멈추지 않으면 undefined */
    freeze: (tape = false, ms = 3000) => { const answer = once('frozen', ms); talk('freeze', { tape }); return answer; },
    thaw: () => { talk('thaw'); frame.current?.focus(); },
    focus: () => frame.current?.focus(),
    shoot: async () => { const box = place(); return { image: await window.atelio.capture(box), w: box.width, h: box.height }; },
    /** 방금 전 4초를 담아 두게 한다. */
    watch: (on) => { if (!on) window.atelio?.watch?.(null); else if (frame.current) window.atelio?.watch?.(place()); },
    film: async () => (await window.atelio.rewind?.().catch(() => [])) ?? [],
    look: async (x, y) => { const answer = once('looked', 800); talk('look', { x, y }); return (await answer)?.elements ?? []; },
    tune: (values) => talk('tune', { values }),
    replay: (tape) => talk('replay', tape),
    ready: () => Boolean(frame.current),
    shown: () => Boolean(frame.current?.offsetParent),
  };
  useEffect(() => {
    const listen = ({ source, data }) => {
      if (source !== frame.current?.contentWindow || !data?.atelio) return;
      if (data.atelio === 'loaded') frame.current.focus();
      listener.current(data);
      wait.current[data.atelio]?.(data);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  return html`<iframe ref=${frame} key=${`${url} ${version}`} name=${scene ? `atelio-scene ${JSON.stringify(scene)}` : trip ? `atelio ${trip.tape.seed} ${trip.tape.begin}` : ''} src=${url} title="게임" allow="autoplay; gamepad; fullscreen"></iframe>`;
}
