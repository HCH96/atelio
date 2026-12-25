// 작업 문서를 읽고 검사한다. 고치는 중인 문서를 집어 가지 않게, 메인 브랜치에 커밋된 내용만 읽는다.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Config } from './config.ts';
import type { FixCause, Grade } from './events.ts';
import type { Git } from './git.ts';
import { pathProblem } from './paths.ts';

export interface FixedValue { file: string; from: string; to: string }

export interface Task {
  /** F01-02 */
  id: string;
  /** F01-02의 F01 */
  feature: string;
  title: string;
  grade: Grade;
  gradeReason: string;
  depends: string[];
  /** 건드릴 것으로 예상한 파일 */
  files: string[];
  /** 관련 기획과 명세 문서 */
  specs: string[];
  scope: string;
  /** 완료 조건 원문 */
  conditions: string;
  /** 루프를 켜기 전에 세워 문서와 함께 승인받은 구현 계획. 없으면 빈 글자 */
  plan: string;
  /** 이 작업에서 기대값이 바뀌는 기존 테스트. 없으면 빈 글자 */
  testChanges: string;
  /** 사람이 값까지 정한 것. 적힌 대로 바꾸기만 하면 되므로 구현 AI를 부르지 않는다. */
  fixed: FixedValue[];
  /** 작업 문서가 있는 폴더. docs/tasks/ 바로 아래면 빈 글자 */
  category: string;
  /** 수정 작업이면 고치게 된 원인 */
  cause?: FixCause;
}

export const GRADES: Record<string, Grade> = { 가벼움: 'light', 보통: 'normal', 무거움: 'heavy' };
export const GRADE_NAMES: Record<Grade, string> = { light: '가벼움', normal: '보통', heavy: '무거움' };

export const CAUSES: Record<string, FixCause> = {
  '모호한 명세': 'unclear-spec', '구현 실수': 'mistake', '테스트가 못 잡음': 'missed-by-tests', '처음에 생각하지 못함': 'not-considered', '실제 환경 문제': 'environment',
};

const KEYS = ['id', 'title', 'grade', 'grade_reason', 'depends', 'files', 'specs', 'cause'];

export class TaskError extends Error {}

/** 사람에게 보여 줄 번호. [성장] F01-01 */
export const label = (id: string, category = ''): string => (category ? `[${category}] ${id}` : id);

/** 완료 조건을 무엇으로 확인하는지. 유지는 지금도 되는 동작이 그대로인지 보는 테스트다. */
export type Mark = '테스트' | '유지' | '코드' | '화면';

/** 표시가 맞는 조건의 줄만 남긴다. */
export const conditionsWith = (conditions: string, marks: Mark[]): string => conditions.split(/\n(?=- C\d+ )/)
  .filter((item) => marks.some((mark) => /^- C\d+ \[(.+?)\]/.exec(item)?.[1] === mark)).join('\n');

/** 테스트를 먼저 쓸 조건. 비었으면 테스트 단계를 건너뛴다. */
export const testConditions = (task: Task): string => conditionsWith(task.conditions, ['테스트', '유지']);
export const screenConditions = (task: Task): string => conditionsWith(task.conditions, ['화면']);

/** 승인한 계획과 테스트가 지금 작업 문서와 명세에도 맞는지 볼 때 쓴다. */
export const taskHash = ({ grade, scope, conditions, plan, testChanges, fixed }: Task, specs: { path: string; text: string }[]): string => (
  createHash('sha256').update(JSON.stringify([grade, scope, conditions, specs.map(({ path, text }) => [path, text]), ...(plan || testChanges ? [plan, testChanges] : []), ...(fixed.length > 0 ? [fixed] : [])])).digest('hex').slice(0, 16)
);

export const conditionIds = (conditions: string): string[] => [...conditions.matchAll(/^- (C\d+) /gm)].map((match) => match[1]);

function section(text: string, title: string): string {
  const lines = text.split('\n');
  const start = lines.indexOf(`## ${title}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** "- `파일`: `지금 코드` → `바꿀 코드`" */
const FIXED = /^- `([^`]+)`: `([^`]+)` → `([^`]+)`$/;

const list = (value: string | undefined): string[] => (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);

function parseTask(file: string, source: string, config: Config, problems: string[]): Task | undefined {
  const add = (message: string): void => { problems.push(`${file}: ${message}`); };
  const text = source.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const head = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!head) {
    add('맨 위 정보(--- 사이)가 없음');
    return undefined;
  }
  const meta = new Map<string, string>();
  for (const line of head[1].split('\n').filter((item) => item.trim())) {
    const colon = line.indexOf(':');
    const key = line.slice(0, Math.max(colon, 0)).trim();
    if (!KEYS.includes(key)) add(`모르는 항목: ${line}`);
    else meta.set(key, line.slice(colon + 1).trim());
  }
  const id = meta.get('id') ?? '';
  const name = file.slice(file.lastIndexOf('/') + 1);
  if (!/^F\d{2,}-\d{2,}$/.test(id)) add('id가 F01-01 형식이 아님');
  else if (name !== `${id}.md` && !name.startsWith(`${id}_`)) add(`파일 이름이 ${id}로 시작하지 않음`);
  if (!meta.get('title')) add('title이 없음');
  const grade = GRADES[meta.get('grade') ?? ''];
  if (!grade) add(`grade는 ${Object.keys(GRADES).join(', ')} 중 하나여야 함`);
  const cause = meta.get('cause') ?? '';
  if (cause && !Object.hasOwn(CAUSES, cause)) add(`cause는 비우거나 ${Object.keys(CAUSES).join(', ')} 중 하나여야 함`);
  const files = list(meta.get('files'));
  const specs = list(meta.get('specs'));
  if (files.length === 0) add('files에 건드릴 파일이 없음');
  for (const path of [...files, ...specs]) {
    const problem = pathProblem(path);
    if (problem) add(`${path}: ${problem}`);
  }
  const scope = section(text, '범위');
  const conditions = section(text, '완료 조건');
  if (!scope) add('"## 범위" 내용이 없음');
  const ids = conditionIds(conditions);
  if (ids.length === 0) add('"## 완료 조건"에 "- C1 " 형식의 조건이 없음');
  if (new Set(ids).size !== ids.length) add('완료 조건 번호가 겹침');
  const marked = conditionIds(conditionsWith(conditions, ['테스트', '유지', '코드', '화면']));
  for (const item of ids.filter((value) => !marked.includes(value))) add(`${item}에 [테스트], [유지], [코드], [화면] 중 하나를 표시해야 함`);
  const hasTests = conditionsWith(conditions, ['테스트', '유지']) !== '';
  if (hasTests && grade === 'light') add('가벼움은 테스트를 먼저 쓰지 않으므로 [테스트], [유지] 조건을 쓸 수 없음. 필요하면 보통으로 올린다');
  const testChanges = section(text, '바뀌는 기존 테스트');
  if (testChanges && !conditionsWith(conditions, ['테스트'])) add('바뀌는 기존 테스트가 있으면 [테스트] 조건이 필요함');
  if (!hasTests && grade === 'heavy') add('무거움에는 [테스트]나 [유지] 조건이 하나 이상 필요함');
  if (hasTests && !config.commands.runTests) add('[테스트], [유지] 조건이 있으면 설정에 commands.runTests가 필요함');
  if (conditionsWith(conditions, ['화면']) && !config.screen) add('[화면] 조건이 있으면 설정에 screen이 필요함');
  const fixed: FixedValue[] = [];
  for (const line of section(text, '정해진 값').split('\n').filter((item) => item.trim())) {
    const [, path, from, to] = FIXED.exec(line.trim()) ?? [];
    if (!path) add(`"## 정해진 값"은 - \`파일\`: \`지금 코드\` → \`바꿀 코드\` 형식이어야 함: ${line}`);
    else if (!files.includes(path)) add(`정해진 값의 ${path}가 files에 없음`);
    else fixed.push({ file: path, from, to });
  }
  return {
    id, feature: id.split('-')[0], title: meta.get('title') ?? '', grade, gradeReason: meta.get('grade_reason') ?? '',
    depends: list(meta.get('depends')), files, specs, scope, conditions, plan: section(text, '구현 계획'), testChanges, fixed,
    category: dirname(relative(config.docs.tasks, file)).replaceAll('\\', '/').replace(/^\.$/, ''), ...(cause ? { cause: CAUSES[cause] } : {}),
  };
}

/** 서로 기다려서 영원히 시작하지 못하는 작업 */
function cyclic(tasks: Task[]): string[] {
  let left = tasks;
  for (;;) {
    const waiting = new Set(left.map(({ id }) => id));
    const next = left.filter((task) => task.depends.some((id) => waiting.has(id)));
    if (next.length === left.length) return next.map(({ id }) => id);
    left = next;
  }
}

/** 커밋된 작업 문서를 번호 순서로 돌려준다. 하나라도 틀리면 틀린 곳을 모두 알린다. */
export function readTasks(git: Git, config: Config): Task[] {
  const branch = `refs/heads/${config.mainBranch}`;
  const files = git.filesAt(branch, config.docs.tasks);
  const texts = git.showAll(branch, [...files, ...git.filesAt(branch, config.docs.specs)]);
  return parseTasks(files, (file) => texts.get(file) ?? git.show(branch, file), '커밋된 문서가 없음', config);
}

/** 커밋하기 전의 초안까지, 지금 폴더에 있는 작업 문서를 읽는다. */
export function readDraftTasks(root: string, config: Config): Task[] {
  const files = readdirSync(join(root, config.docs.tasks), { recursive: true, encoding: 'utf8' }).map((file) => `${config.docs.tasks}/${file.replaceAll('\\', '/')}`);
  return parseTasks(files, (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : undefined), '문서가 없음', config);
}

function parseTasks(files: string[], read: (file: string) => string | undefined, missing: string, config: Config): Task[] {
  const problems: string[] = [];
  const tasks = files.filter((file) => file.endsWith('.md'))
    .map((file) => parseTask(file, read(file) ?? '', config, problems))
    .filter((task) => task !== undefined);
  const ids = new Set<string>();
  for (const { id } of tasks) {
    if (ids.has(id)) problems.push(`${id}: 같은 id의 작업 문서가 두 개 있음`);
    ids.add(id);
  }
  for (const task of tasks) {
    const unknown = task.depends.filter((id) => !ids.has(id));
    if (unknown.length > 0) problems.push(`${task.id}: 선행 작업 문서가 없음: ${unknown.join(', ')}`);
    for (const spec of task.specs) if (read(spec) === undefined) problems.push(`${task.id}: ${missing}: ${spec}`);
  }
  if (problems.length === 0) {
    const cycle = cyclic(tasks);
    if (cycle.length > 0) problems.push(`선행 작업이 서로를 기다림: ${cycle.join(', ')}`);
  }
  if (problems.length > 0) throw new TaskError(problems.join('\n'));
  return tasks.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}
