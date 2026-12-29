// Atelio 서버. 앱 창에 화면을 주고, 화면에서 한 일을 키트의 파일로 남긴다. 이 컴퓨터에서만 열린다.
// 사용법: node app/server/main.ts   켜지면 첫 줄에 "ATELIO <주소>"를 적는다.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { ENGINES } from '../../engines/index.ts';
import { compareTask } from '../../kit/loop/compare.ts';
import { ConfigError } from '../../kit/loop/config.ts';
import { StartError } from '../../kit/loop/loop.ts';
import { cancelTask, revertTask } from '../../kit/loop/revert.ts';
import { runningLoop } from '../../kit/loop/store.ts';
import { plan as usage, stopAll } from './claude.ts';
import { features } from './docs.ts';
import { Problem, ROOT } from './files.ts';
import { addFeedback, approveFeedback, dropFeedback, feedbacks, fixesToTry, fixTried, resumeFeedback, retryFeedback, sayFeedback, goBack, handleTask, settleFeedback, tuneFeedback, type Feedback } from './fix.ts';
import { askGame, buildAhead, configOf, isWanted, engineIdOf, engineOf, openingOf, play, ratioOf, playPast, stopPast, stopGames } from './games.ts';
import { featureGroups, featurePage, saveDoc } from './feature.ts';
import { branches, commit, commits, undoDoc } from './gitlog.ts';
import { ensureLoop, resumeNow, startLoop, stopLoop, quitRunning } from './loop.ts';
import { mapJob, resumeMap, startMap } from './map.ts';
import { changeSettings, createProject, defaults, findGame, forget, freeName, inspect, listGames, openProject, recent, resumeSetup, saveCover, settingsOf, setupOf, templates, touch, verify, type Game, type Options } from './projects.ts';
import { applyOffer, basesOf, dropDecided, dropOffer, editDecided, endMeet, handDecided, handProto, isOver, makingOf, meet, meetProtos, meets, openOffer, protoMeet, resumeMeets, retryMeet, sayMeet, startMeet, type About, type Meet, type To } from './meet.ts';
import { applyProto, approvePlanItem, dropPlan, editPlan, planDetail, plans, protoPlan, retryPlan, sayPlan, trackPlan } from './plan.ts';
import { advise, profile } from './profile.ts';
import { deleteProto, dropProto, makeReal, playProto, proto, protoRatio, protos, restoreProto, resumeProtos, retryProto, sayProto, shootProtos, startProto } from './proto.ts';
import { findPlace, LOBBY, protoFolder } from './shelf.ts';
import { startTrial } from './trial.ts';
import { applyChanges, readChange, rulesView, saveRules, setHook, tryCheck } from './rules.ts';
import { resumeTalks, startTalk, talks, toTry, tryDone } from './talk.ts';
import { asksOf, chooseTask, taskLog, workView } from './work.ts';
import { board, openBoard, scanBoard, settleBoard } from './board.ts';
import { setTuning, stopTuning, tuningOf } from './tune.ts';
import { headStamp, activity, committed, hasReadyWork, helpers, loopView, sceneOf, stampOf, taskDetail, taskViews } from './view.ts';

const WEB = join(ROOT, 'app/web');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
type Body = Record<string, unknown>;
const word = (body: Body, name: string): string => String(body[name] ?? '');
const picture = (value: unknown): Buffer | undefined => (typeof value === 'string' && value.startsWith('data:image/') ? Buffer.from(value.slice(value.indexOf(',') + 1), 'base64') : undefined);

// ---- 읽기 ----

const trying = (game: Game, tasks: { id: string; status: string }[]) => [...fixesToTry(game, tasks), ...toTry(game, tasks)];

/** 메뉴의 숫자와 같은 것을 센다. 한도가 풀리면 알아서 다시 하는 것은 세지 않는다. */
const needsOf = (game: Game, tasks: ReturnType<typeof taskViews>): number => tasks.filter(({ status }) => ['ask', 'plan', 'stuck'].includes(status)).length
  + meets(game).filter((item) => ['asking', 'failed'].includes(item.status) && !item.retryAt && !isOver(item)).length + plans(game).filter(({ status, retryAt }) => ['asking', 'ready', 'failed'].includes(status) && !retryAt).length
  + trying(game, tasks).length + feedbacks(game).filter(({ status, retryAt, from }) => from !== 'meet' && ['ready', 'failed'].includes(status) && !retryAt).length;

const meetList = (game: Game, rules = false) => meets(game).filter((item) => (item.about?.kind === 'rules') === rules && !isOver(item)).map(({ id, title, status, said, retryAt, decided, about, offer, protos: made }) => ({ id, title, status, proto: meetProtos({ protos: made } as Meet).at(-1)?.status, at: said.at(-1)?.at, retryAt, open: decided.filter(({ to }) => !to).length, about,
  ...(about && { last: said.at(-1)?.text.replace(/[`*#]/g, '').trim().split('\n')[0].slice(0, 80), offer: offer?.state === 'open' ? offer.changes.length : 0 }) }));

function gameState(game: Game) {
  const tasks = taskViews(game);
  return {
    id: game.id, name: game.name, engine: { id: engineIdOf(game), name: engineOf(game).name, can: engineOf(game).can }, opening: openingOf(game), ratio: ratioOf(game).ratio, loop: loopView(game), problem: committed(game).problem, tasks: tasks.map((task) => (task.status === 'running' ? { ...task, activity: activity(game, task.id) } : task)),
    feedback: feedbacks(game).filter(({ status }) => status !== 'dropped').slice(0, 60).map(({ session: _, usage: __, talked: ___, background: ____, edits: _____, paper: ______, ...item }) => item),
    dropped: feedbacks(game).filter(({ status, droppedAt, way }) => status === 'dropped' && droppedAt && !way).sort((a, b) => b.droppedAt! - a.droppedAt!).slice(0, 8).map(({ id, text, droppedAt }) => ({ id, text, droppedAt })),
    meets: meetList(game), ruleTalks: meetList(game, true), plans: plans(game),
    // 플레이하며 요청해서 생긴 작업. 작업 화면이 기획의 작업과 나눠 보인다.
    asked: feedbacks(game).flatMap(({ from, task }) => (from !== 'meet' && task ? [task] : [])), notify: configOf(game).notify.type,
    toTry: trying(game, tasks), names: Object.fromEntries(features(game).map(({ id, name, category }) => [id, { name, category }])), slots: configOf(game).slots, map: mapJob(game), setup: setupOf(game),
  };
}

const home = () => ({
  games: listGames().map((game) => {
    try {
      const tasks = taskViews(game);
      return { id: game.id, name: game.name, running: runningLoop(game.root) !== undefined, firstDone: Math.min(...tasks.flatMap(({ status, doneAt }) => (status === 'done' && doneAt ? [doneAt] : []))), needs: needsOf(game, tasks), left: tasks.filter(({ status }) => status === 'queued' || status === 'running').length };
    } catch (error) {
      return { id: game.id, name: game.name, running: false, firstDone: Infinity, needs: 0, left: 0, problem: (error as Error).message };
    }
  }),
  projects: recent(), protos: protos().map(({ session: _, usage: __, ...item }) => item), usage,
});

type Handler = (request: { body: Body; path: string[]; query: URLSearchParams }) => unknown;
const inGame = (work: (game: Game, body: Body, path: string[]) => unknown): Handler => ({ path, body }) => work(findGame(path[0]), body, path.slice(1));
/** 회의는 프로젝트 없이도 연다. */
const inMeet = (work: (game: Game, body: Body, path: string[]) => unknown): Handler => ({ path, body }) => work(findPlace(path[0]), body, path.slice(1));

const GET: Record<string, Handler> = {
  home: () => home(),
  /** 창을 닫아도 남아 있어야 하는 일이 있는지 */
  busy: () => ({ busy: listGames().some((game) => runningLoop(game.root) !== undefined || feedbacks(game).some(({ status }) => status === 'thinking') || talks(game).some(({ status }) => status === 'thinking') || meets(game).some(({ status }) => status === 'thinking') || mapJob(game)?.status === 'thinking') || meets(LOBBY).some(({ status }) => status === 'thinking') || protos().some(({ status }) => status === 'thinking') }),
  start: () => { const { location, options } = defaults(); return { engines: templates(), location, options, name: freeName(location, '새 게임') }; },
  'game/*': inGame((game) => gameState(game)),
  /** 프로젝트 없는 회의. 화면이 게임과 같은 모양으로 읽는다. */
  lobby: () => ({ meets: meetList(LOBBY), ruleTalks: [], plans: [], tasks: [], feedback: [], notify: 'windows' }),
  'game/*/settings': inGame((game) => ({ ...settingsOf(game), ratio: ratioOf(game) })),
  'game/*/task/*': inGame((game, _, [id]) => ({ ...(taskDetail(game, id) ?? { missing: true }), asks: asksOf(game, id), said: feedbacks(game).find(({ task }) => task === id) })),
  'game/*/task/*/log/*': inGame((game, _, [id, file]) => taskLog(game, id, file)),
  'game/*/features': inGame((game) => featureGroups(game)),
  'game/*/feature/*': inGame((game, _, [id]) => featurePage(game, id)),
  'game/*/meet/*': inMeet((game, _, [id]) => { const { session: _s, pending: _p, removed: _r, ...item } = meet(game, id); return { ...item, protos: meetProtos(item as Meet).map(({ id: own, title, status, version }) => ({ id: own, title, status, version })), bases: basesOf(game) }; }),
  'proto/*': ({ path: [id] }) => { const { session: _s, usage: _u, idea: _i, pending: _p, ...item } = proto(id); return { ...item, ratio: protoRatio(item) }; },
  'game/*/plan/*': inGame((game, _, [id]) => planDetail(game, id)),
  'game/*/work': inGame((game) => workView(game)),
  'game/*/rules': inGame((game) => ({ ...rulesView(game), offer: openOffer(game), making: makingOf(game) })),
  'game/*/git': inGame((game) => branches(game)),
  'game/*/git/*': inGame((game, _, [branch]) => commits(game, branch)),
  'game/*/commit/*': inGame((game, _, [hash]) => commit(game, hash)),
  'game/*/profile/*': inGame((game, _, [period]) => profile(game, period)),
  'game/*/board': inGame((game) => board(game)),
  'game/*/tune': inGame((game) => tuningOf(game) ?? {}),
  'game/*/task/*/scene': inGame((game, _, [id]) => ({ steps: sceneOf(game, id) ?? [] })),
};

const again = (game: Game): Promise<void> => ensureLoop(game, () => hasReadyWork(game));
function revert(game: Game, id: string, reason: string): { overlaps?: boolean } {
  // 뺐다가 다시 넣은 작업이면, 다시 넣은 것을 되돌린다.
  const back = helpers(game).findLast(([, { target }]) => target === id);
  const own = back?.[1].way === 'in' && taskViews(game).some((task) => task.id === back[0] && task.status === 'done') ? back[0] : id;
  try { revertTask(game.root, configOf(game), own, reason); return {}; } catch (error) {
    // 뒤의 작업과 겹치면 막다른 길로 두지 않고, AI가 골라 뺄지 묻는다.
    if (/같은 곳을 고쳐서/.test((error as Error).message)) return { overlaps: true };
    throw error;
  }
}
function cancel(game: Game, id: string): void {
  const drop = (): void => {
    cancelTask(game.root, configOf(game), id);
    const said = feedbacks(game).find(({ task }) => task === id);
    if (said) dropFeedback(game, said.id);
  };
  if (taskViews(game).find((task) => task.id === id)?.status === 'running') quitRunning(game, id, drop); else drop();
}
const POST: Record<string, Handler> = {
  'projects/new': ({ body }) => createProject({ name: word(body, 'name'), location: word(body, 'location') || undefined, engine: word(body, 'engine') || undefined, version: word(body, 'version') || undefined, template: word(body, 'template') || undefined, split: body.split !== false, options: (body.options ?? {}) as Options }),
  'projects/inspect': ({ body }) => inspect(word(body, 'folder')),
  'projects/open': ({ body }) => openProject(word(body, 'folder'), (body.options ?? {}) as Options),
  'projects/forget': ({ body }) => forget(word(body, 'id')),
  'projects/restore': ({ body }) => forget(word(body, 'id'), false),
  'game/*/touch': inGame((game) => touch(game.id)),
  'game/*/cover': inGame((game, body) => { const image = picture(body.image); if (image) saveCover(game, image); }),
  'game/*/verify': inGame((game) => verify(game)),
  'game/*/settings': inGame((game, body) => changeSettings(game, word(body, 'name'), (body.options ?? {}) as Options)),
  'game/*/play': inGame(async (game, body) => ({ url: await play(game, body.again === true) })),
  /** 창이 따로 뜨는 게임을 멈추고, 찍고, 자리를 옮긴다. */
  'game/*/window': inGame((game, body) => askGame(game, word(body, 'url'), word(body, 'name'), (body.query ?? {}) as Record<string, string | number>)),
  'game/*/feedback': inGame((game, body) => addFeedback(game, word(body, 'text'), picture(body.image), body.context as Feedback['context'], { ago: Number(body.ago) || undefined, film: picture(body.film), tape: body.tape })),
  'game/*/feedback/approve': inGame((game, body) => approveFeedback(game, (body.ids as string[]).map(String))),
  'game/*/feedback/*/tune': inGame((game, _, [id]) => tuneFeedback(game, id)),
  'game/*/feedback/*/back': inGame((game, body, [id]) => goBack(game, id, body.plain === true)),
  'game/*/feedback/*/settle': inGame((game, body, [id]) => settleFeedback(game, id, (body.values as number[]).map(Number))),
  'game/*/task/*/past': inGame(async (game, _, [id]) => ({ url: await playPast(game, id) })),
  'game/*/past/stop': inGame((game) => stopPast(game)),
  'game/*/tune': inGame((game, body) => { if (Array.isArray(body.values)) setTuning(game, body.values.map(Number), body.back === true); else stopTuning(game); }),
  'game/*/feedback/*/say': inGame((game, body, [id]) => sayFeedback(game, id, word(body, 'text'))),
  'game/*/feedback/*/retry': inGame((game, _, [id]) => retryFeedback(game, id)),
  'game/*/feedback/*/drop': inGame((game, _, [id]) => dropFeedback(game, id)),
  'game/*/start': inGame((game) => startLoop(game)),
  'game/*/stop': inGame((game) => stopLoop(game)),
  'game/*/resume': inGame((game) => resumeNow(game)),
  'game/*/meet': inMeet((game, body) => ({ id: startMeet(game, word(body, 'text'), body.about as About | undefined).id })),
  'game/*/meet/*/say': inMeet((game, body, [id]) => sayMeet(game, id, word(body, 'text'))),
  'game/*/meet/*/retry': inMeet((game, _, [id]) => retryMeet(game, id)),
  'game/*/meet/*/proto': inMeet((game, body, [id]) => ({ id: protoMeet(game, id, word(body, 'text'), word(body, 'from')).id })),
  'game/*/meet/*/proto/*/hand': inMeet((game, body, [id, which]) => handProto(game, id, which, { name: word(body, 'name') || undefined, engine: word(body, 'engine') || undefined, version: word(body, 'version') || undefined, split: body.split !== false })),
  'game/*/meet/*/end': inGame((game, body, [id]) => endMeet(game, id, body.idle === true)),
  'game/*/meet/*/offer/apply': inGame((game, _, [id]) => applyOffer(game, id)),
  'game/*/meet/*/offer/drop': inGame((game, _, [id]) => dropOffer(game, id)),
  'game/*/rules': inGame((game, body) => saveRules(game, word(body, 'text'), word(body, 'was'))),
  'game/*/rules/change': inGame((game, body) => applyChanges(game, [readChange(body.change)], word(body, 'stamp'))),
  'game/*/rules/hook': inGame((game, body) => setHook(game, body.on === true)),
  'game/*/profile/advice': inGame((game, body) => advise(game, word(body, 'period'), word(body, 'key'), word(body, 'act'), word(body, 'text'))),
  'game/*/profile/trial': inGame((game, body) => startTrial(game, word(body, 'name'))),
  'game/*/rules/try': inGame((game, body) => tryCheck(game, word(body, 'name'))),
  'game/*/meet/*/decided/*': inMeet((game, body, [id, which]) => editDecided(game, id, which, word(body, 'text'))),
  'game/*/meet/*/decided/*/hand': inMeet((game, body, [id, which]) => handDecided(game, id, which, word(body, 'to') as To)),
  'game/*/meet/*/decided/*/drop': inMeet((game, _, [id, which]) => dropDecided(game, id, which)),
  'game/*/plan/*/proto': inGame((game, _, [id]) => ({ id: protoPlan(game, id).id })),
  'game/*/plan/*/proto/*/apply': inGame((game, _, [id, which]) => applyProto(game, id, which)),
  'game/*/plan/*/say': inGame((game, body, [id]) => sayPlan(game, id, word(body, 'text'))),
  'game/*/plan/*/retry': inGame((game, _, [id]) => retryPlan(game, id)),
  'game/*/plan/*/drop': inGame((game, _, [id]) => dropPlan(game, id)),
  'game/*/plan/*/track': inGame((game, body, [id]) => trackPlan(game, id, word(body, 'task'), word(body, 'grade'))),
  'game/*/plan/*/doc': inGame((game, body, [id]) => editPlan(game, id, word(body, 'path'), word(body, 'text'), word(body, 'was'))),
  'game/*/plan/*/approve': inGame((game, _, [id]) => approvePlanItem(game, id)),
  'game/*/doc': inGame((game, body) => saveDoc(game, word(body, 'path'), word(body, 'text'), word(body, 'was'))),
  'game/*/commit/*/revert': inGame((game, body, [hash]) => {
    const found = commits(game, configOf(game).mainBranch).commits.find((one) => one.hash === hash);
    if (!found?.can) throw new Problem(found?.cannot ?? '되돌릴 수 없는 커밋');
    if (found.kind === 'task') return revert(game, found.task!, word(body, 'reason'));
    undoDoc(game, hash, word(body, 'reason'));
    return {};
  }),
  'game/*/task/*/choose': inGame(async (game, body, [id]) => {
    if (chooseTask(game, id, (body.answers ?? []) as Parameters<typeof chooseTask>[2]) === 'cancel') return cancel(game, id);
    await again(game);
  }),
  'game/*/task/*/revert': inGame((game, body, [id]) => revert(game, id, word(body, 'reason'))),
  'game/*/task/*/cancel': inGame((game, _, [id]) => cancel(game, id)),
  'game/*/task/*/handle': inGame((game, body, [id]) => { const made = handleTask(game, id, taskDetail(game, id)?.title ?? id, body.way === 'in' ? 'in' : 'out', word(body, 'reason')); return { working: made !== undefined }; }),
  'game/*/talk': inGame((game, body) => ({ id: startTalk(game, word(body, 'text')).id })),
  'game/*/try/*': inGame((game, body, [id]) => {
    const state = body.state === 'said' ? 'said' : 'good';
    if (id.startsWith('n')) fixTried(game, id, state); else tryDone(game, id, body.index === undefined ? undefined : Number(body.index), state);
  }),
  'game/*/board/scan': inGame((game) => scanBoard(game)),
  'game/*/board/open': inGame((game, body) => openBoard(game, (body.held ?? []) as Parameters<typeof openBoard>[1])),
  'game/*/board/settle': inGame((game, body) => settleBoard(game, (body.held ?? []) as Parameters<typeof settleBoard>[1])),
  'game/*/map': inGame((game) => startMap(game)),
  proto: ({ body }) => ({ id: startProto(word(body, 'text'), word(body, 'game') || undefined).id }),
  'proto/*/play': async ({ path: [id], body }) => ({ url: await playProto(id, body.version ? Number(body.version) : undefined) }),
  'proto/*/say': ({ path: [id], body }) => sayProto(id, word(body, 'text'), picture(body.image), body.context as Feedback['context']),
  'proto/*/retry': ({ path: [id] }) => retryProto(id),
  'proto/*/restore': ({ path: [id], body }) => restoreProto(id, Number(body.version)),
  'proto/*/drop': ({ path: [id] }) => dropProto(id),
  'proto/*/delete': ({ path: [id] }) => deleteProto(id),
  'proto/*/real': ({ path: [id], body }) => {
    const { game, talk: made } = makeReal(id, word(body, 'name'), { engine: word(body, 'engine') || undefined, version: word(body, 'version') || undefined, split: body.split !== false });
    return { game, talk: made.id };
  },
};

/** 주소를 표에서 찾는다. *는 한 칸 */
function find(table: Record<string, Handler>, parts: string[]): { handler: Handler; path: string[] } | undefined {
  const matches = Object.entries(table).map(([pattern, handler]) => ({ pattern: pattern.split('/'), handler }))
    .filter(({ pattern }) => pattern.length === parts.length && pattern.every((part, index) => part === '*' || part === parts[index]))
    .sort((a, b) => a.pattern.filter((part) => part === '*').length - b.pattern.filter((part) => part === '*').length);
  const [first] = matches;
  return first ? { handler: first.handler, path: parts.filter((_, index) => first.pattern[index] === '*').map(decodeURIComponent) } : undefined;
}

function sendFile(response: ServerResponse, root: string, path: string): void {
  const file = normalize(join(root, path));
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': file.endsWith('.woff2') ? 'max-age=86400' : 'no-store' });
  createReadStream(file).pipe(response);
}

async function readBody(request: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 40_000_000) throw new Problem('크기 제한 초과');
    chunks.push(chunk as Buffer);
  }
  return size === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8')) as Body;
}

const listeners = new Set<ServerResponse>();

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const json = (status: number, value: unknown): void => void response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value ?? {}));
  try {
    // 다른 웹 페이지나 게임 코드가 이 서버를 부르지 못하게 막는다.
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.host ?? '')) return json(403, { error: '이 컴퓨터에서만 열 수 있음' });
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'api') {
      if (parts[1] === 'changes') {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }).write('data: hello\n\n');
        listeners.add(response);
        request.on('close', () => listeners.delete(response));
        return;
      }
      if (request.method === 'POST' && request.headers['x-atelio'] !== '1') return json(403, { error: '허용되지 않은 요청' });
      const found = find(request.method === 'POST' ? POST : GET, parts.slice(1));
      if (!found) return json(404, { error: '없는 주소' });
      const body = request.method === 'POST' ? await readBody(request) : {};
      const value = await found.handler({ body, path: found.path, query: url.searchParams });
      if (request.method === 'POST' && parts[3] !== 'window') tick(); // 창에 하는 부탁은 자주 오고 기록을 바꾸지 않는다.
      return json(200, value);
    }
    if (parts[0] === 'flow') return sendFile(response, join(findGame(decodeURIComponent(parts[1])).root, '.workflow'), parts.slice(2).map(decodeURIComponent).join('/'));
    if (parts[0] === 'template') return sendFile(response, ENGINES, `${decodeURIComponent(parts[1])}/templates/${decodeURIComponent(parts[2])}/cover.png`);
    // 게임이 보이는 자리는 엔진마다 다르다. 화면에 보낼 것은 이 파일 하나뿐이다.
    if (parts[0] === 'engine' && /^\w+$/.test(parts[1] ?? '') && parts[2] === 'seat.js') return sendFile(response, ENGINES, `${parts[1]}/seat.js`);
    if (parts[0] === 'engine' && parts[1] === 'window-seat.js') return sendFile(response, ENGINES, 'window-seat.js');
    if (parts[0] === 'proto-file') return sendFile(response, protoFolder(decodeURIComponent(parts[1] ?? '')), parts.slice(2).map(decodeURIComponent).join('/'));
    return sendFile(response, WEB, url.pathname === '/' ? 'index.html' : url.pathname);
  } catch (error) {
    const known = error instanceof Problem || error instanceof StartError || error instanceof ConfigError;
    if (!known) console.error(error);
    if (!response.headersSent) json(known ? 400 : 500, { error: (error as Error).message });
  }
});

// ---- 바뀐 것 알리기 ----

let seen = '';
const comparing = new Set<string>();

/** 합쳐진 작업의 전후 화면을 하나씩 찍는다. 창을 닫았다가 켜도 빠진 것부터 이어서 한다. */
function shootNext(game: Game): void {
  if (comparing.size > 0 || listGames().some(isWanted)) return;
  const next = taskViews(game).find(({ id, status, shots }) => status === 'done' && shots.length > 0 && !shots.some(({ before }) => before) && !comparing.has(`${game.id}/${id}`) && !failedShots.has(`${game.id}/${id}`));
  if (!next) return;
  const name = `${game.id}/${next.id}`;
  comparing.add(name);
  compareTask(game.root, configOf(game), next.id).then((made) => { if (made.length === 0) failedShots.add(name); }, (error: Error) => { failedShots.add(name); console.error(`${name} 전후 화면을 찍지 못함: ${error.message}`); })
    .finally(() => { comparing.delete(name); tick(); });
}
const failedShots = new Set<string>();

let last = 0;
function tick(): void {
  const parts: string[] = [];
  for (const game of listGames()) {
    try {
      parts.push(game.id, game.name, stampOf(game), openingOf(game) ?? '');
      buildAhead(game, headStamp(game));
      shootNext(game);
    } catch (error) {
      parts.push((error as Error).message);
    }
  }
  parts.push(meets(LOBBY).map(({ id, status, said, decided, progress, live, title, protos: made }) => [id, status, said.length, JSON.stringify(decided).length, progress, live?.length, title, made?.length].join()).join('\n'));
  shootProtos().then((made) => { if (made) tick(); }, (error: Error) => console.error(`프로토타입 그림을 찍지 못함: ${error.message}`));
  parts.push(...protos().map(({ id, status, progress, version, said, cover }) => [id, status, progress, version, said.length, cover].join()));
  const now = parts.join('\n');
  // 도는 동안에는 바뀐 기록이 없어도 지금 하는 일을 가끔 새로 보여 준다.
  const busy = listGames().some(({ root }) => runningLoop(root) !== undefined);
  if (now === seen && !(busy && Date.now() - last > 4000)) return;
  seen = now;
  last = Date.now();
  for (const listener of listeners) listener.write('data: changed\n\n');
}

function resume(starting: boolean): void {
  for (const game of listGames()) {
    try {
      if (starting) resumeSetup(game);
      resumeFeedback(game, starting);
      resumeTalks(game, starting);
      resumeMeets(game, starting);
      resumeMap(game, starting);
      // 잠금 파일이 남았는데 프로세스가 없으면 도중에 꺼진 것이다.
      if (starting && existsSync(join(game.root, '.workflow/loop.lock')) && !runningLoop(game.root) && hasReadyWork(game)) startLoop(game).catch((error: Error) => console.error(error.message));
    } catch (error) {
      console.error(`${game.id}: ${(error as Error).message}`);
    }
  }
  resumeMeets(LOBBY, starting);
  resumeProtos(starting);
}

const quit = async (): Promise<void> => {
  stopAll();
  await Promise.race([stopGames(), new Promise((done) => { setTimeout(done, 3000); })]);
  process.exit(0);
};
process.on('SIGINT', quit).on('SIGTERM', quit);
// 앱이 강제로 꺼져도 서버가 남지 않게, 입력이 끊기는 것을 앱이 끝난 신호로 쓴다.
if (process.env.ATELIO_CHILD) process.stdin.on('end', quit).on('error', quit).resume();

const port = Number(process.env.ATELIO_PORT ?? 4700);
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `ATELIO-ERROR ${port}번 포트를 이미 쓰고 있음` : `ATELIO-ERROR ${error.message}`);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`ATELIO http://127.0.0.1:${port}/`);
  resume(true);
  setInterval(tick, 1000);
  setInterval(() => resume(false), 15_000);
});
