// 최고 기록. 형식을 바꾸면 전에 한 사람의 기록이 사라질 수 있다.
const KEY = 'best-v1';
export const readBest = () => Number(localStorage.getItem(KEY)) || 0;
export const writeBest = (score) => localStorage.setItem(KEY, String(score));
