// 문서를 상자로 나눌 때 빠지는 줄이 없는지, 끝난 작업이 기획끼리 묶이는지 본다. 화면 코드라 브라우저의 것을 조금 흉내 낸다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

Object.assign(globalThis, { location: { search: '', hash: '' }, addEventListener: () => {}, getComputedStyle: () => ({ getPropertyValue: () => '' }), document: { addEventListener: () => {}, querySelector: () => null, documentElement: {} } });
const { parse, ruleCount } = await import('../web/paper.js' as string);
const { groupsOf } = await import('../web/work.js' as string);

const SPEC = `# 숨기

버튼을 누르면 숨는다.

## 규칙

### 끄고 켜기
- R1 누르는 동안 꺼진다. 떼면 켜진다.
- R2 3.5초까지 숨는다.
  - 다 되면 저절로 켜진다.

양식에 없는 문단.

## 하지 않을 것
- 소리는 바꾸지 않는다.
`;

test('문서를 나눠도 빠지는 줄이 없다', () => {
  const { lead, parts } = parse(SPEC);
  assert.equal(lead, '버튼을 누르면 숨는다.');
  assert.equal(ruleCount(SPEC), 2);
  const all = JSON.stringify(parts);
  for (const line of ['누르는 동안 꺼진다. 떼면 켜진다.', '3.5초까지 숨는다.', '다 되면 저절로 켜진다.', '양식에 없는 문단.', '소리는 바꾸지 않는다.']) assert.ok(all.includes(line), line);
});

test('끝난 작업은 기획끼리, 플레이하며 요청한 것은 한 묶음, 최근 묶음이 위', () => {
  const done = [['A', 10], ['B', 30], ['C', 20], ['D', 5], ['E', 1]].map(([id, doneAt]) => ({ id, doneAt }));
  const groups = groupsOf(done, [{ id: 'p', title: '숨기', tasks: ['A', 'C'] }], ['B', 'D']);
  assert.deepEqual(groups.map(({ name, tasks }: { name: string; tasks: { id: string }[] }) => [name, tasks.map(({ id }) => id).join('')]), [['플레이하며 요청한 수정', 'BD'], ['숨기', 'CA'], ['직접 추가한 작업', 'E']]);
});
