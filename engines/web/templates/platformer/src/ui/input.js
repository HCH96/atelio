const LEFT = ['ArrowLeft', 'KeyA'];
const RIGHT = ['ArrowRight', 'KeyD'];
const JUMP = ['Space', 'ArrowUp', 'KeyW'];
const held = new Set();
let pressed = false;
addEventListener('keydown', (event) => {
  if (![...LEFT, ...RIGHT, ...JUMP].includes(event.code)) return;
  event.preventDefault();
  if (JUMP.includes(event.code) && !event.repeat) pressed = true;
  held.add(event.code);
});
addEventListener('keyup', (event) => held.delete(event.code));
addEventListener('blur', () => held.clear());

const any = (codes) => codes.some((code) => held.has(code));
export function readInput() {
  const input = { x: Number(any(RIGHT)) - Number(any(LEFT)), jump: any(JUMP), pressed };
  pressed = false;
  return input;
}
