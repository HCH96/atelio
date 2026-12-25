// 게임을 켠다. 만들고 찾는 일은 projects.ts가 한다.
import { readFileSync, statSync } from 'node:fs';
import { createServer, request as forward, type Server } from 'node:http';
import { join } from 'node:path';
import { loadConfig, type Config } from '../../kit/loop/config.ts';
import { startScreen } from '../../kit/loop/screen.ts';
import { HOME, Problem, PROTOS, readJson, readText, ROOT, writeJson } from './files.ts';
import type { Game } from './projects.ts';
import { patchCode, tuningOf, tuningScript } from './tune.ts';

export { findGame, listGames, type Game } from './projects.ts';

const configs = new Map<string, { at: number; config: Config }>();
/** 설정은 파일이 바뀌었을 때만 다시 읽는다. */
export function configOf({ root }: Game): Config {
  const at = statSync(join(root, 'workflow.config.json')).mtimeMs;
  const known = configs.get(root);
  if (known?.at === at) return known.config;
  const config = loadConfig(root);
  configs.set(root, { at, config });
  return config;
}

// ---- 켜기 ----

/** 저장값(localStorage)은 주소마다 따로라, 게임마다 늘 같은 포트를 쓴다. */
function portOf(key: string): number {
  const file = join(HOME, 'ports.json');
  const ports = readJson<Record<string, number>>(file) ?? {};
  if (!ports[key]) {
    const base = Number(process.env.ATELIO_PORT ?? 4700);
    ports[key] = Math.max(base, ...Object.values(ports)) + 1;
    writeJson(file, ports);
  }
  return ports[key];
}

interface Running { url: string; stop: () => Promise<void> }
const playing = new Map<string, Promise<Running>>();

const BRIDGE = '<script src="/__atelio/bridge.js"></script>';
const inject = (html: string, more = ''): string => (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (tag) => `${tag}${BRIDGE}${more}`) : `${BRIDGE}${more}${html}`);

function listen(server: Server, port: number): Promise<void> {
  return new Promise((done, fail) => {
    server.once('error', (error: NodeJS.ErrnoException) => fail(error.code === 'EADDRINUSE' ? new Problem(`${port}번 포트를 다른 프로그램이 쓰고 있어 게임을 켤 수 없음`) : error));
    server.listen(port, '127.0.0.1', done);
  });
}

/** 게임 서버 앞에 서서, 화면을 멈추고 찍는 작은 스크립트만 끼워 넣는다. 게임 파일은 바꾸지 않는다. */
async function openGame(game: Game): Promise<Running> {
  const { screen } = configOf(game);
  if (!screen) throw new Problem('이 게임의 설정에 화면을 켜는 방법이 없어요');
  const inner = await startScreen(screen, game.root, join(game.root, '.workflow/logs/play.log')).catch((error: Error) => { throw new Problem(error.message); });
  const target = new URL(inner.url);
  const port = portOf(game.id);
  const server = createServer((request, response) => {
    if (request.url === '/__atelio/bridge.js') return void response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(join(ROOT, 'app/web/bridge.js')));
    const { 'accept-encoding': _, 'if-none-match': __, 'if-modified-since': ___, ...headers } = request.headers;
    const upstream = forward({ host: target.hostname, port: target.port, path: request.url, method: request.method, headers: { ...headers, host: target.host } }, (answer) => {
      const type = String(answer.headers['content-type'] ?? '');
      const page = type.includes('text/html');
      if (!page && !(type.includes('javascript') && tuningOf(game))) {
        response.writeHead(answer.statusCode ?? 502, { ...answer.headers, 'cache-control': 'no-store' });
        answer.pipe(response);
        return;
      }
      const chunks: Buffer[] = [];
      answer.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => {
        const { 'content-length': ____, ...rest } = answer.headers;
        const text = patchCode(game, request.url ?? '/', Buffer.concat(chunks).toString('utf8'));
        response.writeHead(answer.statusCode ?? 502, { ...rest, 'cache-control': 'no-store' }).end(page ? inject(text, tuningScript(game)) : text);
      });
    });
    upstream.on('error', () => { response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end('게임 서버가 꺼졌어요. 다시 켜 주세요.'); });
    request.pipe(upstream);
  });
  try {
    await listen(server, port);
  } catch (error) {
    await inner.stop();
    throw error;
  }
  return { url: `http://127.0.0.1:${port}/`, stop: async () => { server.closeAllConnections(); server.close(); await inner.stop(); } };
}

export async function play(game: Game): Promise<string> {
  let opened = playing.get(game.id);
  if (opened) {
    const { url, stop } = await opened;
    const alive = await fetch(url, { signal: AbortSignal.timeout(3000) }).then(({ status }) => status !== 502, () => false);
    if (alive) return url;
    playing.delete(game.id);
    await stop().catch(() => {});
  }
  opened = openGame(game);
  playing.set(game.id, opened);
  opened.catch(() => playing.delete(game.id));
  return (await opened).url;
}

let protoServer: Promise<string> | undefined;
/** 프로토타입은 HTML 하나라 서버 하나가 모두 보여 준다. */
export function protoUrl(id: string, version?: number): Promise<string> {
  protoServer ??= (async () => {
    const port = portOf('프로토타입');
    await listen(createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://x');
      if (pathname === '/__atelio/bridge.js') return void response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(join(ROOT, 'app/web/bridge.js')));
      const [, proto, file = 'index.html'] = /^\/([\w-]+)\/((?:index|v\d+)\.html)?$/.exec(pathname) ?? [];
      const html = proto ? readText(join(PROTOS, proto, file)) : undefined;
      if (html === undefined) return void response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('아직 없어요');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(inject(html));
    }), port);
    return `http://127.0.0.1:${port}/`;
  })();
  protoServer.catch(() => { protoServer = undefined; });
  return protoServer.then((url) => `${url}${id}/${version ? `v${version}.html` : ''}`);
}

export async function stopGames(): Promise<void> {
  await Promise.allSettled([...playing.values()].map(async (opened) => (await opened).stop()));
}
