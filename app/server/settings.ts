// 화면에서 부르는 AI의 모델. 루프의 모델은 게임마다 workflow.config.json에서 고른다.
import { join } from 'node:path';
import { HOME, readJson } from './files.ts';

interface Choice { model: string; effort: string }
export interface Settings { meet: Choice; fix: Choice; plan: Choice; proto: Choice; map: Choice }

const DEFAULTS: Settings = {
  meet: { model: 'opus', effort: 'medium' },
  fix: { model: 'sonnet', effort: 'medium' }, plan: { model: 'opus', effort: 'medium' }, proto: { model: 'opus', effort: 'low' }, map: { model: 'sonnet', effort: 'medium' },
};
export const settings = (): Settings => ({ ...DEFAULTS, ...readJson<Partial<Settings>>(join(HOME, 'settings.json')) });
