// 가짜 AI로 테스트 먼저 쓰기를 시험한다: 구현 전 실행, 검사, 테스트 지키기.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEvents } from './events.ts';
import { codeFile, commit, exists, git, implemented, leftovers, loop, ok, project, read, reviewed, roles, subjects, testFile, testText, write } from './testing/helper.ts';

const TASK = { 'F01-01': { marks: ['테스트'] } };
const PASSING = "import { test } from 'node:test';\ntest('C1 늘 통과', () => {});\n";
const wrote = (extra: object = {}) => ok({ questions: [], ...extra });

test('조건을 확인하지 않아 통과하거나 검사에서 떨어진 테스트는 이유를 넘겨 다시 쓴다', async (t) => {
  const root = project(t, TASK);
  let writes = 0;
  let checks = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'checkTests') return ++checks === 1 ? reviewed('지금도 통과함', [{ reason: 3, detail: '아무것도 확인하지 않음' }], false) : reviewed('기대값이 조건과 다름', [{ reason: 2, detail: '내부 함수를 부름' }], false);
    if (request.role !== 'writeTests') return undefined;
    writes += 1;
    if (writes === 1) {
      write(request.cwd, testFile(id), PASSING);
      write(request.cwd, codeFile(id), '미리 쓴 구현');
    } else if (writes === 2) write(request.cwd, testFile(id), PASSING);
    else write(request.cwd, testFile(id), `${testText(id)}// ${writes}\n`);
    return wrote();
  });
  // 1번: 테스트가 아닌 파일, 2번: 조건을 보지 않아 통과, 3번: 기대값이 다름
  assert.deepEqual(summary.blocked, ['F01-01']);
  assert.deepEqual(roles(requests).map((item) => item.split(' ')[1]), ['writeTests', 'writeTests', 'checkTests', 'writeTests', 'checkTests']);
  assert.match(requests[1].prompt, /테스트가 아닌 파일을 바꿔서 되돌림: src\/logic\/F01-01\.js/);
  assert.match(requests[3].prompt, /잘못돼서 통과하는 테스트: 아무것도 확인하지 않음/);
  assert.match(JSON.stringify(readEvents(root).events.at(-2)), /테스트 작성을 3번 모두 실패.*기대값이 조건과 다름.*구현 방식을 묶는 테스트: 내부 함수를 부름/);
  assert.deepEqual(leftovers(root), []);
});

test('[테스트] 조건이 지금도 통과하면 [유지]처럼 다루고 기록만 남긴다', async (t) => {
  const root = project(t, { 'F01-01': { marks: ['테스트', '테스트'] }, 'F01-02': { marks: ['테스트'] } });
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'checkTests') return ok({ conditions: ['C1', 'C2'].map((item) => ({ id: item, pass: true, evidence: item })), problems: [], already: id === 'F01-01' ? ['C2'] : ['C1'] });
    if (id !== 'F01-02') return undefined;
    if (request.role === 'writeTests') write(request.cwd, testFile(id), PASSING);
    return request.role === 'review' ? undefined : request.role === 'writeTests' ? wrote() : implemented(); // 이미 되는 일이라 고칠 코드가 없다.
  });
  assert.deepEqual(summary, { merged: ['F01-01', 'F01-02'], blocked: [], waiting: [] });
  assert.equal(roles(requests).filter((item) => item === 'F01-02 implement').length, 1);
  assert.match(git(root, 'log', '--format=%b', 'main'), /C2는 구현하기 전에도 이미 통과해 \[유지\]처럼 다룸/);
  assert.ok(readEvents(root).events.some((event) => event.type === 'result' && event.step === 'check-tests' && event.ok && /C2/.test(event.reason ?? '')));
});

test('테스트 검사는 다른 세션이 빈 폴더에서 맡고, 테스트 코드와 구현 전에 돌린 결과를 본다', async (t) => {
  const root = project(t, TASK);
  const { requests, summary } = await loop(root);
  assert.deepEqual(summary.merged, ['F01-01']);
  const check = requests.find(({ role }) => role === 'checkTests')!;
  assert.equal(check.access, 'isolated');
  assert.equal(check.choice.model, 'sonnet');
  assert.match(check.prompt, /종료 코드 1/);
  assert.match(check.prompt, /\+test\('C1 이름'/);
  const sessions = readEvents(root).events.flatMap((event) => (event.type === 'ai' ? [event.session] : []));
  assert.equal(new Set(sessions).size, 4);
  assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'main').split('\n'), [codeFile('F01-01'), testFile('F01-01')]);

  const same = await loop(project(t, TASK), (request, id) => {
    if (request.role === 'checkTests') return { ...reviewed(), session: 'same' };
    write(request.cwd, testFile(id), testText(id));
    return { ...wrote(), session: 'same' };
  });
  assert.match(same.summary.stopped!, /같은 세션/);
});

test('구현이 테스트를 고치거나 지우면 되돌리고 실패로 센다', async (t) => {
  const root = project(t, TASK);
  let tries = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role !== 'implement') return undefined;
    tries += 1;
    write(request.cwd, codeFile(id), tries === 1 ? 'export const name = 1;\n' : `export const name = '${id}';\n`);
    if (tries === 1) write(request.cwd, testFile(id), PASSING);
    return implemented();
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(requests.filter(({ role }) => role === 'implement')[1].prompt, /고칠 수 없는 파일을 바꿔서 되돌림: tests\/F01-01\.test\.js/);
  assert.equal(read(root, testFile('F01-01')), testText('F01-01'));
});

test('유지 조건뿐이면 지금 통과하는 테스트를 받고, 실패하는 테스트는 돌려보낸다', async (t) => {
  const root = project(t, { 'F01-01': { marks: ['유지'] } });
  let writes = 0;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role !== 'writeTests') return undefined;
    write(request.cwd, testFile(id), ++writes === 1 ? testText(id) : PASSING);
    return wrote();
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.match(requests[1].prompt, /\[유지\] 조건뿐인데 지금 코드에서 실패함/);
});

test('테스트를 쓰다 생긴 큰 질문은 작업을 멈추고, 답은 다음 단계에 모두 전달된다', async (t) => {
  const root = project(t, TASK);
  const { summary } = await loop(root, () => wrote({ questions: [{ content: '몇 개?', recommendation: '1개' }] }));
  assert.deepEqual(summary.blocked, ['F01-01']);
  const { answerTask } = await import('./loop.ts');
  answerTask(root, 'F01-01', '2개');
  const { requests } = await loop(root);
  assert.equal(requests.length, 4);
  for (const { prompt } of requests) assert.match(prompt, /답: 2개/);
});

test('메인과 충돌해 다시 구현할 때 검사를 통과한 테스트는 다시 쓰지 않는다', async (t) => {
  const root = project(t, TASK);
  let changed = false;
  const { summary, requests } = await loop(root, (request, id) => {
    if (request.role === 'implement') {
      write(request.cwd, codeFile(id), `${changed ? read(request.cwd, codeFile(id)) : ''}export const name = '${id}';\n`);
      return implemented();
    }
    if (request.role === 'review' && !changed) {
      changed = true;
      write(root, codeFile(id), '// 사람\n');
      commit(root, '사람이 고침');
    }
    return undefined;
  });
  assert.deepEqual(summary.merged, ['F01-01']);
  assert.deepEqual(roles(requests).map((item) => item.split(' ')[1]), ['writeTests', 'checkTests', 'implement', 'review', 'implement', 'review']);
  assert.equal(read(root, codeFile('F01-01')), "// 사람\nexport const name = 'F01-01';\n");
  assert.equal(read(root, testFile('F01-01')), testText('F01-01'));
});

test('테스트 검사 도중에 꺼져도 쓴 테스트를 이어서 쓴다', async (t) => {
  const root = project(t, TASK);
  const code = await new Promise((done) => {
    spawn(process.execPath, [join(import.meta.dirname, 'testing/crash.ts'), root, 'checkTests'], { stdio: 'inherit' }).on('close', done);
  });
  assert.equal(code, 9);
  const { requests } = await loop(root);
  assert.deepEqual(roles(requests), ['F01-01 checkTests', 'F01-01 implement', 'F01-01 review']);
  assert.deepEqual(subjects(root), ['F01-01 작업 F01-01']);
  assert.ok(exists(root, testFile('F01-01')));
});

test('이 게임에서 정한 기준은 그 단계의 AI에게만 가고, 어기면 막힌다. 없으면 지시문에 자리도 남지 않는다', async (t) => {
  const criteria = { writeTests: ['난수는 고정한다'], checkTests: ['난수를 고정하지 않았다'], review: ['계산과 그리기를 섞었다'] };
  const root = project(t, TASK, (config) => { config.criteria = criteria; });
  let reviews = 0;
  const { summary, requests } = await loop(root, ({ role }) => (role === 'review' && ++reviews === 1 ? reviewed('근거', [{ reason: 6, detail: 'draw 안에서 계산함' }]) : undefined));
  assert.deepEqual(summary.merged, ['F01-01']);
  const prompts = Object.fromEntries(requests.map(({ role, prompt }) => [role, prompt]));
  assert.match(prompts.writeTests, /\n- 난수는 고정한다\n/);
  assert.match(prompts.checkTests, /\n9\. 이 게임에서 막기로 한 것이다\. .*\n {3}- 난수를 고정하지 않았다\n/);
  assert.match(prompts.review, /\n6\. 이 게임에서 막기로 한 것이다\. .*\n {3}- 계산과 그리기를 섞었다\n/);
  assert.doesNotMatch(prompts.implement, /섞었다/);
  assert.match(JSON.stringify(readEvents(root).events), /이 게임의 기준에 어긋남: draw 안에서 계산함/);
  const plain = await loop(project(t, TASK));
  for (const { prompt } of plain.requests) assert.doesNotMatch(prompt, /이 게임에서 막기로 한|\{\{/);
});
