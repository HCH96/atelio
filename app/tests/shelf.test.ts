// 프로토타입이 놓이는 곳, 이어서 만들기, 프로젝트 없는 회의. AI는 부르지 못하게 막고 파일만 본다.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const base = mkdtempSync(join(tmpdir(), 'atelio-shelf-'));
process.env.ATELIO_HOME = join(base, 'home');
process.env.ATELIO_GAMES = join(base, 'games');
process.env.ATELIO_PROTOS = join(base, 'protos');
process.env.ATELIO_CLAUDE = join(base, '없는-claude');
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'shelf';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'shelf@localhost';
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const { createProject, setupOf } = await import('../server/projects.ts');
const { LOBBY, findPlace, protoFolder } = await import('../server/shelf.ts');
const { growable, makeReal, proto, protos } = await import('../server/proto.ts');
const { basesOf, handDecided, meet, protoMeet } = await import('../server/meet.ts');

const put = (file: string, text: string): void => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const until = async (what: () => boolean): Promise<void> => { for (let count = 0; !what(); count += 1) { assert.ok(count < 300, '끝나지 않음'); await new Promise((done) => { setTimeout(done, 100); }); } };
const plant = (folder: string, id: string, more: object = {}): void => {
  put(join(folder, id, 'proto.json'), JSON.stringify({ id, title: `${id} 이름`, startedAt: 1, status: 'ready', said: [], how: '방향키 이동', decided: [{ what: '점프 두 번', why: '재미' }], open: [], version: 2, usage: [], ...more }));
  put(join(folder, id, 'index.html'), '<p>고치는 중</p>');
  put(join(folder, id, 'v2.html'), `<p>${id} 2판</p>`);
};
const talk = (root: string, id: string, more: object = {}): void => put(join(root, `.workflow/meets/${id}.json`), JSON.stringify({ id, title: '새 회의', startedAt: 1, status: 'ready', said: [{ who: 'me', at: 1, text: '대시를 더하자' }], decided: [], removed: [], ...more }));

const game = createProject({ name: '시험 게임' });
await until(() => setupOf(game)?.done === true);

test('게임 회의에서 만든 프로토타입은 게임 폴더에, 프로젝트 없는 회의의 것은 prototypes에 놓인다', async () => {
  talk(game.root, 'm1');
  const mine = protoMeet(game, 'm1');
  assert.equal(protoFolder(mine.id), join(game.root, '.workflow/protos', mine.id));
  talk(findPlace('-').root, 'm2');
  const free = protoMeet(LOBBY, 'm2');
  assert.equal(protoFolder(free.id), join(base, 'protos', free.id));
  assert.deepEqual([proto(mine.id).game, proto(free.id).game, proto(free.id).whole], [game.id, undefined, true]);
  await until(() => [mine, free].every(({ id }) => proto(id).status === 'failed'));
  assert.throws(() => protoFolder('../home'), /프로토타입 없음/);
});

test('이어서 만들면 바탕의 HTML과 정해진 것을 가져오고, 바탕은 그대로 둔다', async () => {
  plant(join(game.root, '.workflow/protos'), 'pbase');
  plant(join(base, 'protos'), 'pfree');
  plant(join(base, 'protos'), 'pold', { game: game.id });
  plant(join(game.root, '.workflow/protos'), 'pcopy', { kind: 'copy' });
  plant(join(game.root, '.workflow/protos'), 'pgone', { status: 'dropped' });
  assert.deepEqual(basesOf(game).map(({ id }) => id).sort(), ['pbase', 'pold']);
  assert.deepEqual(growable().map(({ id }) => id), ['pfree']);
  talk(game.root, 'm3');
  assert.throws(() => protoMeet(game, 'm3', '', 'pfree'), /이어서 만들 수 없는/);
  const made = protoMeet(game, 'm3', '대시', 'pbase');
  await until(() => proto(made.id).status === 'failed');
  const now = proto(made.id);
  assert.deepEqual(now.base, { id: 'pbase', title: 'pbase 이름', version: 2 });
  assert.equal(now.decided[0].what, '점프 두 번');
  assert.match(now.said[0].text, /「pbase 이름」 2판에서 이어서 만들기\. 대시/);
  assert.equal(readFileSync(join(protoFolder(made.id), 'index.html'), 'utf8'), '<p>pbase 2판</p>');
  assert.equal(readFileSync(join(protoFolder('pbase'), 'index.html'), 'utf8'), '<p>고치는 중</p>');
  assert.deepEqual(meet(game, 'm3').protos, [made.id]);
});

test('프로젝트 없이 만든 것으로 시작하면 새 게임 폴더로 옮겨진다', async () => {
  const { game: id } = makeReal('pfree', '별 줍기');
  const root = join(base, 'games/별 줍기');
  assert.equal(protoFolder('pfree'), join(root, '.workflow/protos/pfree'));
  assert.equal(existsSync(join(base, 'protos/pfree')), false);
  assert.deepEqual([proto('pfree').game, proto('pfree').status], [id, 'real']);
  assert.equal(protos().filter((one) => one.id === 'pfree').length, 1);
  await until(() => setupOf({ id, name: '', root })?.done === true);
});

test('프로젝트 없는 회의의 결정은 기획으로 바로 넘기지 못한다', () => {
  talk(LOBBY.root, 'm4', { decided: [{ id: 'd1', text: '밤에만 싸운다', why: '', hint: 'feature', feature: '' }] });
  assert.throws(() => handDecided(LOBBY, 'm4', 'd1', 'feature'), /프로젝트 없는 회의/);
});
