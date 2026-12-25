// 규칙만 있다. 시간과 입력을 받아 상태를 바꾸고, 일어난 일을 events에 남긴다.
export const RULES = { width: 960, height: 600, speed: 260, light: 14, player: 16, shadow: 18, shadowSpeed: 92, shadowEvery: 5, lives: 3, safe: 1.2 };

export function createWorld(random = Math.random) {
  const world = { random, player: { x: RULES.width / 2, y: RULES.height / 2, vx: 0, vy: 0 }, lights: [], shadows: [], score: 0, lives: RULES.lives, safe: RULES.safe, time: 0, over: false, events: [] };
  for (let count = 0; count < 3; count += 1) addLight(world);
  return world;
}

const place = (world, margin) => ({ x: margin + world.random() * (RULES.width - margin * 2), y: margin + world.random() * (RULES.height - margin * 2) });
function addLight(world) { world.lights.push({ ...place(world, 40), age: 0 }); }
/** 플레이어와 먼 가장자리에서 나온다. */
function addShadow(world) {
  world.shadows.push({ x: world.player.x > RULES.width / 2 ? -20 : RULES.width + 20, y: world.random() * RULES.height, speed: RULES.shadowSpeed + Math.min(70, world.score * 3) });
}
const near = (a, b, distance) => Math.hypot(a.x - b.x, a.y - b.y) < distance;

/** input은 { x, y }이고 각각 -1에서 1 사이 */
export function step(world, input, seconds) {
  world.events = [];
  if (world.over) return world;
  const { player } = world;
  const long = Math.max(1, Math.hypot(input.x, input.y));
  // 바로 최고 속도가 되지 않고 짧게 붙는다. 놓으면 더 빨리 선다.
  const grip = 1 - Math.exp(-seconds * (input.x || input.y ? 14 : 20));
  player.vx += ((input.x / long) * RULES.speed - player.vx) * grip;
  player.vy += ((input.y / long) * RULES.speed - player.vy) * grip;
  player.x = Math.min(RULES.width - RULES.player, Math.max(RULES.player, player.x + player.vx * seconds));
  player.y = Math.min(RULES.height - RULES.player, Math.max(RULES.player, player.y + player.vy * seconds));
  const before = Math.floor(world.time / RULES.shadowEvery);
  world.time += seconds;
  world.safe = Math.max(0, world.safe - seconds);
  if (Math.floor(world.time / RULES.shadowEvery) > before) addShadow(world);
  for (const light of [...world.lights]) {
    light.age += seconds;
    if (!near(light, player, RULES.light + RULES.player)) continue;
    world.lights.splice(world.lights.indexOf(light), 1);
    world.score += 1;
    world.events.push({ kind: 'light', x: light.x, y: light.y });
    addLight(world);
  }
  for (const shadow of world.shadows) {
    const angle = Math.atan2(player.y - shadow.y, player.x - shadow.x);
    shadow.x += Math.cos(angle) * shadow.speed * seconds;
    shadow.y += Math.sin(angle) * shadow.speed * seconds;
  }
  if (world.safe === 0) {
    const hit = world.shadows.find((shadow) => near(shadow, player, RULES.shadow + RULES.player - 6));
    if (hit) {
      world.shadows.splice(world.shadows.indexOf(hit), 1);
      world.lives -= 1;
      world.safe = RULES.safe;
      world.over = world.lives === 0;
      world.events.push({ kind: world.over ? 'over' : 'hit', x: player.x, y: player.y });
    }
  }
  return world;
}
