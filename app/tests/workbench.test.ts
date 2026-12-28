// 작업대: 회의, 기획, 작업, 기능, 깃, 프로파일링이 읽고 쓰는 것. AI는 부르지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { WorkflowEvent } from '../../kit/loop/events.ts';
import { revertTask } from '../../kit/loop/revert.ts';
import { Store, type TaskRecord } from '../../kit/loop/store.ts';
import { sayOf } from '../server/claude.ts';
import { featureGroups, featurePage, saveDoc } from '../server/feature.ts';
import { configOf, type Game } from '../server/games.ts';
import { branches, commit, commits, undoDoc } from '../server/gitlog.ts';
import { dropDecided, editDecided, handDecided, handProto, meet, mergeDecided, protoMeet, type Decided } from '../server/meet.ts';
import { edited, regrade } from '../server/paper.ts';
import { marksText } from '../server/fix.ts';
import { applyProto, approvePlanItem, editPlan, planDetail, plans, protoPlan, trackPlan } from '../server/plan.ts';
import { changesOf, type Proto } from '../server/proto.ts';
import { profileOf } from '../server/profile.ts';
import { changeSettings, settingsOf } from '../server/projects.ts';
import { asksOf, chooseTask, logLines, logOf, taskLog, workView } from '../server/work.ts';

const TASK = (id: string, grade = '가벼움', conditions = '- C1 [코드] 값이 2다'): string => `---\nid: ${id}\ntitle: ${id} 하기\ngrade: ${grade}\ngrade_reason: 작다\ndepends: \nfiles: js/a.js\nspecs: docs/specs/전투/F01_베기.md\ncause: \n---\n\n## 범위\n- 값을 바꾼다\n\n## 완료 조건\n${conditions}\n`;
const SPEC = '# F01 베기\n\n칼을 휘두른다.\n\n## 규칙\n\n- R1 한 번에 1을 깎는다.\n';

function game(t: TestContext, more: Record<string, string> = {}): Game & { git: (...args: string[]) => string; put: (file: string, text: string) => void } {
  const root = mkdtempSync(join(tmpdir(), 'atelio-bench-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args: string[]): string => { const { status, stdout, stderr } = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(status, 0, stderr); return stdout.trim(); };
  const put = (file: string, text: string): void => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'bench'); git('config', 'user.email', 'bench@localhost'); git('config', 'core.autocrlf', 'false');
  const role = { provider: 'claude', model: 'sonnet' };
  put('workflow.config.json', JSON.stringify({ version: 1, mainBranch: 'main', docs: { design: 'docs/design', specs: 'docs/specs', tasks: 'docs/tasks' }, paths: { editable: ['js/**'], protected: [], tests: ['tests/**'], heavy: [] }, commands: { runTests: { name: '새 테스트', run: 'node --test {files}' }, checks: [{ name: '테스트', run: 'node --version' }] }, roles: { implement: role, writeTests: role, checkTests: role, review: role, answer: role }, slots: 2, maxAttempts: 3, notify: { type: 'none' } }));
  put('.gitignore', '.workflow/\n');
  put('js/a.js', 'export const A = 1;\n');
  put('docs/design/.gitkeep', '');
  put('docs/specs/전투/F01_베기.md', SPEC);
  put('docs/tasks/전투/F01-01_하기.md', TASK('F01-01'));
  for (const [file, text] of Object.entries(more)) put(file, text);
  git('add', '-A'); git('commit', '-qm', 'F01 기획: 베기');
  return { id: root.split(/[\\/]/).at(-1)!, root, name: '시험', git, put };
}
const blocked = (one: Game, values: Partial<TaskRecord>): void => { const store = new Store(one.root); store.save({ ...store.load('F01-01'), status: 'blocked', waiting: 'answer', ...values }); };

test('쓰는 중인 답에서 지금까지 쓴 말만 꺼낸다', () => {
  assert.equal(sayOf('{"say":"안녕\\n하세'), '안녕\n하세');
  assert.equal(sayOf('{"say":"끝\\'), '끝');
  assert.equal(sayOf('{"say":"글자 \\u00'), '글자 ');
  assert.equal(sayOf('{"say":"다 썼다","title":"x"'), '다 썼다');
  assert.equal(sayOf('{"tit'), '');
});

test('회의에서 정해진 것: 넘긴 것은 그대로 두고, 뺀 것은 되살리지 않고, 번호가 겹치면 새로 붙인다', () => {
  const one = (id: string, text: string, more: Partial<Decided> = {}): Decided => ({ id, text, why: '', hint: 'fix', feature: '', ...more });
  const now = [one('d1', '넘긴 것', { to: 'fix', target: 'n1' }), one('d2', '남은 것')];
  const next = mergeDecided(now, [one('d1', 'AI가 고친 글'), one('d2', '다듬은 것'), one('d2', '새것'), one('d9', '뺀  것'), one('d4', '넘긴것')], ['뺀 것']);
  assert.deepEqual(next.map(({ id, text }) => [id, text]), [['d1', '넘긴 것'], ['d2', '다듬은 것'], ['d3', '새것']]);
});

test('정해진 것을 고치고, 빼고, 기록만 하면 그 기능의 기획 문서에 남는다', (t) => {
  const one = game(t);
  const decided: Decided[] = [{ id: 'd1', text: '칼은 하나만 둔다', why: '고르는 재미보다 익히는 재미라서', hint: 'note', feature: 'F01' }, { id: 'd2', text: '뺄 것', why: '', hint: 'fix', feature: '' }, { id: 'd3', text: '소리는 나중에', why: '', hint: 'note', feature: '' }];
  one.put('.workflow/meets/m1.json', JSON.stringify({ id: 'm1', title: '칼 이야기', startedAt: 1, status: 'ready', said: [], decided, removed: [] }));
  editDecided(one, 'm1', 'd1', '칼은 끝까지 하나만 둔다');
  dropDecided(one, 'm1', 'd2');
  assert.deepEqual(handDecided(one, 'm1', 'd1', 'note'), { to: 'note', target: 'F01' });
  assert.throws(() => handDecided(one, 'm1', 'd1', 'fix'), /이미 전달한/);
  assert.equal(handDecided(one, 'm1', 'd3', 'note').target, 'notes');
  assert.match(readFileSync(join(one.root, 'docs/design/전투/F01_베기.md'), 'utf8'), /## 회의에서 정한 것\n\n- \d{4}-\d\d-\d\d 칼은 끝까지 하나만 둔다 \(고르는 재미보다 익히는 재미라서\)\n$/);
  assert.deepEqual(meet(one, 'm1').removed, ['뺄 것']);
  assert.equal(one.git('status', '--porcelain'), '');
  assert.match(featurePage(one, 'notes').docs![0].text, /소리는 나중에/);
});

test('트랙을 바꾸면 그 트랙에서 쓸 수 있는 완료 조건으로 맞춘다', () => {
  const normal = TASK('F01-02', '보통', '- C1 [테스트] 2가 깎인다\n- C2 [화면] 숫자가 보인다') + '\n## 바뀌는 기존 테스트\n- a.test\n';
  const light = regrade(normal, '가벼움');
  assert.match(light, /^grade: 가벼움$/m);
  assert.match(light, /- C1 \[코드\] 2가/);
  assert.doesNotMatch(light, /바뀌는 기존 테스트/);
  assert.match(regrade(TASK('F01-02'), '무거움'), /- C1 \[코드\] 값이 2다\n- C2 \[유지\]/);
  assert.equal(regrade(normal, '무거움').match(/\[유지\]/g), null);
});

test('직접 고친 문서는 작업 번호가 밀려도 따라간다', () => {
  assert.deepEqual(edited({ 'docs/tasks/F01-03_가.md': 'id: F01-03', 'docs/specs/F01.md': '원래' }, { 'docs/tasks/F01-02_가.md': 'id: F01-02\n고침', 'docs/specs/F01.md': '고친 명세' }, 'docs/tasks'), { 'docs/tasks/F01-03_가.md': 'id: F01-03\n고침', 'docs/specs/F01.md': '고친 명세' });
});

test('기획: 초안을 보여 주고, 문서와 트랙을 고친 대로 한 번에 커밋한다', async (t) => {
  const one = game(t);
  const task = { id: 'F02-01', title: '방패 들기', depends: [], grade: '보통', gradeReason: '새 규칙', files: ['js/b.js'], scope: ['방패를 만든다'], conditions: [{ mark: '테스트', text: '막으면 0이 깎인다' }], plan: '', testChanges: [] };
  one.put('.workflow/talks/t1.json', JSON.stringify({ id: 't1', title: '방패', startedAt: 1, status: 'ready', feature: 'F02', said: [{ who: 'me', at: 1, text: '방패' }], usage: [], waits: [],
    draft: { features: [{ id: 'F02', name: '방패', category: '전투', design: '막는 재미', spec: '# F02 방패\n\n막는다.\n\n## 규칙\n\n- R1 막으면 0이 깎인다.' }], tasks: [task], decided: [], leftOut: [], playCheck: ['막아 보세요'], review: { verdict: '넣을 만하다', points: [] } } }));
  const before = planDetail(one, 't1');
  assert.equal(before.review?.verdict, '넣을 만하다');
  assert.deepEqual(before.docs.map(({ kind, old }) => [kind, old]), [['spec', ''], ['design', ''], ['task', '']]);
  const spec = before.docs[0];
  editPlan(one, 't1', spec.path, spec.text.replace('0이', '절반만'), spec.text);
  assert.throws(() => editPlan(one, 't1', spec.path, '딴 글', spec.text), /문서가 다른 곳에서 변경됨/);
  assert.throws(() => editPlan(one, 't1', before.docs[2].path, '틀린 문서', before.docs[2].text), /맨 위 정보/);
  trackPlan(one, 't1', 'F02-01', '가벼움');
  assert.equal(planDetail(one, 't1').tasks[0].grade, 'light');
  assert.equal(plans(one)[0].title, '방패');
  // 루프는 켜지 않고 커밋까지만 본다. 도는 루프가 있으면 새로 켜지 않는다.
  one.put('.workflow/loop.lock', String(process.pid));
  await approvePlanItem(one, 't1');
  assert.match(one.git('-c', 'core.quotepath=false', 'show', 'HEAD:docs/specs/전투/F02_방패.md'), /절반만 깎인다/);
  assert.match(one.git('show', 'HEAD:docs/tasks/전투/F02-01_방패_들기.md'), /grade: 가벼움[\s\S]*\[코드\]/);
  assert.equal(planDetail(one, 't1').docs[0].old, '');
});

test('질문, 계획 승인, 실패를 모두 선택지로 만들고 고른 답을 키트에 적는다', (t) => {
  const one = game(t);
  const question = { content: 'R1의 값?', recommendation: '2로 한다', plain: '얼마나 아플까요?', handed: '플레이 느낌이 달라짐', options: [{ label: '2', result: '두 대에 죽어요' }, { label: '3', result: '한 대에 죽어요' }], recommended: 1 };
  blocked(one, { questions: [question, { content: '이름?', recommendation: 'blade로 한다' }] });
  const asks = asksOf(one, 'F01-01');
  assert.deepEqual(asks.map((ask) => [ask.question, ask.options.length, ask.recommended]), [['얼마나 아플까요?', 2, 1], ['이름?', 1, 0]]);
  assert.throws(() => chooseTask(one, 'F01-01', [{ option: 'o0' }]), /질문이 바뀜/);
  assert.equal(chooseTask(one, 'F01-01', [{ question: asks[0].question, option: 'o0' }, { question: asks[1].question, option: 'o0' }]), 'answered');
  assert.deepEqual(new Store(one.root).load('F01-01').questions.map(({ answer }) => answer), ['2. 두 대에 죽어요', '추천대로 한다: blade로 한다']);

  blocked(one, { questions: [{ content: '구현을 3번 모두 실패. 마지막 이유: 값이 다름', recommendation: '기록을 본다' }] });
  assert.deepEqual(asksOf(one, 'F01-01')[0].options.map(({ id }) => id), ['retry', 'cancel']);
  assert.equal(chooseTask(one, 'F01-01', [{ option: 'cancel' }]), 'cancel');
  assert.equal(chooseTask(one, 'F01-01', [{ text: '값을 2로 해' }]), 'answered');
  assert.equal(new Store(one.root).load('F01-01').questions[0].answer, '값을 2로 해');

  blocked(one, { waiting: 'plan', questions: [] });
  chooseTask(one, 'F01-01', [{ text: '더 작게' }]);
  assert.deepEqual(new Store(one.root).load('F01-01').feedback, ['더 작게']);
  blocked(one, { waiting: 'plan', questions: [] });
  chooseTask(one, 'F01-01', [{ option: 'approve' }]);
  assert.equal(new Store(one.root).load('F01-01').approved, true);
});

test('작업 화면: 슬롯 수만큼 자리가 있고, 기다리는 까닭과 로그가 나온다', (t) => {
  const one = game(t);
  one.put('.workflow/logs/F01-01-1-implement.log', [JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '먼저 읽겠습니다' }, { type: 'tool_use', name: 'Read', input: { file_path: 'C:\\x\\game-worktrees\\F01-01\\js\\a.js' } }] } }), '종료 코드 0'].join('\n'));
  const view = workView(one);
  assert.deepEqual(view.slots, [null, null]);
  assert.deepEqual(view.queue.map(({ id, reason }) => [id, reason]), [['F01-01', '루프를 켜면 시작']]);
  const log = taskLog(one, 'F01-01', 'last');
  assert.deepEqual(log.files.map(({ name }) => name), ['구현 1번째']);
  assert.deepEqual(log.lines, [{ kind: 'said', text: '먼저 읽겠습니다' }, { kind: '', text: '읽음 js/a.js' }, { kind: '', text: '종료 코드 0' }]);
  assert.deepEqual(taskLog(one, '../F01-01', 'last').files, []);
  assert.equal(logLines('not ok 1 - 값')[0].kind, 'bad');
});

test('기능: 상태를 나누고, 문서를 고치면 커밋되고, 그사이 바뀌었거나 틀리면 막는다', (t) => {
  const one = game(t, { 'docs/specs/전투/F02_방패.md': '# F02 방패\n\n막는다.\n' });
  assert.deepEqual(featureGroups(one).groups.flatMap(({ features }) => features as { id: string; state: string }[]).map(({ id, state }) => [id, state]), [['F01', 'planned'], ['F02', 'planned']]);
  const path = 'docs/specs/전투/F01_베기.md';
  saveDoc(one, path, SPEC.replace('1을', '2를'), SPEC);
  assert.match(one.git('log', '-1', '--format=%s'), /^F01 문서 고침: 베기$/);
  assert.throws(() => saveDoc(one, path, 'x', SPEC), /문서가 다른 곳에서 변경됨/);
  assert.throws(() => saveDoc(one, 'js/a.js', 'x', 'export const A = 1;\n'), /수정할 수 없는 문서/);
  assert.throws(() => saveDoc(one, 'docs/specs/../../js/a.md', 'x', ''), /수정할 수 없는 문서/);
  assert.throws(() => saveDoc(one, 'docs/tasks/전투/F01-01_하기.md', '틀림', TASK('F01-01')), /맨 위 정보/);
  assert.equal(one.git('status', '--porcelain'), '');
});

test('깃: 커밋이 어떤 작업인지 보이고, 작업과 문서를 되돌린 것이 표시된다', (t) => {
  const one = game(t);
  one.put('js/a.js', 'export const A = 2;\n');
  one.git('commit', '-qam', 'F01-01 F01-01 하기\n\nAtelio-Task: F01-01');
  saveDoc(one, 'docs/specs/전투/F01_베기.md', SPEC.replace('1을', '2를'), SPEC);
  one.git('branch', 'atelio/F01-01');
  assert.deepEqual(branches(one).branches.map(({ name, title }) => [name, title]), [['main', '시험'], ['atelio/F01-01', 'F01-01 하기']]);
  const [doc, task, first] = commits(one, 'main').commits;
  assert.deepEqual([doc.kind, doc.can, task.kind, task.task, task.title, task.can, first.kind, first.can], ['doc', true, 'task', 'F01-01', 'F01-01 하기', true, 'other', undefined]);
  assert.deepEqual(commit(one, task.hash).files, [{ path: 'js/a.js', added: 1, cut: 1, lines: ['@@ -1 +1 @@', '-export const A = 1;', '+export const A = 2;'], more: 0 }]);
  assert.throws(() => commit(one, '--output=x'), /커밋 없음/);
  assert.throws(() => commits(one, '--all'), /없는 브랜치/);
  undoDoc(one, doc.hash, '아직 이르다');
  assert.equal(readFileSync(join(one.root, 'docs/specs/전투/F01_베기.md'), 'utf8'), SPEC);
  revertTask(one.root, configOf(one), 'F01-01', '');
  const after = commits(one, 'main').commits;
  assert.deepEqual(after.map(({ kind, undone }) => [kind, undone ?? false]), [['revert', false], ['revert', false], ['doc', true], ['task', true], ['other', false]]);
  assert.equal(one.git('status', '--porcelain'), '');
});

const at = (second: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const events = [
  { at: at(0), type: 'run', action: 'start', slots: 1 },
  { at: at(0), type: 'task', feature: 'F01', task: 'F01-01', title: '베기 고치기', grade: 'light', depends: [], files: [] },
  { at: at(0), type: 'state', feature: 'F01', task: 'F01-01', state: 'running', step: 'implement' },
  { at: at(60), type: 'ai', feature: 'F01', task: 'F01-01', step: 'implement', role: 'implement', attempt: 1, provider: 'claude', model: 'opus', durationMs: 60_000, result: 'ok', tokens: { input: 900, cached: 500, output: 100 } },
  { at: at(60), type: 'state', feature: 'F01', task: 'F01-01', state: 'running', step: 'checks' },
  { at: at(70), type: 'result', feature: 'F01', task: 'F01-01', step: 'checks', attempt: 1, ok: false, reason: '기대 2, 실제 1' },
  { at: at(70), type: 'state', feature: 'F01', task: 'F01-01', state: 'running', step: 'implement' },
  { at: at(100), type: 'state', feature: 'F01', task: 'F01-01', state: 'human', reason: '얼마로 할까요?' },
  { at: at(400), type: 'state', feature: 'F01', task: 'F01-01', state: 'running', step: 'checks' },
  { at: at(410), type: 'result', feature: 'F01', task: 'F01-01', step: 'checks', attempt: 2, ok: true },
  { at: at(410), type: 'state', feature: 'F01', task: 'F01-01', state: 'done' },
  { at: at(410), type: 'run', action: 'end', reason: '할 수 있는 작업을 모두 처리함' },
].map((event) => ({ v: 1, run: 'r', ...event })) as WorkflowEvent[];

const NAMES = (depends: Record<string, string[]> = {}, live: string[] = []) => ({ features: new Map([['F01', '베기']]), tasks: new Map(Object.entries(depends).map(([id, list]) => [id, { title: id, depends: list }])), live: new Set(live) });

test('프로파일링: 토큰, 단계별 시간, 다시 한 까닭, 걸러낸 문제를 센다', () => {
  const view = profileOf(events, NAMES({}, ['F01-01', 'F09-01']), [], 'all', Date.parse(at(500)));
  assert.ok(!view.empty);
  assert.deepEqual([view.total.time, view.total.tokens, view.total.merged, view.total.tasks], [110_000, 1000, 1, 1]);
  assert.deepEqual(view.slow.steps.map(({ id, time }) => [id, time]), [['implement', 90_000], ['checks', 20_000]]);
  assert.deepEqual(view.check.judges.map(({ id, runs, caught, missed }) => [id, runs, caught, missed]), [['check-tests', 0, 0, 0], ['checks', 2, 1, 0], ['review', 0, 0, 0]]);
  assert.deepEqual(view.check.items.map(({ caught, step, reason }) => [caught, step, reason]), [[true, '자동 검사', '기대 2, 실제 1']]);
  assert.equal(view.jobs['F01-01'].redo, 40_000);
  assert.equal(view.jobs['F01-01'].why, '자동 검사 실패');
  assert.equal(profileOf([], NAMES()).empty, true);
});

test('로그: 기록을 시간 순서의 한 줄들로 바꾼다', () => {
  assert.deepEqual(logOf(events).map(({ text, kind }) => `${kind}|${text}`), ['|루프 켜짐 (동시 작업 1개)', '|F01-01 구현 시작', '|F01-01 자동 검사 시작', 'bad|F01-01 자동 검사 실패: 기대 2, 실제 1', '|F01-01 구현 시작', 'mine|F01-01 확인 필요: 얼마로 할까요?', '|F01-01 자동 검사 시작', '|F01-01 자동 검사 통과', 'good|F01-01 게임에 합침', '|루프 꺼짐: 할 수 있는 작업을 모두 처리함']);
});

test('알림을 끄고 켜면 키트의 설정에 적고, 예전의 디스코드 설정은 윈도우 알림으로 읽는다', (t) => {
  const one = game(t);
  const file = join(one.root, 'workflow.config.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), notify: { type: 'discord', webhookEnv: 'HOOK' } }));
  one.git('commit', '-qam', '예전 설정');
  const { options } = settingsOf(one);
  assert.equal(options.notify, 'windows');
  changeSettings(one, '', options);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).notify, { type: 'windows' });
  changeSettings(one, '', { ...options, notify: 'none' });
  assert.deepEqual(configOf(one).notify, { type: 'none' });
});

test('프로토타입: 판마다 무슨 말을 듣고 무엇이 달라졌는지 적는다', () => {
  const said: Proto['said'] = [{ who: 'me', at: 1, text: '만들어 보기' }, { who: 'ai', at: 2, text: '만들었어요', version: 1 }, { who: 'me', at: 3, text: '빛을\n더 크게' }, { who: 'me', at: 4, text: '1번째 판으로 되돌림', version: 1 }, { who: 'ai', at: 5, text: '키웠어요', version: 2 }];
  assert.deepEqual(changesOf({ said } as Proto), [{ version: 1, asked: '만들어 보기', made: '만들었어요' }, { version: 2, asked: '빛을 더 크게 / 1번째 판으로 되돌림', made: '키웠어요' }]);
});

test('프로토타입: 없는 회의에서는 못 만들고, 다른 회의의 것은 넘기지 못한다', (t) => {
  const one = game(t);
  assert.throws(() => protoMeet(one, 'm1'), /회의 없음/);
  one.put('.workflow/meets/m1.json', JSON.stringify({ id: 'm1', title: '칼 이야기', startedAt: 1, status: 'ready', said: [], decided: [], removed: [], protos: ['p1'] }));
  assert.throws(() => handProto(one, 'm1', 'p2'), /다른 회의의 프로토타입/);
});

test('기획의 프로토타입: 초안이 나온 새 기능에서만 만들고, 다른 기획의 것은 반영하지 못한다', (t) => {
  const one = game(t);
  assert.throws(() => protoPlan(one, 't1'), /기획 없음/);
  assert.throws(() => protoPlan(one, 'n1'), /새 기능 기획에서만/);
  one.put('.workflow/talks/t1.json', JSON.stringify({ id: 't1', title: '칼', startedAt: 1, status: 'asking', said: [], feature: 'F02', usage: [], waits: [] }));
  assert.throws(() => protoPlan(one, 't1'), /초안이 나온 뒤/);
  assert.throws(() => applyProto(one, 't1', 'p없음'), /프로토타입 없음/);
});

test('화면에 그린 표시를 색, 이름, 자리로 풀어 AI에게 알린다', () => {
  assert.equal(marksText({ w: 1280, h: 720 }), '');
  const text = marksText({ w: 1280, h: 720, marks: [{ color: '빨강', name: '학교 지점', shape: '사각형', box: [10, 20, 300, 200] }, { color: '노랑', shape: '화살표', box: [0, 0, 5, 5], from: [0, 0], to: [5, 5], elements: ['canvas#game'] }] });
  assert.match(text, /빨강 사각형 "학교 지점": \(10, 20\)부터 가로 300, 세로 200/);
  assert.match(text, /노랑 화살표: \(0, 0\)에서 \(5, 5\)를 가리킴\. 그 자리의 요소: canvas#game/);
});

test('화면 비율: 게임의 설정에서 찾고, 모르면 비워 둔다', async (t) => {
  const one = game(t);
  const [web, unity, unreal] = await Promise.all(['web', 'unity', 'unreal'].map(async (id) => ((await import(`../../engines/${id}/ratio.ts`)) as { ratioOf: (root: string) => string | undefined }).ratioOf));
  assert.equal(web(one.root), undefined);
  one.put('index.html', '<canvas id="game" width="800" height="600"></canvas>');
  assert.equal(web(one.root), '4:3');
  one.put('index.html', '<canvas></canvas><script src="main.js"></script>');
  one.put('main.js', 'canvas.width = 720;\ncanvas.height = 1280;');
  assert.equal(web(one.root), '9:16');
  one.put('ProjectSettings/ProjectSettings.asset', '  defaultScreenWidth: 1920\n  defaultScreenHeight: 1200\n');
  assert.equal(unity(one.root), '16:10');
  one.put('Config/DefaultGameUserSettings.ini', 'ResolutionSizeX=1920\nResolutionSizeY=1080\n');
  assert.equal(unreal(one.root), '16:9');
  one.put('Config/DefaultGameUserSettings.ini', 'ResolutionSizeX=1000\nResolutionSizeY=1000\n');
  assert.equal(unreal(one.root), undefined);
});

test('깃 그래프: 합친 작업의 브랜치는 처음 돌기 시작한 때의 메인 커밋에서 갈라진다', (t) => {
  const one = game(t);
  const base = one.git('rev-parse', 'HEAD');
  const start = Number(one.git('log', '-1', '--format=%ct')) * 1000 + 500;
  const stamp = (at: number): Record<string, string> => ({ GIT_AUTHOR_DATE: `${at} +0000`, GIT_COMMITTER_DATE: `${at} +0000` });
  const later = (seconds: number, subject: string): void => { Object.assign(process.env, stamp(Math.floor(start / 1000) + seconds)); try { one.git('commit', '--allow-empty', '-qm', subject); } finally { delete process.env.GIT_AUTHOR_DATE; delete process.env.GIT_COMMITTER_DATE; } };
  later(60, '사이에 들어온 커밋');
  later(120, 'F01-01 하기\n\nAtelio-Task: F01-01');
  const state = (at: number, values: object): string => JSON.stringify({ v: 1, at: new Date(at).toISOString(), run: 'loop', type: 'state', feature: 'F01', task: 'F01-01', ...values });
  one.put('.workflow/events.jsonl', `${[state(start - 9000, { state: 'running', step: 'split' }), state(start, { state: 'running', step: 'prepare' }), state(start + 80_000, { state: 'human' }), state(start + 90_000, { state: 'running', step: 'implement' }), state(start + 120_000, { state: 'done' })].join('\n')}\n`);
  const [merged, between] = commits(one, 'main').commits;
  assert.equal(merged.from, base);
  assert.equal(between.from, undefined);
  one.git('branch', 'atelio/F01-01', base);
  assert.deepEqual(branches(one).branches.slice(1).map((branch) => ('base' in branch ? [branch.base, branch.ahead] : [])), [[base, 0]]);
});

/** 분으로 적은 기록. 두 자리에서 앞 작업, 뒤 작업이 돈다. */
const T0 = new Date(2026, 0, 5, 10).getTime();
const mark = (minute: number, values: object): WorkflowEvent => ({ v: 1, at: new Date(T0 + minute * 60_000).toISOString(), run: 'loop', feature: 'F01', ...values }) as unknown as WorkflowEvent;
const flow = (minute: number, task: string, state: string, step?: string): WorkflowEvent => mark(minute, { type: 'state', task, state, ...(step ? { step } : {}) });

test('프로파일링 병목: 자리가 남은 까닭을 앞 작업, 내 답, 남은 작업 없음으로 나눈다', () => {
  const told = ['F01-01', 'F01-02', 'F01-03'].map((task) => mark(0, { type: 'task', task, title: task, grade: 'light', reason: '' }));
  const view = profileOf([
    mark(0, { type: 'run', action: 'start', slots: 2 }), ...told, flow(0, 'F01-02', 'ready'), flow(0, 'F01-01', 'running', 'implement'), flow(10, 'F01-01', 'done'),
    flow(10, 'F01-02', 'running', 'implement'), flow(10, 'F01-03', 'human'), flow(14, 'F01-03', 'running', 'implement'), flow(16, 'F01-03', 'done'), flow(20, 'F01-02', 'done'), mark(20, { type: 'run', action: 'end', reason: '' }),
  ], NAMES({ 'F01-01': [], 'F01-02': ['F01-01'], 'F01-03': [] }), [], 'all', T0 + 3_600_000);
  assert.ok(!view.empty);
  assert.deepEqual(Object.fromEntries(view.slow.why.map(({ id, time }) => [id, time / 60_000])), { order: 10, human: 4, none: 4 });
  assert.equal(view.slow.main.kind, 'order');
  const [run] = view.slow.runs;
  assert.deepEqual(run.rows.map((row) => row.map(({ id }) => id)), [['F01-01', 'F01-02'], ['F01-03']]);
  assert.deepEqual(run.waited.map(({ id, time, need }) => [id, time / 60_000, need.map((one) => one.id)]), [['F01-02', 10, ['F01-01']]]);
  assert.equal(run.least! / 60_000, 12);
  assert.equal(view.todo[0].title, '앞 작업을 기다리느라 못 돌린 작업');
});

test('프로파일링 병목: 순서를 없애도 같은 파일 때문에 함께 못 돌 작업은 파일 탓으로 센다', () => {
  const told = ['F01-01', 'F01-02', 'F01-03'].map((task) => mark(0, { type: 'task', task, title: task, grade: 'light', reason: '' }));
  const names = NAMES({ 'F01-01': [], 'F01-02': ['F01-01'], 'F01-03': ['F01-02'] });
  for (const [id, one] of names.tasks) names.tasks.set(id, { ...one, files: ['js/a.js', `js/${id}.js`], checks: 3 } as typeof one);
  const view = profileOf([
    mark(0, { type: 'run', action: 'start', slots: 2 }), ...told, flow(0, 'F01-02', 'ready'), flow(0, 'F01-03', 'ready'), flow(0, 'F01-01', 'running', 'implement'), flow(10, 'F01-01', 'done'),
    flow(10, 'F01-02', 'running', 'implement'), flow(20, 'F01-02', 'done'), flow(20, 'F01-03', 'running', 'implement'), flow(30, 'F01-03', 'done'), mark(30, { type: 'run', action: 'end', reason: '' }),
  ], names, [], 'all', T0 + 3_600_000);
  assert.ok(!view.empty);
  assert.deepEqual(Object.fromEntries(view.slow.why.map(({ id, time }) => [id, time / 60_000])), { files: 20, none: 10 });
  assert.equal(view.slow.runs[0].least, undefined, '순서를 없애도 줄지 않는 시간은 보이지 않음');
  assert.deepEqual([view.todo[0].key, view.todo[0].note], ['files|js/a.js', '작업 3개 중 3개가 `a.js` 수정']);
});

test('프로파일링 검증: 점검을 통과한 테스트를 다시 쓰면 점검이 놓친 것이고, 점검에서 떨어져 다시 쓰면 걸러낸 것이다', () => {
  const ended = (minute: number, step: string, ok: boolean, reason?: string): WorkflowEvent => mark(minute, { type: 'result', task: 'F01-01', step, attempt: 1, ok, ...(reason ? { reason } : {}) });
  const used = (minute: number, step: string, tokens: number): WorkflowEvent => mark(minute, { type: 'ai', task: 'F01-01', step, role: 'implement', attempt: 1, provider: 'claude', model: 'opus', durationMs: 60_000, result: 'ok', tokens: { input: tokens, cached: 0, output: 0 } });
  const view = profileOf([
    mark(0, { type: 'run', action: 'start', slots: 1 }), mark(0, { type: 'task', task: 'F01-01', title: '베기', grade: 'normal', reason: '' }),
    flow(0, 'F01-01', 'running', 'write-tests'), used(1, 'write-tests', 1), ended(1, 'write-tests', true), flow(1, 'F01-01', 'running', 'check-tests'), used(2, 'check-tests', 2), ended(2, 'check-tests', false, '조건과 다름'),
    flow(2, 'F01-01', 'running', 'write-tests'), used(3, 'write-tests', 10), ended(3, 'write-tests', true), flow(3, 'F01-01', 'running', 'check-tests'), used(4, 'check-tests', 10), ended(4, 'check-tests', true),
    flow(4, 'F01-01', 'running', 'implement'), used(5, 'implement', 4), flow(5, 'F01-01', 'running', 'answer'), used(6, 'answer', 100), mark(6, { type: 'answer', task: 'F01-01', step: 'implement', question: '테스트가 틀렸는데 고칠지', answer: '고침', reason: '' }),
    flow(6, 'F01-01', 'running', 'write-tests'), used(7, 'write-tests', 100), ended(7, 'write-tests', true), flow(7, 'F01-01', 'running', 'check-tests'), used(8, 'check-tests', 100), ended(8, 'check-tests', true),
    flow(8, 'F01-01', 'running', 'implement'), used(9, 'implement', 100), ended(9, 'implement', true), flow(9, 'F01-01', 'running', 'review'), used(10, 'review', 5), ended(10, 'review', true), flow(10, 'F01-01', 'done'), mark(10, { type: 'run', action: 'end', reason: '' }),
  ], NAMES(), [], 'all', T0 + 3_600_000);
  assert.ok(!view.empty);
  const [judge] = view.check.judges;
  assert.deepEqual([judge.caught, judge.missed, judge.verdict], [1, 1, '기준 보강']);
  assert.deepEqual(view.tokens.redo.map(({ why, tokens, time }) => [why, tokens, time / 60_000]), [['잘못된 테스트', 400, 4], ['테스트 점검 실패', 20, 2]]);
  assert.equal(view.tokens.again, 420);
  assert.equal(view.jobs['F01-01'].redo / 60_000, 6);
  assert.equal(view.check.items.find(({ caught }) => !caught)?.reason, '테스트가 틀렸는데 고칠지');
  assert.ok(view.todo.some(({ title }) => title === '틀린 테스트가 점검을 통과'));
});

test('프로파일링 기간: 마지막 실행은 마지막 루프만, 7일은 그 안의 것만 센다', () => {
  const loop = (run: string, minute: number, task: string): WorkflowEvent[] => [mark(minute, { type: 'run', action: 'start', slots: 1, run }), { ...flow(minute, task, 'running', 'implement'), run }, { ...flow(minute + 5, task, 'done'), run }, mark(minute + 5, { type: 'run', action: 'end', reason: '', run })];
  const all = [...loop('a', 0, 'F01-01'), ...loop('b', 60 * 24 * 9, 'F01-02'), ...loop('c', 60 * 24 * 10, 'F01-03')];
  const now = T0 + (60 * 24 * 10 + 30) * 60_000;
  const tasks = (period: 'all' | 'week' | 'last'): string[] => { const view = profileOf(all, NAMES(), [], period, now); return view.empty ? [] : Object.keys(view.jobs); };
  assert.deepEqual([tasks('all'), tasks('week'), tasks('last')], [['F01-01', 'F01-02', 'F01-03'], ['F01-02', 'F01-03'], ['F01-03']]);
  const later = profileOf(all, NAMES(), [], 'week', now + 30 * 86_400_000);
  assert.ok(later.empty && later.any);
});
