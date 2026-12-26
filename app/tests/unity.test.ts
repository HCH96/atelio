// 유니티는 라이선스가 있어야 켜진다. 켜지 않고도 알 수 있는 것을 시험한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { hideBridge, keepSettings, pairUp, putBack, readResults, versionOf } from '../../engines/unity/build.ts';
import { engine } from '../../engines/unity/engine.ts';

const root = mkdtempSync(join(tmpdir(), 'atelio-unity-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string): void => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), text); };
const guid = (file: string): string => /guid: (\w{32})/.exec(readFileSync(join(root, `${file}.meta`), 'utf8'))![1];

test('짝 파일은 어디서 만들어도 번호가 같고, 있던 것은 그대로 두고, 짝을 잃은 것은 지운다', () => {
  put('Assets/Play/Game.cs', 'class Game {}');
  put('Assets/Old.cs', 'class Old {}');
  put('Assets/Old.cs.meta', 'fileFormatVersion: 2\nguid: 0123456789abcdef0123456789abcdef\n');
  put('Assets/Gone.cs.meta', 'fileFormatVersion: 2\nguid: ffffffffffffffffffffffffffffffff\n');
  pairUp(root);
  const first = guid('Assets/Play/Game.cs');
  assert.equal(guid('Assets/Old.cs'), '0123456789abcdef0123456789abcdef');
  assert.ok(existsSync(join(root, 'Assets/Play.meta')));
  assert.ok(!existsSync(join(root, 'Assets/Gone.cs.meta')));
  rmSync(join(root, 'Assets/Play/Game.cs.meta'));
  pairUp(root);
  assert.equal(guid('Assets/Play/Game.cs'), first);
});

test('테스트 결과를 읽는다', () => {
  const bad = readResults('<test-run><test-case id="1" fullname="A.걷는다" result="Passed" /><test-case id="2" fullname="A.뛴다" result="Failed"><failure><message><![CDATA[Expected: 1 But was: 2]]></message></failure></test-case></test-run>');
  assert.equal(bad.ok, false);
  assert.match(bad.text, /통과 A\.걷는다\n실패 A\.뛴다\n {2}Expected: 1 But was: 2/);
  assert.equal(readResults('<test-run><test-case fullname="A.b" result="Passed"/></test-run>').ok, true);
  assert.equal(readResults('<test-run></test-run>').ok, false);
});

test('게임을 하면서 바꿀 수 있는 숫자만 고른다', () => {
  put('Assets/Logic/Tuning.cs', 'public class Tuning {\n public float jump = 18f;\n [SerializeField] float speed = 6.5f;\n const float Step = 0.5f;\n public readonly int lives = 3;\n void Go() { float local = 7f; }\n}');
  const fits = (code: string, now: number): boolean => engine.knob!.fits(root, { file: 'Assets/Logic/Tuning.cs', code, now });
  assert.deepEqual([fits('jump = 18f', 18), fits('speed = 6.5f', 6.5), fits('Step = 0.5f', 0.5), fits('lives = 3', 3), fits('local = 7f', 7)], [true, true, false, false, false]);
});

test('적힌 버전으로만 연다', () => {
  put('ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 1999.1.1f1\nm_EditorVersionWithRevision: 1999.1.1f1 (abc)\n');
  assert.equal(versionOf(root), '1999.1.1f1');
  assert.throws(() => engine.detect(root), /1999\.1\.1f1.*해당 버전 설치 안 됨/);
});

test('빌드하는 동안 들어가는 도우미 코드는 직접 커밋해도 섞이지 않는다', () => {
  const git = (...args: string[]): string => { const { status, stdout } = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(status, 0); return stdout; };
  git('init', '-q');
  hideBridge(root); hideBridge(root);
  put('Packages/com.atelio.bridge/Runtime/Bridge.cs', 'x');
  put('Packages/manifest.json', '{}');
  git('add', '-A');
  assert.equal(git('ls-files', 'Packages').trim(), 'Packages/manifest.json');
  assert.equal(readFileSync(join(root, '.git/info/exclude'), 'utf8').match(/com\.atelio\.bridge/g)?.length, 1);
});

test('유니티가 고친 설정은 되돌리고, 그사이 합쳐진 설정은 그대로 둔다', () => {
  const git = (...args: string[]): void => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root }).status, 0);
  put('ProjectSettings/Time.asset', 'a'); put('ProjectSettings/Tag.asset', 'a');
  git('add', '-A'); git('commit', '-qm', 'a');
  keepSettings(root);
  put('ProjectSettings/Time.asset', 'merged'); git('commit', '-qam', 'b');
  put('ProjectSettings/Tag.asset', 'engine'); put('ProjectSettings/New.asset', 'engine');
  putBack(root);
  assert.equal(readFileSync(join(root, 'ProjectSettings/Time.asset'), 'utf8'), 'merged');
  assert.equal(readFileSync(join(root, 'ProjectSettings/Tag.asset'), 'utf8'), 'a');
  assert.ok(!existsSync(join(root, 'ProjectSettings/New.asset')));
});
