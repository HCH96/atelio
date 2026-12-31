// 구현과 리뷰 프롬프트를 조립하고, 응답의 형식을 정한다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.ts';
import type { Step } from './events.ts';
import type { EditorDriver, ScreenDriver } from '../../engines/common.ts';
import { sizeOf, USUAL, type Ratio } from '../../engines/ratio.ts';
import { screenCommand, SHOTS_FOLDER } from './screen.ts';
import type { CodePlace, Option, Plan, Question, TaskRecord } from './store.ts';
import { conditionIds, conditionsWith, GRADE_NAMES, screenConditions, testConditions, type Task } from './tasks.ts';

export type NewQuestion = { content: string; recommendation: string };

export interface Implementation {
  questions: NewQuestion[];
  decisions: string[];
  places: CodePlace[];
  screens: { condition: string; file: string; seen: string }[];
  /** 더 잠가 달라는 에디터 파일. 에디터로만 바꾸는 파일이 있는 게임에서만 묻는다. */
  files?: string[];
}

/** 에디터로만 바꾸는 파일이 있는 게임이면 구현 AI에게 알려 줄 것 */
export interface EditorFiles {
  /** 에디터로만 바꾸는 파일의 경로 규칙 */
  only: string[];
  /** 이 작업이 잠가 둔 파일 */
  locked: string[];
  editor?: EditorDriver;
}

/** [화면] 조건이 없는 작업이 에디터 파일을 바꿨을 때, 게임 화면을 확인했다고 적는 번호 */
export const EDITED = 'C0';

export type PlanAnswer = Plan & { questions: NewQuestion[] };

export interface TestsAnswer {
  questions: NewQuestion[];
}

/** 답하는 AI가 고르는 질문의 종류. technical만 AI가 답하고 나머지는 사람에게 넘긴다. */
export const HANDED: Record<string, string> = {
  play: '플레이 느낌이 달라짐', irreversible: '되돌리기 어려움', spec: '명세나 범위를 바꿔야 함', unsure: '확신이 없음',
};

export interface Answers {
  answers: { kind: string; answer: string; reason: string; fixTests: boolean; plain?: string; plainChoice?: string; options?: Option[]; recommended?: number }[];
}

export interface PlanReview {
  problems: { task: string; detail: string }[];
  questions: NewQuestion[];
}

export interface Review {
  conditions: { id: string; pass: boolean; evidence: string }[];
  problems: { reason: number; detail: string }[];
  /** 테스트 검사에서만: 테스트는 맞는데 구현 전에도 이미 통과하는 조건 */
  already?: string[];
}

// Codex와 Claude 모두 항목이 전부 필수이고 추가 항목이 없는 형식으로 맞춘다.
const object = (properties: Record<string, object>): object => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const list = (items: object): object => ({ type: 'array', items });
const text = { type: 'string' };

const questions = list(object({ content: text, recommendation: text }));

export const PLAN_SCHEMA = object({ questions, direction: list(text), risks: list(text), source: text, failure: text, alternatives: text, weakest: text });

export const TESTS_SCHEMA = object({ questions });

const implementation = {
  questions,
  decisions: list(text),
  places: list(object({ condition: text, file: text, line: { type: 'integer' } })),
  screens: list(object({ condition: text, file: text, seen: text })),
};
export const IMPLEMENT_SCHEMA = object(implementation);
/** 에디터로만 바꾸는 파일이 있는 게임 */
export const IMPLEMENT_FILES_SCHEMA = object({ ...implementation, files: list(text) });

const judged = {
  conditions: list(object({ id: text, pass: { type: 'boolean' }, evidence: text })),
  problems: list(object({ reason: { type: 'integer' }, detail: text })),
};
export const REVIEW_SCHEMA = object(judged);
export const CHECK_TESTS_SCHEMA = object({ ...judged, already: list(text) });

export const ANSWER_SCHEMA = object({
  answers: list(object({ kind: { type: 'string', enum: ['technical', ...Object.keys(HANDED)] }, answer: text, reason: text, plain: text, plainChoice: text, options: list(object({ label: text, result: text })), recommended: { type: 'integer' }, fixTests: { type: 'boolean' } })),
});

export const PLAN_REVIEW_SCHEMA = object({ problems: list(object({ task: text, detail: text })), questions });

const template = (name: string): string => (
  readFileSync(join(import.meta.dirname, '../prompts', name), 'utf8').replaceAll('\r\n', '\n').trim()
);

function fill(name: string, values: Record<string, string>): string {
  const all: Record<string, string> = { ...values, QUESTIONS: template('questions.md') };
  return template(name).replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (all[key] === undefined) throw new Error(`${name}: {{${key}}} 값이 없음`);
    return all[key];
  });
}

export interface Document {
  path: string;
  text: string;
}

function answersText(questions: Question[]): string {
  const answered = questions.filter(({ answer }) => answer);
  if (answered.length === 0) return '';
  return `# 질문과 답\n사용자의 답이 명세와 다르면 답을 따른다. AI의 답은 명세를 바꾸지 못한다.\n\n${answered.map(({ content, answer, by }) => `- 질문: ${content}\n  - ${by === 'ai' ? 'AI의 답' : '답'}: ${answer}`).join('\n')}`;
}

/** 사람이 승인할 때 보는 계획 */
export const planText = (plan: Plan): string => [
  '## 구현 순서', ...plan.direction.map((item, index) => `${index + 1}. ${item}`), '',
  '## 위험한 변경과 대비', ...plan.risks.map((item) => `- ${item}`), '',
  '## 설계 확인',
  `- 데이터 원본과 바꿀 수 있는 쪽: ${plan.source}`,
  `- 중간에 꺼지거나 실패하면: ${plan.failure}`,
  `- 다른 방법과 고른 이유: ${plan.alternatives}`,
  `- 가장 먼저 깨질 곳: ${plan.weakest}`,
].join('\n');

/** 사용자가 승인한 계획. 도중에 무거움으로 올라갔으면 문서의 계획은 쓰지 않는다. */
function approvedPlan(task: Task, record: TaskRecord): string {
  if (record.plan && record.approved) return planText(record.plan);
  return record.raised ? '' : task.plan;
}

const specsText = (specs: Document[]): string => specs.map(({ path, text: body }) => `## ${path}\n${body.trim()}`).join('\n\n') || '없음';

function taskValues(task: Task, specs: Document[], record: TaskRecord): Record<string, string> {
  return {
    ID: task.id,
    TITLE: task.title,
    SCOPE: task.scope,
    CONDITIONS: task.conditions,
    SPECS: specsText(specs),
    TEST_CHANGES: task.testChanges || '없음',
    ANSWERS: answersText(record.questions),
    PLAN: approvedPlan(task, record) ? `# 사람이 승인한 구현 계획\n${approvedPlan(task, record)}` : '',
  };
}

const bullets = (items: string[]): string => items.map((item) => `- ${item}`).join('\n') || '없음';

/** 이 게임에서만 더 보는 기준. 없으면 지시문이 전과 같다. */
const moreReasons = (number: number, items: string[] = []): string => (items.length === 0 ? '' : `\n${number}. 이 게임에서 막기로 한 것이다. 아래 중 하나라도 맞으면 해당한다. 지킬 것으로 적혀 있으면 그것을 어긴 때다\n${items.map((item) => `   - ${item}`).join('\n')}`);
const moreRules = (items: string[] = []): string => items.map((item) => `\n- ${item}`).join('');

const runLine = (command: string): string => `- 아래 명령으로 확인할 수 있다. 이미 작업 폴더에 있으니 \`cd\` 없이 실행한다. PowerShell에서 \`npm\`이 막히면 \`npm.cmd\`로 바꾼다.\n- \`${command}\``;

export function planPrompt(task: Task, specs: Document[], record: TaskRecord): string {
  const previous = record.plan ? `\n\n## 이전 계획\n${planText(record.plan)}` : '';
  return fill('plan.md', {
    ...taskValues(task, specs, record),
    GRADE_REASON: record.raised ?? (task.gradeReason || '적혀 있지 않음'),
    EXPECTED_FILES: bullets(task.files),
    FEEDBACK: record.feedback.length > 0 ? `# 이전 계획에 대한 사용자의 의견\n${bullets(record.feedback)}${previous}` : '',
  });
}

export function testsPrompt(task: Task, specs: Document[], record: TaskRecord, config: Config): string {
  return fill('write-tests.md', {
    ...taskValues(task, specs, record),
    TEST_CONDITIONS: testConditions(task),
    TESTS: config.paths.tests.join(', '),
    RUN_TESTS: runLine(config.commands.runTests!.run.replaceAll('{files}', '<테스트 파일>')),
    MORE: moreRules(config.criteria?.writeTests),
    RETRY: record.testFailure || record.testFiles.length > 0
      ? `# 이전 시도\n이전에 쓴 테스트가 그대로 있다. ${record.testFailure ? `아래 문제만 고친다.\n\n${record.testFailure}` : '이어서 쓴다.'}` : '',
  });
}

/** 테스트를 쓴 쪽의 말은 넣지 않고, 테스트 코드와 실제로 돌린 결과만 준다. */
export function checkTestsPrompt(task: Task, specs: Document[], record: TaskRecord, diff: string, more?: string[]): string {
  return fill('check-tests.md', { ...taskValues(task, specs, record), MORE: moreReasons(9, more), TEST_CONDITIONS: testConditions(task), RUN_RESULT: record.testRun, DIFF: diff });
}

/** 화면이 있는 게임이면 언제나 알린다. 화면을 보지 않는 작업도 글자와 버튼을 놓는다. */
export const ratioText = (ratio: Ratio): string => `화면 비율은 ${ratio}이고, 찍는 크기는 ${sizeOf(ratio).w}×${sizeOf(ratio).h}이다. 글자, 버튼, 게임 판이 이 비율에서 잘리거나 겹치지 않게 놓는다.`;

function screenText(task: Task, config: Config, driver?: ScreenDriver, ratio: Ratio = USUAL, edits = false): string {
  if (!config.screen || !driver) return '';
  if (!screenConditions(task) && !edits) return `- ${ratioText(ratio)}`;
  return [
    `- ${ratioText(ratio)} \`point\`의 좌표도 이 크기 안의 자리다.`,
    ...(edits ? [`- 에디터로 파일을 바꿨으면 저장한 뒤에 게임 화면을 찍어, 바꾼 것이 게임에 제대로 나오는지 본다.${screenConditions(task) ? '' : ` \`screens\`에 \`condition\`을 \`${EDITED}\`으로 적는다.`} 마지막으로 저장한 것보다 먼저 찍은 화면은 세지 않는다.`] : []),
    '- `[화면]` 조건은 화면을 직접 띄워 보며 고친다. 화면은 루프가 띄워 두었고, 아래 명령이 첫 화면에서 조작한 뒤 찍는다.',
    `- \`${screenCommand} <화면 이름> ${driver.actions}\``,
    ...driver.guide.map((line) => `- ${line}`),
    `- 찍은 파일은 \`${SHOTS_FOLDER}/\`에 생긴다. 이미지를 직접 열어 보고, 이상하면 고친 뒤 다시 찍는다.`,
    `- 확인 방법: ${config.screen.guide}`,
  ].join('\n');
}

function editorText({ only, locked, editor }: EditorFiles): string {
  const names = only.join(', ');
  return [
    '# 에디터 파일',
    `- ${names}는 두 작업이 함께 고치면 합칠 수 없는 파일이다. 잠가 둔 파일만 바꾼다. 새로 만드는 것도 같다. 잠그지 않은 것을 바꾸면 되돌려지고 실패로 처리된다.`,
    `- 지금 잠가 둔 파일: ${locked.join(', ') || '없음'}`,
    '- 잠그지 않은 파일을 바꾸거나 만들어야 하면, 하던 코드는 그대로 두고 바로 멈춰 `files`에 경로를 적어 답한다. 앞으로 필요할 것까지 한 번에 적는다. 루프가 잠근 뒤 하던 코드에서 이어서 부른다.',
    ...(editor ? ['- 이 파일들은 `editor` 도구로만 바꾼다. 파일 도구나 셸로 고치지 않는다. 도구는 잠가 둔 파일이 있을 때만 있다.', ...(locked.length > 0 ? editor.guide.map((line) => `- ${line}`) : [])] : []),
  ].join('\n');
}

export function implementPrompt(task: Task, specs: Document[], record: TaskRecord, config: Config, codeKept: boolean, driver?: ScreenDriver, ratio?: Ratio, files?: EditorFiles): string {
  const retry: string[] = [];
  if (record.history.length > 0) {
    retry.push(
      '# 이전 시도',
      codeKept ? '이전 시도의 코드가 그대로 있다. 이어서 실패한 부분만 고친다.' : '이전 시도의 코드는 없다. 처음부터 구현하되 같은 실수를 반복하지 않는다.',
      bullets(record.history),
    );
  } else if (codeKept) retry.push('# 하던 코드', '질문하거나 파일을 더 잠가 달라고 하기 전까지 쓴 코드가 그대로 있다. 이어서 한다.');
  if (record.failure) retry.push(`## 이번에 고칠 실패 내용\n${record.failure}`);
  return fill('implement.md', {
    ...taskValues(task, specs, record),
    EXPECTED_FILES: bullets(task.files),
    EDITABLE: config.paths.editable.join(', '),
    PROTECTED: `${[...config.paths.protected, ...config.paths.tests].join(', ') || '없음'}${record.mayFixTests ? `\n- 예외: 질문의 답대로 ${config.paths.tests.join(', ')}에 이미 있는 테스트의 기대값과 이름은 고친다. 확인하는 동작을 빼거나 새 테스트 파일을 만들지는 않는다. 무엇을 고쳤는지 \`decisions\`에 적는다` : ''}`,
    CHECKS: bullets(config.commands.checks.map(({ run }) => `\`${run}\``)),
    SCREEN: screenText(task, config, driver, ratio, files !== undefined && files.locked.length > 0),
    EDITOR: files ? `\n${editorText(files)}\n` : '',
    FILES_ANSWER: files ? '\n- `files`: 바꾸거나 만들어야 하는데 잠가 두지 않은 에디터 파일의 경로. 적으면 이번에는 여기까지 하고, 잠근 뒤에 다시 부른다. 필요 없으면 빈 배열이다.' : '',
    RETRY: retry.join('\n\n'),
  });
}

const STEP_OF: Partial<Record<Step, string>> = { plan: '구현 계획', 'write-tests': '테스트 작성', implement: '구현' };

export function answerPrompt(task: Task, specs: Document[], record: TaskRecord, step: Step, asked: NewQuestion[]): string {
  return fill('answer.md', {
    ...taskValues(task, specs, record),
    STEP: STEP_OF[step] ?? step,
    ASKED: asked.map(({ content, recommendation }, index) => `## 질문 ${index + 1}\n${content}\n\n질문한 쪽의 추천: ${recommendation}`).join('\n\n'),
  });
}

/** 커밋하기 전의 명세, 작업, 계획을 한꺼번에 본다. */
export function planReviewPrompt(tasks: Task[], specs: Document[]): string {
  const taskText = (task: Task): string => [
    `## ${task.id} ${task.title} (${GRADE_NAMES[task.grade]})`, `선행 작업: ${task.depends.join(', ') || '없음'}`, `건드릴 파일: ${task.files.join(', ')}`,
    `### 범위\n${task.scope}`, `### 완료 조건\n${task.conditions}`,
    ...(task.plan ? [`### 구현 계획\n${task.plan}`] : []), ...(task.testChanges ? [`### 바뀌는 기존 테스트\n${task.testChanges}`] : []),
  ].join('\n\n');
  return fill('review-plan.md', { SPECS: specsText(specs), TASKS: tasks.map(taskText).join('\n\n') });
}

/** 리뷰어는 화면을 볼 수 없으므로 화면 조건을 판정하지 않는다. */
export const reviewConditions = (task: Task): string => conditionsWith(task.conditions, ['테스트', '유지', '코드']);

const EXCERPT_LINES = 15;

/** 가리킨 위치의 실제 코드를 줄 번호와 함께 보여 준다. */
function excerpt({ condition, file, line }: CodePlace, read: (file: string) => string | undefined): string {
  const path = file.replaceAll('\\', '/').replace(/^\.\//, '');
  const lines = read(path)?.replaceAll('\r\n', '\n').split('\n') ?? [];
  if (line < 1 || line > lines.length) return `## ${condition} (가리킨 위치에 코드가 없음)`;
  const start = Math.max(0, line - 1 - EXCERPT_LINES);
  return `## ${condition} ${path}:${line}\n${lines.slice(start, line + EXCERPT_LINES).map((item, index) => `${start + index + 1}: ${item}`).join('\n')}`;
}

/**
 * 리뷰어에게는 작업 문서와 실제 코드만 준다.
 * 구현한 쪽의 대화, 판단 설명, 이전 시도의 실패 내용은 넣지 않는다. 그 설명에 끌려 판정하지 않게 하기 위해서다.
 */
export function reviewPrompt(
  task: Task, specs: Document[], record: TaskRecord, change: { files: string[]; diff: string }, read: (file: string) => string | undefined, more?: string[],
): string {
  return fill('review.md', {
    ...taskValues(task, specs, record),
    CONDITIONS: reviewConditions(task) || '없음. 범위와 명세만 본다',
    PLACES: record.places.map((place) => excerpt(place, read)).join('\n\n') || '없음',
    MORE: moreReasons(6, more),
    FILES: bullets(change.files),
    DIFF: change.diff,
  });
}

const isText = (value: unknown): value is string => typeof value === 'string';

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

const hasQuestions = (value: Partial<TestsAnswer> | null): boolean => (
  Array.isArray(value?.questions) && value.questions.every((item) => isText(item?.content) && isText(item.recommendation))
);

export const isTestsAnswer = (data: unknown): data is TestsAnswer => hasQuestions(data as Partial<TestsAnswer> | null);

export function isAnswers(data: unknown, count: number): data is Answers {
  const answers = (data as Partial<Answers> | null)?.answers;
  return Array.isArray(answers) && answers.length === count && answers.every((item) => (
    (item?.kind === 'technical' || Object.hasOwn(HANDED, item?.kind ?? '')) && isText(item.answer) && isText(item.reason) && typeof item.fixTests === 'boolean'
  ));
}

export function isPlanReview(data: unknown): data is PlanReview {
  const value = data as Partial<PlanReview> | null;
  return hasQuestions(value) && Array.isArray(value?.problems) && value.problems.every((item) => isText(item?.task) && isText(item.detail));
}

export function isPlan(data: unknown): data is PlanAnswer {
  const value = data as Partial<PlanAnswer> | null;
  return hasQuestions(value) && isTextList(value?.direction) && isTextList(value.risks)
    && [value.source, value.failure, value.alternatives, value.weakest].every(isText);
}

export function isImplementation(data: unknown): data is Implementation {
  const value = data as Partial<Implementation> | null;
  return hasQuestions(value)
    && Array.isArray(value?.screens) && value.screens.every((item) => isText(item?.condition) && isText(item.file) && isText(item.seen))
    && (value.files === undefined || isTextList(value.files))
    && Array.isArray(value.decisions) && value.decisions.every(isText)
    && Array.isArray(value.places) && value.places.every((item) => isText(item?.condition) && isText(item.file) && Number.isInteger(item.line));
}

export const isTestReview = (data: unknown, conditions: string): data is Review & { already: string[] } => (
  isTextList((data as Partial<Review> | null)?.already) && isReview(data, conditions)
);

/** 모든 완료 조건을 판정했는지까지 본다. */
export function isReview(data: unknown, conditions: string): data is Review {
  const value = data as Partial<Review> | null;
  if (!Array.isArray(value?.conditions) || !value.conditions.every((item) => isText(item?.id) && isText(item.evidence))) return false;
  if (!Array.isArray(value.problems) || !value.problems.every((item) => isText(item?.detail))) return false;
  const judged = new Set(value.conditions.map(({ id }) => id));
  return conditionIds(conditions).every((id) => judged.has(id));
}

const TEST_REASONS = ['', '조건과 다른 테스트', '구현 방식을 묶는 테스트', '잘못돼서 통과하는 테스트', '테스트 자체의 잘못', '유지 조건이 지금 실패함', '조건에 없는 요구', '기존 테스트와 겹치는 새 테스트', '승인받지 않은 기존 테스트 변경', '이 게임의 기준에 어긋남'];
const REASONS = ['', '근거 없는 조건', '명세와 다름', '검사만 통과시키는 코드', '물어야 할 것을 혼자 결정', '작업 범위 밖 변경', '이 게임의 기준에 어긋남'];

/** 실패한 이유의 목록. 비었으면 통과다. 근거가 빈 조건은 실패로 본다. */
export function reviewFailures(review: Review, kind: 'code' | 'tests' = 'code'): string[] {
  const names = kind === 'code' ? REASONS : TEST_REASONS;
  return [
    ...review.conditions.filter(({ pass, evidence }) => pass !== true || !evidence.trim()).map(({ id, evidence }) => `${id}: ${evidence.trim() || '근거 없음'}`),
    ...review.problems.map(({ reason, detail }) => `${names[reason] ?? '기타'}: ${detail.trim()}`),
  ];
}
