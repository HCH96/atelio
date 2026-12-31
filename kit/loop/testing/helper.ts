// 가짜 AI로 루프를 시험할 때 쓰는 도구. AI의 응답만 가짜고 저장소, 워크트리, 검사 명령, 커밋은 진짜다.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { createPractice } from '../../practice/create.ts';
import type { AiRequest, AiResult } from '../ai.ts';
import { loadConfig, type Config } from '../config.ts';
import { runLoop, type LoopSummary, type LoopTools } from '../loop.ts';
import type { Notice } from '../notify.ts';

export function git(root: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

export const read = (root: string, file: string): string => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n');
export const exists = (root: string, file: string): boolean => existsSync(join(root, file));

export function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

export function commit(root: string, message: string): void {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', message);
}

export interface TaskOptions {
  depends?: string;
  grade?: string;
  /** 건드릴 파일. 비우면 작업 파일 하나 */
  files?: string;
  /** 완료 조건의 표시. 차례로 C1, C2가 된다. */
  marks?: string[];
  /** 구현 계획. 비우면 제목도 넣지 않는다. */
  plan?: string;
  /** 바뀌는 기존 테스트 */
  testChanges?: string;
}

export const taskText = (id: string, { depends = '', files = `src/logic/${id}.js`, grade = '보통', marks = ['코드'], plan, testChanges }: TaskOptions = {}): string => `---
id: ${id}
title: 작업 ${id}
grade: ${grade}
depends: ${depends}
files: ${files}
---

## 범위
- ${id} 파일을 만든다

## 완료 조건
${marks.map((mark, index) => `- C${index + 1} [${mark}] ${id} 파일이 있다`).join('\n')}
${plan === undefined ? '' : `\n## 구현 계획\n${plan}\n`}${testChanges === undefined ? '' : `\n## 바뀌는 기존 테스트\n${testChanges}\n`}`;

/** Windows는 방금 끝난 프로세스가 쓰던 폴더를 잠시 더 잡고 있다. 놓을 때까지 기다렸다가 지운다. */
export async function removeFolder(folder: string): Promise<void> {
  for (const until = Date.now() + 30_000; ;) {
    try {
      return rmSync(folder, { recursive: true, force: true });
    } catch (error) {
      if (Date.now() > until) throw error;
      await new Promise((done) => { setTimeout(done, 200); });
    }
  }
}

/** 연습 프로젝트에 작업 문서를 넣는다. */
export function project(t: TestContext, tasks: Record<string, TaskOptions>, change: (config: any) => void = () => {}): string {
  const parent = mkdtempSync(join(tmpdir(), 'atelio-loop-'));
  t.after(() => removeFolder(parent));
  const root = createPractice(join(parent, 'game'));
  const config = JSON.parse(read(root, 'workflow.config.json'));
  config.commands.checks = [{ name: '규칙', run: 'node tools/rules.js' }, { name: '테스트', run: 'node --test' }];
  config.slots = 1; // 순서를 보는 시험이 많다. 동시 작업은 loop.slots.test.ts에서 시험한다.
  change(config);
  write(root, 'workflow.config.json', JSON.stringify(config, null, 2));
  for (const [id, options] of Object.entries(tasks)) write(root, `docs/tasks/${id}.md`, taskText(id, options));
  commit(root, '작업 문서');
  return root;
}

export const taskId = (request: AiRequest): string => /# 작업 (F\d+-\d+)/.exec(request.prompt)![1];
export const codeFile = (id: string): string => `src/logic/${id}.js`;

let sessions = 0;
export const ok = (data: object): AiResult => ({ result: 'ok', data, session: `session-${++sessions}`, tokens: { input: 100, cached: 50, output: 10 } });
export const implemented = (extra: object = {}): AiResult => ok({ questions: [], decisions: [], places: [], screens: [], ...extra });
export const reviewed = (evidence = 'src/logic:1', problems: object[] = [], pass = true): AiResult => ok({ conditions: [{ id: 'C1', pass, evidence }], problems, already: [] });

export const planned = (extra: object = {}): AiResult => ok({
  questions: [], direction: ['저장 파일을 고친다'], risks: ['예전 저장'], source: '저장 파일', failure: '이전 값이 남음', alternatives: '없음', weakest: '저장', ...extra,
});
/** 질문에 답하는 AI의 응답. technical이 아니면 사람에게 넘긴다. */
export const answered = (kind: string, answer = '', extra: object = {}): AiResult => ok({ answers: [{ kind, answer, reason: '명세 R1', fixTests: false, ...extra }] });
/** 구현이 끝나야 통과하는 테스트 */
export const testFile = (id: string): string => `tests/${id}.test.js`;
export const testText = (id: string): string => `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n
test('C1 이름', async () => {\n  const { name } = await import('../src/logic/${id}.js');\n  assert.equal(name, '${id}');\n});\n`;

/** 응답 형식이 요구하는 조건을 모두 통과시킨다. */
const passAll = ({ prompt }: AiRequest): AiResult => ok({
  conditions: [...new Set(prompt.match(/^- C\d+(?= \[)/gm))].map((item) => ({ id: item.slice(2), pass: true, evidence: 'src/logic:1' })), problems: [], already: [],
});
/** 계획은 구현 역할이 읽기 전용으로 맡는다. */
export const stepOf = ({ role, access }: AiRequest): string => (access === 'read' && role === 'implement' ? 'plan' : role);

export type Fake = (request: AiRequest, id: string) => AiResult | undefined | Promise<AiResult | undefined>;

/** 따로 정하지 않은 호출은 작업 파일을 만들고 통과시킨다. */
export function fakeAi(custom: Fake = () => undefined): { call: (request: AiRequest) => Promise<AiResult>; requests: AiRequest[] } {
  const requests: AiRequest[] = [];
  return {
    requests,
    call: async (request) => {
      requests.push(request);
      const id = taskId(request);
      const answer = await custom(request, id);
      if (answer) return answer;
      if (request.access === 'isolated') return passAll(request);
      // 따로 정하지 않으면 확신이 없다고 보고 질문을 모두 사람에게 넘긴다.
      if (request.role === 'answer') return ok({ answers: [...request.prompt.matchAll(/^## 질문 \d+$/gm)].map(() => ({ kind: 'unsure', answer: '', reason: '모르겠음', fixTests: false })) });
      if (request.access === 'read') return planned();
      if (request.role === 'writeTests') {
        write(request.cwd, testFile(id), testText(id));
        return ok({ questions: [] });
      }
      write(request.cwd, codeFile(id), `export const name = '${id}';\n`);
      return implemented();
    },
  };
}

export interface Ran {
  summary: LoopSummary;
  requests: AiRequest[];
  notices: Notice[];
  logs: string[];
}

export async function loop(root: string, custom?: Fake, onLog: (message: string) => void = () => {}, more: Partial<LoopTools> = {}): Promise<Ran> {
  const ai = fakeAi(custom);
  const notices: Notice[] = [];
  const logs: string[] = [];
  const config: Config = loadConfig(root);
  const summary = await runLoop(root, config, {
    callAi: ai.call, notify: async (notice) => { notices.push(notice); }, log: (message) => { logs.push(message); onLog(message); }, ...more,
  });
  return { summary, requests: ai.requests, notices, logs };
}

export const roles = (requests: AiRequest[]): string[] => requests.map((request) => `${taskId(request)} ${stepOf(request)}`);
/** 메인의 커밋 제목을 오래된 것부터 */
export const subjects = (root: string): string[] => git(root, 'log', '--reverse', '--format=%s', 'main').split('\n').slice(2);
/** 워크트리와 작업 브랜치가 남아 있지 않은지 */
export const leftovers = (root: string): string[] => [
  ...git(root, 'branch', '--format=%(refname:short)').split('\n').filter((name) => name !== 'main'),
  ...(existsSync(`${root}-worktrees`) ? ['worktrees'] : []),
];
