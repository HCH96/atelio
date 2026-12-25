// 게임 규칙. 화면과 저장을 모르고, 명령을 받아 새 상태를 돌려준다.
export const newGame = () => ({ coins: 0 });

export function command(state, name) {
  if (name === 'collect') return { ...state, coins: state.coins + 1 };
  throw new Error(`모르는 명령: ${name}`);
}
