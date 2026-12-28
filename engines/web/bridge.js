// 게임 안에 끼워 넣는 작은 스크립트. 게임을 그 자리에 멈추고, 찍은 자리에 무엇이 있는지 알려 준다.
// 한 판을 다시 흘릴 수 있게 프레임의 시각과 누른 것도 적어 둔다. 화면을 찍는 일은 앱 창이 하므로 게임의 그림은 건드리지 않는다.
(() => {
  if (window === window.parent) return;
  const now = performance.now.bind(performance);
  const realDate = Date.now.bind(Date);
  const raf = window.requestAnimationFrame.bind(window);
  const real = Object.fromEntries(['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'].map((name) => [name, window[name].bind(window)]));
  const tell = (atelio, more = {}) => parent.postMessage({ atelio, ...more }, '*');
  const errors = [];

  // ---- 시계 ----
  let frozen = false;
  let frozenAt = 0;
  let lost = 0; // 멈춰 있던 시간. 다시 움직일 때 게임이 그만큼 건너뛰지 않게 뺀다.
  /** 적어 둔 판을 다시 흘리는 중이면 가짜 시각이 들어 있다. */
  let tape;
  const [, seedText, firstText] = /^atelio (\d+) ([\d.]+)$/.exec(window.name) ?? [];
  if (seedText) { tape = { at: Number(firstText) }; window.name = ''; }
  // ---- 달라진 장면 바로 보기. 자동 검사가 화면을 찍을 때 한 조작을 그대로 한다 ----
  let scene;
  if (window.name.startsWith('atelio-scene ')) {
    scene = JSON.parse(window.name.slice(13));
    window.name = '';
    // 억지로 만든 장면이라, 이 판에서 저장한 것이 진짜 저장을 덮지 않게 따로 둔다.
    for (const name of ['localStorage', 'sessionStorage']) {
      const kept = new Map();
      const methods = {
        getItem: (key) => kept.get(String(key)) ?? null, setItem: (key, value) => { kept.set(String(key), String(value)); }, removeItem: (key) => { kept.delete(String(key)); },
        clear: () => kept.clear(), key: (index) => [...kept.keys()][index] ?? null,
      };
      const fake = new Proxy(methods, {
        get: (_, key) => (key === 'length' ? kept.size : Object.hasOwn(methods, key) ? methods[key] : kept.get(String(key))),
        set: (_, key, value) => { kept.set(String(key), String(value)); return true; }, deleteProperty: (_, key) => { kept.delete(String(key)); return true; },
        has: (_, key) => kept.has(String(key)) || Object.hasOwn(methods, key), ownKeys: () => [...kept.keys()],
        getOwnPropertyDescriptor: (_, key) => (kept.has(String(key)) ? { value: kept.get(String(key)), enumerable: true, configurable: true, writable: true } : undefined),
      });
      Object.defineProperty(window, name, { value: fake, configurable: true });
    }
    while (scene[0]?.startsWith('store:')) { const [, key, value] = /^store:([\s\S]+?)=>([\s\S]*)$/.exec(scene.shift()) ?? []; if (key !== undefined) localStorage.setItem(key, value); }
  }
  const round = (value) => Math.round(value * 100) / 100;
  // 적는 시각과 게임이 보는 시각이 똑같아야 다시 흘렸을 때 똑같은 판이 된다.
  const gameNow = () => (tape ? tape.at : round((frozen ? frozenAt : now()) - lost));
  const born = realDate() - now();
  let begin; // 게임이 처음 시계를 본 시각. 첫 프레임의 길이가 여기서 정해진다.
  performance.now = () => { const at = gameNow(); begin ??= at; return at; };
  Date.now = () => Math.round(born + gameNow());

  // ---- 난수. 같은 씨앗이면 같은 판이 나온다 ----
  const seed = seedText ? Number(seedText) : Math.floor(Math.random() * 2 ** 31);
  let dice = seed;
  Math.random = () => {
    dice = (dice + 0x6d2b79f5) | 0;
    let value = Math.imul(dice ^ (dice >>> 15), 1 | dice);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };

  // ---- 적기: 숫자는 프레임의 시각, 배열은 [시각, 일어난 일, 값] ----
  const LONGEST = 5 * 60_000;
  let log = [];
  const write = (entry) => { if (!log) return; const at = typeof entry === 'number' ? entry : entry[0]; if (at > LONGEST) log = undefined; else log.push(entry); };
  // ---- 프레임 ----
  let id = 1_000_000;
  let queue = new Map();
  let batch = new Map();
  let pumping = false;
  const tick = (at) => {
    batch = queue;
    queue = new Map();
    write(at);
    for (const [key, work] of batch) { batch.delete(key); try { work(at); } catch (error) { reportError(error); } }
  };
  const pump = () => {
    if (pumping || frozen || tape || queue.size === 0) return;
    pumping = true;
    raf(() => { pumping = false; if (!frozen && !tape) tick(gameNow()); });
  };
  window.requestAnimationFrame = (work) => { queue.set(++id, work); pump(); return id; };
  window.cancelAnimationFrame = (key) => { queue.delete(key); batch.delete(key); };

  // ---- 타이머 ----
  const timers = new Map();
  const waiting = [];
  const fire = (key) => {
    const item = timers.get(key);
    if (!item) return;
    if (frozen) { if (item.every === undefined) waiting.push(key); return; }
    if (item.every === undefined) timers.delete(key); else item.due += item.every;
    item.work(...item.rest);
  };
  const arm = (key, item) => { item.real = item.every === undefined ? real.setTimeout(fire, Math.max(0, item.due - gameNow()), key) : real.setInterval(fire, item.every, key); };
  const timer = (name, repeats) => (work, time = 0, ...rest) => {
    if (typeof work !== 'function') return real[name](work, time, ...rest);
    const wait = Math.max(repeats ? 1 : 0, Number(time) || 0);
    const item = { work, rest, due: gameNow() + wait, ...(repeats ? { every: wait } : {}) };
    timers.set(++id, item);
    if (!tape) arm(id, item);
    return id;
  };
  const clear = (name) => (key) => { const item = timers.get(key); if (!item) return void real[name](key); timers.delete(key); if (item.real !== undefined) real[name](item.real); };
  window.setTimeout = timer('setTimeout', false);
  window.setInterval = timer('setInterval', true);
  window.clearTimeout = clear('clearTimeout');
  window.clearInterval = clear('clearInterval');

  // ---- 소리 ----
  const sounds = new Set();
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Original = window[name];
    if (!Original) continue;
    window[name] = class extends Original { constructor(...args) { super(...args); sounds.add(this); } };
  }
  // 빨리 흘리는 동안의 소리는 한꺼번에 쏟아지므로 내지 않는다. 계속 도는 배경 음악은 그대로 둔다.
  for (const kind of [window.AudioBufferSourceNode, window.OscillatorNode]) {
    if (!kind) continue;
    const start = kind.prototype.start;
    kind.prototype.start = function (...args) { return tape?.fast && !this.loop ? undefined : start.apply(this, args); };
    const stop = kind.prototype.stop;
    kind.prototype.stop = function (...args) { try { return stop.apply(this, args); } catch (error) { if (!tape) throw error; return undefined; } };
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { return tape?.fast && !this.loop ? Promise.resolve() : play.call(this); };

  const remember = (text) => { errors.push(String(text).slice(0, 300)); if (errors.length > 8) errors.shift(); };
  window.addEventListener('error', (event) => remember(event.message));
  window.addEventListener('unhandledrejection', (event) => remember(event.reason?.message ?? event.reason));
  const complain = console.error.bind(console);
  console.error = (...args) => { remember(args.map((item) => item?.stack ?? item).join(' ')); complain(...args); };

  // ---- 멈춤 ----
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
    release();
    for (const item of paused) (item.resume ?? item.play).call(item);
    paused.clear();
    for (const key of waiting.splice(0)) real.setTimeout(fire, 0, key);
    pump();
  }

  // ---- 누른 것 ----
  // 게임이 키를 먹지 않게 가장 먼저 듣는다.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'F2') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!tape) tell('mark');
  }, true);
  const FLAGS = ['shiftKey', 'ctrlKey', 'altKey', 'metaKey'];
  const MOUSE = ['clientX', 'clientY', 'button', 'buttons', 'movementX', 'movementY', 'detail', ...FLAGS];
  const POINTER = [...MOUSE, 'pointerId', 'pointerType', 'isPrimary', 'pressure'];
  const HEARD = {
    keydown: [KeyboardEvent, ['key', 'code', 'keyCode', 'which', 'location', 'repeat', ...FLAGS]], keyup: [KeyboardEvent, ['key', 'code', 'keyCode', 'which', 'location', ...FLAGS]],
    ...Object.fromEntries(['pointerdown', 'pointermove', 'pointerup'].map((kind) => [kind, [PointerEvent, POINTER]])),
    ...Object.fromEntries(['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu'].map((kind) => [kind, [MouseEvent, MOUSE]])),
    wheel: [WheelEvent, [...MOUSE, 'deltaX', 'deltaY', 'deltaMode']], blur: [FocusEvent, []], focus: [FocusEvent, []],
  };
  let ready = false; // 그 장면에 도착해 손을 기다리는 중
  const held = new Map(); // 눌려 있는 키와 단추
  const track = (kind, values) => {
    if (kind === 'keydown') held.set(values.code, ['keyup', values]);
    if (kind === 'keyup') held.delete(values.code);
    if (kind === 'pointerdown' || kind === 'mousedown') held.set(kind, [kind.replace('down', 'up'), values]);
    if (kind === 'pointerup' || kind === 'mouseup') held.delete(kind.replace('up', 'down'));
  };
  function send(kind, values) {
    const [Kind, names] = HEARD[kind];
    const event = new Kind(kind, { ...values, bubbles: true, cancelable: true, composed: true, view: window });
    const target = kind === 'blur' || kind === 'focus' ? window : names.includes('clientX') ? document.elementFromPoint(values.clientX, values.clientY) ?? document.body : document.activeElement ?? document.body;
    track(kind, values);
    target.dispatchEvent(event);
  }
  /** 멈춘 사이에 손을 뗀 키가 계속 눌려 있지 않게 모두 뗀다. */
  function release() {
    for (const [kind, values] of [...held.values()]) { const up = { ...values, repeat: false, buttons: 0 }; write([gameNow(), kind, up]); send(kind, up); }
    held.clear();
  }
  for (const [kind, [, names]] of Object.entries(HEARD)) window.addEventListener(kind, (event) => {
    if (!event.isTrusted || event.key === 'F2' || ((kind === 'blur' || kind === 'focus') && event.target !== window)) return;
    if (tape) {
      // 다시 흘리는 동안에는 진짜 손이 끼어들지 않게 하고, 누르면 그때부터 넘겨준다.
      event.stopImmediatePropagation();
      if (event.cancelable) event.preventDefault();
      if (!tape.fast && (kind === 'keydown' || kind === 'pointerdown')) tape.take = true;
      return;
    }
    // 그 장면에 와서 멈춰 있을 때는 아무 키나 누르면 이어서 한다.
    if (frozen && ready && (kind === 'keydown' || kind === 'pointerdown')) { thaw(); tell('taken'); }
    if (frozen) return;
    const values = Object.fromEntries(names.map((name) => [name, event[name]]).filter(([, value]) => value));
    track(kind, values);
    write([gameNow(), kind, values]);
  }, true);
  const capture = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = function (pointer) { try { capture.call(this, pointer); } catch (error) { if (!tape) throw error; } };

  // ---- 다시 흘리기 ----
  // 빨리 흘리는 동안에는 화면에 붙은 캔버스에 그리지 않는다. 화면 밖에 미리 그려 두는 그림은 그대로 그린다.
  let blind = true;
  const skip = (canvas) => tape?.blind && blind && canvas?.isConnected;
  for (const [Kind, names] of [[window.CanvasRenderingContext2D, ['fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'fillText', 'strokeText', 'drawImage', 'putImageData']], ...['WebGLRenderingContext', 'WebGL2RenderingContext'].map((name) => [window[name], ['clear', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']])]) for (const name of names) {
    const draw = Kind?.prototype[name];
    if (draw) Kind.prototype[name] = function (...args) { if (!skip(this.canvas)) return draw.apply(this, args); };
  }
  // 그린 그림을 게임이 다시 읽는다면 그리기를 건너뛸 수 없다.
  for (const [Kind, name] of [[window.CanvasRenderingContext2D, 'getImageData'], [window.WebGLRenderingContext, 'readPixels'], [window.WebGL2RenderingContext, 'readPixels']]) {
    const read = Kind?.prototype[name];
    if (read) Kind.prototype[name] = function (...args) { if (this.canvas.isConnected) blind = false; return read.apply(this, args); };
  }
  const rest = (ms) => new Promise((done) => real.setTimeout(done, ms));
  const frame = () => new Promise((done) => raf(done));
  /** 게임이 걸어 둔 타이머를 가짜 시각까지 차례대로 */
  function timersUntil(at) {
    for (let guard = 0; guard < 5000; guard += 1) {
      let next;
      for (const [key, item] of timers) if (item.due <= at && (!next || item.due < next[1].due)) next = [key, item];
      if (!next) break;
      tape.at = Math.max(tape.at, next[1].due);
      try { fire(next[0]); } catch (error) { reportError(error); }
    }
    tape.at = at;
  }
  /** 적어 둔 판을 end까지 흘린다. 마지막 lead만큼은 보통 빠르기로 보여 준다. */
  async function replay({ log: old, w, h, end, lead, after, moment }) {
    // after가 있으면 그 장면까지는 옛 값으로 가고, 거기서 새 값으로 바꾼다. 그사이 한 번도 읽지 않은 값은 바꿔도 소용이 없으니 처음부터 다시 켜 달라고 한다.
    const read = new Set();
    const values = after && window.__atelioKnobs;
    if (values) window.__atelioKnobs = new Proxy(values, { get: (all, key) => { read.add(String(key)); return all[key]; } });
    tape.after = after;
    let ticks = 0;
    const from = (moment ?? end) - lead;
    // 고른 순간의 앞뒤는 네 배 천천히 보여 준다. 짧게 지나가는 것도 볼 수 있다.
    const SLOW = 4;
    const slowFrom = (moment ?? Infinity) - 350;
    const real_ = (at) => at - from + Math.max(0, at - slowFrom) * (SLOW - 1);
    let told = moment === undefined;
    const scale = [innerWidth / w, innerHeight / h];
    tape.fast = true;
    let begun = now();
    let shown;
    for (const entry of old) {
      const at = typeof entry === 'number' ? entry : entry[0];
      if (at > end || tape.take) break;
      tape.blind = tape.fast && at < from - 1500; // 잔상처럼 쌓이는 그림이 있어 조금 앞에서부터 그린다.
      if (tape.fast && at >= from) {
        if (values) {
          if (tape.after.some((value, index) => value !== values[index] && !read.has(String(index)))) return void tell('stale');
          window.__atelioKnobs = tape.after;
        }
        tape.fast = false;
        shown = now();
        tell('showing');
      }
      if (!tape.fast) {
        while (now() - shown < real_(at) && !tape.take) await frame();
        if (!told && at >= moment) { told = true; tell('moment'); await frame(); }
      }
      else if (now() - begun > 40) { tell('going', { done: at / end }); await frame(); begun = now(); }
      timersUntil(at);
      if (typeof entry === 'number') {
        // 그림이나 소리를 읽느라 아직 첫 프레임을 걸지 않았으면 기다린다.
        for (let tries = 0; queue.size === 0 && tries < 200; tries += 1) await rest(5);
        if (ticks === 0) read.clear(); // 켤 때만 읽는 값은 센 것에 넣지 않는다.
        ticks += 1;
        tick(at);
      } else {
        const values = 'clientX' in entry[2] || 'clientY' in entry[2] ? { ...entry[2], clientX: (entry[2].clientX ?? 0) * scale[0], clientY: (entry[2].clientY ?? 0) * scale[1] } : entry[2];
        write(entry);
        send(entry[1], values);
      }
      await null; // 게임이 기다리던 약속이 있으면 먼저 풀린다.
    }
    const taken = tape.take;
    // 가짜 시계에서 진짜 시계로 이어 준다.
    lost = now() - tape.at;
    tape = undefined;
    release();
    for (const [key, item] of timers) arm(key, item);
    if (!taken) { freeze(); ready = true; }
    tell('arrived', { taken: Boolean(taken) });
    pump();
  }

  const CODES = { Space: [' ', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9], Backspace: ['Backspace', 8], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], ShiftLeft: ['Shift', 16], ControlLeft: ['Control', 17], AltLeft: ['Alt', 18] };
  function keyOf(name) {
    const code = { ' ': 'Space', Shift: 'ShiftLeft', Control: 'ControlLeft', Alt: 'AltLeft' }[name] ?? (/^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : name);
    const [key, number] = CODES[code] ?? (/^(?:Key|Digit)(.)$/.test(code) ? [code.at(-1).toLowerCase(), code.charCodeAt(code.length - 1)] : [name, 0]);
    return { key, code, keyCode: number, which: number };
  }
  /** 멈춰 있는 동안은 세지 않는다. */
  async function pass(ms) { for (let left = ms, last = now(); left > 0;) { await frame(); const at = now(); if (!frozen) left -= at - last; last = at; } }
  /** 키트는 글자로도 누른다(text=시작, button:has-text("시작")). 그 글자가 든 것 가운데 가장 안쪽을 고르고, 아직 없으면 잠깐 기다린다. */
  async function find(selector) {
    const [, tag = '*', quoted, plain] = /^(?:(.*):has-text\(["']([\s\S]*)["']\)|text=["']?([\s\S]*?)["']?)$/.exec(selector) ?? [];
    const want = (quoted ?? plain)?.trim().toLowerCase();
    for (let left = 60; ; left -= 1) {
      const found = want ? [...document.querySelectorAll(tag || '*')].filter((one) => one.closest('body') && !/^(?:SCRIPT|STYLE)$/.test(one.tagName) && one.getClientRects().length > 0 && one.textContent.toLowerCase().includes(want)).find((one, _, all) => !all.some((other) => other !== one && one.contains(other))) : document.querySelector(selector);
      if (found || left <= 0) return found;
      await rest(50);
    }
  }
  async function stage(steps) {
    let missed = false;
    for (const step of steps) {
      const [, name, value] = /^(\w+):([\s\S]+)$/.exec(step) ?? [];
      try {
        if (name === 'wait') await pass(Math.min(Number(value) || 0, 10_000));
        else if (name === 'run') await (0, eval)(value);
        else if (name === 'press') { send('keydown', keyOf(value)); await pass(40); send('keyup', keyOf(value)); }
        else if (name === 'hold') { const [key, time] = value.split('=>'); send('keydown', keyOf(key)); await pass(Math.min(Number(time) || 0, 10_000)); send('keyup', keyOf(key)); }
        else if (name === 'click') (await find(value)).click();
        else if (name === 'point') {
          const [x, y] = value.split(',').map(Number);
          // 루프가 찍은 크기의 좌표다. 자리의 비율이 게임과 같으므로 비율이 가장 가까운 것이 그 크기다(engines/ratio.ts).
          const [w, h] = [[1280, 720], [1280, 800], [1024, 768], [720, 1280]].toSorted((a, b) => Math.abs(a[0] / a[1] - innerWidth / innerHeight) - Math.abs(b[0] / b[1] - innerWidth / innerHeight))[0];
          const spot = { clientX: x * innerWidth / w, clientY: y * innerHeight / h, pointerId: 1, pointerType: 'mouse', isPrimary: true };
          for (const kind of ['pointermove', 'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) send(kind, { ...spot, ...(kind.endsWith('down') ? { buttons: 1 } : {}) });
        } else missed = true;
      } catch { missed = true; }
    }
    log = undefined; // 억지로 만든 판은 똑같이 다시 흘릴 수 없다.
    tell('staged', { missed });
  }

  const describe = (element) => {
    const text = element.innerText?.trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}${text ? ` "${text}"` : ''}`;
  };

  window.addEventListener('message', ({ source, data }) => {
    if (source !== parent || !data?.atelio) return;
    if (data.atelio === 'freeze' && !tape) {
      ready = false;
      freeze();
      const at = gameNow();
      // 멈춘 장면이 화면에 다 그려진 다음에 찍게 두 번 기다린다.
      raf(() => raf(() => tell('frozen', { w: innerWidth, h: innerHeight, errors: [...errors], url: location.href, ...(log && data.tape ? { tape: { seed, begin: begin ?? 0, w: innerWidth, h: innerHeight, end: at, log } } : {}) })));
    }
    if (data.atelio === 'replay' && tape) replay(data);
    if (data.atelio === 'tune') { if (tape?.fast) tape.after = data.values; else window.__atelioKnobs = data.values; }
    if (data.atelio === 'thaw') { ready = false; thaw(); window.focus(); }
    if (data.atelio === 'look') tell('looked', { elements: document.elementsFromPoint(data.x, data.y).filter((item) => item !== document.documentElement && item !== document.body).slice(0, 4).reverse().map(describe) });
  });
  window.addEventListener('load', () => { tell('loaded', { title: document.title }); if (scene) stage(scene); });
})();
