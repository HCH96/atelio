// 사람이 값까지 정한 작업은 구현 AI 없이 바꾸고, 검사에서 떨어지면 AI에게 넘기는지 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeFile, commit, implemented, loop, project, read, write } from './testing/helper.ts';

const FILE = codeFile('F01-01');
function ready(t: Parameters<typeof project>[0], from: string): string {
  const root = project(t, { 'F01-01': { grade: '가벼움', marks: ['코드'] } });
  write(root, FILE, 'export const jump = 18;\n');
  const doc = 'docs/tasks/F01-01.md';
  write(root, doc, `${read(root, doc).trimEnd()}\n\n## 정해진 값\n- \`${FILE}\`: \`${from}\` → \`jump = 26\`\n`);
  commit(root, '값을 정함');
  return root;
}

test('정해진 값은 AI를 부르지 않고 바꿔서 합친다', async (t) => {
  const root = ready(t, 'jump = 18');
  const { summary, requests } = await loop(root, () => assert.fail('AI를 불렀음'));
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.equal(requests.length, 0);
  assert.equal(read(root, FILE), 'export const jump = 26;\n');
});

test('그사이 코드가 달라졌으면 AI가 맡는다', async (t) => {
  const root = ready(t, 'jump = 17');
  const { summary, requests } = await loop(root, ({ cwd }) => { write(cwd, FILE, 'export const jump = 26;\n'); return implemented(); });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.equal(requests.length, 1);
});
