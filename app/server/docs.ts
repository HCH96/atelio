// 화면에서 정한 것을 키트의 문서로 쓴다. 양식과 검사는 키트의 것을 그대로 쓴다.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../../kit/loop/config.ts';
import { GRADES, readDraftTasks, TaskError, type Mark, type Task } from '../../kit/loop/tasks.ts';
import { KIT, readJson, readText, writeText } from './files.ts';
import { ratioText } from '../../kit/loop/prompts.ts';
import { configOf, ratioOf, type Game } from './games.ts';

export interface TaskDraft {
  id: string;
  title: string;
  grade: string;
  gradeReason: string;
  depends: string[];
  files: string[];
  scope: string[];
  conditions: { mark: Mark; text: string }[];
  plan: string;
  testChanges: string[];
  cause?: string;
}

export interface FeatureDraft { id: string; name: string; category: string; design: string; spec: string }

export interface FeatureDoc {
  id: string;
  name: string;
  category: string;
  /** 한 줄 설명 */
  about: string;
  spec?: string;
  design: string[];
}

export const mdFiles = (root: string, folder: string): string[] => (existsSync(join(root, folder))
  ? readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.md')).map((file) => `${folder}/${file.replaceAll('\\', '/')}`) : []);

/** 명세와 기획 문서에서 기능 목록을 만든다. 기능 번호는 파일 이름 맨 앞에 있다. */
export function features(game: Game): FeatureDoc[] {
  const { docs } = configOf(game);
  const found = new Map<string, FeatureDoc>();
  const add = (file: string, base: string): FeatureDoc | undefined => {
    const id = /\/(F\d{2,})[^/]*$/.exec(file)?.[1];
    if (!id) return undefined;
    const text = readText(join(game.root, file)) ?? '';
    const lines = text.split('\n');
    const category = file.slice(base.length + 1).split('/').slice(0, -1).join('/');
    const name = (lines.find((line) => line.startsWith('# ')) ?? file.split('/').at(-1)!.replace(/\.md$/, '').replaceAll('_', ' ')).replace(/^# /, '').replace(new RegExp(`^${id}[\\s_.:-]*`), '').trim() || id;
    const about = lines.find((line) => line.trim() && !line.startsWith('#') && !line.startsWith('-') && !line.startsWith('|'))?.trim() ?? '';
    const known = found.get(id) ?? { id, name, category, about, design: [] };
    found.set(id, known);
    return known;
  };
  for (const file of mdFiles(game.root, docs.specs)) {
    const doc = add(file, docs.specs);
    if (doc) doc.spec = file;
  }
  for (const file of mdFiles(game.root, docs.design)) add(file, docs.design)?.design.push(file);
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}

export function nextFeature(game: Game, taken: string[] = []): string {
  const { docs } = configOf(game);
  const used = [...features(game).map(({ id }) => id), ...mdFiles(game.root, docs.tasks).map((file) => /\/(F\d{2,})-/.exec(file)?.[1] ?? 'F00'), ...taken].map((id) => Number(id.slice(1)));
  return `F${String(Math.max(0, ...used) + 1).padStart(2, '0')}`;
}

export function nextTask(game: Game, feature: string): string {
  const used = mdFiles(game.root, configOf(game).docs.tasks).map((file) => Number(new RegExp(`/${feature}-(\\d+)`).exec(file)?.[1] ?? 0));
  return `${feature}-${String(Math.max(0, ...used) + 1).padStart(2, '0')}`;
}

export const fileName = (id: string, name: string): string => `${id}_${name.trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40)}.md`;
export const cleanCategory = (text: string): string => text.split('/').map((part) => part.trim().replace(/[^\p{L}\p{N} _-]+/gu, '').trim()).filter(Boolean).slice(0, 2).join('/') || '기타';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const bullet = (text: string): string => `- ${oneLine(text).replace(/^[-•]\s*/, '')}`;

export function taskText(task: TaskDraft, specs: string[], fixed: { file: string; from: string; to: string }[] = []): string {
  const hasTest = task.conditions.some(({ mark }) => mark === '테스트');
  return `---
id: ${task.id}
title: ${oneLine(task.title)}
grade: ${task.grade}
grade_reason: ${oneLine(task.gradeReason)}
depends: ${task.depends.join(', ')}
files: ${task.files.map((file) => file.replaceAll('\\', '/').replace(/^\.\//, '')).join(', ')}
specs: ${specs.join(', ')}
cause: ${task.cause ?? ''}
---

## 범위
${task.scope.map(bullet).join('\n')}

## 완료 조건
${task.conditions.map(({ mark, text }, index) => `- C${index + 1} [${mark}] ${oneLine(text).replace(/^-?\s*C\d+\s*/, '').replace(/^\[.+?\]\s*/, '')}`).join('\n')}
${task.grade === '무거움' && task.plan.trim() ? `\n## 구현 계획\n${task.plan.trim()}\n` : ''}${hasTest && task.testChanges.length > 0 ? `\n## 바뀌는 기존 테스트\n${task.testChanges.map(bullet).join('\n')}\n` : ''}${fixed.length > 0 ? `\n## 정해진 값\n${fixed.map(({ file, from, to }) => `- \`${file}\`: \`${from}\` → \`${to}\``).join('\n')}\n` : ''}`;
}

let checks = 0;
/** 실제로 쓰기 전에, 문서 사본에 넣어 키트의 검사를 돌려 본다. 틀린 곳이 없으면 problem이 비어 있다. */
export function checkDraft(game: Game, files: Record<string, string>): { problem: string; tasks: Task[] } {
  const config: Config = configOf(game);
  const copy = join(game.root, '.workflow/drafts', `${process.pid}-${(checks += 1)}`);
  rmSync(copy, { recursive: true, force: true });
  try {
    for (const folder of [config.docs.tasks, config.docs.specs]) {
      mkdirSync(join(copy, folder), { recursive: true });
      if (existsSync(join(game.root, folder))) cpSync(join(game.root, folder), join(copy, folder), { recursive: true });
    }
    for (const [file, text] of Object.entries(files)) writeText(join(copy, file), text);
    return { problem: '', tasks: readDraftTasks(copy, config) };
  } catch (error) {
    if (error instanceof TaskError) return { problem: error.message, tasks: [] };
    throw error;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/** 키트 스킬의 본문에서 필요한 절만 가져온다. 기준을 두 곳에 적지 않기 위해서다. */
export function skillPart(skill: string, ...titles: string[]): string {
  const text = readFileSync(join(KIT, 'skills', skill, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n');
  return titles.map((title) => {
    const start = text.indexOf(`## ${title}\n`);
    const end = text.indexOf('\n## ', start + 1);
    return start < 0 ? '' : text.slice(start, end < 0 ? undefined : end).trim();
  }).filter(Boolean).join('\n\n');
}

export const TASK_RULES = (): string => skillPart('atelio-tasks', '쪼개는 기준', '필요할 때만 넣는 절', '완료 조건');
export const SPEC_RULES = (): string => skillPart('atelio-plan', '명세 기준');
export const CAUSE_RULES = (): string => {
  const text = readFileSync(join(KIT, 'skills/atelio-fix/SKILL.md'), 'utf8').replaceAll('\r\n', '\n');
  return text.slice(text.indexOf('| cause |'), text.indexOf('\n\n', text.indexOf('| cause |')));
};

/** 한꺼번에 적은 명세를 기능마다 나눈다. 번호가 없거나 모르는 번호로 시작하면 id의 것이다. */
export function splitSpecs(text: string, id: string, known: string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const part of text.replaceAll('\r\n', '\n').split(/^(?=# )/m)) {
    if (!part.trim()) continue;
    const own = /^# (F\d+)\b/.exec(part)?.[1];
    const target = own && known.includes(own) ? own : id;
    const body = own === target ? part.trim() : part.trim().replace(/^# (?:F\d+\s*)?/, `# ${target} `);
    found.set(target, found.has(target) ? `${found.get(target)}\n\n${part.trim().replace(/^# /, '## ')}` : body);
  }
  return found;
}

/** 사람이 게임을 하면서 막대로 맞춘 값. 다른 일을 하다가 말없이 바꾸면 안 된다. */
function handSet(game: Game): string[] {
  const folder = join(game.root, '.workflow/feedback');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => /^\w+\.json$/.test(name)).sort().flatMap((name) => {
    const item = readJson<{ status: string; text: string; exact?: string; said?: string[] }>(join(folder, name));
    return item?.status !== 'approved' ? [] : [...(item.exact ? [item.text] : []), ...(item.said ?? []).filter((line) => line.startsWith('직접 맞춘 값: ')).map((line) => line.slice(8))];
  }).slice(-12);
}

/** AI에게 먼저 알려 주는 게임의 지도. 어느 파일부터 볼지 찾는 시간을 줄인다. */
export function gameBrief(game: Game): string {
  const config = configOf(game);
  const list = features(game).map(({ id, name, category, spec, about }) => `- ${id} ${name} (${category || '분류 없음'})${spec ? ` ${spec}` : ''}: ${about}`).join('\n');
  const tuned = handSet(game);
  return `# 게임: ${game.name}
구조와 규칙은 \`AGENTS.md\`에 있다.
- 루프가 고쳐도 되는 경로: ${config.paths.editable.join(', ')}
- 고치면 안 되는 경로: ${config.paths.protected.join(', ') || '없음'}
- 테스트 경로: ${config.paths.tests.join(', ')}
- 건드리면 무거움이 되는 경로: ${config.paths.heavy.join(', ') || '없음'}
- 화면을 띄워 확인하는 방법: ${config.screen?.guide ?? '없음'}
- ${ratioText(ratioOf(game).ratio)}

## 지금 있는 기능
${list || '아직 문서로 적힌 기능이 없다.'}${tuned.length > 0 ? `\n\n## 사람이 게임을 하면서 직접 맞춘 값\n아래로 갈수록 나중에 맞춘 것이다. 지금 코드와 같은 값은 사람이 고른 것이니, 말하지 않았는데 바꾸지 않는다. 꼭 바꿔야 하면 먼저 묻거나 바뀌는 것에 분명히 적는다.\n${tuned.map((line) => `- ${line}`).join('\n')}` : ''}`;
}

const text = { type: 'string' };
const list = (items: object): object => ({ type: 'array', items });
export const object = <T extends Record<string, object>>(properties: T) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const TASK_FIELDS = {
  title: text, grade: { type: 'string', enum: Object.keys(GRADES) }, gradeReason: text, files: list(text), scope: list(text),
  conditions: list(object({ mark: { type: 'string', enum: ['테스트', '유지', '코드', '화면'] }, text })), plan: text, testChanges: list(text),
};
export { list as listOf, text as textType };
