// 가짜 AI로 합치기를 시험한다: 메인 폴더의 상태, 커밋 훅, 뒷정리.
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { codeFile, exists, git, implemented, leftovers, loop, project, read, subjects, write } from './testing/helper.ts';

test('메인 폴더에서 고치는 중인 문서는 그대로 두고 합친다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { summary } = await loop(root, () => {
    write(root, 'docs/specs/메모.md', '쓰는 중');
    write(root, 'docs/tasks/F01-01.md', '고치는 중');
    return undefined;
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.equal(read(root, 'docs/specs/메모.md'), '쓰는 중');
  assert.equal(read(root, 'docs/tasks/F01-01.md'), '고치는 중');
  assert.ok(exists(root, codeFile('F01-01')));
});

test('고치는 중인 파일과 겹치면 합치지 않고 기다리며, 정리한 뒤에는 합치기만 한다', async (t) => {
  const root = project(t, { 'F01-01': {}, 'F01-02': {} });
  const edit = (request: { role: string; cwd: string }, id: string) => {
    if (id !== 'F01-01' || request.role === 'review') return undefined;
    write(root, 'index.html', '내가 고치는 중');
    write(request.cwd, 'index.html', 'AI가 고침');
    return implemented();
  };
  const first = await loop(root, edit);
  assert.deepEqual(first.summary.merged, ['F01-02']);
  assert.match(first.summary.waiting[0].reason, /고치는 중인 파일/);
  assert.equal(read(root, 'index.html'), '내가 고치는 중');
  git(root, 'checkout', '-q', '--', 'index.html');
  const second = await loop(root);
  assert.deepEqual(second.requests, []);
  assert.equal(read(root, 'index.html'), 'AI가 고침');
  assert.deepEqual(leftovers(root), []);
});

test('메인 폴더가 다른 브랜치에 있어도 그 폴더를 건드리지 않고 메인에 합친다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  git(root, 'switch', '-q', '-c', 'my-work');
  const { summary } = await loop(root);
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.ok(!exists(root, codeFile('F01-01')));
  assert.equal(git(root, 'branch', '--show-current'), 'my-work');
  assert.deepEqual(subjects(root), ['F01-01 작업 F01-01']);
});

test('프로젝트의 커밋 훅이 거절하면 합치지 않고 이유를 넘겨 다시 구현한다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  write(root, '.git/hooks/pre-commit', '#!/bin/sh\nif git diff --cached | grep -q SECRET; then echo "비밀 값 발견" >&2; exit 1; fi\n');
  let tries = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'review') return undefined;
    write(request.cwd, codeFile(id), ++tries === 1 ? "export const key = 'SECRET';\n" : 'export {};\n');
    return implemented();
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(requests[2].prompt, /커밋 실패: 비밀 값 발견/);
});

test('검사가 만든 파일은 커밋에 섞이지 않는다', async (t) => {
  const root = project(t, { 'F01-01': {} }, (config) => {
    config.commands.checks.unshift({ name: '빌드', run: 'node -e "require(\'fs\').writeFileSync(\'src/built.js\',\'\')"' });
  });
  await loop(root);
  assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'main').split('\n'), [codeFile('F01-01')]);
});

test('워크트리에 연결된 폴더가 있어도 지울 때 원본은 남는다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  write(root, 'node_modules/pkg/index.js', '원본');
  await loop(root, (request) => {
    if (request.role === 'implement') symlinkSync(join(root, 'node_modules'), join(request.cwd, 'node_modules'), 'junction');
    return undefined;
  });
  assert.equal(read(root, 'node_modules/pkg/index.js'), '원본');
  assert.deepEqual(leftovers(root), []);
});
