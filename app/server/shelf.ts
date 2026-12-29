// 프로토타입이 놓이는 곳. 게임에서 만든 것은 그 게임 폴더에, 프로젝트 없이 만든 것은 Atelio의 prototypes/에 둔다.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { HOME, Problem, PROTOS } from './files.ts';
import { findGame, listGames, type Game } from './projects.ts';

/** 프로젝트 없이 여는 회의의 자리. 게임의 번호는 -로 시작하지 않아 겹치지 않는다. */
export const LOBBY: Game = { id: '-', name: '프로젝트 없음', root: join(HOME, 'lobby') };
export const isLobby = ({ id }: Pick<Game, 'id'>): boolean => id === LOBBY.id;
/** 회의를 여는 곳. 게임이거나 프로젝트 없는 자리 */
export function findPlace(id: string): Game {
  if (id !== LOBBY.id) return findGame(id);
  mkdirSync(LOBBY.root, { recursive: true });
  return LOBBY;
}

const shelfOf = ({ root }: Game): string => join(root, '.workflow/protos');

/** 놓여 있는 프로토타입 전부. 예전에 만든 것은 게임의 것도 prototypes/에 있다. */
export const protoFolders = (): { id: string; folder: string; game?: string }[] => [{ folder: PROTOS, game: undefined }, ...listGames().map((game) => ({ folder: shelfOf(game), game: game.id }))]
  .flatMap(({ folder, game }) => (existsSync(folder) ? readdirSync(folder).map((id) => ({ id, folder: join(folder, id), ...(game ? { game } : {}) })) : []));

export function protoFolder(id: string): string {
  const name = /^\w+$/.test(id) ? id : undefined;
  const found = name && [PROTOS, ...listGames().map(shelfOf)].map((folder) => join(folder, name)).find((folder) => existsSync(folder));
  if (!found) throw new Problem('프로토타입 없음. 삭제됐거나 주소가 다름');
  return found;
}

/** 새로 만들 자리 */
export function newProtoFolder(id: string, game?: Game): string {
  const folder = join(game ? shelfOf(game) : PROTOS, id);
  mkdirSync(folder, { recursive: true });
  return folder;
}

/** 프로젝트 없이 만든 것으로 게임을 시작하면 그 게임 폴더로 옮긴다. 드라이브가 달라도 되게 복사한 뒤 지운다. */
export function moveProto(id: string, game: Game): void {
  const from = protoFolder(id);
  const to = join(shelfOf(game), id);
  if (from === to) return;
  cpSync(from, to, { recursive: true });
  rmSync(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
