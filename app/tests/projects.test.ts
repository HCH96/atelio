// 프로젝트 목록: 제거하면 목록에서만 빠지고, 되돌리거나 폴더를 다시 열면 돌아온다.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const base = mkdtempSync(join(tmpdir(), 'atelio-list-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
process.env.ATELIO_HOME = join(base, 'home');
process.env.ATELIO_GAMES = join(base, 'games');
const { findGame, forget, listGames, recent, touch } = await import('../server/projects.ts');

const make = (name: string): string => { const root = join(base, 'games', name); mkdirSync(join(root, '.workflow'), { recursive: true }); writeFileSync(join(root, 'workflow.config.json'), '{}'); return root; };
const shown = (): string[] => recent().map(({ id }) => id).sort();

test('목록에서 제거: 기본 위치에 있어도 다시 나타나지 않고, 파일은 그대로고, 되돌릴 수 있다', () => {
  const root = make('one'); make('two');
  assert.deepEqual(shown(), ['one', 'two']);
  forget('one');
  assert.deepEqual(shown(), ['two']);
  assert.deepEqual(listGames().map(({ id }) => id), ['two']);
  assert.throws(() => findGame('one'), /찾을 수 없음/);
  assert.ok(existsSync(join(root, 'workflow.config.json')));
  touch('two'); // 목록을 다시 적어도 제거한 것이 살아나지 않는다.
  make('three');
  assert.deepEqual(shown(), ['three', 'two']);
  forget('one', false);
  assert.deepEqual(shown(), ['one', 'three', 'two']);
  assert.doesNotMatch(readFileSync(join(base, 'home/projects.json'), 'utf8'), /hidden/);
});

test('목록에서 제거: 도는 중인 프로젝트는 제거하지 않는다', () => {
  const root = make('busy'); recent();
  writeFileSync(join(root, '.workflow/loop.lock'), String(process.pid));
  assert.throws(() => forget('busy'), /실행 중/);
  assert.ok(shown().includes('busy'));
});
