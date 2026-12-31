// 씬처럼 에디터로만 바꾸는 파일을 시험할 때 쓰는 도구. 에디터는 켜고 끈 것만 적는 가짜다.
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { EditorDriver } from '../../../engines/common.ts';
import { codeFile, exists, implemented, read, write, type Fake } from './helper.ts';
import { together } from './slots.ts';

export const scene = (name: string): string => `src/scenes/${name}.unity`;
/** 화면은 따로 시험한다. 여기서는 잠그는 순서만 본다. */
export const scenes = (slots = 2) => (config: any): void => { config.slots = slots; config.paths.exclusive = ['**/*.unity']; delete config.screen; };

export function fakeEditor(): EditorDriver & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls, guide: ['저장은 `save`로 한다'], covers: (file) => [`${file}.parts/**`],
    sweep: async (folder) => { calls.push(`정리 ${basename(folder)}`); },
    open: async (folder) => {
      const id = basename(folder);
      calls.push(`켬 ${id}`);
      return {
        server: { command: 'editor', args: [folder] }, stop: async () => { calls.push(`끔 ${id}`); },
        read: async (files) => Object.fromEntries(files.map((file) => [file, `읽음: ${readFileSync(join(folder, file), 'utf8')}`])),
      };
    },
  };
}

/** 01은 Town을 잠근 채 Cave를, 02는 Cave를 잠근 채 Town을 달라고 한다. 둘 다 잠갔으면 씬에 제 번호를 더한다. */
export function crossed(): Fake {
  const both = together(2);
  return async ({ role, cwd, prompt }, id) => {
    if (role !== 'implement') return undefined;
    const [mine, other] = id === 'F01-01' ? ['Town', 'Cave'] : ['Cave', 'Town'];
    const locked = /지금 잠가 둔 파일: (.*)/.exec(prompt)![1];
    write(cwd, codeFile(id), `export const name = '${id}';\n`);
    const add = (name: string): void => { const text = exists(cwd, scene(name)) ? read(cwd, scene(name)) : ''; if (!text.includes(id)) write(cwd, scene(name), `${text}${id}\n`); };
    add(mine);
    if (!locked.includes(other)) {
      if (!prompt.includes('# 하던 코드')) await both().catch(() => {}); // 다시 켠 뒤에는 혼자일 수 있다.
      return implemented({ files: [scene(other)] });
    }
    add(other);
    return implemented({ files: [] });
  };
}
