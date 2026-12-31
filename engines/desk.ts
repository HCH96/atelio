// 구현 AI와 에디터 사이의 창구. 허락한 도구만 보여 주고, 에디터가 꺼져 있으면 켠다. 루프가 구현 AI의 MCP 서버로 적어 준다.
// 사용법: node desk.ts <엔진> <게임 폴더>
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { deskOf, EDITOR_LOG, wake, type Told, type Tool } from './editing.ts';

const [engine, folder] = process.argv.slice(2);
const desk = await deskOf(engine);
const log = (text: string): void => { mkdirSync(join(folder, dirname(EDITOR_LOG)), { recursive: true }); appendFileSync(join(folder, EDITOR_LOG), `${new Date().toLocaleTimeString('sv')} ${text}\n`); };
const send = (message: object): void => { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`); };
let shown: Tool[] | undefined;
const list = async (): Promise<Tool[]> => (shown ??= await desk.tools(folder, await wake(engine, folder, log)));
const RETRY: Tool = { name: 'editor_start', description: '에디터가 켜지지 않았다. 이유를 고친 뒤 부르면 다시 켠다.', inputSchema: { type: 'object', properties: {} } };
const use = async (name: string, args: Record<string, unknown>): Promise<Told> => {
  if (name === RETRY.name) { const tools = await list(); send({ method: 'notifications/tools/list_changed' }); return { content: [{ type: 'text', text: `켜짐. 도구: ${tools.map((tool) => tool.name).join(', ')}` }] }; }
  // 보여 주지 않은 도구는 이름을 알아도 쓸 수 없다.
  if (!(await list()).some((tool) => tool.name === name)) return { content: [{ type: 'text', text: `없거나 쓸 수 없게 막은 도구: ${name}` }], isError: true };
  return desk.call(folder, await wake(engine, folder, log), name, args);
};
const answer = async (method: string, params: Record<string, any>): Promise<object | undefined> => {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'atelio-editor', version: '1' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: await list().catch((error: Error) => { log(`켜지 못함: ${error.message}`); return [{ ...RETRY, description: `${RETRY.description}\n이유: ${error.message}`.slice(0, 1500) }]; }) };
  if (method !== 'tools/call') return undefined;
  const began = Date.now();
  const told = await use(params.name, params.arguments ?? {}).catch((error: Error): Told => ({ content: [{ type: 'text', text: error.message }], isError: true }));
  log(`${told.isError ? '실패' : '함'} ${params.name} ${JSON.stringify(params.arguments ?? {}).slice(0, 300)} (${Date.now() - began}ms)${told.isError ? ` ${told.content.map(({ text = '' }) => text).join(' ').slice(0, 300)}` : ''}`);
  return told;
};
// 에디터는 한 번에 하나씩 받는다. 부른 순서대로 한다.
let line = Promise.resolve();
for await (const text of createInterface({ input: process.stdin })) {
  const { id, method, params = {} } = JSON.parse(text) as { id?: number | string; method: string; params?: Record<string, any> };
  if (id === undefined) continue;
  line = line.then(async () => {
    const result = await answer(method, params);
    send(result ? { id, result } : { id, error: { code: -32601, message: `모르는 요청: ${method}` } });
  });
}
await line;
process.exit(0); // 에디터와 이어진 프로그램이 남아 있으면 스스로 끝나지 않는다.
