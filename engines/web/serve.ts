// 웹 게임을 앱 안에서 해 볼 수 있게 보여 준다. 화면을 멈추고 찍는 작은 스크립트만 끼워 넣고, 게임 파일은 바꾸지 않는다.
import { existsSync, readFileSync } from 'node:fs';
import { createServer, request as forward, type Server } from 'node:http';
import { join } from 'node:path';
import { knobsFor } from '../../app/server/tune.ts';
import { EngineProblem, type Opened, type OpenRequest } from '../common.ts';
import { driver } from './screen.ts';
import { patchCode, tuningScript } from './tune.ts';

const BRIDGE_FILE = join(import.meta.dirname, 'bridge.js');
const textOf = (file: string): string | undefined => (existsSync(file) ? readFileSync(file, 'utf8') : undefined);
const BRIDGE = '<script src="/__atelio/bridge.js"></script>';
const inject = (html: string, more = ''): string => (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (tag) => `${tag}${BRIDGE}${more}`) : `${BRIDGE}${more}${html}`);

function listen(server: Server, port: number): Promise<void> {
  return new Promise((done, fail) => {
    server.once('error', (error: NodeJS.ErrnoException) => fail(error.code === 'EADDRINUSE' ? new EngineProblem(`${port}번 포트를 다른 프로그램이 쓰고 있어 게임 시작 불가`) : error));
    server.listen(port, '127.0.0.1', done);
  });
}

/** 게임 서버 앞에 서서, 화면을 멈추고 찍는 작은 스크립트만 끼워 넣는다. 게임 파일은 바꾸지 않는다. */
export async function openGame({ game: { id }, root, config: { screen }, port, log, now }: OpenRequest): Promise<Opened> {
  if (!screen) throw new EngineProblem('화면 실행 설정 없음');
  const inner = await driver.start(screen, root, log).catch((error: Error) => { throw new EngineProblem(error.message); });
  const target = new URL(inner.url);
  const server = createServer((request, response) => {
    if (request.url === '/__atelio/bridge.js') return void response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(BRIDGE_FILE));
    const { 'accept-encoding': _, 'if-none-match': __, 'if-modified-since': ___, ...headers } = request.headers;
    const upstream = forward({ host: target.hostname, port: target.port, path: request.url, method: request.method, headers: { ...headers, host: target.host } }, (answer) => {
      const type = String(answer.headers['content-type'] ?? '');
      const page = type.includes('text/html');
      if (!page && !(now && type.includes('javascript') && knobsFor(id))) {
        response.writeHead(answer.statusCode ?? 502, { ...answer.headers, 'cache-control': 'no-store' });
        answer.pipe(response);
        return;
      }
      const chunks: Buffer[] = [];
      answer.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => {
        const { 'content-length': ____, ...rest } = answer.headers;
        const plain = Buffer.concat(chunks).toString('utf8');
        const text = now ? patchCode(id, request.url ?? '/', plain) : plain;
        response.writeHead(answer.statusCode ?? 502, { ...rest, 'cache-control': 'no-store' }).end(page ? inject(text, now ? tuningScript(id) : '') : text);
      });
    });
    upstream.on('error', () => { response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end('게임 서버 종료됨. ‘재시작’으로 다시 실행'); });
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

let protoServer: Promise<string> | undefined;
/** 프로토타입은 HTML 하나라 서버 하나가 모두 보여 준다. */
export function protoUrl(folderOf: (id: string) => string, port: number, id: string, version?: number): Promise<string> {
  protoServer ??= (async () => {
    await listen(createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://x');
      if (pathname === '/__atelio/bridge.js') return void response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(BRIDGE_FILE));
      const [, proto, file = 'index.html'] = /^\/([\w-]+)\/((?:index|v\d+)\.html)?$/.exec(pathname) ?? [];
      let html: string | undefined;
      try { html = proto ? textOf(join(folderOf(proto), file)) : undefined; } catch { html = undefined; } // 그사이 지운 것
      if (html === undefined) return void response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('없음');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(inject(html));
    }), port);
    return `http://127.0.0.1:${port}/`;
  })();
  protoServer.catch(() => { protoServer = undefined; });
  return protoServer.then((url) => `${url}${id}/${version ? `v${version}.html` : ''}`);
}
