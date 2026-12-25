// codex 명령을 흉내 낸다. 받은 폴더와 프롬프트를 남기고, 정해진 형식으로 답한다.
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
const prompt = readFileSync(0, 'utf8');
const { properties } = JSON.parse(readFileSync(after('--output-schema'), 'utf8'));
const review = 'conditions' in properties;
const folder = after('-C');
appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify({ prompt, review, model: after('-m'), folder, files: readdirSync(folder), cwd: process.cwd() })}\n`);

const id = /# 작업 (F\d+-\d+)/.exec(prompt)?.[1];
let answer = { conditions: [{ id: 'C1', pass: true, evidence: '파일:1' }], problems: [] };
if ('answers' in properties) {
  answer = { answers: [process.env.AI_ANSWERS ? { kind: 'technical', answer: 'a로 한다', reason: '명세에 있음', fixTests: false } : { kind: 'unsure', answer: '', reason: '명세에 없음', fixTests: false }] };
} else if ('questions' in properties && 'problems' in properties) {
  answer = { problems: [{ task: 'F02-01', detail: '콤보까지 저장됨' }], questions: [{ content: '예전 저장은?', recommendation: '이어받는다' }] };
} else if ('direction' in properties) {
  answer = { questions: [], direction: ['첫째'], risks: ['위험'], source: '원본', failure: '실패', alternatives: '대안', weakest: '약한 곳' };
} else if (!review) {
  const asked = prompt.includes('# 질문과 답');
  answer = { questions: asked ? [] : [{ content: '이름은?', recommendation: 'a' }], decisions: [], places: [], screens: [] };
  writeFileSync(join(folder, `src/logic/${id}.js`), 'export {};\n');
}
for (const line of [
  { type: 'thread.started', thread_id: `fake-${process.pid}` },
  { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(answer) } },
  { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 5, output_tokens: 1 } },
]) console.log(JSON.stringify(line));
