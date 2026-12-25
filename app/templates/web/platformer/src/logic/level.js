// # 땅, o 동전, ^ 가시, F 깃발, S 시작
export const TILE = 40;
const MAP = [
  '................................................',
  '................................................',
  '................................................',
  '.......................o........................',
  '......................###...............o.......',
  '...........o.......................o...###......',
  '..........###....o............o...###...........',
  '................###..........###.............F..',
  '.S......o.................o..............o...##.',
  '.....######........^....####....^^....######.##.',
  '##########..############..#############..####.##',
  '##########..############..#############..####.##',
];

export function readLevel(map = MAP) {
  const level = { width: map[0].length * TILE, height: map.length * TILE, solid: (x, y) => map[Math.floor(y / TILE)]?.[Math.floor(x / TILE)] === '#', coins: [], spikes: [], start: { x: 0, y: 0 }, flag: { x: 0, y: 0 }, rows: map };
  map.forEach((row, y) => [...row].forEach((mark, x) => {
    const spot = { x: x * TILE + TILE / 2, y: y * TILE + TILE / 2 };
    if (mark === 'o') level.coins.push(spot);
    if (mark === '^') level.spikes.push(spot);
    if (mark === 'S') level.start = spot;
    if (mark === 'F') level.flag = spot;
  }));
  return level;
}
