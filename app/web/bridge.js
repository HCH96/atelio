// 게임 안에 끼워 넣는 작은 스크립트. 게임을 그 자리에 멈추고, 찍은 자리에 무엇이 있는지 알려 준다.
// 화면을 찍는 일은 앱 창이 하므로, 게임의 그림은 건드리지 않는다.
(() => {
  if (window === window.parent) return;
  let frozen = false;
  let frozenAt = 0;
  let lost = 0; // 멈춰 있던 시간. 다시 움직일 때 게임이 그만큼 건너뛰지 않게 뺀다.
  const now = performance.now.bind(performance);
  const realDate = Date.now.bind(Date);
  const raf = window.requestAnimationFrame.bind(window);
  const waiting = [];
  const errors = [];
  const sounds = new Set();

  const gameNow = () => (frozen ? frozenAt : now()) - lost;
  performance.now = gameNow;
  Date.now = () => Math.round(realDate() - lost - (frozen ? now() - frozenAt : 0));
  window.requestAnimationFrame = (work) => {
    const run = () => { if (frozen) waiting.push(run); else work(gameNow()); };
    return raf(run);
  };
  for (const name of ['setTimeout', 'setInterval']) {
    const original = window[name].bind(window);
    window[name] = (work, time, ...rest) => {
      if (typeof work !== 'function') return original(work, time, ...rest);
      const run = () => { if (!frozen) work(...rest); else if (name === 'setTimeout') waiting.push(run); };
      return original(run, time);
    };
  }
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Original = window[name];
    if (!Original) continue;
    window[name] = class extends Original { constructor(...args) { super(...args); sounds.add(this); } };
  }
  const remember = (text) => { errors.push(String(text).slice(0, 300)); if (errors.length > 8) errors.shift(); };
  window.addEventListener('error', (event) => remember(event.message));
  window.addEventListener('unhandledrejection', (event) => remember(event.reason?.message ?? event.reason));
  const complain = console.error.bind(console);
  console.error = (...args) => { remember(args.map((item) => item?.stack ?? item).join(' ')); complain(...args); };

  const paused = new Set();
  function freeze() {
    if (frozen) return;
    frozenAt = now();
    frozen = true;
    for (const sound of sounds) if (sound.state === 'running') { sound.suspend(); paused.add(sound); }
    for (const item of document.getAnimations()) if (item.playState === 'running') { item.pause(); paused.add(item); }
    for (const item of document.querySelectorAll('video, audio')) if (!item.paused) { item.pause(); paused.add(item); }
  }
  function thaw() {
    if (!frozen) return;
    lost += now() - frozenAt;
    frozen = false;
    for (const item of paused) (item.resume ?? item.play).call(item);
    paused.clear();
    for (const run of waiting.splice(0)) raf(run);
  }

  const describe = (element) => {
    const text = element.innerText?.trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}${text ? ` "${text}"` : ''}`;
  };

  // 게임이 키를 먹지 않게 가장 먼저 듣는다.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'F2') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    parent.postMessage({ atelio: 'mark' }, '*');
  }, true);

  window.addEventListener('message', ({ source, data }) => {
    if (source !== parent || !data?.atelio) return;
    if (data.atelio === 'freeze') {
      freeze();
      // 멈춘 장면이 화면에 다 그려진 다음에 찍게 두 번 기다린다.
      raf(() => raf(() => parent.postMessage({ atelio: 'frozen', w: innerWidth, h: innerHeight, errors: [...errors], url: location.href }, '*')));
    }
    if (data.atelio === 'tune') window.__atelioKnobs = data.values;
    if (data.atelio === 'thaw') { thaw(); window.focus(); }
    if (data.atelio === 'look') parent.postMessage({ atelio: 'looked', elements: document.elementsFromPoint(data.x, data.y).filter((item) => item !== document.documentElement && item !== document.body).slice(0, 4).reverse().map(describe) }, '*');
  });
  window.addEventListener('load', () => parent.postMessage({ atelio: 'loaded', title: document.title }, '*'));
})();
