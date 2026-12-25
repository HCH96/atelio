// 규칙만 있다. 시간과 입력을 받아 상태를 바꾸고, 일어난 일을 events에 남긴다.
import { readLevel, TILE } from './level.js';

export const RULES = { half: 14, speed: 250, gravity: 2100, jump: 720, cut: 0.45, coyote: 0.09, buffer: 0.1, fall: 900 };

export function createWorld(level = readLevel()) {
  return { level, player: { ...level.start, vx: 0, vy: 0, facing: 1, ground: false, air: 0, wish: 0 }, coins: [...level.coins], got: 0, deaths: 0, time: 0, won: false, events: [] };
}

function blocked({ level }, x, y) {
  const edge = RULES.half - 0.01;
  return [[-edge, -edge], [edge, -edge], [-edge, edge], [edge, edge]].some(([dx, dy]) => level.solid(x + dx, y + dy));
}
const near = (a, b, distance) => Math.abs(a.x - b.x) < distance && Math.abs(a.y - b.y) < distance;

function back(world) {
  world.deaths += 1;
  world.events.push({ kind: 'hurt', x: world.player.x, y: world.player.y });
  Object.assign(world.player, world.level.start, { vx: 0, vy: 0, wish: 0, air: 1 });
}

/** input은 { x: -1|0|1, jump: 누르고 있음, pressed: 방금 누름 } */
export function step(world, input, seconds) {
  world.events = [];
  if (world.won) return world;
  const { player } = world;
  world.time += seconds;
  player.vx += (input.x * RULES.speed - player.vx) * (1 - Math.exp(-seconds * (player.ground ? 18 : 10)));
  if (input.x) player.facing = input.x;
  // 조금 일찍 누르거나 발판에서 막 떨어진 뒤에 눌러도 뛰게 해 준다.
  player.wish = input.pressed ? RULES.buffer : Math.max(0, player.wish - seconds);
  player.air = player.ground ? 0 : player.air + seconds;
  if (player.wish > 0 && player.air <= RULES.coyote) {
    Object.assign(player, { vy: -RULES.jump, wish: 0, air: 1, ground: false });
    world.events.push({ kind: 'jump', x: player.x, y: player.y + RULES.half });
  }
  if (player.vy < 0 && !input.jump) player.vy += -player.vy * (1 - RULES.cut ** (seconds * 20));
  player.vy = Math.min(RULES.fall, player.vy + RULES.gravity * seconds);

  const x = player.x + player.vx * seconds;
  if (blocked(world, x, player.y)) player.vx = 0; else player.x = x;
  const y = player.y + player.vy * seconds;
  const fell = player.vy > 0;
  if (blocked(world, player.x, y)) {
    if (fell) {
      player.y = Math.floor((y + RULES.half) / TILE) * TILE - RULES.half;
      if (!player.ground) world.events.push({ kind: 'land', x: player.x, y: player.y + RULES.half });
    }
    player.ground = fell;
    player.vy = 0;
  } else { player.y = y; player.ground = false; }

  for (const coin of [...world.coins]) if (near(coin, player, 28)) { world.coins.splice(world.coins.indexOf(coin), 1); world.got += 1; world.events.push({ kind: 'coin', ...coin }); }
  if (player.y > world.level.height + 80 || world.level.spikes.some((spike) => near(spike, player, 24))) back(world);
  else if (near(world.level.flag, player, 34)) { world.won = true; world.events.push({ kind: 'win', ...world.level.flag }); }
  return world;
}
