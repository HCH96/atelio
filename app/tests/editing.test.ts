// AI에게 에디터를 맡기는 범위: 어떤 게임에서 수정 금지를 푸는지, 어떤 도구를 막는지, 꺼진 에디터의 자리를 비우는지
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { allowEditing } from '../../engines/common.ts';
import { liveIn, shut } from '../../engines/editing.ts';
import { driverOf } from '../../engines/index.ts';
import { engine as unity } from '../../engines/unity/engine.ts';
import { allowed as unityTool } from '../../engines/unity/editor.ts';
import { engine as unreal } from '../../engines/unreal/engine.ts';
import { allowed as unrealTool, editor as unrealEditor, stateLines } from '../../engines/unreal/editor.ts';

const base = mkdtempSync(join(tmpdir(), 'atelio-editing-'));
after(() => rmSync(base, { recursive: true, force: true }));
const templates = join(import.meta.dirname, '../../engines');
const game = (engine: string, name: string): string => { const root = join(base, `${engine}-${name}`); cpSync(join(templates, engine, 'templates/_common'), root, { recursive: true }); return root; };
const paths = (root: string) => (JSON.parse(readFileSync(join(root, 'workflow.config.json'), 'utf8')) as { paths: Record<string, string[]> }).paths;
const rules = (root: string): string => readFileSync(join(root, 'AGENTS.md'), 'utf8');

for (const [id, { editing }] of Object.entries({ unity, unreal })) {
  test(`${id}: 루프가 에디터를 찾는다`, async () => { assert.ok((await driverOf(id)).editor); });

  test(`${id}: 에디터를 쓸 수 있으면 금지를 풀고, 아니면 그대로 둔다`, () => {
    const old = game(id, 'old');
    assert.deepEqual(allowEditing(old, { ...editing!, can: () => false }), []);
    assert.match(rules(old), /만들거나 바꾸지 않는다/);
    const root = game(id, 'new');
    assert.equal(allowEditing(root, { ...editing!, can: () => true }).length, 2);
    assert.doesNotMatch(rules(root), /만들거나 바꾸지 않는다|손대지 않고/);
    assert.match(rules(root), /잠가 둔 파일만 `editor` 도구로/);
    for (const file of editing!.files) assert.ok(!paths(root).protected.includes(file) && paths(root).exclusive.includes(file));
    for (const file of editing!.editable) assert.ok(paths(root).editable.includes(file));
    // 그 뒤에 사람이 다시 막은 것은 풀지 않는다.
    const config = JSON.parse(readFileSync(join(root, 'workflow.config.json'), 'utf8')); config.paths.protected.push(editing!.files[0]);
    writeFileSync(join(root, 'workflow.config.json'), JSON.stringify(config));
    assert.deepEqual(allowEditing(root, { ...editing!, can: () => true }), []);
    assert.ok(paths(root).protected.includes(editing!.files[0]));
  });
}

test('코드 실행, 파일, 셸, 메뉴 도구는 맡기지 않는다', () => {
  for (const name of ['scene_save', 'prefab_create', 'component_set_field', 'asset_refresh', 'editor_save_project', 'editor_status']) assert.ok(unityTool(name), name);
  for (const name of ['script_eval', 'script_run', 'script_eval_file', 'editor_invoke_menu', 'editor_quit', 'build_run', 'package_add', 'asset_write_text', 'asset_import', 'job_batch', 'settings_player_set']) assert.ok(!unityTool(name), name);
  for (const name of ['EditorToolset.LevelToolset.SaveCurrentLevel', 'BlueprintToolsets.BlueprintToolset.ConnectPins', 'EditorToolset.AssetToolset.SaveAsset']) assert.ok(unrealTool(name), name);
  for (const name of ['editor_toolset.toolsets.python_scripting.PythonScriptingTools.execute_python', 'ShellToolset.ShellToolset.Run', 'Engine.ConsoleSubsystem.ExecuteCommand', 'FileSystemToolset.FileSystemToolset.Write', 'PluginToolset.PluginToolset.Create', 'EditorToolset.EditorAppToolset.ExitEditor', 'EditorToolset.DataTableToolset.ImportFile']) assert.ok(!unrealTool(name), name);
});

test('맵을 잠그면 맵에 놓인 것을 따로 저장하는 파일도 함께 바꿀 수 있다', () => {
  assert.deepEqual(unrealEditor.covers('Content/Maps/Town.umap'), ['Content/__ExternalActors__/Maps/Town/**', 'Content/__ExternalObjects__/Maps/Town/**', 'Content/Maps/Town_BuiltData.uasset']);
  assert.deepEqual(unrealEditor.covers('Content/BP/BP_Enemy.uasset'), []);
});

test('갑자기 꺼진 에디터는 켜진 것으로 보지 않고, 자리를 비운다', async () => {
  const root = join(base, 'dead'); const seat = join(base, 'seat.json');
  mkdirSync(join(root, '.workflow'), { recursive: true });
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  writeFileSync(seat, '{}');
  writeFileSync(join(root, '.workflow/editor.json'), JSON.stringify({ engine: 'unreal', pid, port: 1, seat }));
  assert.equal(liveIn(root), undefined);
  await shut(root);
  assert.ok(!existsSync(seat) && !existsSync(join(root, '.workflow/editor.json')));
});

test('블루프린트의 부품은 비었거나 꺼진 값을 빼고 한 줄씩 적는다', () => {
  const state = { class: '/Script/Engine.Actor', properties: { bHidden: '{"bHidden":false}' }, components: { Cone: { class: 'StaticMeshComponent', properties: { staticMesh: '{"staticMesh":{"refPath":"/Engine/BasicShapes/Cone.Cone"}}', tags: '{"tags":[]}', relativeLocation: '{"relativeLocation":{"x":0,"y":0,"z":70}}' } } } };
  assert.deepEqual(stateLines(JSON.stringify({ returnValue: JSON.stringify(state) })), ['자신: /Script/Engine.Actor', 'Cone: StaticMeshComponent', 'Cone.staticMesh = {"refPath":"/Engine/BasicShapes/Cone.Cone"}', 'Cone.relativeLocation = {"x":0,"y":0,"z":70}']);
  assert.deepEqual(stateLines('읽지 못함'), ['읽지 못함']);
});
