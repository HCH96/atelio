import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError, crossCheck, parseConfig, ROLES } from './config.ts';

const template = join(import.meta.dirname, '../practice/template');
const sample = (file = 'workflow.config.json') => JSON.parse(readFileSync(join(template, file), 'utf8'));

function problems(change: (config: any) => void): string[] {
  const config = sample();
  change(config);
  try {
    parseConfig(JSON.stringify(config));
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
}

test('역할마다 AI와 모델을 따로 고를 수 있다', () => {
  const { roles } = parseConfig(JSON.stringify({
    ...sample(),
    roles: {
      implement: { provider: 'claude', model: 'a' },
      writeTests: { provider: 'codex', model: 'b', effort: 'high' },
      checkTests: { provider: 'claude', model: 'c', fallback: [{ provider: 'codex', model: 'd' }] },
      review: { provider: 'codex', model: 'e' },
    },
  }));
  assert.deepEqual(roles.implement, { provider: 'claude', model: 'a', fallback: [] });
  assert.deepEqual(roles.writeTests, { provider: 'codex', model: 'b', effort: 'high', fallback: [] });
  assert.deepEqual(roles.checkTests.fallback, [{ provider: 'codex', model: 'd' }]);
  assert.equal(roles.review.model, 'e');
});

test('연습 프로젝트의 기본 설정에는 다른 AI가 하나도 없다', () => {
  const { roles } = parseConfig(JSON.stringify(sample()));
  for (const role of ROLES) assert.ok([roles[role], ...roles[role].fallback].every(({ provider }) => provider === 'claude'));
});

test('질문에 답할 AI를 적지 않으면 리뷰의 AI가 맡는다', () => {
  const config = JSON.parse(JSON.stringify(sample()));
  delete config.roles.answer;
  assert.deepEqual(parseConfig(JSON.stringify(config)).roles.answer, parseConfig(JSON.stringify(config)).roles.review);
});

test('교차 검사가 얼마나 다른지 구분하고, 모든 역할이 같은 모델이어도 받아들인다', () => {
  const opus = { provider: 'claude', model: 'opus' } as const;
  assert.equal(crossCheck(opus, { provider: 'codex', model: 'x' }), '다른 AI');
  assert.equal(crossCheck(opus, { provider: 'claude', model: 'sonnet' }), '다른 모델');
  assert.equal(crossCheck(opus, opus), '같은 모델, 다른 세션');
  assert.deepEqual(problems((config) => { for (const role of ROLES) config.roles[role] = opus; }), []);
});

test('틀린 곳을 한 번에 모두 알린다', () => {
  assert.deepEqual(problems((config) => {
    config.slot = 2;
    config.slots = 0;
    config.maxAttempts = '3';
    delete config.docs.tasks;
    config.roles.review.provider = 'gemini';
    config.roles.implement.model = '';
    config.commands.checks = [];
  }), [
    'slot: 모르는 항목',
    'docs.tasks: 없음',
    'roles.implement.model: 빈칸이 아닌 글자여야 함',
    'roles.review.provider: claude, codex 중 하나여야 함',
    'slots: 1~8 사이의 정수여야 함',
    'maxAttempts: 1~10 사이의 정수여야 함',
    'commands.checks: 하나 이상 필요함. 검사 없이 합치지 않는다',
  ]);
});

test('프로젝트 폴더 밖을 가리키는 경로를 거절한다', () => {
  for (const path of ['../other/**', '/etc', 'C:/Users', 'src\\logic', './src', 'src/']) {
    assert.equal(problems((config) => { config.paths.editable = [path]; }).length, 1, path);
  }
});

test('슬롯이 여러 개면 화면 포트가 겹치지 않게 {port}를 요구한다', () => {
  const fixed = (slots: number) => problems((config) => {
    config.slots = slots;
    config.screen.start = 'npm run dev';
  });
  assert.match(fixed(2)[0], /^screen: .*\{port\}/);
  assert.deepEqual(fixed(1), []);
});

test('예전의 디스코드 설정은 윈도우 알림으로 읽는다', () => {
  assert.deepEqual(problems((config) => { config.notify = { type: 'discord', webhookEnv: 'HOOK' }; }), []);
  assert.equal(problems((config) => { config.notify = { type: 'slack' }; }).length, 1);
});

test('JSON이 깨졌으면 위치를 알린다', () => {
  assert.throws(() => parseConfig('{\n  "version": 1,,\n}'), (error) => error instanceof ConfigError && /JSON 형식이 아님 \(line 2/.test(error.message));
});

test('화면 비율은 네 가지만 받고, 비워도 된다', () => {
  assert.equal(parseConfig(JSON.stringify({ ...sample(), ratio: '9:16' })).ratio, '9:16');
  assert.equal(parseConfig(JSON.stringify(sample())).ratio, undefined);
  assert.ok(problems((config) => { config.ratio = '21:9'; }).some((line) => line.includes('ratio')));
});

test('검사의 설명과 게임별 기준은 비워도 되고, 틀리게 적으면 알린다', () => {
  assert.deepEqual(problems((config) => {
    config.commands.checks[0].about = '코드 모양';
    config.commands.checks[0].stops = [{ text: '외부 파일', rule: '외부 파일을 쓰지 않는다' }, { text: '틀린 문법' }];
    config.criteria = { review: ['계산과 그리기를 섞지 않았다'] };
  }), []);
  assert.deepEqual(problems((config) => { config.criteria = { implement: [], review: [''] }; }), ['criteria.implement: 모르는 항목', 'criteria.review[0]: 빈칸이 아닌 글자여야 함']);
});
