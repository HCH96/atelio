// 화면 글은 말을 걸지 않는다. 짧은 이름, 상태, 숫자로 쓴다. 나와 주고받는 회의 대화만 말하듯이 해도 된다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '../..');
const PLACES = ['app/web', 'app/server', 'app/desktop', 'engines', 'kit/loop'];
/** 말끝의 "요", "니다", "까?". "요약"이나 "요청"처럼 뒤에 글자가 이어지거나, "필요"면 아니다. */
const TALK = /[가-힣](?:(?<!필)요|니다|까\?|나\?)(?=[\s.?!,…)\]'"`<‖’”·:]|\\n|\$\{|$)/g;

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

/** 버튼과 이름은 개발 도구에서 쓰는 짧은 명사로. 같은 동작은 어느 화면에서든 같은 말. 왼쪽이 다시 나오면 오른쪽으로 바꾼다. */
const SHORT: Record<string, string> = {
  '피드백': '수정 요청', '내 차례': '확인 필요', '여는 중': '불러오는 중', '읽는 중': '불러오는 중', '처음부터 다시': '재시작', '다시 켜기': '재시작', '취소하고 계속': '취소', '직접 맞추기': '값 조정', '이대로 수정': '수정 승인', '다른 방법 요청': '다른 방법', '수정 안 함': '무시', '달라진 장면': '변경 장면',
  '다시 해 보기': '다시 재생', '해 보기': '플레이', '함께 발견한': '관련 문제', '다시 하기': '재시도', '되살리기': '복구', '버리기': '삭제', '지우기': '삭제', '이야기하기': '대화', '고치기': '편집', '전부 보기': '전체 보기', '그래도 보기': '표시',
  '정해진 것': '결정 사항', '넘긴 것': '전달됨', '넘기기': '전달', '지금 규칙': '규칙', '정한 이유': '결정 이유', '바뀐 코드': '변경 코드', '작업만 빼기': 'AI로 되돌리기', '다시 넣기': '다시 적용', '에서 빼기': '에서 제거', '고르기': '선택', '해볼 것': '확인 항목', '회의로 가기': '회의 보기', '저장하기': '저장', '점검하기': '점검', '답하기': '답변', '직접 적기': '직접 입력',
};
test('버튼과 메뉴에 풀어 쓴 말이 다시 생기지 않는다', () => {
  const shown = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !/^\s*\/\//.test(line)).map((line) => line.replace(/\s\/\/ .*$/, '')).join('\n');
  // fake.js는 회의와 기획 글을 흉내 낸 것이라 사람이 한 말이 들어 있다.
  const paths = [...files(join(ROOT, 'app/web')).filter((path) => !path.endsWith('fake.js')), join(ROOT, 'engines/window-seat.js')];
  const found = paths.flatMap((path) => Object.entries(SHORT).filter(([old]) => shown(readFileSync(path, 'utf8')).includes(old)).map(([old, now]) => `${relative(ROOT, path)}: ${old} → ${now}`));
  assert.deepEqual(found, []);
});
