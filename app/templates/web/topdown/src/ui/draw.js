import { RULES } from '../logic/world.js';

const canvas = document.getElementById('game');
const pen = canvas.getContext('2d');
let sparks = [];
let shake = 0;

/** 일어난 일을 눈에 보이게 한다. */
export function react(events) {
  for (const { kind, x, y } of events) {
    if (kind !== 'light') shake = 0.3;
    for (let index = 0; index < (kind === 'light' ? 12 : 26); index += 1) {
      const angle = Math.random() * 7;
      const speed = 60 + Math.random() * 180;
      sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, left: 0.5, color: kind === 'light' ? '#ffd97a' : '#ff6b5e' });
    }
  }
}

function circle(x, y, radius, color) { pen.fillStyle = color; pen.beginPath(); pen.arc(x, y, radius, 0, 7); pen.fill(); }

export function draw(world, best, seconds) {
  const ratio = devicePixelRatio || 1;
  canvas.width = innerWidth * ratio;
  canvas.height = innerHeight * ratio;
  pen.fillStyle = '#12161c';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / RULES.width, canvas.height / RULES.height);
  shake = Math.max(0, shake - seconds);
  pen.setTransform(scale, 0, 0, scale, (canvas.width - RULES.width * scale) / 2 + (Math.random() - 0.5) * shake * 40, (canvas.height - RULES.height * scale) / 2 + (Math.random() - 0.5) * shake * 40);
  pen.fillStyle = '#1b222b';
  pen.fillRect(0, 0, RULES.width, RULES.height);
  pen.fillStyle = '#242d38';
  for (let x = 40; x < RULES.width; x += 80) for (let y = 40; y < RULES.height; y += 80) pen.fillRect(x - 1, y - 1, 3, 3);
  for (const { x, y, age } of world.lights) {
    const size = RULES.light * Math.min(1, age * 5) * (1 + Math.sin(world.time * 5 + x) * 0.08);
    circle(x, y, size * 2.2, '#ffd97a22');
    circle(x, y, size, '#ffd97a');
  }
  for (const { x, y } of world.shadows) {
    circle(x, y, RULES.shadow + 6, '#7a5cff22');
    circle(x, y, RULES.shadow, '#4b3a8c');
    const angle = Math.atan2(world.player.y - y, world.player.x - x);
    for (const side of [-0.5, 0.5]) circle(x + Math.cos(angle + side) * 9, y + Math.sin(angle + side) * 9, 3, '#e9e2ff');
  }
  const { player } = world;
  if (!world.over && (world.safe === 0 || Math.floor(world.time * 12) % 2)) {
    circle(player.x, player.y, RULES.player + 10, '#7fe0c322');
    circle(player.x, player.y, RULES.player, '#7fe0c3');
    circle(player.x + player.vx * 0.025, player.y + player.vy * 0.025, 5, '#12322a');
  }
  sparks = sparks.filter((spark) => (spark.left -= seconds) > 0);
  for (const spark of sparks) { spark.x += spark.vx * seconds; spark.y += spark.vy * seconds; pen.globalAlpha = spark.left * 2; circle(spark.x, spark.y, 3, spark.color); }
  pen.globalAlpha = 1;
  pen.fillStyle = '#f2f2ee';
  pen.font = '700 26px "Malgun Gothic", sans-serif';
  pen.textAlign = 'left';
  pen.fillText(`빛 ${world.score}`, 24, 42);
  pen.textAlign = 'right';
  for (let index = 0; index < RULES.lives; index += 1) circle(RULES.width - 30 - index * 28, 34, 9, index < world.lives ? '#7fe0c3' : '#35414e');
  pen.textAlign = 'center';
  pen.fillStyle = '#f2f2ee';
  if (world.over) {
    pen.font = '700 44px "Malgun Gothic", sans-serif';
    pen.fillText(`빛 ${world.score}개`, RULES.width / 2, RULES.height / 2 - 10);
    pen.font = '20px "Malgun Gothic", sans-serif';
    pen.fillText(`최고 ${best}개 · 스페이스를 누르면 다시`, RULES.width / 2, RULES.height / 2 + 32);
  } else if (world.time < 4) {
    pen.font = '20px "Malgun Gothic", sans-serif';
    pen.fillText('WASD나 방향키로 움직여 빛을 주우세요', RULES.width / 2, RULES.height - 28);
  }
}
