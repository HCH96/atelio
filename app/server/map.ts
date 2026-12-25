// 이미 만들어진 게임을 읽어 기능 지도를 만든다. 지금 규칙을 키트의 명세로 적을 뿐, 게임은 바꾸지 않는다.
import { join } from 'node:path';
import { ask } from './claude.ts';
import { checkDraft, cleanCategory, features, fileName, listOf, nextFeature, object, textType } from './docs.ts';
import { commitFiles, Problem, readJson, writeJson, writeText } from './files.ts';
import { explain, recordTalk } from './fix.ts';
import { configOf, type Game } from './games.ts';
import { taskViews } from './view.ts';
import { settings } from './settings.ts';

export interface MapJob { status: 'thinking' | 'done' | 'failed'; progress?: string; error?: string; retryAt?: number; count?: number }
interface Found { features: { existing: string; name: string; category: string; about: string; rules: string[]; places: string }[] }
const SCHEMA = object({ features: listOf(object({ existing: textType, name: textType, category: textType, about: textType, rules: listOf(textType), places: textType })) });

const fileOf = (game: Game): string => join(game.root, '.workflow/map.json');
export const mapJob = (game: Game): MapJob | undefined => readJson<MapJob>(fileOf(game));
const busy = new Set<string>();

export function startMap(game: Game): void {
  if (busy.has(game.id)) throw new Problem('이미 읽는 중이에요');
  if (features(game).length > 0) throw new Problem('이미 기능이 적혀 있어요');
  busy.add(game.id);
  work(game).catch((error: Error) => writeJson(fileOf(game), { status: 'failed', error: error.message })).finally(() => busy.delete(game.id));
}

async function work(game: Game): Promise<void> {
  writeJson(fileOf(game), { status: 'thinking', progress: '게임을 훑어보는 중' });
  const { model, effort } = settings().map;
  const orphans = taskViews(game).map(({ id, title }) => `- ${id} ${title}`);
  const { done } = ask<Found>({
    model, effort, cwd: game.root, schema: SCHEMA, access: 'read', timeoutMinutes: 30,
    onProgress: (progress) => writeJson(fileOf(game), { status: 'thinking', progress }),
    prompt: `이미 만들어진 게임 "${game.name}"의 코드를 읽고, 지금 있는 기능을 큰 기능과 작은 기능으로 나눠 적는다. 만든 사람이 무엇이 어디 있는지 한눈에 보고, 고칠 때 지금 규칙을 찾아보는 데 쓴다. 코드는 읽기만 한다. README나 진행 문서가 있으면 먼저 읽는다.

- 큰 기능(\`category\`)은 4~7개. 예: 전투, 성장, 여정, 화면, 소리
- 작은 기능은 모두 합쳐 12~24개. 플레이어가 이름을 부를 만한 단위로 나눈다. 코드 파일 단위로 나누지 않는다.
- \`about\`: 무엇인지 한 문장
- \`rules\`: 지금 코드의 규칙과 중요한 숫자. 맞는지 틀린지 판정할 수 있는 문장으로 3~7개. 코드에서 확인한 것만 적는다.
${orphans.length > 0 ? `- 명세 없이 먼저 한 작업이 있다. 그 작업이 속하는 작은 기능의 \`existing\`에 앞의 F번호를 적는다.\n${orphans.join('\n')}\n` : ''}- \`existing\`: 위에 해당하지 않으면 빈 글자
- \`places\`: 이 기능의 코드가 있는 파일과 찾을 이름. 한 줄
- 파일이 길면 필요한 곳만 찾아 읽는다.`,
  });
  const reply = await done;
  const usage = [{ ...reply.usage, at: Date.now() }];
  if (reply.result !== 'ok') return writeJson(fileOf(game), { status: 'failed', ...explain(reply) });
  const { docs } = configOf(game);
  const files: Record<string, string> = {};
  let number = Number(nextFeature(game).slice(1));
  const taken = new Set<string>();
  const free = new Set(taskViews(game).map(({ feature }) => feature));
  for (const { existing, name, category, about, rules, places } of reply.data.features) {
    const known = /F\d+/.exec(existing)?.[0] ?? '';
    const old = free.has(known) && !taken.has(known);
    const id = old ? known : `F${String(number).padStart(2, '0')}`;
    if (old) taken.add(id);
    else number += 1;
    files[`${docs.specs}/${cleanCategory(category)}/${fileName(id, name)}`] = `# ${id} ${name}\n\n${about}\n\n## 규칙\n\n${rules.map((rule, index) => `- R${index + 1} ${rule.replace(/^-?\s*R\d+\s*/, '')}`).join('\n')}\n\n## 코드 위치\n\n${places}\n`;
  }
  const { problem } = checkDraft(game, files);
  if (problem) return writeJson(fileOf(game), { status: 'failed', error: problem });
  for (const [file, text] of Object.entries(files)) writeText(join(game.root, file), text);
  commitFiles(game.root, Object.keys(files), `기능 지도: 지금 게임의 규칙을 명세 ${Object.keys(files).length}개로 적음\n\n있던 코드를 읽고 적은 것이라 게임은 바뀌지 않았다.`);
  recordTalk(game, { feature: 'F00' }, 'spec', usage);
  writeJson(fileOf(game), { status: 'done', count: Object.keys(files).length });
}

export function resumeMap(game: Game, starting: boolean): void {
  const job = mapJob(game);
  if (busy.has(game.id) || !job) return;
  if ((starting && job.status === 'thinking') || (job.status === 'failed' && job.retryAt && Date.now() > job.retryAt)) startMap(game);
}
