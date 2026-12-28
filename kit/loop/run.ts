// 프로젝트 폴더에서 실행하는 명령.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { callAi } from './ai.ts';
import { LOG_FILE, startBackground } from './background.ts';
import { execShell, outputText, tail } from './exec.ts';
import { compareTask } from './compare.ts';
import { CONFIG_FILE, ConfigError, crossCheck, loadConfig, ROLE_NAMES, ROLES, type Config, type ModelChoice } from './config.ts';
import { eventWriter, readEvents, type Step } from './events.ts';
import { Git } from './git.ts';
import { readLimit, waitForLimit } from './limit.ts';
import { answerTask, approvePlan, runLoop, StartError } from './loop.ts';
import { createNotifier } from './notify.ts';
import { isPlanReview, PLAN_REVIEW_SCHEMA, planReviewPrompt, planText } from './prompts.ts';
import { projectReport, STEP_NAMES, TALK_STEPS } from './report.ts';
import { cancelTask, revertTask } from './revert.ts';
import { initProject, linkSkills, type SetupResult } from './setup.ts';
import { runningLoop, STOP_FILE, Store } from './store.ts';
import { label, readDraftTasks, readTasks, TaskError, type Task } from './tasks.ts';

const USAGE = `사용법 (프로젝트 폴더에서 실행)
  node <키트 폴더>/loop/run.ts init                     지금 폴더에 키트의 템플릿을 넣음
  node <키트 폴더>/loop/run.ts link                     키트의 스킬을 Claude Code에 연결. 한 번만 하면 됨
  node <키트 폴더>/loop/run.ts check                    설정과 커밋된 작업 문서 확인
  node <키트 폴더>/loop/run.ts checks                   지금 폴더에서 자동 검사만 실행. 하나라도 실패하면 1로 끝남. 커밋 훅이 부름
  node <키트 폴더>/loop/run.ts review F01               커밋하기 전의 명세, 작업, 계획을 다른 AI가 한 번 검토
  node <키트 폴더>/loop/run.ts start                    루프 실행. 끊겼으면 이어서 함
  node <키트 폴더>/loop/run.ts start --background       창이나 세션을 닫아도 계속 돌게 켬. 출력은 .workflow/loop.log
  node <키트 폴더>/loop/run.ts stop                     도는 루프를 하던 단계까지만 하고 멈추게 함
  node <키트 폴더>/loop/run.ts status                   남은 작업, 질문, 승인할 계획, AI가 대신 답한 것 보기
  node <키트 폴더>/loop/run.ts answer F01-02 "답"       멈춘 작업에 답하기
  node <키트 폴더>/loop/run.ts approve F01-02           무거운 작업의 구현 계획 승인. 고칠 점이 있으면 answer로 적음
  node <키트 폴더>/loop/run.ts revert F01-02            합쳐진 작업 하나만 되돌림. 뒤에 합쳐진 작업은 그대로 둠
  node <키트 폴더>/loop/run.ts cancel F01-02            아직 합쳐지지 않은 작업을 그만둠. 작업 문서와 함께 바꾼 명세도 예전으로 돌림
  node <키트 폴더>/loop/run.ts compare F01-02           합쳐진 작업의 고치기 전과 뒤를 같은 조작으로 찍음
  node <키트 폴더>/loop/run.ts report                   시간과 토큰 보고서를 .workflow/report.html에 만듦
  node <키트 폴더>/loop/run.ts record F01 design        스킬이 대화한 시간을 남김. design, spec, split으로 시작하고 end로 끝냄
다른 설정 파일을 쓰려면 --config 파일`;

/** 명령마다 뒤에 붙는 값의 수 */
const ARGUMENTS: Record<string, number> = { init: 0, link: 0, status: 0, record: 2, check: 0, checks: 0, review: 1, start: 0, stop: 0, answer: 2, approve: 1, revert: 1, cancel: 1, compare: 1, report: 0 };

const modelText = ({ provider, model, effort }: ModelChoice): string => [provider, model, effort].filter(Boolean).join(' ');

function describe(config: Config): string {
  const { roles } = config;
  const lines = ROLES.map((role) => {
    const next = roles[role].fallback.map(modelText).join(' → ');
    return `- ${ROLE_NAMES[role]}: ${modelText(roles[role])}${next ? ` (한도에 걸리면 ${next})` : ''}`;
  });
  return [
    ...lines,
    `- 교차 검사: 테스트는 ${crossCheck(roles.writeTests, roles.checkTests)}, 코드는 ${crossCheck(roles.implement, roles.review)}`,
    `- 자동 검사: ${config.commands.checks.map(({ name }) => name).join(' → ')}`,
    `- 슬롯 ${config.slots}개, 최대 ${config.maxAttempts}번 시도`,
    `- 알림: ${config.notify.type === 'none' ? '없음' : config.notify.type}`,
  ].join('\n');
}

/** 지금 폴더에서 자동 검사를 차례로 실행한다. 커밋하려는 것이 아니라 폴더에 있는 그대로를 본다. */
async function runChecks(root: string, config: Config): Promise<boolean> {
  // 훅 안에서는 Git이 자기 폴더와 인덱스를 환경 변수로 알려 준다. 임시 저장소를 만드는 테스트가 이 저장소를 건드리지 않게 지운다.
  for (const name of Object.keys(process.env)) if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|OBJECT_DIRECTORY|COMMON_DIR)$/.test(name)) delete process.env[name];
  for (const { name, run, timeoutMinutes } of config.commands.checks) {
    const result = await execShell(run, { cwd: root, timeoutMs: timeoutMinutes * 60_000 });
    if (result.code !== 0) { console.error(`검사 실패: ${name}\n${tail(outputText(result), 40)}`); return false; }
    console.error(`검사 통과: ${name}`);
  }
  return true;
}

/** 멈춘 작업의 질문. 답하지 않은 것만 보여 준다. */
function questionsText(root: string, tasks: Task[]): string {
  const store = new Store(root);
  return tasks.map(({ id, category }) => {
    const { waiting, plan, questions } = store.load(id);
    if (waiting === 'plan' && plan) return `\n${label(id, category)} 구현 계획 (.workflow/plans/${id}.md)\n${planText(plan)}\n승인: approve ${id}, 고칠 점: answer ${id} "의견"`;
    const open = questions.filter(({ answer }) => !answer);
    return [`\n${label(id, category)}`, ...open.map(({ content, recommendation, handed }) => `- 질문: ${content}\n  추천: ${recommendation}${handed ? `\n  넘긴 이유: ${handed}` : ''}`)].join('\n');
  }).join('\n');
}

/** 끝난 작업까지 포함해 AI가 사람 대신 답한 질문. 없으면 빈 목록 */
function aiAnswersText(root: string, tasks: Task[]): string[] {
  const names = new Map(tasks.map(({ id, category }) => [id, label(id, category)]));
  const lines = readEvents(root).events.flatMap((event) => (event.type === 'answer' && names.has(event.task!)
    ? [`- ${names.get(event.task!)} ${event.question}\n  답: ${event.answer} (${event.reason})`] : []));
  return lines.length > 0 ? ['\nAI가 대신 답한 것', ...lines] : [];
}

function setupText({ done, skipped }: SetupResult, action: string): string {
  return [`${action}: ${done.join(', ') || '없음'}`, ...(skipped.length > 0 ? [`이미 있어 건드리지 않음: ${skipped.join(', ')}`] : [])].join('\n');
}

/** 다음 단계를 남기면 앞 단계는 끝난 것으로 센다. */
function record(root: string, feature: string, step: string): string {
  if (!/^F\d{2,}$/.test(feature)) throw new StartError('기능 번호가 F01 형식이 아님');
  if (step !== 'end' && !TALK_STEPS.includes(step as Step)) throw new StartError(`단계는 ${TALK_STEPS.join(', ')}, end 중 하나여야 함`);
  eventWriter(root, `talk-${new Date().toISOString()}`)({ type: 'state', feature, ...(step === 'end' ? { state: 'done' } : { state: 'running', step: step as Step }) });
  return step === 'end' ? `${feature} 대화 끝` : `${feature} ${STEP_NAMES[step as Step]} 시작`;
}

function status(root: string, config: Config): string {
  const git = new Git(root, config.mainBranch);
  const tasks = readTasks(git, config);
  const merged = git.mergedTasks();
  const store = new Store(root);
  const left = tasks.filter(({ id }) => !merged.has(id));
  const blocked = left.filter(({ id }) => store.load(id).status === 'blocked');
  const rest = left.filter((task) => !blocked.includes(task));
  const limit = runningLoop(root) ? readLimit(root) : undefined;
  return [
    `루프: ${limit ? `사용 한도가 풀리기를 기다림. ${new Date(limit.until).toLocaleString('ko-KR')}에 자동 재개` : runningLoop(root) ? '돌고 있음' : '꺼져 있음'}`,
    `병합 ${tasks.length - left.length}개, 답변 대기 ${blocked.length}개, 남음 ${rest.length}개`,
    ...rest.map(({ id, title, category }) => `- ${label(id, category)} ${title}`),
    ...(blocked.length > 0 ? [questionsText(root, blocked)] : []),
    ...aiAnswersText(root, tasks),
  ].join('\n');
}

/** 승인받기 전에 명세, 작업, 계획의 초안을 새 세션이 한 번 본다. 아무것도 고치지 않는다. */
async function review(root: string, config: Config, feature: string): Promise<number> {
  const merged = new Git(root, config.mainBranch).mergedTasks();
  const tasks = readDraftTasks(root, config).filter((task) => task.feature === feature && !merged.has(task.id));
  if (tasks.length === 0) throw new StartError(`${feature}의 남은 작업 문서가 없음`);
  const heavy = tasks.filter(({ grade }) => grade === 'heavy');
  if (heavy.length === 0) {
    console.log('무거운 작업이 없어 검토하지 않음');
    return 0;
  }
  const missing = heavy.filter(({ plan }) => !plan);
  if (missing.length > 0) throw new StartError(missing.map(({ id }) => `${id}: 무거운 작업인데 "## 구현 계획"이 없음`).join('\n'));
  const specs = [...new Set(tasks.flatMap((task) => task.specs))].map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
  const { review: { fallback, ...primary } } = config.roles;
  for (const [index, choice] of [primary, ...fallback].entries()) {
    const startedAt = Date.now();
    const result = await callAi({
      choice, role: 'review', access: 'read', prompt: planReviewPrompt(tasks, specs), schema: PLAN_REVIEW_SCHEMA, cwd: root, commands: [],
      logFile: join(root, '.workflow/logs', `${feature}-review-plan.log`),
    });
    eventWriter(root, `review-${new Date().toISOString()}`)({
      type: 'ai', feature, step: 'plan', role: 'review', attempt: index + 1, provider: choice.provider, model: choice.model, ...(choice.effort ? { effort: choice.effort } : {}),
      ...(result.session ? { session: result.session } : {}), durationMs: Date.now() - startedAt, result: result.result, ...(result.tokens ? { tokens: result.tokens } : {}),
    });
    if (result.result === 'limit') continue;
    if (result.result !== 'ok' || !isPlanReview(result.data)) throw new StartError(`검토하지 못함. ${result.result === 'ok' ? '응답이 정해진 형식이 아님' : result.message}`);
    const { problems, questions } = result.data;
    console.log(['고칠 것', ...problems.map(({ task, detail }) => `- ${task}: ${detail}`), ...(problems.length === 0 ? ['- 없음'] : []),
      '\n미리 물을 것', ...questions.map(({ content, recommendation }) => `- ${content}\n  추천: ${recommendation}`), ...(questions.length === 0 ? ['- 없음'] : [])].join('\n'));
    return 0;
  }
  throw new StartError('검토할 수 있는 모델이 모두 사용 한도에 걸림');
}

async function start(root: string, config: Config): Promise<number> {
  const log = (message: string): void => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${message}`);
  const notify = createNotifier(config.notify);
  const summary = await runLoop(root, config, {
    callAi, notify, log,
    waitForLimit: async (reason, until) => {
      const when = until ? new Date(until).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : undefined;
      log(`${reason}\n${when ? `${when}에 풀린다. 그때` : '풀리는 시각을 몰라 15분마다'} 알아서 이어서 함. 멈추려면 stop`);
      await notify({ kind: 'stopped', title: '사용 한도 대기', body: when ? `${when}에 자동 재개` : '15분마다 재시도' });
      return waitForLimit(root, reason, until);
    },
  });
  const tasks = readTasks(new Git(root, config.mainBranch), config);
  const name = (id: string): string => label(id, tasks.find((task) => task.id === id)?.category);
  console.log(`\n병합: ${summary.merged.map(name).join(', ') || '없음'}`);
  for (const { id, reason } of summary.waiting) console.log(`대기: ${name(id)} ${reason}`);
  if (summary.blocked.length > 0) console.log(`답변 대기: ${summary.blocked.map(name).join(', ')}\n${questionsText(root, tasks.filter(({ id }) => summary.blocked.includes(id)))}\n\n답하기: node <키트 폴더>/loop/run.ts answer <작업> "답"`);
  for (const line of aiAnswersText(root, tasks)) console.log(line);
  if (summary.stopped) console.error(`\n멈춤: ${summary.stopped}`);
  return !summary.stopped && summary.blocked.length === 0 && summary.waiting.length === 0 ? 0 : 1;
}

async function main(): Promise<number> {
  let command: string;
  let rest: string[];
  let file: string;
  let background: boolean;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: 'string', default: CONFIG_FILE }, background: { type: 'boolean', default: false } } });
    [command, ...rest] = positionals;
    file = values.config;
    background = values.background;
    if ((background && command !== 'start') || !(command in ARGUMENTS) || rest.length !== ARGUMENTS[command]) throw new Error();
  } catch {
    console.error(USAGE);
    return 1;
  }
  const root = process.cwd();
  if (command === 'report') {
    const out = projectReport(root);
    if (out) console.log(`보고서: ${out}`);
    else console.error('기록이 없음. 루프를 한 번 돌린 뒤 만든다');
    return out ? 0 : 1;
  }
  try {
    if (command === 'init') {
      console.log(`${setupText(initProject(root), '만든 파일')}\n설정을 채워 커밋한 뒤 check로 확인한다`);
      return 0;
    }
    if (command === 'link') {
      const result = linkSkills();
      console.log(setupText(result, '연결한 스킬'));
      return result.skipped.length > 0 ? 1 : 0;
    }
    if (command === 'record') {
      console.log(record(root, rest[0], rest[1]));
      return 0;
    }
    if (command === 'stop') {
      if (!runningLoop(root)) throw new StartError('도는 루프가 없음');
      writeFileSync(join(root, STOP_FILE), '');
      console.log('하던 단계가 끝나면 멈춘다. 다시 start하면 이어서 한다');
      return 0;
    }
    const config = loadConfig(root, file);
    if (command === 'start' && background) {
      const owner = runningLoop(root);
      if (owner) throw new StartError(`루프가 이미 실행 중임 (프로세스 ${owner})`);
      const started = await startBackground(root, file);
      if ('output' in started) {
        console.log(`루프가 바로 끝남\n${started.output}`);
        return 1;
      }
      console.log(`루프를 켬 (프로세스 ${started.pid}). 이 창을 닫아도 계속 돈다. 상태는 status, 출력은 ${LOG_FILE}, 멈출 때는 stop`);
      return 0;
    }
    if (command === 'checks') return await runChecks(root, config) ? 0 : 1;
    if (command === 'review') return await review(root, config, rest[0]);
    if (command === 'start') return await start(root, config);
    if (command === 'status') {
      console.log(status(root, config));
      return 0;
    }
    if (command === 'approve') {
      approvePlan(root, rest[0]);
      console.log(`${rest[0]}의 계획을 승인함. 루프가 돌고 있지 않으면 start로 이어서 한다`);
      return 0;
    }
    if (command === 'revert') {
      const { specs, kept } = revertTask(root, config, rest[0]);
      console.log([`${rest[0]}만 되돌림`, ...(specs.length > 0 ? [`함께 되돌린 명세: ${specs.join(', ')}`] : []), ...(kept.length > 0 ? [`그 뒤에 또 바뀌어 그대로 둔 명세: ${kept.join(', ')}`] : [])].join('\n'));
      return 0;
    }
    if (command === 'cancel') {
      cancelTask(root, config, rest[0]);
      console.log(`${rest[0]}를 그만둠`);
      return 0;
    }
    if (command === 'compare') {
      const made = await compareTask(root, config, rest[0]);
      console.log(made.map(({ before, after }) => `${before} → ${after}`).join('\n') || '찍어 둔 화면이 없어 견줄 것이 없음');
      return 0;
    }
    if (command === 'answer') {
      answerTask(root, rest[0], rest[1]);
      console.log(`${rest[0]}에 답을 적음. 루프가 돌고 있지 않으면 start로 이어서 한다`);
      return 0;
    }
    console.log(`설정 확인 통과: ${file}\n${describe(config)}`);
    const tasks = readTasks(new Git(root, config.mainBranch), config);
    console.log(`- 커밋된 작업 문서: ${tasks.length}개`);
    return 0;
  } catch (error) {
    if (error instanceof ConfigError) console.error(`시작할 수 없음: ${file}\n${error.problems.map((problem) => `- ${problem}`).join('\n')}`);
    else if (error instanceof StartError || error instanceof TaskError) console.error(`시작할 수 없음: ${error.message}`);
    else throw error;
    return 1;
  }
}

process.exitCode = await main();
