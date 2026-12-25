// 언리얼은 켜질 때마다 게임 설정을 마음대로 고쳐 쓴다. 겹쳐 켜도 사람이 둔 모습으로 돌아가는지 시험한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { keepConfig } from '../../engines/unreal/build.ts';

const root = mkdtempSync(join(tmpdir(), 'atelio-unreal-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const file = join(root, 'Config/DefaultEngine.ini');
const git = (...args: string[]): void => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd: root }).status, 0);
const read = (): string => readFileSync(file, 'utf8');
mkdirSync(join(root, 'Config'));
writeFileSync(file, '[A]\nx=1\n');
writeFileSync(join(root, '.gitignore'), '.workflow/\n');
git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'a');

test('겹쳐 켜도 엔진이 바꾼 설정이 남지 않고, 고친 때도 그대로다', () => {
  const { mtimeMs } = statSync(file);
  const game = keepConfig(root);
  writeFileSync(file, '[A]\nx=1\n[Engine]\ntoken=1\n');
  const check = keepConfig(root); // 게임을 켜는 사이에 검사가 시작된다.
  game();
  assert.equal(read(), '[A]\nx=1\n');
  writeFileSync(file, '[A]\nx=1\n[Engine]\ntoken=2\n');
  writeFileSync(join(root, 'Config/DefaultInput.ini'), 'engine made this');
  check();
  assert.equal(read(), '[A]\nx=1\n');
  assert.deepEqual(readdirSync(join(root, 'Config')), ['DefaultEngine.ini']);
  assert.ok(Math.abs(statSync(file).mtimeMs - mtimeMs) < 2);
  assert.deepEqual(readdirSync(join(root, '.workflow/unreal/config')), []);
});

test('그사이 합쳐진 작업이 바꾼 설정은 그대로 둔다', () => {
  const game = keepConfig(root);
  writeFileSync(file, '[A]\nx=2\n');
  git('commit', '-qam', 'b');
  game();
  assert.equal(read(), '[A]\nx=2\n');
});
