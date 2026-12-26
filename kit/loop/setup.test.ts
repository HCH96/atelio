// 빈 폴더에 템플릿을 깔고, 스킬이 쓰는 명령과 양식만으로 루프가 도는지 확인한다. AI만 가짜다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readEvents } from './events.ts';
import { analyze } from './report.ts';
import { initProject, linkSkills } from './setup.ts';
import { commit, exists, git, loop, read, removeFolder, subjects, write } from './testing/helper.ts';

const KIT = join(import.meta.dirname, '..');
const SKILLS = readdirSync(join(KIT, 'skills'));

function folder(t: TestContext): string {
  const parent = mkdtempSync(join(tmpdir(), 'atelio-setup-'));
  t.after(() => removeFolder(parent));
  mkdirSync(join(parent, 'game'));
  return join(parent, 'game');
}

function identify(root: string): void {
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'user.email', 'test@example.invalid');
}

test('빈 폴더에 깔고, 양식대로 쓴 명세와 작업으로 루프를 끝까지 돌린다', async (t) => {
  const root = folder(t);
  // 스킬처럼 연결된 폴더를 거쳐 부른다.
  const skills = join(root, '../claude/skills');
  linkSkills(skills);
  const kit = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [`${skills}/atelio-plan/../atelio-new/kit.mjs`, ...args], { cwd: root, encoding: 'utf8' });
    return { status, text: stdout + stderr };
  };

  assert.equal(kit('init').status, 0);
  assert.ok(['AGENTS.md', 'CLAUDE.md', 'checks/rules.mjs', 'docs/specs/.gitkeep', '.gitignore', '.gitattributes'].every((file) => exists(root, file)));
  assert.equal(kit('check').status, 1, '커밋하기 전에는 이유를 알린다');
  identify(root);
  commit(root, '키트 깔기');
  assert.match(kit('check').text, /설정 확인 통과[\s\S]*커밋된 작업 문서: 0개/);
  assert.match(kit('start').text, /작업 문서가 docs\/tasks\/에 없음/);

  for (const step of ['design', 'spec', 'split']) assert.equal(kit('record', 'F01', step).status, 0);
  write(root, 'docs/specs/성장/F01_동전_줍기.md', read(root, 'docs/forms/spec.md'));
  write(root, 'docs/tasks/성장/F01-01_동전_줍기.md', read(root, 'docs/forms/task.md').replace('cause:', 'cause: 모호한 명세'));
  commit(root, 'F01 작업 문서');
  assert.equal(kit('record', 'F01', 'end').status, 0);
  assert.match(kit('check').text, /커밋된 작업 문서: 1개/);
  assert.match(kit('status').text, /루프: 꺼져 있음\n합침 0개, 답변 대기 0개, 남음 1개\n- \[성장\] F01-01 동전 줍기/);

  let asked = false;
  const question = async () => (await loop(root, (request) => {
    if (request.role !== 'implement' || asked) return undefined;
    asked = true;
    return { result: 'ok', session: 'ask', data: { questions: [{ content: '최대 개수를 넘으면?', recommendation: '그대로 둔다' }], decisions: [], places: [], screens: [] } };
  })).summary;
  assert.deepEqual((await question()).blocked, ['F01-01']);
  assert.match(kit('status').text, /답변 대기 1개[\s\S]*질문: 최대 개수를 넘으면\?\n {2}추천: 그대로 둔다/);
  assert.equal(kit('answer', 'F01-01', '999개에서 그대로 둔다').status, 0);
  assert.deepEqual((await question()).merged, ['F01-01']);
  assert.ok(subjects(root).length > 0);

  assert.equal(kit('report').status, 0);
  const report = analyze(readEvents(root).events);
  assert.deepEqual(report.causes, { 'unclear-spec': 1 });
  assert.ok(['design', 'spec', 'split'].every((step) => report.steps.find((item) => item.step === step)!.ms! > 0));
  assert.match(kit('record', 'F01', 'implement').text, /단계는 design, spec, split, end 중 하나/);
  assert.match(kit('record', '1', 'spec').text, /F01 형식이 아님/);
});

test('이미 있는 프로젝트에 깔면 있던 파일은 그대로 두고, 두 번 깔아도 바뀌지 않는다', (t) => {
  const root = folder(t);
  git(root, 'init', '-q', '-b', 'main');
  identify(root);
  write(root, 'AGENTS.md', '내 규칙\n');
  write(root, '.gitignore', 'dist/');
  commit(root, '처음');
  const { done, skipped } = initProject(root);
  assert.deepEqual(skipped, ['AGENTS.md']);
  assert.ok(!done.includes('.gitattributes'), '커밋이 있으면 줄바꿈 설정을 넣지 않는다');
  assert.equal(read(root, 'AGENTS.md'), '내 규칙\n');
  assert.equal(read(root, '.gitignore'), 'dist/\n.workflow/\n');
  assert.deepEqual(initProject(root).done, []);
  assert.throws(() => initProject(join(root, 'docs')), /다른 저장소의 안쪽/);
});

test('스킬은 원본 폴더에 연결하고, 이름이 같은 다른 스킬은 덮어쓰지 않는다', (t) => {
  const target = join(folder(t), 'skills');
  write(target, 'atelio-fix/SKILL.md', '내 스킬');
  const first = linkSkills(target);
  assert.deepEqual(first.skipped, ['atelio-fix']);
  assert.equal(read(target, 'atelio-fix/SKILL.md'), '내 스킬');
  assert.equal(realpathSync(join(target, 'atelio-plan')), realpathSync(join(KIT, 'skills/atelio-plan')));
  assert.deepEqual(linkSkills(target).done, []);
});

test('스킬의 이름이 폴더와 같고, 스킬에 적은 명령과 다른 스킬이 실제로 있다', () => {
  const usage = readFileSync(join(KIT, 'loop/run.ts'), 'utf8');
  for (const name of SKILLS) {
    const text = readFileSync(join(KIT, 'skills', name, 'SKILL.md'), 'utf8');
    assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: .+\\n`));
    for (const [, other] of text.matchAll(/`(atelio-[a-z]+)`/g)) assert.ok(SKILLS.includes(other), `${name}: ${other}`);
    for (const [, command] of text.matchAll(/`(init|link|check|start|stop|status|answer|approve|record|report|review)\b[^`]*`/g)) assert.match(usage, new RegExp(`run\\.ts ${command} `));
    for (const [, file] of text.matchAll(/`(docs\/[\w/]+\.md|checks\/[\w.]+|AGENTS\.md|workflow\.config\.json)`/g)) assert.ok(existsSync(join(KIT, 'template', file)), `${name}: ${file}`);
  }
});
