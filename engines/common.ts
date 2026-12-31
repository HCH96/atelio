// 엔진마다 채워야 하는 것. 화면, 서버, 루프는 여기 적힌 것만 알고 어떤 엔진인지는 모른다.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Config } from '../kit/loop/config.ts';
import type { Ratio, Size } from './ratio.ts';

/** 워크트리 안에서 화면 주소와 찍은 화면을 두는 곳. .workflow/는 커밋되지 않는다. */
export const SCREEN_FILE = '.workflow/screen.json';
export const SHOTS_FOLDER = '.workflow/screens';

export interface Opened {
  url: string;
  stop: () => Promise<void>;
  /** 창이 따로 뜨는 게임에 하는 부탁. 멈추기, 찍기, 자리 옮기기 */
  ask?: (name: string, query: Record<string, string | number>) => Promise<unknown>;
  /** 켠 뒤에 게임이 바뀌어 새로 켜야 하는지. 없으면 늘 지금 게임을 보여 준다. */
  stale?: () => boolean;
}
export interface Shot { file: string; errors: string[]; text: string }

/** 루프가 게임을 띄워 확인하는 방법. engines/<엔진>/screen.ts의 driver */
export interface ScreenDriver {
  /** 화면을 찍기 전에 할 수 있는 조작 */
  actions: string;
  /** 구현 AI에게 알려 줄 조작 방법. 한 줄에 하나 */
  guide: string[];
  start: (screen: NonNullable<Config['screen']>, folder: string, logFile: string) => Promise<Opened>;
  /** steady는 전후를 견줄 때. 난수를 고정하고, 못 누르는 단추가 있어도 거기까지 찍는다. */
  capture: (folder: string, name: string, actions: string[], steady: boolean, size: Size) => Promise<Shot>;
  /** 게임의 설정에서 화면 비율을 찾는다. */
  ratioOf: (root: string) => Ratio | undefined;
  /** 작업을 남기기 직전에 부른다. 엔진이 소스마다 짝으로 두는 파일을 맞춰 놓는다. */
  settle?: (folder: string) => void;
  editor?: EditorDriver;
}

/** 구현 AI에게 맡기려고 켜 둔 에디터 */
export interface OpenedEditor {
  /** AI가 에디터를 조종할 때 거치는 프로그램. 아무 코드나 실행하는 도구는 여기서 빠진다. */
  server: { command: string; args: string[] };
  /** 글자로 볼 수 없는 파일의 내용을 글로 옮긴다. 파일이 글자로 저장되는 엔진이면 없다. */
  read?: (files: string[]) => Promise<Record<string, string>>;
  stop: () => Promise<void>;
}

/** 씬이나 블루프린트처럼 에디터로만 바꾸는 파일을 AI가 바꾸는 방법. engines/<엔진>/editor.ts의 editor */
export interface EditorDriver {
  /** 구현 AI에게 알려 줄 것. 한 줄에 하나 */
  guide: string[];
  /** 이 파일을 잠그면 함께 바꿔도 되는 파일. 경로 규칙으로 적는다. */
  covers: (file: string) => string[];
  open: (folder: string, logFile: string, say: (text: string) => void) => Promise<OpenedEditor>;
  /** 지난번에 끄지 못하고 남은 에디터를 끈다. */
  sweep: (folder: string) => Promise<void>;
}

/** 이 엔진의 게임으로 플레이 화면에서 할 수 있는 것. 못 하는 것은 단추를 숨긴다. */
export interface Can {
  /** 게임을 하면서 숫자 맞추기 */
  numbers: boolean;
  /** 말했던 장면으로 돌아가기 */
  scene: boolean;
  /** 고치기 전 게임을 켜서 번갈아 해 보기 */
  past: boolean;
}

export interface Version { id: string; name: string; path: string; /** 이 버전에서 처음부터 끝까지 해 봤는지 */ tested: boolean }

/** 있던 게임을 켜는 방법. 알아낸 것으로 설정 파일을 채운다. */
export interface Way {
  how: string;
  name?: string;
  version?: string;
  /** 넣을 파일. 이미 있으면 그대로 둔다. */
  files: { file: string; why: string; text: string }[];
  rules: string;
  config: Pick<Config, 'paths' | 'commands'> & Partial<Omit<Config, 'screen'>> & { screen: Partial<NonNullable<Config['screen']>> };
  checks: string[];
  /** 첫 커밋을 남기기 전에 없으면 넣을 .gitignore. 커다란 폴더가 기록에 들어가지 않게 한다. */
  ignore?: string;
}

export interface Playable { id: string; root: string; name: string }
export interface OpenRequest {
  game: Playable;
  /** 켤 폴더. 고치기 전 게임은 다른 폴더에 있다. */
  root: string;
  config: Config;
  /** 이 게임의 화면 비율로 정한 창 크기 */
  size: Size;
  /** 게임마다 늘 같은 포트 */
  port: number;
  log: string;
  /** 지금 게임인지. 숫자를 맞춰 보는 것은 지금 게임에서만 한다. */
  now: boolean;
  /** 켜는 동안 지금 하는 일 */
  say: (text: string) => void;
}

/** 검사 스크립트가 아니라 컴파일러가 막는 것. 규칙 화면에 검사와 나란히 보인다. */
export interface Guard { name: '린터' | '화면 분리'; text: string; /** 이것이 지켜 주는 규칙의 글 */ rule: string; /** 그렇게 정해 둔 파일 */ files: string[] }

/** 씬이나 블루프린트를 AI가 에디터로 바꾸게 할 때 게임의 설정과 규칙에서 바꿀 것 */
export interface Editing {
  /** 이 게임의 엔진 버전과 이 컴퓨터에서 AI가 에디터를 쓸 수 있는지 */
  can: (root: string) => boolean;
  files: string[];
  /** 함께 바꿀 수 있어야 하는 경로 */
  editable: string[];
  /** AGENTS.md에서 바꿀 글. 첫 줄이 바꾸지 말라는 규칙이다. */
  lines: [before: string, after: string][];
}

/** engines/<엔진>/engine.ts의 engine */
export interface Engine {
  name: string;
  order: number;
  can: Can;
  /** 숫자를 찾을 수 있는 코드 파일 */
  code: RegExp;
  /** 게임을 하면서 바꿀 수 있는 숫자가 정해져 있으면, 그런 숫자인지와 AI에게 알려 줄 말 */
  knob?: { fits: (root: string, knob: { file: string; code: string; now: number }) => boolean; guide: string };
  /** 컴퓨터에 깔린 버전. 버전이 없는 엔진은 빈 목록 */
  versions: () => Version[];
  /** 버전이 있어야 하는 엔진인데 없을 때 할 말 */
  missing?: string;
  /** 새 프로젝트 화면에 덧붙일 말 */
  note?: string;
  /** 새 프로젝트에 이름, 버전, 화면 비율을 채운다. */
  fill: (root: string, title: string, version: string | undefined, ratio: Ratio) => void;
  /** 새 프로젝트에서 화면 분리를 뺀다. 템플릿에는 들어 있다. */
  unsplit: (root: string) => void;
  /** 템플릿에는 에디터 파일을 바꾸지 않게 되어 있다. 에디터를 쓸 수 있는 게임이면 푼다. */
  editing?: Editing;
  /** 이 게임에서 컴파일러가 막고 있는 것. 설정 파일을 그대로 읽는다. 없으면 검사 스크립트로만 본다. */
  guards?: (root: string) => Guard[];
  /** 게임의 설정에서 화면 비율을 찾는다. 없으면 undefined */
  ratioOf: (root: string) => Ratio | undefined;
  /** 폴더 경로에 영어만 되는 엔진이면, 이름에 한글이 있을 때 대신 쓸 폴더 이름 */
  latin?: string;
  /** 이 폴더가 이 엔진의 게임이면 켜는 방법. 아니면 undefined, 게임이지만 열 수 없으면 이유를 던진다. */
  detect: (root: string) => Way | undefined;
  /** 안쪽 폴더가 게임처럼 보이는지. 잘못 고른 폴더를 알려 줄 때 쓴다. */
  looks: (root: string) => boolean;
  /** 게임 폴더에 꼭 있는 파일. 폴더를 못 찾았을 때 알려 준다. */
  hint: string;
  /** 키트의 기본 파일 가운데 새 프로젝트에 넣지 않을 것 */
  skip?: string[];
  /** 준비 명령을 이미 마쳐서 다시 하지 않아도 되는지 */
  prepared: (root: string) => boolean;
  titleOf: (root: string) => string | undefined;
  /** 앱 안에서 해 볼 수 있게 켠다. */
  open: (request: OpenRequest) => Promise<Opened>;
  /** 게임을 켜 둔 채로 새 코드를 미리 빌드할 수 있으면. 그러면 고친 게임을 켤 때 기다리지 않는다. */
  ahead?: (root: string) => Promise<void>;
}

/** 이 프로세스가 잡아 둔 포트. 서버가 아직 포트를 잡기 전에 다른 슬롯이 같은 번호를 받지 않게 한다. */
const usedPorts = new Set<number>();
export const leavePort = (port: number): void => { usedPorts.delete(port); };
/** 브라우저와 Node의 fetch가 위험하다며 접속하지 않는 번호. 잡히면 켜져 있어도 부를 수 없다. */
const BLOCKED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

export async function takePort(): Promise<number> {
  const free = (): Promise<number> => new Promise((done, fail) => {
    const server = createServer();
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
  let number = await free();
  while (usedPorts.has(number) || BLOCKED.has(number)) number = await free();
  usedPorts.add(number);
  return number;
}

/** 켤 수 없을 때 사람에게 그대로 보여 줄 말 */
export class EngineProblem extends Error {}

/** 화면 분리를 빼면 그 설정 파일도 AI가 고칠 수 있다. */
export function unprotect(root: string, files: string[]): void {
  const file = join(root, 'workflow.config.json');
  const config = JSON.parse(readFileSync(file, 'utf8')) as { paths: { protected: string[] } };
  config.paths.protected = config.paths.protected.filter((path) => !files.includes(path));
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** 에디터 파일을 바꾸지 말라는 규칙이 있으면 풀고, 바꾼 파일을 돌려준다. 규칙이 없으면 사람이 따로 정한 것이므로 건드리지 않는다. */
export function allowEditing(root: string, editing: Editing | undefined): string[] {
  const [config, rules] = ['workflow.config.json', 'AGENTS.md'].map((name) => join(root, name));
  if (!editing || !existsSync(config) || !existsSync(rules)) return [];
  const text = readFileSync(rules, 'utf8');
  if (!text.includes(editing.lines[0][0]) || !editing.can(root)) return [];
  unprotect(root, editing.files);
  const settings = JSON.parse(readFileSync(config, 'utf8')) as { paths: { editable: string[]; exclusive?: string[] } };
  settings.paths.editable = [...new Set([...settings.paths.editable, ...editing.editable])];
  settings.paths.exclusive = [...new Set([...settings.paths.exclusive ?? [], ...editing.files])];
  writeFileSync(config, `${JSON.stringify(settings, null, 2)}\n`);
  writeFileSync(rules, editing.lines.reduce((now, [before, after]) => now.replace(before, after), text));
  return ['workflow.config.json', 'AGENTS.md'];
}
