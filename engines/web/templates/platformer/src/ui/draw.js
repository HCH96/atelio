import { TILE } from '../logic/level.js';
import { RULES } from '../logic/world.js';

const canvas = document.getElementById('game');
const pen = canvas.getContext('2d');
const HIGH = 12 * TILE; // 판의 높이
const LEAST = 10 * TILE; // 세로 화면에서도 좌우로 이만큼은 보인다.
let camera;
let sparks = [];
let squash = 0; // 뛰면 길어지고 내려앉으면 납작해진다.

export function react(events) {
  for (const { kind, x, y } of events) {
    if (kind === 'jump') squash = 0.35;
    if (kind === 'land') squash = -0.3;
    const color = { coin: '#ffd166', hurt: '#ff6b5e', win: '#8fe388' }[kind] ?? '#ffffff88';
    for (let index = 0; index < ({ jump: 5, land: 6 }[kind] ?? 18); index += 1) sparks.push({ x, y, vx: (Math.random() - 0.5) * 260, vy: -Math.random() * (kind === 'land' ? 60 : 260), left: 0.5, color });
  }
}

export function draw(world, seconds) {
  const { player, level } = world;
  const ratio = devicePixelRatio || 1;
  canvas.width = innerWidth * ratio;
  canvas.height = innerHeight * ratio;
  const view = Math.max(HIGH, (LEAST * canvas.height) / canvas.width);
  const sky = view - HIGH; // 세로 화면이면 하늘이 높아진다.
  const scale = canvas.height / view;
  const wide = canvas.width / scale;
  const target = Math.max(0, Math.min(level.width - wide, player.x + player.facing * 60 - wide / 2));
  camera = camera === undefined ? target : camera + (target - camera) * (1 - Math.exp(-seconds * 6));
  pen.setTransform(scale, 0, 0, scale, 0, 0);
  pen.fillStyle = '#bfe3f0';
  pen.fillRect(0, 0, wide, view);
  pen.fillStyle = '#a3d2e2';
  for (let index = 0; index < 9; index += 1) { pen.beginPath(); pen.arc(index * 260 - camera * 0.3, view + 40, 190, 0, 7); pen.fill(); }
  pen.translate(-camera, sky);
  level.rows.forEach((row, y) => [...row].forEach((mark, x) => {
    if (mark !== '#') return;
    pen.fillStyle = '#5b4636';
    pen.fillRect(x * TILE, y * TILE, TILE + 0.5, TILE + 0.5);
    if (level.rows[y - 1]?.[x] !== '#') { pen.fillStyle = '#6fae5a'; pen.fillRect(x * TILE, y * TILE, TILE + 0.5, 10); }
  }));
  pen.fillStyle = '#c8553d';
  for (const { x, y } of level.spikes) for (const side of [-10, 10]) { pen.beginPath(); pen.moveTo(x + side - 9, y + 20); pen.lineTo(x + side, y - 10); pen.lineTo(x + side + 9, y + 20); pen.fill(); }
  for (const { x, y } of world.coins) { pen.fillStyle = '#e0a100'; pen.beginPath(); pen.ellipse(x, y + Math.sin(world.time * 4 + x) * 3, 4 + 7 * Math.abs(Math.cos(world.time * 3)), 11, 0, 0, 7); pen.fill(); }
  const { flag } = level;
  pen.fillStyle = '#40342b';
  pen.fillRect(flag.x - 2, flag.y - 40, 4, 60);
  pen.fillStyle = '#e4572e';
  pen.beginPath(); pen.moveTo(flag.x + 2, flag.y - 40); pen.lineTo(flag.x + 34, flag.y - 28 + Math.sin(world.time * 5) * 3); pen.lineTo(flag.x + 2, flag.y - 16); pen.fill();
  squash += (0 - squash) * (1 - Math.exp(-seconds * 12));
  const high = RULES.half * 2 * (1 + squash);
  const broad = RULES.half * 2 * (1 - squash * 0.6);
  pen.fillStyle = '#e4572e';
  pen.beginPath(); pen.roundRect(player.x - broad / 2, player.y + RULES.half - high, broad, high, 6); pen.fill();
  pen.fillStyle = '#fff';
  pen.fillRect(player.x + player.facing * 5 - 3, player.y + RULES.half - high * 0.7, 6, 7);
  sparks = sparks.filter((spark) => (spark.left -= seconds) > 0);
  for (const spark of sparks) { spark.vy += 600 * seconds; spark.x += spark.vx * seconds; spark.y += spark.vy * seconds; pen.fillStyle = spark.color; pen.fillRect(spark.x - 2, spark.y - 2, 5, 5); }
  pen.setTransform(scale, 0, 0, scale, 0, 0);
  pen.fillStyle = '#22302b';
  pen.font = '700 20px "Malgun Gothic", sans-serif';
  pen.textAlign = 'left';
  pen.fillText(`동전 ${world.got}/${level.coins.length}`, 16, 30);
  pen.textAlign = 'center';
  if (world.won) { pen.font = '700 32px "Malgun Gothic", sans-serif'; pen.fillText('도착!', wide / 2, 150); pen.font = '18px "Malgun Gothic", sans-serif'; pen.fillText(`${world.time.toFixed(1)}초, 동전 ${world.got}개 · 스페이스를 누르면 다시`, wide / 2, 184); }
  else if (world.time < 5) { pen.font = '18px "Malgun Gothic", sans-serif'; pen.fillText('방향키로 걷고 스페이스로 뛰어 깃발까지', wide / 2, 90); }
}
