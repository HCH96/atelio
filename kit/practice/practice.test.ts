// 연습 프로젝트를 실제로 만들고, 그 폴더에서 명령을 실행해 본다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parseConfig } from '../loop/config.ts';
import { createPractice } from './create.ts';

const RUN = join(import.meta.dirname, '../loop/run.ts');
// 테스트 안에서 node --test를 다시 부를 때 바깥 테스트의 일부로 취급되지 않게 한다.
const { NODE_TEST_CONTEXT: _, ...env } = process.env;

function practice(t: TestContext): string {
  const parent = mkdtempSync(join(tmpdir(), 'atelio-practice-'));
  t.after(() => rmSync(parent, { recursive: true, force: true, maxRetries: 5 }));
  return createPractice(join(parent, '연습 게임'));
}

function check(root: string, ...args: string[]): { code: number | null; out: string; error: string } {
  const result = spawnSync(process.execPath, [RUN, 'check', ...args], { cwd: root, encoding: 'utf8', env });
  return { code: result.status, out: result.stdout, error: result.stderr };
}

test('연습 프로젝트는 설정 확인과 자기 검사를 모두 통과한다', (t) => {
  const root = practice(t);
  assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout, '');
  const { code, out, error } = check(root);
  assert.equal(code, 0, error);
  assert.doesNotMatch(out, /codex/i);
  assert.match(out, /테스트는 다른 모델, 코드는 같은 모델, 다른 세션/);
  for (const file of ['AGENTS.md', 'CLAUDE.md', 'docs/README.md', 'docs/forms/spec.md', 'docs/forms/task.md', 'docs/tasks/.gitkeep']) assert.ok(existsSync(join(root, file)), file);
  for (const { name, run } of parseConfig(readFileSync(join(root, 'workflow.config.json'), 'utf8')).commands.checks) {
    const result = spawnSync(run, { cwd: root, shell: true, encoding: 'utf8', env });
    assert.equal(result.status, 0, `${name}\n${result.stdout}${result.stderr}`);
  }
});

test('Codex와 함께 쓰는 설정으로 바꿔도 통과한다', (t) => {
  const result = check(practice(t), '--config', 'workflow.codex.json');
  assert.equal(result.code, 0, result.error);
  assert.match(result.out, /구현: codex/);
});

test('잘못된 설정이면 이유를 모두 알리고 시작하지 않는다', (t) => {
  const root = practice(t);
  const file = join(root, 'workflow.config.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...config, slots: 'two', roles: { ...config.roles, review: undefined } }));
  const result = check(root);
  assert.equal(result.code, 1);
  assert.equal(result.out, '');
  assert.match(result.error, /시작할 수 없음/);
  assert.match(result.error, /- slots: /);
  assert.match(result.error, /- roles\.review: 없음/);
});

test('폴더와 깃 상태가 설정과 다르면 시작하지 않는다', (t) => {
  const root = practice(t);
  const file = join(root, 'workflow.config.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...config, mainBranch: 'master', docs: { ...config.docs, tasks: 'docs/todo' } }));
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  const { code, error } = check(root);
  assert.equal(code, 1);
  assert.match(error, /docs\.tasks: 폴더가 없음/);
  assert.match(error, /mainBranch: master 브랜치가 없/);
  assert.match(error, /\.workflow\//);
});

test('설정 파일이 없으면 찾은 위치를 알린다', (t) => {
  const { code, error } = check(practice(t), '--config', 'none.json');
  assert.equal(code, 1);
  assert.match(error, /설정 파일이 없음: .*none\.json/);
});

test('비어 있지 않은 폴더에는 연습 프로젝트를 만들지 않는다', (t) => {
  const root = practice(t);
  assert.throws(() => createPractice(root), /비어 있지 않은 폴더/);
});
