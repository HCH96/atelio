// 지어낸 내용. 주소에 ?fake를 붙이면 서버 대신 이것으로 그린다. 화면의 흐름과 크기를 보고 사진을 찍을 때만 쓴다.
const MIN = 60_000;
const now = Date.now();
const before = (minutes) => now - minutes * MIN;
const stages = (at, wait) => ['테스트 작성', '테스트 점검', '구현', '자동 검사', '검토', '합치기'].map((name, index) => ({ step: name, name, state: index < at ? 'done' : index === at ? (wait ? 'wait' : 'now') : 'todo' }));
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
  { id: 'p1', kind: 'feature', title: '날씨에 따라 달라지는 적', status: 'ready', at: before(6) },
  { id: 'p2', kind: 'fix', title: '구르기 뒤 반격이 너무 늦게 나감', status: 'asking', at: before(12) },
  { id: 'p3', kind: 'feature', title: '낚시로 기름 물고기 잡기', status: 'thinking', at: before(1) },
  { id: 'p4', kind: 'feature', title: '등대지기 의뢰 게시판', status: 'approved', at: before(60) },
  { id: 'p5', kind: 'fix', title: '쓰러질 때 너무 멀리 밀림', status: 'approved', at: before(75) },
];
const meets = [
  { id: 'm1', title: '중반이 늘어지는 이유', status: 'asking', at: before(3), open: 2 },
  { id: 'm2', title: '반격 판정 이야기', status: 'ready', at: before(40), open: 0, about: { kind: 'feature', id: 'F09', title: '구르기와 반격' } },
  { id: 'm3', title: '상점을 언제 열까', status: 'ready', at: before(60 * 5), open: 1 },
  { id: 'm4', title: '저장 버전을 올려야 하나', status: 'ready', at: before(60 * 30), open: 0, about: { kind: 'task', id: 'F14-03', title: '의뢰 진행을 저장하고 다시 불러오기' } },
];
const state = {
  id: 'lamp', name: '등대지기', tasks, plans, meets, feedback: [], dropped: [], talks: [], notify: 'windows',
  toTry: [{ id: 'f03', name: '기름이 다 닳으면 느려지기', tasks: ['F03-01'], items: [{ text: '기름이 0이 될 때까지 걸어 보고, 걸음이 눈에 띄게 느려지는지 봐요', state: null }] }],
  engine: { id: 'web', can: { scene: true, past: true, numbers: true } }, setup: { done: true, checks: [] }, loop: { running: true }, slots: 2, names: {},
};
const home = { games: [{ id: 'lamp', name: '등대지기', needs: 5, running: true, left: 7 }, { id: 'puzzle', name: '칸 퍼즐', needs: 0, running: false, left: 0 }], projects: [{ id: 'lamp', name: '등대지기', root: 'D:\\games\\lampkeeper', found: true, openedAt: before(2) }, { id: 'puzzle', name: '칸 퍼즐', root: 'D:\\games\\tile-puzzle', found: true, openedAt: before(3000) }], protos: [], usage: { fiveHour: { used: .74, resetsAt: now + 80 * MIN }, week: { used: .41, resetsAt: now + 5000 * MIN } } };

const talk = { id: 'm1', title: '중반이 늘어지는 이유', status: 'asking', decided: [
  { id: 'd1', text: '안개 낀 밤에는 날개 달린 적이 두 배로 나온다', why: '날씨가 바뀌어도 싸우는 방법이 그대로라서', hint: 'feature' },
  { id: 'd2', text: '반격 입력을 구르기가 끝나기 0.1초 전부터 받는다', why: '지금은 구르기가 끝난 뒤에만 받아서 눌러도 안 나간다', hint: 'fix' },
  { id: 'd3', text: '상점은 셋째 날 밤부터 연다', why: '첫 이틀은 기름만으로 버티는 재미를 남기려고', hint: 'note', to: 'note' },
  { id: 'd4', text: '등대마다 의뢰 게시판을 둔다', why: '걷기만 하는 구간에 목표를 주려고', hint: 'feature', to: 'feature', target: 'p4' }],
said: [
  { who: 'me', text: '4일째쯤부터 늘어지는 느낌이야. 왜 그런지 같이 봐 줘' },
  { who: 'ai', text: '문서와 `js/run.js`를 보니 4일째부터 **새로 배우는 것이 없어요.**\n\n- 적 종류는 3일째에 다 나와요 (F09 R4)\n- 등불 강화는 5일째에야 열려요 (F12 R2)\n- 그 사이 이틀은 걷는 거리만 1.4배로 늘어요 (F03 R6)\n\n걷는 거리를 줄이거나, 그 구간에만 나오는 것을 넣는 쪽이 있어요.' },
  { who: 'me', text: '거리는 두고 싶어. 날씨로 뭔가 달라지면 어때?' },
  { who: 'ai', text: '날씨는 이미 있지만 지금은 보이는 거리만 바꿔요. 싸움까지 바꾸면 같은 길도 다르게 느껴질 거예요. 두 가지는 정리해 뒀고, 하나만 골라 주세요.', questions: [{ question: '안개 낀 밤의 적은 어떻게 달라질까요?', why: '이미 있는 적을 쓰면 그림을 새로 그리지 않아도 돼요', options: [{ label: '날개 달린 적이 두 배로 나온다', result: '있는 적으로 바로 만들 수 있어요' }, { label: '안개에서만 나오는 적을 새로 만든다', result: '새롭지만 그림과 소리가 필요해요' }, { label: '적은 그대로 두고 소리로만 알 수 있게 한다', result: '긴장감은 크지만 소리를 끄면 불리해요' }], recommended: 0 }] }] };

const spec = '# F15 날씨와 적\n\n날씨가 바뀌면 나오는 적과 싸우는 방법이 달라진다.\n\n## 규칙\n- R1 안개 낀 밤에는 날개 달린 적이 평소의 2배로 나온다.\n- R2 비 오는 밤에는 등불 반경이 20% 줄고 적의 움직임이 10% 느려진다.\n- R3 날씨는 해가 질 때 한 번 정하고 해가 뜰 때까지 바뀌지 않는다.\n- R4 같은 날씨가 사흘 이어지지 않는다.\n\n## 하지 않는 것\n- 날씨마다 새 적을 만들지 않는다.\n';
const plan = { id: 'p1', kind: 'feature', title: '날씨에 따라 달라지는 적', status: 'ready', at: before(6), reviewed: true,
  review: { verdict: '넣을 만해요. 있는 적과 날씨를 다시 쓰고, 늘어지던 4~5일째에 바로 닿아요.', points: ['F03 R6의 걷는 거리는 그대로 두어서 부딪치지 않아요', '날씨 저장 칸이 없어서 저장 버전을 하나 올려야 해요. 이 작업만 무거움이에요', '적이 2배가 되면 느린 컴퓨터에서 버벅일 수 있어 최대 12마리로 막았어요'] },
  said: [{ who: 'me', text: '안개 낀 밤에는 날개 달린 적이 두 배로 나온다' }, { who: 'ai', text: '평가하고 명세 하나와 작업 셋으로 나눴어요. 저장을 건드리는 작업만 무거움이에요. 바꿀 것만 말해 주세요.' }],
  tasks: [{ id: 'F15-01', title: '해 질 때 날씨를 정하고 저장하기', grade: 'heavy', gradeReason: '저장 형식이 바뀜', depends: [], files: ['js/save.js', 'js/weather.js'] }, { id: 'F15-02', title: '안개 낀 밤에 날개 달린 적 늘리기', grade: 'normal', gradeReason: '새 규칙', depends: ['F15-01'], files: ['js/spawn.js'] }, { id: 'F15-03', title: '비 오는 밤에 등불과 적 움직임 줄이기', grade: 'light', gradeReason: '있는 숫자에 곱하기만 함', depends: ['F15-01'], files: ['js/lamp.js', 'js/enemy.js'] }],
  docs: [{ path: 'docs/specs/여정/F15_날씨와_적.md', kind: 'spec', title: '날씨와 적', text: spec, old: '' }, { path: 'docs/specs/여정/F03_낮과_밤.md', kind: 'spec', title: '낮과 밤', text: '# F03 낮과 밤\n\n## 규칙\n- R1 하루는 6분이다.\n- R2 해가 질 때 날씨를 정한다. 자세한 것은 F15를 따른다.\n- R3 밤에는 적이 나온다.\n', old: '# F03 낮과 밤\n\n## 규칙\n- R1 하루는 6분이다.\n- R2 날씨는 매시간 바뀐다.\n- R3 밤에는 적이 나온다.\n' },
    { path: 'docs/design/여정/F15_날씨와_적.md', kind: 'design', title: '날씨와 적', text: '# F15 날씨와 적\n\n## 왜\n4일째부터 새로 배우는 것이 없어 늘어진다.\n\n## 고른 것\n- 새 적을 그리지 않고 있는 적의 수를 바꾼다.\n', old: '' },
    ...['01_해_질_때_날씨를_정하고_저장하기', '02_안개_낀_밤에_날개_달린_적_늘리기', '03_비_오는_밤에_등불과_적_움직임_줄이기'].map((name) => ({ path: `docs/tasks/여정/F15-${name}.md`, kind: 'task', title: name.slice(3).replaceAll('_', ' '), text: '# 작업\n\n## 범위\n날씨를 정하는 곳을 한 군데로 모은다.\n\n## 완료 조건\n- C1 [테스트] 해가 질 때 날씨가 한 번만 정해진다.\n- C2 [유지] 전에 저장한 판도 그대로 열린다.\n', old: '' }))],
  decided: ['날개 달린 적은 한 화면에 최대 12마리', '비 오는 밤의 숫자는 해 보며 맞춘다'], leftOut: ['날씨마다 다른 음악'], playCheck: ['안개 낀 밤에 날개 달린 적이 확실히 많아졌는지', '비 오는 밤에 등불이 좁아지는 것이 보이는지'] };
const asking = { id: 'p2', kind: 'fix', title: '구르기 뒤 반격이 너무 늦게 나감', status: 'asking', at: before(12), tasks: [], docs: [], decided: [], leftOut: [], playCheck: [], said: [{ who: 'me', text: '반격 입력을 구르기가 끝나기 0.1초 전부터 받는다' }, { who: 'ai', text: '`js/player.js`에서 구르기가 끝난 뒤에만 입력을 보는 것이 원인이에요. 하나만 정해 주세요.', questions: [{ question: '미리 누른 반격은 언제 나가나요?', why: '무적 시간이 겹치는지가 달라져요', options: [{ label: '구르기가 끝나는 순간', result: '지금 균형이 그대로예요' }, { label: '누른 즉시 구르기를 끊고', result: '더 빠르지만 무적이 짧아져요' }], recommended: 0 }] }] };
const thinking = { ...asking, id: 'p3', kind: 'feature', title: '낚시로 기름 물고기 잡기', status: 'thinking', progress: '명세를 쓰는 중, 42줄째', said: [{ who: 'me', text: '강가에서 낚시로 기름 물고기를 잡는다' }] };

const detail = (id) => {
  const one = tasks.find((item) => item.id === id) ?? tasks[0];
  const asks = { ask: [{ question: '의뢰를 끝냈을 때 기름을 얼마나 줄까요?', why: '명세 R3에는 "적당히"라고만 적혀 있어요. 하룻밤에 쓰는 기름이 30이에요.', options: [{ id: 'a', label: '10', result: '하룻밤의 3분의 1. 의뢰를 골라서 하게 돼요' }, { id: 'b', label: '30', result: '하룻밤치. 의뢰만 하면 기름 걱정이 없어요' }], recommended: 0, raw: 'F14 R3 reward 수치 없음. OIL_PER_NIGHT=30 기준 10 추천' }],
    plan: [{ question: '이 계획으로 구현할까요?', why: '무거움 트랙이라 구현하기 전에 승인을 받아요.', options: [{ id: 'approve', label: '승인하고 구현', result: '바로 다음 단계로 가요' }, { id: 'cancel', label: '이 작업 그만두기', result: '작업 문서와 브랜치를 지워요' }], recommended: 0 }],
    stuck: [{ question: '세 번 시도했지만 검사를 통과하지 못했어요. 어떻게 할까요?', why: '등불 반경 테스트가 계속 실패해요. 안개와 심지가 함께 있을 때의 값이 명세 두 곳에서 달라요.', options: [{ id: 'retry', label: '처음부터 다시 해 보기', result: '지금까지의 실패 기록을 읽고 다시 해요' }, { id: 'cancel', label: '이 작업 그만두기', result: '작업 문서와 브랜치를 지워요' }], recommended: 0 }] }[one.status];
  return { ...one, ...(asks ? { activity: undefined } : {}), asks, ...(one.status === 'plan' ? { planToApprove: { direction: ['저장 버전을 7로 올리고 옮기는 함수를 만든다', '의뢰 상태를 넣고 뺀다', '옛 저장으로 시험한다'], risks: ['옛 저장을 잘못 읽으면 진행이 사라진다. 읽지 못하면 원본을 따로 남긴다'], source: 'js/save.js의 의뢰 칸 하나. js/quest.js만 바꾼다', failure: '쓰다가 꺼지면 전 저장이 그대로 남는다', alternatives: '의뢰를 따로 저장하는 방법은 두 저장이 어긋날 수 있어 뺐다', weakest: '버전 6 저장을 옮기는 곳' } } : {}),
    scope: '게시판에서 받은 의뢰를 끝내면 보상을 준다.', conditions: [{ id: 'C1', mark: '테스트', text: '의뢰를 끝내면 기름이 정한 만큼 늘어난다' }, { id: 'C2', mark: '유지', text: '의뢰 없이 하던 판의 기름은 그대로다' }], files: ['js/quest.js', 'js/oil.js'], depends: ['F14-01'], approvedPlan: '', answered: [{ content: '의뢰가 실패할 수도 있나요?', answer: '실패는 없다. 언제든 끝낼 수 있다', by: 'other' }], notes: [], activity: 'js/quest.js 고치는 중', steps: [{ step: '테스트 작성', ok: true, at: before(9), took: 80_000 }, { step: '테스트 점검', ok: true, at: before(7), took: 45_000 }, { step: '구현', ok: true, at: before(6), took: 100_000 }, { step: '자동 검사', ok: false, at: before(5), took: 12_000, reason: 'quest.test.mjs: 기대 40, 실제 30' }], commit: one.status === 'done' ? 'a1' : undefined };
};
const lines = ['@@ js/run.js', ' function speed(player) {', '-  return player.oil > 0 ? WALK : WALK;', '+  return player.oil > 0 ? WALK : WALK * TIRED;', ' }', '@@', '+export const TIRED = 0.6;'];
const commits = [
  { hash: 'a1', short: '3f2c9d1', at: before(35), kind: 'task', task: 'F03-01', title: '기름이 다 닳으면 느려지기', subject: 'F03-01 기름이 다 닳으면 느려지기', feature: 'F03', featureName: '낮과 밤', can: true, from: 'a3' },
  { hash: 'a2', short: '88b01aa', at: before(62), kind: 'doc', title: '등대지기 의뢰 게시판 기획', subject: 'F14 기획: 등대지기 의뢰 게시판', feature: 'F14', featureName: '의뢰 게시판', can: true },
  { hash: 'a3', short: 'c0de771', at: before(140), kind: 'task', task: 'F09-03', title: '구르기로 피한 직후 반격 세기 올리기', subject: 'F09-03 구르기로 피한 직후 반격 세기 올리기', feature: 'F09', featureName: '구르기와 반격', can: true, from: 'a5' },
  { hash: 'a4', short: '19aa3e0', at: before(300), kind: 'revert', task: 'F09-02', title: '반격할 때 화면 흔들기 되돌림', subject: 'Revert F09-02', cannot: '되돌린 커밋이에요. 다시 넣기는 작업에서 해요' },
  { hash: 'a5', short: '7d410cc', at: before(420), kind: 'task', task: 'F09-02', title: '반격할 때 화면 흔들기', subject: 'F09-02 반격할 때 화면 흔들기', undone: true },
  { hash: 'a6', short: 'e55f2b8', at: before(1600), kind: 'other', title: '첫 커밋', subject: '첫 커밋', cannot: 'Atelio가 만든 커밋이 아니라 여기서 되돌리지 않아요' }];
const feature = (id, name, category, stateOf, done, total, needs = 0) => ({ id, name, category, state: stateOf, done, total, needs });
const groups = [
  { category: '퀘스트', features: [feature('F14', '의뢰 게시판', '퀘스트', 'making', 0, 4, 2)] },
  { category: '전투', features: [feature('F09', '구르기와 반격', '전투', 'making', 3, 4), feature('F10', '밤의 적', '전투', 'done', 5, 5)] },
  { category: '여정', features: [feature('F03', '낮과 밤', '여정', 'done', 6, 6), feature('F11', '안개', '여정', 'making', 1, 2, 1), feature('F02', '등불과 기름', '여정', 'done', 4, 4)] },
  { category: '성장', features: [feature('F12', '떠돌이 상인', '성장', 'making', 2, 3), feature('F16', '등대 꾸미기', '성장', 'planned', 0, 0)] }];

const ANSWERS = {
  home: () => home, 'game/lamp': () => state,
  'game/lamp/work': () => ({ loop: { running: true }, slots: [
    { ...tasks[0], featureName: '의뢰 게시판', branch: 'atelio/F14-01', agent: { role: '구현', model: 'opus', effort: 'medium' }, activity: 'js/quest.js 고치는 중' },
    { ...tasks[1], featureName: '구르기와 반격', branch: 'atelio/F09-04', agent: { role: '검토', model: 'sonnet', effort: 'high' }, activity: '바뀐 코드를 읽는 중', attempts: 2 }],
  queue: [{ ...tasks[6], reason: '슬롯이 비면 시작' }, { ...tasks[5], reason: 'F14-02 다음' }], merge: [{ id: 'F12-02', title: '상인에게 등불 기름 팔기', reason: '앞의 합치기를 기다림' }],
  log: [['F14-01 구현 시작 (opus medium)', ''], ['F09-04 자동 검사 통과', ''], ['F11-02 검토 반려: 안개와 심지가 겹칠 때 값이 명세와 다름', 'bad'], ['F09-04 검토 시작 (sonnet high)', ''], ['F03-01 main에 합침', 'good']].map(([text, kind], index) => ({ at: before(9 - index), text, kind })) }),
  'game/lamp/features': () => ({ groups }), 'game/lamp/git': () => ({ branches: [{ name: 'main', main: true, title: '등대지기' }, { name: 'atelio/F14-01', task: 'F14-01', title: tasks[0].title, status: 'running', base: 'a1', ahead: 1 }, { name: 'atelio/F09-04', task: 'F09-04', title: tasks[1].title, status: 'running', base: 'a2', ahead: 1 }, { name: 'atelio/F11-02', task: 'F11-02', title: tasks[4].title, status: 'stuck', base: 'a5', ahead: 1 }] }),
  'game/lamp/profile': () => ({ since: '최근 7일', headline: { text: '구현이 일한 시간의 46%를 써요', why: '작업 하나에 평균 3분 40초. 그중 28%는 검사에 걸려 다시 한 시간이에요.' }, lanes: tasks.slice(0, 5).flatMap(({ id, title, feature }, index) => ['테스트 작성', '구현', '검토'].map((what, at) => ({ id, title, feature, kind: at === 1 && index === 2 ? 'human' : 'work', what, start: before(40 - index * 5 - at * 6), end: before(35 - index * 5 - at * 6) }))), days: [[4, 40, 6], [3, 96, 8], [2, 0, 0], [1, 74, 5], [0, 52, 4]].map(([back, time, merged]) => { const one = new Date(now - back * 1440 * MIN); return { day: `${one.getFullYear()}-${String(one.getMonth() + 1).padStart(2, '0')}-${String(one.getDate()).padStart(2, '0')}`, time: time * MIN, tokens: time * 32_000, merged }; }), total: { time: 262 * MIN, tokens: 8_420_000, merged: 23 },
    steps: [['implement', '구현', 121, 4_100_000, 31], ['review', '검토', 48, 1_300_000, 27], ['write-tests', '테스트 작성', 41, 1_500_000, 19], ['plan', '계획', 22, 900_000, 4], ['check-tests', '테스트 점검', 18, 600_000, 19], ['checks', '자동 검사', 9, 0, 44], ['merge', '합치기', 3, 20_000, 23]].map(([id, name, time, tokens, count]) => ({ id, name, time: time * MIN, tokens, count })),
    features: [['F09', '구르기와 반격', 88, 2_900_000, 7], ['F03', '낮과 밤', 74, 2_300_000, 6], ['F12', '떠돌이 상인', 51, 1_700_000, 3], ['F11', '안개', 49, 1_520_000, 2]].map(([id, name, time, tokens, count]) => ({ id, name, time: time * MIN, tokens, count })), tasks: tasks.slice(0, 6).map((one, index) => ({ id: one.id, name: one.title, note: one.id, time: (30 - index * 4) * MIN, tokens: 900_000 - index * 120_000, count: 5 - (index % 3) })),
    redo: [{ task: 'F11-02', title: tasks[4].title, step: '검토', time: 6 * MIN, reason: '안개와 심지가 겹칠 때의 반경이 F02 R4와 F11 R2에서 다르다.' }, { task: 'F14-02', title: tasks[2].title, step: '자동 검사', time: 2 * MIN, reason: 'quest.test.mjs: 기대 40, 실제 30' }], human: { total: 96 * MIN, items: [{ what: '루프 질문', title: tasks[2].title, time: 52 * MIN }, { what: '계획 승인', title: tasks[3].title, time: 31 * MIN }, { what: '기획 승인', title: '의뢰 게시판', time: 13 * MIN }] } }),
};
export async function fake(path, body) {
  if (body !== undefined) return { id: 'm1', numbers: [] };
  if (ANSWERS[path]) return ANSWERS[path]();
  const [, , kind, id, more] = path.split('/');
  if (kind === 'meet') return id === 'm1' ? talk : { ...talk, id, title: meets.find((one) => one.id === id).title, about: meets.find((one) => one.id === id).about, status: 'ready', said: talk.said.slice(0, 2), decided: [] };
  if (kind === 'plan') return { p1: plan, p2: asking, p3: thinking }[id] ?? { ...plan, id, title: plans.find((one) => one.id === id).title, status: 'approved', made: ['F14-01', 'F14-02', 'F14-03', 'F14-04'] };
  if (kind === 'task') return more === 'log' ? { file: 'a', files: [{ file: 'a', name: '구현 1번째', at: before(4) }], lines: [{ kind: 'said', text: '의뢰 상태를 먼저 읽겠습니다.' }, { kind: '', text: 'js/quest.js 읽음' }, { kind: '', text: 'js/quest.js 고침' }] } : detail(id);
  if (kind === 'feature') { const one = groups.flatMap(({ features }) => features).find((item) => item.id === id); const own = tasks.filter((item) => item.feature === id); return { ...one, ...(own.length ? { total: own.length, done: own.filter(({ status }) => status === 'done').length } : {}), docs: [{ path: `docs/specs/${one.category}/${id}_${one.name.replaceAll(' ', '_')}.md`, kind: 'spec', title: one.name, text: spec.replace('F15 날씨와 적', `${id} ${one.name}`) }, plan.docs[2]], tasks: tasks.filter((item) => item.feature === id), changes: [{ at: before(600), what: '밤마다 나오는 적의 수를 줄임', why: '초반에 기름이 모자라 버틸 수 없었다.' }] }; }
  if (kind === 'git') return { commits: id === 'main' ? commits.map((one, index) => ({ files: index ? index + 1 : 2, ...one })) : [{ ...commits[0], files: 2, title: '의뢰 상태를 저장 칸에 더하기' }] };
  if (kind === 'commit') return { body: '기름이 0이 되면 걸음이 60%가 된다.', files: [{ path: 'js/run.js', added: 2, cut: 1, lines }, { path: 'tests/oil.test.mjs', added: 1, cut: 0, lines: ["+test('기름이 없으면 느려진다', () => {});"] }] };
  if (kind === 'settings') return { name: '등대지기', root: 'D:\\games\\lampkeeper', running: true, setup: { done: true, checks: [] }, options: { slots: 2, heavy: ['js/save.js'], notify: 'discord', webhookEnv: 'ATELIO_DISCORD_WEBHOOK', roles: Object.fromEntries(['implement', 'writeTests', 'checkTests', 'review', 'answer'].map((role) => [role, { model: role === 'implement' ? 'opus' : 'sonnet' }])) } };
  return {};
}
