// 저장 데이터 구조. 바꾸면 예전 저장을 못 읽을 수 있어 무거운 경로로 둔다.
import { newGame } from '../logic/game.js';

const KEY = 'practice-save';

export const save = (storage, state) => storage.setItem(KEY, JSON.stringify({ version: 1, state }));

export function load(storage) {
  const text = storage.getItem(KEY);
  if (!text) return newGame();
  const data = JSON.parse(text);
  if (data.version !== 1) throw new Error(`모르는 저장 버전: ${data.version}`);
  return data.state;
}
