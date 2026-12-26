// 화면 글은 말을 걸지 않는다. 짧은 이름, 상태, 숫자로 쓴다. 나와 주고받는 회의 대화만 말하듯이 해도 된다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '../..');
const PLACES = ['app/web', 'app/server', 'app/desktop', 'engines', 'kit/loop'];
/** 말끝의 "요", "니다", "까?". "요약"이나 "요청"처럼 뒤에 글자가 이어지면 아니다. */
const TALK = /[가-힣](?:요|니다|까\?|나\?)(?=[\s.?!,…)\]'"`<‖’”·:]|\\n|\$\{|$)/g;

function files(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const path = join(folder, item.name);
    if (item.isDirectory()) return ['node_modules', 'vendor', 'parked'].includes(item.name) ? [] : files(path);
    return /\.(?:js|cjs|mjs|ts|html)$/.test(item.name) && !/\.test\./.test(item.name) ? [path] : [];
  });
}

/** 주석, 회의 대화의 예, AI에게 "이렇게 쓰지 말라"고 드는 예는 화면에 나오지 않는다. */
export function talking(text: string): string[] {
  return text.replace(/\/\*[\s\S]*?\*\//g, (whole) => whole.replace(/[^\n]/g, '')).split('\n').flatMap((line, index) => {
    if (/^\s*\/\//.test(line) || line.endsWith('// 회의 대화')) return [];
    const shown = line.replace(/\s\/\/ .*$/, '').replace(/"~[^"]+"/g, '');
    return [...shown.matchAll(TALK)].map((found) => `${index + 1}: …${shown.slice(Math.max(0, found.index - 24), found.index + 4)}`);
  });
}

test('화면 글, 오류, 알림에 "요"로 끝나는 말이 없다', () => {
  const found = PLACES.flatMap((place) => files(join(ROOT, place))).flatMap((path) => talking(readFileSync(path, 'utf8')).map((line) => `${relative(ROOT, path)}:${line}`));
  assert.deepEqual(found, [], `메모체로 고칠 것:\n${found.join('\n')}`);
});

test('말투 검사는 말끝만 잡는다', () => {
  assert.equal(talking("say('대기 작업이 없어요');").length, 1);
  assert.equal(talking('html`<p>무엇을 할까요?</p>`').length, 1);
  assert.equal(talking('`${count}개 남았어요 ${more}`').length, 1);
  assert.deepEqual(talking("say('요약'); say('변경 요청 입력'); // 이렇게 해요"), []);
});

test('화면에 나오는 것을 AI가 쓰는 자리마다 메모체로 쓰라고 이른다', () => {
  for (const path of ['app/server/meet.ts', 'app/server/talk.ts', 'app/server/fix.ts', 'app/server/proto.ts', 'kit/prompts/answer.md']) assert.match(readFileSync(join(ROOT, path), 'utf8'), /짧은 메모체로 쓴다/, path);
});
