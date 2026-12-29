// 지어낸 내용. 주소에 ?fake를 붙이면 서버 대신 이것으로 그린다. 화면의 흐름과 크기를 보고 사진을 찍을 때만 쓴다.
const MIN = 60_000;
const now = Date.now();
const before = (minutes) => now - minutes * MIN;
const stages = (at, wait) => ['테스트 작성', '테스트 점검', '구현', '자동 검사', '리뷰', '합치기'].map((name, index) => ({ step: name, name, state: index < at ? 'done' : index === at ? (wait ? 'wait' : 'now') : 'todo' }));
const task = (id, title, category, grade, status, more = {}) => ({ id, title, category, feature: id.split('-')[0], grade, gradeReason: '한 기능 안에서 새 규칙을 더함', status, line: '', stages: stages(status === 'done' ? 6 : more.at ?? 2, status !== 'running'), waits: [], depends: [], attempts: 1, shots: [], ...more });

const tasks = [
  task('F14-01', '등대지기 의뢰 세 개를 게시판에 띄우기', '퀘스트', 'normal', 'running', { at: 2, from: before(4), until: now + 3 * MIN }),
  task('F09-04', '쓰러질 때 뒤로 밀리는 거리 줄이기', '전투', 'light', 'running', { at: 4, from: before(2), cause: '처음에 생각하지 못함' }),
  task('F14-02', '의뢰를 끝내면 기름 보상 주기', '퀘스트', 'normal', 'ask', { at: 2, depends: ['F14-01'] }),
  task('F14-03', '의뢰 진행을 저장하고 다시 불러오기', '퀘스트', 'heavy', 'plan', { at: 0 }),
  task('F11-02', '안개 낀 밤에 등불 반경 줄이기', '여정', 'normal', 'stuck', { at: 3, attempts: 3 }),
  task('F14-04', '의뢰 완료 소리와 짧은 연출', '퀘스트', 'light', 'queued', { waits: ['F14-02'], depends: ['F14-02'] }),
  task('F12-03', '상인이 파는 물건을 하루마다 바꾸기', '성장', 'normal', 'queued'),
  task('F03-01', '기름이 다 닳으면 느려지기', '여정', 'normal', 'done', { doneAt: before(35) }),
  task('F09-03', '구르기로 피한 직후 반격 세기 올리기', '전투', 'light', 'done', { doneAt: before(140) }),
  task('F02-02', '등불 심지를 올리면 밝아지고 빨리 닳기', '여정', 'normal', 'done', { doneAt: before(60 * 26) }),
];
const plans = [
  { id: 'p1', category: '여정', tasks: [], kind: 'feature', title: '날씨에 따라 달라지는 적', status: 'ready', at: before(6) },
  { id: 'p2', category: '전투', tasks: [], kind: 'fix', title: '구르기 뒤 반격이 너무 늦게 나감', status: 'asking', at: before(12) },
  { id: 'p3', category: '', tasks: [], kind: 'feature', title: '낚시로 기름 물고기 잡기', status: 'thinking', at: before(1) },
  { id: 'p4', category: '퀘스트', tasks: ['F14-01', 'F14-02', 'F14-03', 'F14-04', 'F12-02'], kind: 'feature', title: '등대지기 의뢰 게시판', status: 'approved', at: before(60) },
  { id: 'p5', category: '전투', tasks: ['F09-04', 'F09-03'], kind: 'fix', title: '쓰러질 때 너무 멀리 밀림', status: 'approved', at: before(75) },
];
/** 프로파일링. 루프 네 번과 작업 여덟 개의 기록 */
function profiling() {
  const SEC = 1000;
  const list = [['F14-02', '의뢰를 끝내면 기름 보상 주기', 512, 3_620_000], ['F14-03', '의뢰 진행을 저장하고 다시 불러오기', 430, 2_940_000], ['F14-01', '등대지기 의뢰 세 개를 게시판에 띄우기', 214, 1_010_000], ['F11-02', '안개 낀 밤에 등불 반경 줄이기', 188, 820_000], ['F02-02', '등불 심지를 올리면 밝아지고 빨리 닳기', 171, 760_000], ['F03-01', '기름이 다 닳으면 느려지기', 150, 540_000], ['F09-04', '쓰러질 때 뒤로 밀리는 거리 줄이기', 64, 230_000], ['F09-03', '구르기로 피한 직후 반격 세기 올리기', 58, 190_000]];
  const parts = [['write-tests', '테스트 작성', 150], ['check-tests', '테스트 점검', 48], ['implement', '구현', 140], ['answer', '질문 답변', 20, true], ['write-tests', '테스트 작성', 32, true], ['check-tests', '테스트 점검', 41, true], ['implement', '구현', 37, true], ['checks', '자동 검사', 3], ['review', '리뷰', 39], ['merge', '합치기', 2]].map(([step, name, time, redo]) => ({ step, name, time: time * SEC, ...(redo ? { redo } : {}) }));
  const jobs = Object.fromEntries(list.map(([id, title, time, used], index) => [id, { id, title, time: time * SEC, tokens: used, wait: index < 2 ? 260 * SEC : 0, need: index < 2 ? [{ id: 'F14-01', title: '등대지기 의뢰 세 개를 게시판에 띄우기' }] : [], redo: index === 0 ? 130 * SEC : 0, why: index === 0 ? '잘못된 테스트' : '', parts: index === 0 ? parts : parts.filter(({ redo }) => !redo) }]));
  const run = (back, long, seats, more = {}) => { const start = before(back); const row = (some) => some.map(([id, from, to]) => ({ id, title: jobs[id].title, start: start + from * SEC, end: start + to * SEC })); return { start, end: start + long * SEC, slots: 2, tasks: seats.flat().length, idle: 0, lost: { order: 0, human: 0, files: 0, none: 0 }, rows: seats.map(row), waited: [], ...more }; };
  const runs = [
    run(40, 1160, [[['F14-01', 2, 216], ['F14-02', 217, 729], ['F14-03', 730, 1160]], [['F09-04', 2, 66]]], { idle: 1090 * SEC, lost: { order: 660 * SEC, human: 0, files: 0, none: 430 * SEC }, least: 660 * SEC, waited: [{ id: 'F14-03', title: jobs['F14-03'].title, time: 729 * SEC, need: [{ id: 'F14-02', title: jobs['F14-02'].title }] }, { id: 'F14-02', title: jobs['F14-02'].title, time: 216 * SEC, need: [{ id: 'F14-01', title: jobs['F14-01'].title }] }] }),
    run(150, 60, [[['F09-03', 1, 59]], []], { idle: 58 * SEC, lost: { order: 0, human: 0, files: 0, none: 58 * SEC } }), run(60 * 26, 190, [[['F11-02', 1, 189]], [['F02-02', 1, 172]]]), run(60 * 30, 152, [[['F03-01', 1, 151]], []], { idle: 150 * SEC, lost: { order: 0, human: 0, files: 0, none: 150 * SEC } }),
  ];
  const steps = [['write-tests', '테스트 작성', 'Opus', 560, 2_900_000], ['check-tests', '테스트 점검', 'Sonnet', 210, 190_000], ['implement', '구현', 'Opus', 830, 6_610_000], ['checks', '자동 검사', '', 14, 0], ['review', '리뷰', 'Opus', 150, 300_000], ['merge', '합치기', '', 6, 0], ['answer', '질문 답변', 'Opus', 20, 110_000]];
  return {
    period: 'all', since: '12월 25일부터', total: { time: 1790 * SEC, ran: 1562 * SEC, tokens: 13_640_000, merged: 7, tasks: 8, each: { time: 224 * SEC, tokens: 1_264_000 } }, jobs,
    todo: [
      { key: 'files|js/quest.js', where: '병목', title: '같은 파일 때문에 한 번에 1개씩만 실행', note: '작업 4개 중 3개가 `quest.js` 수정', value: '11분', what: ['동시에 2개까지 돌릴 수 있는데, 26분 중 11분은 1개만 실행.'], why: ['가장 오래 기다린 루프의 작업 4개 중 3개가 `quest.js` 수정. 같은 파일을 고치는 작업은 동시에 실행 불가.'], table: { head: ['여러 작업이 고친 파일', '작업'], rows: [{ cells: ['`js/quest.js`', '3개'], hot: [1] }, { cells: ['`js/save.js`', '2개'], hot: [] }] }, page: { to: 'runs', act: '동시 실행 보기' }, fix: { kind: 'meet', text: '`quest.js`를 역할별 파일로 나누기. 이후 서로 다른 파일을 고치는 작업은 동시에 실행 가능', draft: 'js/quest.js를 역할별 파일로 나누고 싶어. 게임 동작은 그대로 두고 어떻게 나누면 좋을지 정하자.' } }, // 회의 대화
      { key: 'big|F14-02,F14-03', where: '토큰', title: '너무 크게 나뉜 작업 2개', note: '확인 항목 18개, 15개 (보통 6개)', value: '토큰 656만', what: ['작업 2개가 토큰 656만 사용. 작업 8개가 쓴 토큰의 65%.'], why: [], table: { head: ['작업', '확인 항목', '고칠 파일', '토큰'], rows: [{ id: 'F14-02', cells: ['의뢰를 끝내면 기름 보상 주기', '18개', '7개', '362만'], hot: [1, 2] }, { id: 'F14-03', cells: ['의뢰 진행을 저장하고 다시 불러오기', '15개', '3개', '294만'], hot: [1] }, { cells: ['보통 작업', '6개', '2개', '79만'], hot: [], dim: true }] }, page: { to: 'tokens', act: '토큰 보기' }, fix: { kind: 'rule', text: '다음부터 더 작게 나누도록 게임 규칙에 추가', draft: '작업 하나의 확인 항목은 9개까지로 하고, 넘으면 작업을 나눈다.' } },
      { key: 'test|F14-02@1', where: '검증', title: '틀린 테스트가 점검을 통과', note: '의뢰를 끝내면 기름 보상 주기', value: '토큰 72만', what: [], why: [], cost: '2분 10초, 토큰 72만', task: 'F14-02', ask: true, told: { at: before(20), what: '의뢰 보상으로 기름이 늘었는지 보는 테스트가 보상을 받기 전에 기름을 잼. 맞게 만든 게임도 계속 실패함.', why: '의뢰를 끝낸 뒤 보상이 들어올 때까지의 시간을 빼먹음.', before: 'wait(0.1)', after: 'wait(1)', rule: '결과를 재는 순간이 그 결과가 나온 뒤인지 시간을 계산해 확인한다.' }, fix: { kind: 'criteria', step: 'checkTests', text: '다음부터 걸러내도록 테스트 점검 기준에 추가', draft: '' } },
    ],
    past: [{ key: 'human|1', at: before(60 * 20), how: 'skipped', where: '병목', title: '내 답을 기다리며 멈춘 작업', note: '31분 중 12분 대기', value: '12분' }, { key: 'review|F09-04', at: before(60 * 44), how: 'fixed', where: '검증', title: '리뷰가 놓친 구현 실수 1개', note: '완성 후 발견해 다시 고침', value: '1개', text: '명세의 숫자와 예외를 코드와 하나씩 대조한다.' }],
    watch: [{ where: '검증', title: '리뷰가 걸러낸 문제 0개', note: '필요한 단계인지는 20번 실행 후 판단', value: '6 / 20번' }, { where: '검증', title: '작동 시험을 안 한 자동 검사 1개', note: '화면 분리', value: '시험 필요', trial: true }],
    fine: [{ title: '내 답 대기', note: '총 9분, 가장 긴 대기 3분 20초' }, { title: '같은 단계 반복 실패', note: '3번 이상 실패한 작업 없음' }, { title: '자동 검사 비용', note: '11번에 14초, 토큰 0' }],
    tokens: { all: 13_640_000, plan: 3_530_000, work: 10_110_000, again: 850_000, reused: 78, usual: 790_000, steps: [{ id: 'talk', name: '기획', note: '회의, 명세, 작업 나누기', tokens: 3_530_000 }, ...steps.filter(([, , model]) => model).map(([id, name, note, , used]) => ({ id, name, note, tokens: used }))], tasks: list.map(([id, title, , used], index) => ({ id, title, tokens: used, big: index < 2 })), redo: [{ task: 'F14-02', title: jobs['F14-02'].title, why: '잘못된 테스트', tokens: 720_000, time: 130 * SEC }, { task: 'F14-03', title: jobs['F14-03'].title, why: '테스트 점검 실패', tokens: 130_000, time: 84 * SEC }] },
    slow: { ran: 1562 * SEC, loops: 4, slots: 2, idle: 1298 * SEC, why: [{ id: 'order', name: '앞 작업 대기', time: 660 * SEC }, { id: 'none', name: '남은 작업 없음', time: 638 * SEC }], main: { kind: 'order', name: '작업 순서', time: 660 * SEC }, time: 1790 * SEC, usual: 180 * SEC, steps: steps.map(([id, name, , time]) => ({ id, name, time: time * SEC })), tasks: list.map(([id, title, time], index) => ({ id, title, time: time * SEC, big: index < 2 })), runs },
    check: {
      caught: 1, missed: 1, time: 374 * SEC, tokens: 490_000, fixes: 4, causes: [['처음에 생각하지 못함', 3], ['모호한 명세', 1], ['구현 실수', 0], ['테스트 누락', 0], ['특정 환경 문제', 0]].map(([name, count]) => ({ name, count })),
      judges: [['check-tests', '테스트 점검', 7, 1, 1, 210, 190_000, 'bad', '기준 보강'], ['checks', '자동 검사', 11, 0, 0, 14, 0, 'warn', '시험 필요'], ['review', '리뷰', 6, 0, 0, 150, 300_000, '', '기록 부족']].map(([id, name, count, caught, missed, time, used, tone, verdict]) => ({ id, name, runs: count, caught, missed, time: time * SEC, tokens: used, tone, verdict })),
      items: [{ caught: false, step: '테스트 점검', task: 'F14-02', title: jobs['F14-02'].title, reason: 'C3 테스트가 보상을 받기 전에 기름을 세어, 올바르게 구현해도 실패한다.', at: before(30) }, { caught: true, step: '테스트 점검', task: 'F14-03', title: jobs['F14-03'].title, reason: 'C2 테스트가 저장 파일의 모양을 직접 비교한다.', at: before(20) }],
      trials: [{ name: '규칙', type: 'static', stops: ['문법 오류', '`index.html`에 없는 스크립트', '외부 파일 로드'], able: true, trial: { at: before(12), took: 1200, items: ['문법 오류', '`index.html`에 없는 스크립트', '외부 파일 로드'].map((what) => ({ what, result: 'caught' })) } }, { name: '화면 분리', type: 'static', stops: ['로직 코드의 화면 직접 접근'], able: true }, { name: '테스트', type: 'test', stops: ['기존 기능의 동작 오류'], able: true, trial: { at: before(12), took: 12_400, shaky: { runs: 8, failed: 3, tests: ['C2 안개 속에서는 등불 반경이 절반'] }, items: [['js/oil.js', 41, 'if (oil <= 0) slow();', 'if (oil > 0) slow();', 'caught'], ['js/lamp.js', 88, 'if (wick > 1 && lit) burn(2);', 'if (wick > 1 || lit) burn(2);', 'missed']].map(([file, line, old, now, result]) => ({ what: `${file} ${line}행`, file, line, before: old, after: now, result })) } }],
    },
  };
}

const meets = [
  { id: 'm1', title: '중반이 늘어지는 이유', status: 'asking', at: before(3), open: 2 },
  { id: 'm2', title: '반격 판정 이야기', status: 'ready', at: before(40), open: 0, about: { kind: 'feature', id: 'F09', title: '구르기와 반격' } },
  { id: 'm3', title: '상점을 언제 열까', status: 'ready', at: before(60 * 5), open: 1 },
  { id: 'm4', title: '저장 버전을 올려야 하나', status: 'ready', at: before(60 * 30), open: 0, about: { kind: 'task', id: 'F14-03', title: '의뢰 진행을 저장하고 다시 불러오기' } },
];
const ruleTalks = [
  { id: 'm9', title: '화면과 로직 분리', status: 'ready', at: before(60 * 7), open: 0, last: '지금은 규칙에도 검사에도 없음', offer: 2, about: { kind: 'rules', id: '규칙', title: '게임 전체 규칙' } },
  { id: 'm12', title: '적 능력치 위치', status: 'ready', at: before(60 * 50), open: 0, last: '데이터 파일에만 적는 규칙', offer: 0, about: { kind: 'rules', id: '규칙', title: '게임 전체 규칙' } },
];
const state = {
  id: 'lamp', name: '등대지기', ratio: '16:9', tasks, plans, meets, ruleTalks, feedback: [], dropped: [], talks: [], notify: 'windows',
  toTry: [{ id: 'f03', name: '기름이 다 닳으면 느려지기', tasks: ['F03-01'], items: [{ text: '기름 0에서 걸음 느려짐', state: null }] }],
  engine: { id: 'web', can: { scene: true, past: true, numbers: true } }, setup: { done: true, checks: [] }, loop: { running: true }, slots: 2, asked: ['F03-01', 'F02-02'], names: { F02: { name: '등불과 기름', category: '여정' }, F03: { name: '낮과 밤', category: '여정' }, F09: { name: '구르기와 반격', category: '전투' }, F11: { name: '안개', category: '여정' }, F12: { name: '떠돌이 상인', category: '성장' }, F14: { name: '의뢰 게시판', category: '퀘스트' } },
};
/** 다 끝난 게임. 묶음이 쌓였을 때와 확인할 것이 없을 때를 본다. */
const past = (id, title, category, days, minutes) => task(id, title, category, 'normal', 'done', { doneAt: before(days * 1440 + minutes) });
const ended = [
  ...[['조각을 끌어 놓기', '조작'], ['맞는 자리에서 딱 붙이기', '조작'], ['다 맞추면 빛나게 하기', '화면'], ['틀린 자리에서 되돌아가기', '조작']].map(([title, category], index) => past(`F01-0${index + 1}`, title, category, 0, 40 + index * 22)),
  ...Array.from({ length: 13 }, (_, index) => past(`F02-${String(index + 1).padStart(2, '0')}`, ['조각 테두리를 더 또렷하게 하기', '소리가 겹쳐 커지지 않게 하기', '작은 화면에서 조각이 잘리지 않고 끝까지 다 보이게 조각판 크기를 맞추기'][index % 3], ['화면', '소리', '조작'][index % 3], 1 + Math.floor(index / 4), 30 + index * 9)),
  ...[['그림 열두 장 더하기', '그림'], ['그림 고르는 화면', '화면']].map(([title, category], index) => past(`F03-0${index + 1}`, title, category, 3, 90 + index * 35)), ...[['하루 한 판', '모드'], ['연속 기록 남기기', '저장']].map(([title, category], index) => past(`F04-0${index + 1}`, title, category, 6, 20 + index * 50))];
const calm = { ...state, id: 'puzzle', name: '칸 퍼즐', tasks: ended, meets: [], ruleTalks: [], toTry: [], loop: { running: false }, asked: ended.filter(({ feature }) => feature === 'F02').map(({ id }) => id),
  plans: [['q1', '조각 맞추기', '조작', 'F01', 0], ['q2', '그림 묶음', '그림', 'F03', 3], ['q3', '오늘의 퍼즐', '모드', 'F04', 6]].map(([id, title, category, of, days]) => ({ id, kind: 'feature', title, category, status: 'approved', at: before(days * 1440 + 200), tasks: ended.filter(({ feature }) => feature === of).map((one) => one.id) })) };
const home = { games: [{ id: 'lamp', name: '등대지기', needs: 5, running: true, left: 7 }, { id: 'puzzle', name: '칸 퍼즐', needs: 0, running: false, left: 0 }], projects: [{ id: 'lamp', name: '등대지기', root: 'D:\\games\\lampkeeper', found: true, openedAt: before(2) }, { id: 'puzzle', name: '칸 퍼즐', root: 'D:\\games\\tile-puzzle', found: true, openedAt: before(3000) }], protos: [], usage: { fiveHour: { used: .74, resetsAt: now + 80 * MIN }, week: { used: .41, resetsAt: now + 5000 * MIN } } };

const talk = { id: 'm1', title: '중반이 늘어지는 이유', status: 'asking', decided: [
  { id: 'd1', text: '안개 낀 밤에는 날개 달린 적이 두 배로 나온다', why: '날씨가 바뀌어도 싸우는 방법이 그대로라서', hint: 'feature' },
  { id: 'd2', text: '반격 입력을 구르기가 끝나기 0.1초 전부터 받는다', why: '지금은 구르기가 끝난 뒤에만 받아서 눌러도 안 나간다', hint: 'fix' },
  { id: 'd3', text: '상점은 셋째 날 밤부터 연다', why: '첫 이틀은 기름만으로 버티는 재미를 남기려고', hint: 'note', to: 'note' },
  { id: 'd4', text: '등대마다 의뢰 게시판을 둔다', why: '걷기만 하는 구간에 목표를 주려고', hint: 'feature', to: 'feature', target: 'p4' }],
said: [
  { who: 'me', text: '4일째쯤부터 늘어지는 느낌이야. 왜 그런지 같이 봐 줘' },
  { who: 'ai', text: '문서와 `js/run.js`를 보니 4일째부터 **새로 배우는 것이 없어요.**\n\n- 적 종류는 3일째에 다 나와요 (F09 R4)\n- 등불 강화는 5일째에야 열려요 (F12 R2)\n- 그 사이 이틀은 걷는 거리만 1.4배로 늘어요 (F03 R6)\n\n걷는 거리를 줄이거나, 그 구간에만 나오는 것을 넣는 쪽이 있어요.' }, // 회의 대화
  { who: 'me', text: '거리는 두고 싶어. 날씨로 뭔가 달라지면 어때?' },
  { who: 'ai', text: '날씨는 이미 있지만 지금은 보이는 거리만 바꿔요. 싸움까지 바꾸면 같은 길도 다르게 느껴질 거예요. 두 가지는 정리해 뒀고, 하나만 골라 주세요.', // 회의 대화
    questions: [{ question: '안개 낀 밤의 적 변화', why: '기존 적을 쓰면 새 그림 없음', options: [{ label: '날개 달린 적이 두 배로 나온다', result: '기존 적 재사용' }, { label: '안개에서만 나오는 적을 새로 만든다', result: '그림과 소리 새로 제작' }, { label: '적은 그대로 두고 소리로만 알 수 있게 한다', result: '긴장감 큼, 무음 플레이 불리' }], recommended: 0 }] }] };

const spec = '# F15 날씨와 적\n\n날씨가 바뀌면 나오는 적과 싸우는 방법이 달라진다.\n\n## 규칙\n- R1 안개 낀 밤에는 날개 달린 적이 평소의 2배로 나온다.\n- R2 비 오는 밤에는 등불 반경이 20% 줄고 적의 움직임이 10% 느려진다.\n- R3 날씨는 해가 질 때 한 번 정하고 해가 뜰 때까지 바뀌지 않는다.\n- R4 같은 날씨가 사흘 이어지지 않는다.\n\n## 하지 않는 것\n- 날씨마다 새 적을 만들지 않는다.\n';
const plan = { id: 'p1', kind: 'feature', title: '날씨에 따라 달라지는 적', status: 'ready', at: before(6), reviewed: true, way: 'copy', protos: [],
  review: { verdict: '추가할 만함. 기존 적과 날씨 재사용, 늘어지던 4~5일째 보완', points: ['F03 R6 걷는 거리 유지, 충돌 없음', '날씨 저장 칸 추가로 저장 버전 올림. 이 작업만 무거움', '적 2배 시 저사양 지연 우려, 최대 12마리로 제한'] },
  said: [{ who: 'me', text: '안개 낀 밤에는 날개 달린 적이 두 배로 나온다' }, { who: 'ai', text: '명세 1개, 작업 3개로 나눔. 저장을 바꾸는 작업만 무거움' }],
  tasks: [{ id: 'F15-01', title: '해 질 때 날씨를 정하고 저장하기', grade: 'heavy', gradeReason: '저장 형식이 바뀜', depends: [], files: ['js/save.js', 'js/weather.js'] }, { id: 'F15-02', title: '안개 낀 밤에 날개 달린 적 늘리기', grade: 'normal', gradeReason: '새 규칙', depends: ['F15-01'], files: ['js/spawn.js'] }, { id: 'F15-03', title: '비 오는 밤에 등불과 적 움직임 줄이기', grade: 'light', gradeReason: '있는 숫자에 곱하기만 함', depends: ['F15-01'], files: ['js/lamp.js', 'js/enemy.js'] }],
  docs: [{ path: 'docs/specs/여정/F15_날씨와_적.md', kind: 'spec', title: '날씨와 적', text: spec, old: '' }, { path: 'docs/specs/여정/F03_낮과_밤.md', kind: 'spec', title: '낮과 밤', text: '# F03 낮과 밤\n\n## 규칙\n- R1 하루는 6분이다.\n- R2 해가 질 때 날씨를 정한다. 자세한 것은 F15를 따른다.\n- R3 밤에는 적이 나온다.\n', old: '# F03 낮과 밤\n\n## 규칙\n- R1 하루는 6분이다.\n- R2 날씨는 매시간 바뀐다.\n- R3 밤에는 적이 나온다.\n' },
    { path: 'docs/design/여정/F15_날씨와_적.md', kind: 'design', title: '날씨와 적', text: '# F15 날씨와 적\n\n## 왜\n4일째부터 새로 배우는 것이 없어 늘어진다.\n\n## 고른 것\n- 새 적을 그리지 않고 있는 적의 수를 바꾼다.\n', old: '' },
    ...['01_해_질_때_날씨를_정하고_저장하기', '02_안개_낀_밤에_날개_달린_적_늘리기', '03_비_오는_밤에_등불과_적_움직임_줄이기'].map((name) => ({ path: `docs/tasks/여정/F15-${name}.md`, kind: 'task', title: name.slice(3).replaceAll('_', ' '), text: '# 작업\n\n## 범위\n날씨를 정하는 곳을 한 군데로 모은다.\n\n## 완료 조건\n- C1 [테스트] 해가 질 때 날씨가 한 번만 정해진다.\n- C2 [유지] 전에 저장한 판도 그대로 열린다.\n', old: '' }))],
  decided: ['날개 달린 적은 한 화면에 최대 12마리', '비 오는 밤의 숫자는 해 보며 맞춘다'], leftOut: ['날씨마다 다른 음악'], playCheck: ['안개 낀 밤 날개 달린 적 2배', '비 오는 밤 등불 반경 감소'] };
const asking = { id: 'p2', kind: 'fix', title: '구르기 뒤 반격이 너무 늦게 나감', status: 'asking', at: before(12), tasks: [], docs: [], decided: [], leftOut: [], playCheck: [], said: [{ who: 'me', text: '반격 입력을 구르기가 끝나기 0.1초 전부터 받는다' }, { who: 'ai', text: '`js/player.js`에서 구르기가 끝난 뒤에만 입력을 받는 것이 원인. 결정할 것 1개', questions: [{ question: '미리 누른 반격의 발동 시점', why: '무적 시간이 겹치는지에 영향', options: [{ label: '구르기가 끝나는 순간', result: '현재 균형 유지' }, { label: '누른 즉시 구르기를 끊고', result: '더 빠름, 무적 시간 감소' }], recommended: 0 }] }] };
const thinking = { ...asking, id: 'p3', kind: 'feature', title: '낚시로 기름 물고기 잡기', status: 'thinking', progress: '명세 42줄 작성 중', said: [{ who: 'me', text: '강가에서 낚시로 기름 물고기를 잡는다' }] };

const detail = (id) => {
  const one = tasks.find((item) => item.id === id) ?? tasks[0];
  const asks = { ask: [{ question: '의뢰 보상 기름 양', why: '명세 R3에는 "적당히"라고만 적힘. 하룻밤 소비량은 30', options: [{ id: 'a', label: '10', result: '하룻밤의 3분의 1. 의뢰를 골라서 하게 됨' }, { id: 'b', label: '30', result: '하룻밤치. 의뢰만 하면 기름 걱정 없음' }], recommended: 0, raw: 'F14 R3 reward 수치 없음. OIL_PER_NIGHT=30 기준 10 추천' }],
    plan: [{ question: '구현 계획 승인', why: '무거움 트랙, 구현 전 승인 단계', options: [{ id: 'approve', label: '승인하고 구현', result: '다음 단계로 진행' }, { id: 'cancel', label: '작업 취소', result: '작업 문서와 브랜치 삭제' }], recommended: 0 }],
    stuck: [{ question: '재시도 횟수 초과', why: '등불 반경 테스트 계속 실패. 안개와 심지가 겹칠 때 값이 명세 두 곳에서 다름', options: [{ id: 'retry', label: '다시 시도', result: '실패 기록을 읽고 다른 방법으로 재시도' }, { id: 'cancel', label: '작업 취소', result: '작업 문서와 브랜치 삭제' }], recommended: 0 }] }[one.status];
  return { ...one, ...(asks ? { activity: undefined } : {}), asks, ...(one.status === 'plan' ? { planToApprove: { direction: ['저장 버전을 7로 올리고 옮기는 함수를 만든다', '의뢰 상태를 넣고 뺀다', '옛 저장으로 시험한다'], risks: ['옛 저장을 잘못 읽으면 진행이 사라진다. 읽지 못하면 원본을 따로 남긴다'], source: 'js/save.js의 의뢰 칸 하나. js/quest.js만 바꾼다', failure: '쓰다가 꺼지면 전 저장이 그대로 남는다', alternatives: '의뢰를 따로 저장하는 방법은 두 저장이 어긋날 수 있어 뺐다', weakest: '버전 6 저장을 옮기는 곳' } } : {}),
    scope: '게시판에서 받은 의뢰를 끝내면 보상을 준다.', conditions: [{ id: 'C1', mark: '테스트', text: '의뢰를 끝내면 기름이 정한 만큼 늘어난다' }, { id: 'C2', mark: '유지', text: '의뢰 없이 하던 판의 기름은 그대로다' }], files: ['js/quest.js', 'js/oil.js'], depends: ['F14-01'], approvedPlan: '', answered: [{ content: '의뢰 실패 가능 여부', answer: '실패 없음. 언제든 완료 가능', by: 'other' }], notes: [], activity: 'js/quest.js 수정 중', steps: [{ step: '테스트 작성', ok: true, at: before(9), took: 80_000 }, { step: '테스트 점검', ok: true, at: before(7), took: 45_000 }, { step: '구현', ok: true, at: before(6), took: 100_000 }, { step: '자동 검사', ok: false, at: before(5), took: 12_000, reason: 'quest.test.mjs: 기대 40, 실제 30' }], commit: one.status === 'done' ? 'a1' : undefined };
};
const lines = ['@@ js/run.js', ' function speed(player) {', '-  return player.oil > 0 ? WALK : WALK;', '+  return player.oil > 0 ? WALK : WALK * TIRED;', ' }', '@@', '+export const TIRED = 0.6;'];
const commits = [
  { hash: 'a1', short: '3f2c9d1', at: before(35), kind: 'task', task: 'F03-01', title: '기름이 다 닳으면 느려지기', subject: 'F03-01 기름이 다 닳으면 느려지기', feature: 'F03', featureName: '낮과 밤', can: true, from: 'a3' },
  { hash: 'a2', short: '88b01aa', at: before(62), kind: 'doc', title: '등대지기 의뢰 게시판 기획', subject: 'F14 기획: 등대지기 의뢰 게시판', feature: 'F14', featureName: '의뢰 게시판', can: true },
  { hash: 'a3', short: 'c0de771', at: before(140), kind: 'task', task: 'F09-03', title: '구르기로 피한 직후 반격 세기 올리기', subject: 'F09-03 구르기로 피한 직후 반격 세기 올리기', feature: 'F09', featureName: '구르기와 반격', can: true, from: 'a5' },
  { hash: 'a4', short: '19aa3e0', at: before(300), kind: 'revert', task: 'F09-02', title: '반격할 때 화면 흔들기 되돌림', subject: 'Revert F09-02', cannot: '되돌린 커밋. 복구는 작업의 다시 적용' },
  { hash: 'a5', short: '7d410cc', at: before(420), kind: 'task', task: 'F09-02', title: '반격할 때 화면 흔들기', subject: 'F09-02 반격할 때 화면 흔들기', undone: true },
  { hash: 'a6', short: 'e55f2b8', at: before(1600), kind: 'other', title: '첫 커밋', subject: '첫 커밋', cannot: '작업과 문서 커밋만 되돌리기 가능' }];
const feature = (id, name, category, stateOf, done, total, needs = 0) => ({ id, name, category, state: stateOf, done, total, needs });
const groups = [
  { category: '퀘스트', features: [feature('F14', '의뢰 게시판', '퀘스트', 'making', 0, 4, 2)] },
  { category: '전투', features: [feature('F09', '구르기와 반격', '전투', 'making', 3, 4), feature('F10', '밤의 적', '전투', 'done', 5, 5)] },
  { category: '여정', features: [feature('F03', '낮과 밤', '여정', 'done', 6, 6), feature('F11', '안개', '여정', 'making', 1, 2, 1), feature('F02', '등불과 기름', '여정', 'done', 4, 4)] },
  { category: '성장', features: [feature('F12', '떠돌이 상인', '성장', 'making', 2, 3), feature('F16', '등대 꾸미기', '성장', 'planned', 0, 0)] }];

const ANSWERS = {
  home: () => home, 'game/lamp': () => state, 'game/puzzle': () => calm, 'game/puzzle/work': () => ({ loop: { running: false }, slots: [null, null], queue: [], merge: [], log: [{ at: before(40), text: 'F01-01 게임에 합침', kind: 'good' }, { at: before(40), text: '루프 꺼짐: 할 수 있는 작업을 모두 처리함', kind: '' }] }),
  'game/lamp/work': () => ({ loop: { running: true }, slots: [
    { ...tasks[0], featureName: '의뢰 게시판', branch: 'atelio/F14-01', agent: { role: '구현', model: 'opus', effort: 'medium' }, activity: 'js/quest.js 수정 중' },
    { ...tasks[1], featureName: '구르기와 반격', branch: 'atelio/F09-04', agent: { role: '리뷰', model: 'sonnet', effort: 'high' }, activity: '변경된 코드 읽는 중', attempts: 2 }],
  queue: [{ ...tasks[6], reason: '자리 나면 시작' }, { ...tasks[5], reason: '「의뢰를 끝내면 기름 보상 주기」 다음에 시작' }], merge: [{ id: 'F12-02', title: '상인에게 등불 기름 팔기', reason: '앞 작업 다음 차례' }],
  log: [['F14-01 구현 시작 (opus medium)', ''], ['F09-04 자동 검사 통과', ''], ['F11-02 리뷰 실패: 안개와 심지가 겹칠 때 값이 명세와 다름', 'bad'], ['F09-04 리뷰 시작 (sonnet high)', ''], ['F03-01 게임에 합침', 'good']].map(([text, kind], index) => ({ at: before(9 - index), text, kind })) }),
  'game/lamp/features': () => ({ groups }), 'game/lamp/git': () => ({ branches: [{ name: 'main', main: true, title: '등대지기' }, { name: 'atelio/F14-01', task: 'F14-01', title: tasks[0].title, status: 'running', base: 'a1', ahead: 1 }, { name: 'atelio/F09-04', task: 'F09-04', title: tasks[1].title, status: 'running', base: 'a2', ahead: 1 }, { name: 'atelio/F11-02', task: 'F11-02', title: tasks[4].title, status: 'stuck', base: 'a5', ahead: 1 }] }),
  'game/lamp/profile/all': () => profiling(),
  'game/lamp/profile/week': () => ({ ...profiling(), period: 'week' }),
  'game/lamp/profile/last': () => ({ period: 'last', empty: true, any: true }),
};
const checkCode = "import { readdirSync, readFileSync } from 'node:fs';\n\nconst found = [];\nfor (const name of readdirSync('js/logic')) {\n  readFileSync(`js/logic/${name}`, 'utf8').split('\\n').forEach((line, at) => {\n    if (/\\b(document|window)\\b/.test(line)) found.push(`js/logic/${name}:${at + 1} 화면을 직접 씀`);\n  });\n}\nif (found.length > 0) { console.error(found.join('\\n')); process.exitCode = 1; }\n";
const offered = [
  { kind: 'rule', action: 'add', target: '', text: '로직 파일은 화면을 직접 쓰지 않는다. 계산은 `js/logic/`, 그리기는 화면 파일에 둔다.', section: '지킬 것', stops: [], code: '' },
  { kind: 'check', action: 'add', target: '', text: '로직 분리', run: 'node checks/logic.mjs', stops: [{ text: '`js/logic/`에서 화면을 직접 쓰는 코드' }], file: 'checks/logic.mjs', code: checkCode },
];
const rulesTalk = { id: 'm9', title: '화면과 로직 분리', about: { kind: 'rules', id: '규칙', title: '게임 전체 규칙' }, status: 'ready', decided: [], protos: [], offer: { state: 'open', changes: offered }, said: [
  { who: 'me', at: before(3), text: '화면과 로직을 분리한다는 규칙을 넣고 싶어' },
  { who: 'ai', at: before(2), questions: [], text: '지금은 규칙에도 검사에도 없어요. 규칙만 적으면 어길 수 있으니 검사도 함께 넣는 걸 추천해요.\n\n지금 코드는 전투 계산과 그리기가 `js/combat.js`에 섞여 있어서, 새로 만드는 파일부터 적용하는 게 안전해요.' }, // 회의 대화
] };
const BRIEF = { 'write-tests': [undefined, '코드 내부가 아니라, 조작한 뒤 나온 결과를 확인'], 'check-tests': ['완료 조건을 확인하지 않거나 기대값이 틀림', '완료 조건에 없는 것까지 요구함'], implement: [undefined, '작업 범위만 구현'], review: ['근거 없는 완료 조건', '명세 불일치', '검사 통과용 코드', '질문 없이 임의 결정', '작업 범위 밖 변경'] };
const maker = (more) => ({ id: 'm10', title: '화면 분리 검사', about: { kind: 'rules', id: '규칙', title: '자동 검사', make: '화면 분리' }, status: 'ready', decided: [], protos: [], said: [{ who: 'me', at: before(3), text: '로직 코드가 화면을 직접 쓰면 실패하는 검사. 지금 코드 구조에 맞는 범위로' }, { who: 'ai', at: before(2), questions: [], text: '여정과 데이터 파일만 확인해요. 전투 파일은 그리기가 섞여 있어서 뺐어요.' }], ...more }); // 회의 대화
const makers = {
  m10: () => maker({ offer: { state: 'open', passed: { took: 1200 }, changes: [{ kind: 'check', action: 'add', target: '', text: '화면 분리', run: 'node checks/screen.mjs', file: 'checks/screen.mjs', code: checkCode, stops: [{ text: '`document` 직접 사용' }, { text: '캔버스 직접 사용' }] }] } }),
  m11: () => maker({ status: 'thinking', progress: '코드 읽는 중', said: maker().said.slice(0, 1) }),
};
const rulesOf = () => ({
  text: '# 프로젝트 규칙\n\n무엇을 만드는지: 등대지기. 기름이 떨어지기 전에 밤을 넘기는 웹 게임.\n\n## 구조\n\n- `js/core.js` 유틸, 입력, 파티클. 전역 `G`에 모든 것이 달린다.\n- `js/run.js` 하룻밤의 상태와 저장. 저장 형식이 있어 위험한 경로다.\n- `js/scenes.js` 모든 화면\n\n## 지킬 것\n\n- 문서에 없는 기능은 만들지 않는다. 필요해 보이면 묻는다.\n- 요청과 관계없는 정리는 하지 않는다. 코드 모양은 주변과 맞춘다.\n- 외부 파일, 라이브러리, 빌드 도구를 쓰지 않는다.\n- 화면에 나오는 글은 한국어다.\n\n문서의 위치는 `docs/README.md`에 있다.\n',
  stamp: 'a', running: true, maxAttempts: 3, heavy: ['js/run.js', 'js/save/**'], offer: rulesTalk.offer, criteria: { review: ['전투 계산과 그리기를 한 함수에서 처리'] },
  steps: [['write-tests', '테스트 작성', 9, 0, 'opus'], ['check-tests', '테스트 점검', 9, 1, 'sonnet'], ['implement', '구현', 12, 0, 'opus'], ['checks', '자동 검사', 17, 2], ['review', '리뷰', 0, 0, 'opus'], ['merge', '합치기', 12, 0]].map(([step, name, runs, stopped, model]) => ({ step, name, runs, stopped, model, blocked: stopped ? [{ task: 'F14-02', title: '의뢰 보상으로 기름 받기', at: before(90), reason: step === 'checks' ? '테스트' : 'C3: 기대값이 명세와 다름. 명세 R4는 기름 18인데 테스트는 20을 요구함. 의뢰를 두 번 받은 경우도 확인하지 않아 잘못된 구현이 통과할 수 있음' }] : [] })),
  checks: [{ name: '규칙', type: 'static', about: '코드 모양', run: 'node checks/rules.mjs', minutes: 10, runs: 17, stopped: 0, file: 'checks/rules.mjs', code: checkCode, stops: [{ text: '문법 오류' }, { text: '`index.html`에 없는 스크립트' }, { text: '외부 파일 로드', rule: '외부 파일' }], tried: { at: before(4), ok: true, took: 900 } },
    { name: '테스트', type: 'test', about: '게임 동작', run: 'node --test "tests/**/*.test.mjs"', minutes: 10, runs: 17, stopped: 2, stops: [{ text: '기존 기능의 동작 오류' }], tried: { at: before(1), ok: false, took: 5200, text: '✖ 의뢰를 끝내면 기름을 받는다\n  AssertionError: 18 !== 20\n  at tests/quest.test.mjs:41' } }],
  standard: [{ name: '린터', text: '미사용 변수, 선언하지 않은 이름', by: 'none' }, { name: '화면 분리', text: '로직 코드의 화면 직접 접근', by: 'none' }],
  basics: Object.fromEntries(Object.entries({ 'write-tests': ['고쳐도 되는 경로: tests/**', '입구와 결과만 본다. 명령을 넣고 상태를 확인한다.'], 'check-tests': ['조건을 확인하지 않는 테스트이거나, 기대값이 조건이나 명세와 다르다', '조건에 없는 것을 요구한다'], implement: ['고쳐도 되는 경로: js/**, index.html, style.css', '작업의 범위만 구현한다. 작업에 없는 기능은 만들지 않는다.'], review: ['변경 내용과 이미 있던 코드 어디에도 근거가 없는 완료 조건이 있다', '명세와 어긋나게 구현했다', '정해진 값만 돌려주는 것처럼 검사만 통과시키는 코드가 있다', '질문해야 할 것을 혼자 결정했다', '작업 범위 밖의 것을 바꿨다'] }).map(([step, all]) => [step, all.map((full, index) => ({ full, text: BRIEF[step]?.[index] ?? full.replace('고쳐도 되는', '수정 가능') }))])), hook: 'off', making: [{ id: 'm10', name: '적 능력치 위치', status: 'ready', offered: true }],
});

export async function fake(path, body) {
  if (body !== undefined) return { id: body.about?.make ? 'm11' : 'm1', numbers: [] };
  if (ANSWERS[path]) return ANSWERS[path]();
  const [, , kind, id, more] = path.split('/');
  if (kind === 'rules') return rulesOf();
  if (kind === 'meet' && makers[id]) return makers[id]();
  if (kind === 'meet') return id === 'm9' ? rulesTalk : id === 'm1' ? talk : { ...talk, id, title: [...meets, ...ruleTalks].find((one) => one.id === id).title, about: [...meets, ...ruleTalks].find((one) => one.id === id).about, status: 'ready', said: talk.said.slice(0, 2), decided: [] };
  if (kind === 'plan') return { p1: plan, p2: asking, p3: thinking }[id] ?? { ...plan, id, title: plans.find((one) => one.id === id).title, status: 'approved', made: ['F14-01', 'F14-02', 'F14-03', 'F14-04'] };
  if (kind === 'task') return more === 'log' ? { file: 'a', files: [{ file: 'a', name: '구현 1번째', at: before(4) }], lines: [{ kind: 'said', text: '의뢰 상태 먼저 확인' }, { kind: '', text: 'js/quest.js 읽음' }, { kind: '', text: 'js/quest.js 고침' }] } : detail(id);
  if (kind === 'feature') { const one = groups.flatMap(({ features }) => features).find((item) => item.id === id); const own = tasks.filter((item) => item.feature === id); return { ...one, ...(own.length ? { total: own.length, done: own.filter(({ status }) => status === 'done').length } : {}), docs: [{ path: `docs/specs/${one.category}/${id}_${one.name.replaceAll(' ', '_')}.md`, kind: 'spec', title: one.name, text: spec.replace('F15 날씨와 적', `${id} ${one.name}`) }, plan.docs[2]], tasks: tasks.filter((item) => item.feature === id), changes: [{ at: before(600), what: '밤마다 나오는 적의 수를 줄임', why: '초반에 기름이 모자라 버틸 수 없었다.' }] }; }
  if (kind === 'git') return { commits: id === 'main' ? commits.map((one, index) => ({ files: index ? index + 1 : 2, ...one })) : [{ ...commits[0], files: 2, title: '의뢰 상태를 저장 칸에 더하기' }] };
  if (kind === 'commit') return { body: '기름이 0이 되면 걸음이 60%가 된다.', files: [{ path: 'js/run.js', added: 2, cut: 1, lines }, { path: 'tests/oil.test.mjs', added: 1, cut: 0, lines: ["+test('기름이 없으면 느려진다', () => {});"] }] };
  if (kind === 'settings') return { ratio: { ratio: '16:9', from: 'found' }, name: '등대지기', root: 'D:\\games\\lampkeeper', running: true, setup: { done: true, checks: [] }, options: { slots: 2, heavy: ['js/save.js'], notify: 'windows', roles: Object.fromEntries(['implement', 'writeTests', 'checkTests', 'review', 'answer'].map((role) => [role, { model: role === 'implement' ? 'opus' : 'sonnet' }])) } };
  return {};
}
