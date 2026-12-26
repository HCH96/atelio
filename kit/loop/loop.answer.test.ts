// 루프 도중에 생긴 질문을 다른 AI가 먼저 답하는지 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEvents } from './events.ts';
import { answerTask } from './loop.ts';
import { answered, codeFile, commit, exists, git, implemented, leftovers, loop, ok, project, read, reviewed, roles, taskText, testFile, testText, write } from './testing/helper.ts';

const ask = (content = '이름을 어디에 둘까?') => implemented({ questions: [{ content, recommendation: '상수로 둔다' }] });
const steps = (requests: Parameters<typeof roles>[0]): string[] => roles(requests).map((item) => item.split(' ')[1]);

test('기술 질문은 다른 세션이 답하고, 하던 코드를 그대로 둔 채 같은 단계를 이어서 한다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  let kept = '';
  const { summary, requests, notices } = await loop(root, (request, id) => {
    if (request.role === 'answer') return answered('technical', '파일 맨 위에 둔다');
    if (request.role !== 'implement') return undefined;
    if (exists(request.cwd, codeFile(id))) {
      kept = read(request.cwd, codeFile(id));
      return implemented();
    }
    write(request.cwd, codeFile(id), 'export const half = 1;\n');
    return ask();
  });
  assert.deepEqual(summary, { merged: ['F01-01'], blocked: [], waiting: [] });
  assert.deepEqual(steps(requests), ['implement', 'answer', 'implement', 'review']);
  assert.equal(kept, 'export const half = 1;\n');
  assert.equal(requests[1].access, 'read');
  assert.match(requests[1].prompt, /이름을 어디에 둘까\?[\s\S]*상수로 둔다/);
  for (const { prompt } of requests.slice(2)) assert.match(prompt, /질문: 이름을 어디에 둘까\?\n {2}- AI의 답: 파일 맨 위에 둔다/);
  assert.match(requests[2].prompt, /질문하기 전까지 쓴 코드가 그대로 있다/);
  assert.match(requests[2].logFile, /F01-01-1-implement/); // 질문은 시도로 세지 않는다.
  assert.ok(!notices.some(({ kind }) => kind === 'needs-human'));
  assert.match(notices.at(-1)!.body!, /AI가 대신 답함 1개/);
  const { events } = readEvents(root);
  assert.ok(events.some((event) => event.type === 'answer' && event.question === '이름을 어디에 둘까?' && event.answer === '파일 맨 위에 둔다' && event.reason === '명세 R1'));
  const sessions = events.flatMap((event) => (event.type === 'ai' ? [event.session] : []));
  assert.equal(new Set(sessions).size, 4);
});

for (const [kind, answer, reason] of [
  ['play', '느리게', '플레이 느낌이 달라짐'], ['irreversible', '저장 형식을 바꾼다', '되돌리기 어려움'], ['spec', '조건을 뺀다', '명세나 범위를 바꿔야 함'], ['unsure', '아마도', '확신이 없음'], ['technical', ' ', '확신이 없음'],
]) {
  test(`답하는 AI가 ${kind}${answer.trim() ? '' : '인데 답을 비우고'} 돌려주면 사람에게 넘긴다`, async (t) => {
    const root = project(t, { 'F01-01': {}, 'F01-02': {} });
    const { summary, notices } = await loop(root, (request, id) => {
      if (request.role === 'answer') return answered(kind, answer);
      if (request.role !== 'implement' || id !== 'F01-01') return undefined;
      write(request.cwd, codeFile(id), '쓰다 만 코드\n');
      return ask();
    });
    assert.deepEqual(summary, { merged: ['F01-02'], blocked: ['F01-01'], waiting: [] });
    assert.match(read(root, '.workflow/questions/F01-01.patch'), /쓰다 만 코드/);
    assert.match(read(root, '.workflow/tasks/F01-01.json'), new RegExp(`"handed": "${reason}`));
    assert.ok(notices.some((notice) => notice.kind === 'needs-human' && /어디에 둘까/.test(notice.body!)));
    assert.ok(!readEvents(root).events.some((event) => event.type === 'answer'));
    assert.deepEqual(leftovers(root), []);
  });
}

test('AI끼리 묻고 답하기는 3번까지만 하고, 사람이 답하면 다시 센다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const again = (): ReturnType<typeof loop> => loop(root, (request) => (request.role === 'answer' ? answered('technical', '그대로 한다') : ask()));
  const first = await again();
  const expected = ['implement', 'answer', 'implement', 'answer', 'implement', 'answer', 'implement'];
  assert.deepEqual(steps(first.requests), expected);
  assert.deepEqual(first.summary.blocked, ['F01-01']);
  assert.match(read(root, '.workflow/tasks/F01-01.json'), /"handed": "AI가 이미 3번 답함/);
  answerTask(root, 'F01-01', '이제 묻지 않는다');
  assert.deepEqual(steps((await again()).requests), expected);
});

test('구현하다가 기존 테스트를 고쳐야 하면 코드를 보관하고 테스트 단계만 다시 한다', async (t) => {
  const root = project(t, { 'F01-01': { marks: ['테스트'] } });
  let asked = false;
  let codeDuringTests = true;
  let kept = '';
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'answer') return answered('technical', '명세대로 기대값을 고친다', { fixTests: true });
    if (request.role === 'writeTests' && asked) {
      codeDuringTests = exists(request.cwd, codeFile(id)) || exists(request.cwd, 'src/logic/new.js') || !exists(request.cwd, 'src/ui/main.js');
      write(request.cwd, testFile(id), `${testText(id)}// 고침\n`);
      return undefined;
    }
    if (request.role !== 'implement') return undefined;
    if (asked) {
      kept = `${read(request.cwd, codeFile(id))}${exists(request.cwd, 'src/ui/main.js')}`;
      write(request.cwd, codeFile(id), `export const name = '${id}';\n`);
      return implemented();
    }
    asked = true;
    write(request.cwd, codeFile(id), '하던 코드\n');
    write(request.cwd, 'src/logic/new.js', 'export {};\n');
    git(request.cwd, 'rm', '-q', 'src/ui/main.js');
    return ask('기존 테스트의 기대값이 바뀐다');
  });
  assert.deepEqual(steps(requests), ['writeTests', 'checkTests', 'implement', 'answer', 'writeTests', 'checkTests', 'implement', 'review']);
  assert.equal(codeDuringTests, false);
  assert.equal(kept, '하던 코드\nfalse', '지운 파일까지 되돌려 놓는다');
  assert.match(requests[4].prompt, /명세대로 기대값을 고친다/);
  assert.deepEqual(summary.merged, ['F01-01']);
});

test('보관한 코드는 테스트를 끝내 못 써도 패치에 남는다', async (t) => {
  const root = project(t, { 'F01-01': { marks: ['테스트'] } });
  let asked = false;
  const { summary } = await loop(root, (request, id) => {
    if (request.role === 'answer') return answered('technical', '고친다', { fixTests: true });
    if (request.role === 'checkTests' && asked) return reviewed('조건과 다름', [], false);
    if (request.role !== 'implement') return undefined;
    asked = true;
    write(request.cwd, codeFile(id), `하던 코드 ${id}\n`);
    return ask();
  });
  assert.deepEqual(summary.blocked, ['F01-01']);
  assert.match(read(root, '.workflow/failed/F01-01.patch'), /하던 코드 F01-01/);
});

test('테스트 단계가 없는 작업은 답이 난 뒤에 기존 테스트의 기대값만 고칠 수 있다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  write(root, 'tests/old.test.mjs', '// 250\n');
  commit(root, '예전 테스트');
  let calls = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'answer') return answered('technical', '250을 320으로 고친다', { fixTests: true });
    if (request.role !== 'implement') return undefined;
    calls += 1;
    write(request.cwd, codeFile(id), `export const name = '${id}';\n`);
    if (calls === 1) return ask('기존 테스트의 기대값이 바뀐다');
    write(request.cwd, 'tests/old.test.mjs', '// 320\n');
    if (calls === 2) write(request.cwd, 'tests/more.test.mjs', '// 새로 만든 것\n');
    return implemented();
  });
  assert.match(requests.filter(({ role }) => role === 'implement')[1].prompt, /예외: 질문의 답대로/);
  assert.equal(calls, 3, '새 테스트 파일을 만들면 되돌리고 다시 한다');
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.equal(read(root, 'tests/old.test.mjs'), '// 320\n');
  assert.equal(exists(root, 'tests/more.test.mjs'), false);
});

test("사람이 '추천대로'라고만 답해도 무엇이 추천이었는지 넘기고, 테스트를 고치는 길도 열린다", async (t) => {
  const root = project(t, { 'F01-01': {} });
  await loop(root, (request) => (request.role === 'answer' ? answered('play', '', { fixTests: true }) : request.role === 'implement' ? ask() : undefined));
  const [{ recommendation }] = JSON.parse(read(root, '.workflow/tasks/F01-01.json')).questions;
  answerTask(root, 'F01-01', '모두 추천대로 해');
  const { requests, summary } = await loop(root);
  assert.ok(requests[0].prompt.includes(`답: 추천대로 한다: ${recommendation}`));
  assert.match(requests[0].prompt, /예외: 질문의 답대로/);
  assert.deepEqual(summary.merged, ['F01-01']);
});

test('작업 문서가 바뀌면 예전 명세를 보고 한 AI의 답은 버린다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  let calls = 0;
  await loop(root, (request) => {
    if (request.role === 'answer') return answered('technical', '예전 답');
    return ++calls === 1 ? ask() : { result: 'auth', message: '로그인' };
  });
  write(root, 'docs/tasks/F01-01.md', taskText('F01-01').replace('파일을 만든다', '파일을 새로 만든다'));
  commit(root, '범위 변경');
  const { requests, summary } = await loop(root);
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.doesNotMatch(requests[0].prompt, /예전 답/);
});

test('코드를 보관하기로 적은 직후에 꺼져도, 코드를 치운 뒤에 테스트를 이어서 쓴다', async (t) => {
  const root = project(t, { 'F01-01': { marks: ['테스트'] } });
  await loop(root, (request, id) => {
    if (request.role === 'answer') return { result: 'auth', message: '로그인' };
    if (request.role !== 'implement') return undefined;
    write(request.cwd, codeFile(id), `export const name = '${id}';\n`);
    return ask('기존 테스트의 기대값이 바뀐다');
  });
  // 꺼진 순간의 상태: 보관했다고 적었지만 코드는 아직 워크트리에 있다.
  const file = '.workflow/tasks/F01-01.json';
  const record = JSON.parse(read(root, file));
  const commitId = git(root, 'rev-parse', 'atelio/F01-01').trim();
  write(root, file, JSON.stringify({ ...record, phase: 'write-tests', testAttempts: 0, parked: { commit: commitId, files: [codeFile('F01-01')] } }));
  let codeDuringTests = true;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'writeTests') codeDuringTests = exists(request.cwd, codeFile(id));
    return undefined;
  });
  assert.equal(codeDuringTests, false);
  assert.deepEqual(steps(requests), ['writeTests', 'checkTests', 'implement', 'review']);
  assert.deepEqual(summary.merged, ['F01-01']);
});

test('사람에게 넘기는 질문은 쉬운 말로 알리고, 원래 질문도 남긴다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const { notices } = await loop(root, (request) => {
    if (request.role === 'answer') return answered('play', '', { plain: '동전이 느리게 떨어져도 될까요?', plainChoice: '지금 빠르기를 그대로 둬요' });
    return request.role === 'implement' ? ask() : undefined;
  });
  assert.ok(notices.some(({ kind, body }) => kind === 'needs-human' && body === '동전이 느리게 떨어져도 될까요?'));
  const [question] = JSON.parse(read(root, '.workflow/tasks/F01-01.json')).questions;
  assert.equal(question.content, '이름을 어디에 둘까?');
  assert.equal(question.plainChoice, '지금 빠르기를 그대로 둬요');
});

test('사람에게 넘기는 질문에는 고를 수 있는 답이 붙고, 질문마다 다른 답을 적을 수 있다', async (t) => {
  const root = project(t, { 'F01-01': {} });
  const options = [{ label: '빠르게', result: '쉬워져요' }, { label: '느리게', result: '어려워져요' }];
  await loop(root, (request) => {
    if (request.role === 'answer') return ok({ answers: [{ kind: 'play', answer: '', reason: '느낌', fixTests: false, options, recommended: 1 }, { kind: 'play', answer: '', reason: '느낌', fixTests: false, options: [options[0]], recommended: 5 }] });
    return request.role === 'implement' ? implemented({ questions: [{ content: '빠르기?', recommendation: '느리게' }, { content: '소리?', recommendation: '없음' }] }) : undefined;
  });
  const [first, second] = JSON.parse(read(root, '.workflow/tasks/F01-01.json')).questions;
  assert.deepEqual([first.options, first.recommended], [options, 1]);
  assert.equal(second.options, undefined); // 고를 것이 하나뿐이면 선택지가 아니다.
  assert.throws(() => answerTask(root, 'F01-01', ['하나만']), /열린 질문은 2개인데 답은 1개/);
  answerTask(root, 'F01-01', ['빠르게', '추천대로']);
  assert.deepEqual(JSON.parse(read(root, '.workflow/tasks/F01-01.json')).questions.map(({ answer }: { answer: string }) => answer), ['빠르게', '추천대로 한다: 없음']);
});
