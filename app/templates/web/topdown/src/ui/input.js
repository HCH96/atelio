const KEYS = { KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0], KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1] };
const held = new Set();
addEventListener('keydown', (event) => { if (KEYS[event.code]) { held.add(event.code); event.preventDefault(); } });
addEventListener('keyup', (event) => held.delete(event.code));
addEventListener('blur', () => held.clear());

export function readInput() {
  let x = 0;
  let y = 0;
  for (const code of held) { x += KEYS[code][0]; y += KEYS[code][1]; }
  return { x: Math.sign(x), y: Math.sign(y) };
}
