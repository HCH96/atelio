// 게임 폴더에 남은 기록과 전후 화면을 docs/records로 옮긴다. games/와 test-projects/는 커밋하지 않으므로 여기에 증거를 남긴다.
// 사용법: node docs/records/collect.ts
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEvents, type Step } from '../../kit/loop/events.ts';
import { timeline } from '../../kit/loop/report.ts';
import { git } from '../../app/server/files.ts';
import type { Feedback } from '../../app/server/fix.ts';
import { listGames, type Game } from '../../app/server/projects.ts';
import type { Talk } from '../../app/server/talk.ts';
import { feedbacks } from '../../app/server/fix.ts';
import { talks } from '../../app/server/talk.ts';
import { STAGE_NAMES, taskViews } from '../../app/server/view.ts';
import { protos } from '../../app/server/proto.ts';

const here = import.meta.dirname;
const shots = join(here, 'shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const GRADES = { light: '가벼움', normal: '보통', heavy: '무거움' };
const time = (at: number): string => new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const line = (text: string): string => text.replace(/\s+/g, ' ').replaceAll('|', '/');

/** 실제로 거친 단계를 기록에서 순서대로 뽑는다. */
function passed(game: Game, task: string): string {
  const steps: Step[] = [];
  for (const event of readEvents(game.root).events) if (event.type === 'result' && event.task === task && event.step !== 'answer' && steps.at(-1) !== event.step) steps.push(event.step);
  return steps.map((step) => STAGE_NAMES[step] ?? step).join(' → ');
}
const commitOf = (game: Game, task: string): string => git(game.root, 'log', '-1', '--format=%h', `--grep=^Atelio-Task: ${task}$`).trim();

const parts: string[] = ['# 진짜 Claude로 돌린 기록', '', '`node docs/records/collect.ts`가 게임 폴더의 기록(`.workflow/`, 깃)에서 뽑은 것이다. 손으로 고치지 않는다.', ''];
let number = 0;
const games = listGames().filter(({ name }) => name !== '많이 쌓인 게임'); // 화면을 보려고 가짜 문서로 채운 것이라 작업한 기록이 아니다.
for (const game of games) {
  const views = taskViews(game).filter(({ status }) => status === 'done' || status === 'reverted');
  if (views.length === 0) continue;
  const said = new Map(feedbacks(game).filter(({ task }) => task).map((item): [string, Feedback] => [item.task!, item]));
  number += 1;
  parts.push(`## ${game.name} (${game.id})`, '', '| 작업 | 등급 | 거친 단계 | 합친 커밋 |', '| --- | --- | --- | --- |', ...views.map((view) => `| ${view.id} ${line(view.title)}${view.status === 'reverted' ? ' (되돌림)' : ''} | ${GRADES[view.grade]} | ${passed(game, view.id)} | ${commitOf(game, view.id)} |`), '');
  // 두 작업이 동시에 돈 시간
  const slices = timeline(readEvents(game.root).events).filter(({ kind, task }) => kind === 'ai' && task.includes('-'));
  const overlaps = new Map<string, number>();
  for (const a of slices) for (const b of slices) if (a.task < b.task) { const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start); if (shared > 1000) overlaps.set(`${a.task}, ${b.task}`, (overlaps.get(`${a.task}, ${b.task}`) ?? 0) + shared); }
  if (overlaps.size > 0) parts.push('동시에 돈 작업:', ...[...overlaps].map(([pair, ms]) => `- ${pair}: ${Math.round(ms / 1000)}초 겹침`), '');
  for (const view of views) {
    const item = said.get(view.id);
    if (!item?.proposal) continue;
    parts.push(`### ${view.id} ${view.title}`, '', `- 한 말(${time(item.at)}): "${line([item.text, ...item.said].join(' / '))}"`, `- 원인: ${item.proposal.cause}. ${line(item.proposal.why)}`, ...item.proposal.changes.map(({ what, before, after }) => `- ${line(what)}: ${line(before)} → **${line(after)}**`), '');
    const pictures: [string, string][] = [];
    const put = (from: string | undefined, name: string, title: string): void => { if (from && existsSync(join(game.root, from))) { const file = `${number}-${view.id}-${name}.png`; copyFileSync(join(game.root, from), join(shots, file)); pictures.push([title, file]); } };
    put(item.image, 'said', '찍은 화면');
    const pair = view.shots.find(({ before }) => before);
    put(pair?.before, 'before', '고치기 전');
    put(pair?.after, 'after', '고친 뒤');
    if (pictures.length > 0) parts.push(`| ${pictures.map(([title]) => title).join(' | ')} |`, `|${' --- |'.repeat(pictures.length)}`, `| ${pictures.map(([, file]) => `![](shots/${file})`).join(' | ')} |`, '');
  }
}
writeFileSync(join(here, '작업-기록.md'), `${parts.join('\n')}\n`);

const talkText = (game: Game, talk: Talk): string[] => [
  `## ${game.name}: ${talk.title}`, '', ...(talk.proto ? [`프로토타입 \`${talk.proto.id}\`에서 "진짜로 만들기"로 넘어왔다.`, ''] : []),
  ...talk.said.flatMap((said) => (said.who === 'me' ? [`**나(${time(said.at)})**`, '', ...said.text.split('\n').map((text) => `> ${text}`), ''] : [`**AI(${time(said.at)})**: ${said.text}`, '', ...said.questions.flatMap(({ question, options, recommended }) => [`- ${question}`, ...options.map(({ label, result }, index) => `  - ${label}${index === recommended ? ' (추천)' : ''}: ${result}`)]), ...(said.drafted ? ['(초안을 보여 줌)'] : []), ''])),
  ...(talk.tasks ? [`승인해서 만든 작업: ${talk.tasks.join(', ')}`, ''] : []),
];
const made = ['# 앱 안에서만 만든 새 기능', '', '사람 대신 내가(Claude) 한 대답은 "나"로 적혀 있다. 앱의 대화 기록에서 그대로 뽑았다.', ''];
for (const item of protos().filter(({ talk }) => talk)) {
  made.push(`## 프로토타입: ${item.title}`, '', ...item.said.flatMap(({ who, text, at, version }) => [`**${who === 'me' ? '나' : 'AI'}(${time(at)})**: ${line(text)}${version && who === 'ai' ? ` (${version}번째 판)` : ''}`, '']), '정해져서 기획으로 넘어간 것:', ...item.decided.map(({ what, why }) => `- ${what} (${why})`), '');
}
for (const game of games) for (const talk of talks(game).filter(({ status }) => status === 'approved').reverse()) made.push(...talkText(game, talk));
writeFileSync(join(here, '새-기능-기록.md'), `${made.join('\n')}\n`);
console.log('만듦: docs/records/작업-기록.md, 새-기능-기록.md');
