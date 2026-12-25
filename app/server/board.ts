// 숫자 판. 플레이 느낌을 정하는 숫자를 한 번 찾아 두고, 아무 때나 게임을 하면서 막대로 만진다.
import { join } from 'node:path';
import { ask } from './claude.ts';
import { gameBrief, listOf, object, textType } from './docs.ts';
import { Problem, readJson, readText, writeJson } from './files.ts';
import { addFeedback, explain, recordTalk } from './fix.ts';
import type { Game } from './games.ts';
import { settings } from './settings.ts';
import { clamp, followed, setTuning, startTuning, usable, type Knob } from './tune.ts';

type Number_ = Knob & { group: string };
interface Saved { status: 'thinking' | 'ready' | 'failed'; progress?: string; error?: string; retryAt?: number; numbers?: Number_[] }
const SCHEMA = object({ numbers: listOf(object({ group: textType, name: textType, unit: textType, file: textType, code: textType, now: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' }, step: { type: 'number' } })) });

const MOST = 24;
const fileOf = (game: Game): string => join(game.root, '.workflow/board.json');
const busy = new Set<string>();

/** 적어 둔 숫자를 지금 코드에서 다시 찾는다. 그사이 값이 바뀌었으면 바뀐 값이 나온다. */
const current = (game: Game, numbers: Number_[]): Number_[] => usable(game, numbers.flatMap((item) => followed(readText(join(game.root, item.file)) ?? '', item)), MOST) as Number_[];

export function board(game: Game): Omit<Saved, 'status'> & { status: Saved['status'] | 'none'; lost?: number } {
  const saved = readJson<Saved>(fileOf(game));
  if (!saved || (saved.status === 'thinking' && !busy.has(game.id))) return { status: 'none' };
  const numbers = current(game, saved.numbers ?? []);
  return { ...saved, numbers, lost: (saved.numbers?.length ?? 0) - numbers.length };
}

export function scanBoard(game: Game): void {
  if (busy.has(game.id)) return;
  busy.add(game.id);
  scan(game).catch((error: Error) => writeJson(fileOf(game), { status: 'failed', error: error.message })).finally(() => busy.delete(game.id));
}

async function scan(game: Game): Promise<void> {
  const old = readJson<Saved>(fileOf(game))?.numbers;
  const save = (saved: Saved): void => writeJson(fileOf(game), { ...(old ? { numbers: old } : {}), ...saved });
  save({ status: 'thinking', progress: '코드를 읽는 중' });
  const { model, effort } = settings().fix;
  const reply = await ask<{ numbers: Omit<Number_, 'next'>[] }>({
    model, effort, cwd: game.root, schema: SCHEMA, access: 'read', onProgress: (progress) => save({ status: 'thinking', progress }),
    prompt: `게임 "${game.name}"의 코드에서 플레이 느낌을 정하는 숫자를 찾는다. 만든 사람이 게임을 하면서 막대로 만져 본다. 코드는 읽기만 한다.

${gameBrief(game)}

- 움직여 보면 바로 느껴지는 것만 고른다: 속도, 뛰는 힘, 중력, 멈추는 시간, 간격, 크기, 개수, 흔들림. 색, 글자 자리, 화면 크기, 저장 형식, 계산용 상수는 뺀다.
- 많이 만질 것부터 ${MOST}개까지. 서로 다른 것만.
- \`group\`: 묶음 이름. 걷기, 뛰기, 적, 카메라처럼 짧게. 3~6묶음
- \`name\`: 코드를 모르는 사람이 아는 짧은 말. 변수 이름을 쓰지 않는다. \`unit\`: 초나 칸처럼 숫자 뒤에 괄호 없이 붙일 짧은 말. 마땅치 않으면 빈 글자
- \`file\`: 그 숫자가 적힌 파일. \`code\`: 그 파일에서 그대로 옮긴, 파일 전체에 딱 한 번만 나오는 짧은 조각. 그 안에 \`now\`가 한 번만 있다. 예: \`speed: 260\`
- \`now\`: 코드에 적힌 지금 숫자. \`min\`과 \`max\`: 확실히 작다, 확실히 크다고 느낄 만큼 넓게. 게임이 깨지지는 않게. \`step\`: 달라진 것을 느낄 만한 작은 단위
- 게임이 도는 동안 계속 읽는 값을 먼저 고른다. 켤 때 한 번만 읽는 값은 꼭 필요할 때만 넣는다.`,
  }).done;
  if (reply.result !== 'ok') return save({ status: 'failed', ...explain(reply) });
  recordTalk(game, { feature: 'F00' }, 'spec', [{ ...reply.usage, at: Date.now() }]);
  const numbers = usable(game, reply.data.numbers.map((item) => ({ ...item, next: item.now })), MOST) as Number_[];
  save(numbers.length > 0 ? { status: 'ready', numbers } : { status: 'failed', error: '막대로 만질 만한 숫자를 찾지 못했어요' });
}

/** 다음에 게임을 켤 때부터 막대가 듣는다. */
export function openBoard(game: Game, values: number[] = []): void {
  const { numbers = [] } = board(game);
  if (numbers.length === 0) throw new Problem('아직 찾은 숫자가 없어요');
  startTuning(game, 'board', numbers);
  setTuning(game, numbers.map(({ now }, index) => values[index] ?? now));
}

/** 바꾼 것만 수정 작업 하나로 넣는다. 값은 사람이 정했으므로 준비되는 대로 승인한다. */
export function settleBoard(game: Game, wanted: number[]): void {
  const { numbers = [] } = board(game);
  const values = clamp(numbers, wanted);
  const moved = numbers.map((item, index) => ({ ...item, value: values[index] })).filter(({ now, value }) => value !== now);
  if (moved.length === 0) throw new Problem('바꾼 숫자가 없어요');
  setTuning(game, values);
  addFeedback(game, moved.map(({ name, unit, now, value }) => `${name} ${now} → ${value}${unit}`).join(', '), undefined, undefined, {
    exact: `사람이 숫자 판에서 게임을 하면서 값을 직접 맞췄다. 이 값이 답이다. 되묻거나 다른 값으로 바꾸지 않는다. 종류는 fix, guess는 false, knobs는 빈 목록이다. 모두 작업 하나에 담고, 이 숫자가 적힌 명세도 새 값으로 고친다.\n\n${moved.map(({ name, file, code, now, value }) => `- ${name}: ${file} 의 \`${code}\` 에서 ${now} → ${value}`).join('\n')}`,
  });
}
