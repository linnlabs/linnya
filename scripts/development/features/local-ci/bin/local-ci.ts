import { readdirSync, readFileSync, mkdirSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { readCommittedChanges, readWorkingCopyChanges } from '../../../orchestration/readWorkingCopyChanges';
import {
  LOCAL_CI_DEFAULT_CONCURRENCY,
  LOCAL_CI_DEFAULT_LOAD_SENSITIVE_CONCURRENCY,
  LOCAL_CI_STEP_KIND_REASON,
  LOCAL_CI_TEST_WORKER_HEADROOM,
} from '../definitions/localCiSchedule';
import { buildLocalCiLanes } from '../functions/buildLocalCiLanes';
import { buildLocalCiPlan, type ParsedWorkflow } from '../functions/buildLocalCiPlan';
import {
  buildLocalCiPreflightPlanFromWorkflows,
  LOCAL_CI_PREFLIGHT_CANVAS_GUARD_STEP,
} from '../functions/buildLocalCiPreflightPlan';
import { localCiLaneInputKey, localCiLaneStepKeys, selectLocalCiLaneReuse, summarizeLocalCiLanes } from '../functions/localCiLaneReuse';
import type { LocalCiLaneReuse, LocalCiToolchain } from '../definitions/localCiReuse';
import { readLocalCiReuseSources } from '../orchestration/readLocalCiReuseSources';
import { resolveLocalCiParallelism, type LocalCiParallelism } from '../functions/pickLocalCiStarts';
import { prepareLocalCiCheckout, pruneOrphanedLocalCiCheckouts } from '../orchestration/prepareLocalCiCheckout';
import type { planLocalCiFrontend } from '../orchestration/localCiFrontend';
import { withLocalCiLock } from '../orchestration/withLocalCiLock';
import { pruneLocalCiRuns } from '../orchestration/pruneLocalCiRuns';
import { LOCAL_CI_KEEP_RUNS, LOCAL_CI_RECEIPT_KEEP_DAYS } from '../definitions/localCiRetention';
import { formatLocalCiFailureDigest } from '../functions/summarizeLocalCiFailure';
import { LOCAL_CI_LOAD_SAMPLE_MS } from '../definitions/localCiHistory';
import { buildLocalCiHistoryEntry, summarizeLocalCiLoad } from '../functions/buildLocalCiHistoryEntry';
import { TEST_TIME_BUDGET_DIR_ENV } from '../../../../test-runner/features/test-time-budget/definitions/testTimeBudget';
import { LOCAL_CI_TEST_TIME_BUDGET_DIRECTORY } from '../definitions/localCiTestTimeBudget';
import { formatLocalCiTestTimeBudget } from '../functions/summarizeLocalCiTestTimeBudget';
import { readLocalCiTestTimeBudget } from '../orchestration/readLocalCiTestTimeBudget';
import {
  appendLocalCiHistory,
  collectLocalCiEvidence,
  runLocalCiPlan,
  writeLocalCiSummary,
  type LocalCiRunOutcome,
  type LocalCiStepResult,
} from '../orchestration/runLocalCiPlan';

const USAGE = `用法：pnpm run ci:local [选项]

按 .github/workflows 在本机 macOS 上跑 CI 步骤；失败不停，最后汇总。
  --list                只列出计划与调度类别，不执行
  --workflow <文件>     只跑这个工作流（可重复，如 ci.yml 或 ci）
  --job <任务 id>       只跑这个任务（可重复，如 architecture）
  --working-copy        把 Git 可见的未提交改动带入临时检出，用于开发期快速检查
  --changed <ref>       预检：只跑 lint、架构门禁、包检查和受改动影响的公共测试（与 <ref> 的共同祖先比较），
                        改动涉及画布插件时加跑 guard:canvas；跳过负载敏感与端到端步骤；不产生合入回执
  --in-place            直接在当前目录跑（含未提交改动，但会受本地残留影响）
  --keep                保留临时干净检出，便于排查
  --no-reuse            不复用之前在同一份代码上通过的执行线，全部重新执行
  --concurrency <n>     同时运行的步骤上限（默认 ${LOCAL_CI_DEFAULT_CONCURRENCY}；1 为逐步执行）
                        环境变量 LINNYA_CI_LOCAL_CONCURRENCY
  --test-workers <n>    合并后测试运行的 vitest worker 数（默认 核数-${LOCAL_CI_TEST_WORKER_HEADROOM}，至少 2）
                        环境变量 LINNYA_CI_LOCAL_TEST_WORKERS
  --load-sensitive-concurrency <n>
                        负载敏感步骤之间的并行上限（默认 ${LOCAL_CI_DEFAULT_LOAD_SENSITIVE_CONCURRENCY}；它们始终不与其他步骤重叠）
                        环境变量 LINNYA_CI_LOCAL_LOAD_SENSITIVE_CONCURRENCY
  --help                显示本说明`;

interface Options {
  readonly list: boolean;
  readonly inPlace: boolean;
  readonly workingCopy?: boolean;
  readonly keep: boolean;
  readonly noReuse: boolean;
  readonly workflows: string[];
  readonly jobs: string[];
  readonly changed?: string;
  readonly concurrency?: string;
  readonly testWorkers?: string;
  readonly loadSensitiveConcurrency?: string;
}

function parseArgs(argv: readonly string[]): Options | null {
  const options: Options = { list: false, inPlace: false, keep: false, noReuse: false, workflows: [], jobs: [] };
  const mutable = options as { -readonly [K in keyof Options]: Options[K] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return null;
    else if (arg === '--list') mutable.list = true;
    else if (arg === '--working-copy') mutable.workingCopy = true;
    else if (arg === '--in-place') mutable.inPlace = true;
    else if (arg === '--keep') mutable.keep = true;
    else if (arg === '--no-reuse') mutable.noReuse = true;
    else if ((arg === '--concurrency' || arg === '--test-workers') && argv[index + 1]) {
      mutable[arg === '--concurrency' ? 'concurrency' : 'testWorkers'] = argv[index + 1]!;
      index += 1;
    } else if (arg === '--changed' && argv[index + 1]) {
      mutable.changed = argv[index + 1]!;
      index += 1;
    } else if (arg === '--load-sensitive-concurrency' && argv[index + 1]) {
      mutable.loadSensitiveConcurrency = argv[index + 1]!;
      index += 1;
    } else if ((arg === '--workflow' || arg === '--job') && argv[index + 1]) {
      (arg === '--workflow' ? options.workflows : options.jobs).push(argv[index + 1]!);
      index += 1;
    } else throw new Error(`无法识别的参数：${arg}\n\n${USAGE}`);
  }
  if (options.workingCopy && options.inPlace) throw new Error('--working-copy 与 --in-place 不能同时使用');
  return options;
}

function readWorkflows(root: string): ParsedWorkflow[] {
  const directory = path.join(root, '.github/workflows');
  return readdirSync(directory)
    .filter(file => /\.ya?ml$/u.test(file))
    .sort()
    .map(file => ({ file, document: YAML.parse(readFileSync(path.join(directory, file), 'utf8')) }));
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/gu, '-').slice(0, 19);
}

function formatClock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function printPlan(plan: ReturnType<typeof buildLocalCiPlan>, parallelism: LocalCiParallelism): void {
  console.log(`并行上限 ${parallelism.concurrency}，合并测试 worker ${parallelism.testWorkers}，负载敏感步骤并行 ${parallelism.loadSensitiveConcurrency}`);
  for (const lane of buildLocalCiLanes(plan, parallelism)) {
    console.log(`\n${lane.label}`);
    for (const unit of lane.units) {
      const step = plan.steps[unit.steps[0]!]!;
      const tag = step.localSkip
        ? `跳过（${step.localSkip}）`
        : `${unit.kind}${unit.declared ? '' : '（未声明）'}${step.condition ? `，条件 ${step.condition}` : ''}`;
      console.log(`  - ${step.name}  ${tag}`);
      if (unit.shardMerge) {
        console.log(`      合并 ${unit.shardMerge.shards.map(shard => `${shard}/${unit.shardMerge!.total}`).join('、')}：${unit.command}`);
      }
    }
  }
  for (const job of plan.skippedJobs) console.log(`\n跳过任务 ${job.workflow}/${job.job}：${job.reason}`);
}

function undeclaredSteps(plan: ReturnType<typeof buildLocalCiPlan>, parallelism: LocalCiParallelism): string[] {
  return buildLocalCiLanes(plan, parallelism)
    .flatMap(lane => lane.units)
    .filter(unit => !unit.declared && !plan.steps[unit.steps[0]!]!.localSkip)
    .map(unit => {
      const step = plan.steps[unit.steps[0]!]!;
      return `${step.workflow}/${step.job} › ${step.name}`;
    });
}

function printStep(result: LocalCiStepResult, started: number): void {
  // 沿用上次结果的线已在开头按线列出，不逐步刷屏。
  if (result.outcome === 'skipped' || result.reusedRun) return;
  const mark = result.outcome === 'success' ? '✓' : '✗';
  const note = result.note ? `（${result.note}）` : '';
  const clock = formatClock(Date.now() - started);
  console.log(`${mark} [${clock}] ${result.jobLabel} › ${result.name}  ${formatDuration(result.durationMs)}${note}`);
  if (result.outcome === 'failure' && result.failureDigest) {
    for (const line of formatLocalCiFailureDigest(result.failureDigest)) console.log(`    ${line}`);
    console.log(`    完整日志：${result.log}`);
  }
}

export async function runLocalCi(repositoryRoot: string, argv: readonly string[]): Promise<number> {
  const options = parseArgs(argv);
  if (!options) {
    console.log(USAGE);
    return 0;
  }
  // 单独带 --working-copy 仍会跑全部步骤，需要排队，但不能生成全量合入回执。
  const allJobs = !options.changed && !options.workflows.length && !options.jobs.length;
  const run = (commit?: string) => executeLocalCi(repositoryRoot, options, allJobs && !options.workingCopy, commit);
  return allJobs && !options.list && !options.inPlace ? withLocalCiLock(repositoryRoot, run) : run();
}

async function executeLocalCi(repositoryRoot: string, options: Options, fullScope: boolean, commit?: string): Promise<number> {
  const workflows = readWorkflows(repositoryRoot);
  const preflightChanges = options.changed
    ? (options.workingCopy || options.inPlace
      ? readWorkingCopyChanges(repositoryRoot, options.changed)
      : readCommittedChanges(repositoryRoot, options.changed))
    : undefined;
  const plan = preflightChanges
    ? buildLocalCiPreflightPlanFromWorkflows(workflows, {
      base: preflightChanges.base,
      changedFiles: preflightChanges.files,
      filter: { workflows: options.workflows, jobs: options.jobs },
    })
    : buildLocalCiPlan(workflows, { workflows: options.workflows, jobs: options.jobs });
  if (preflightChanges) {
    const canvasExtra = plan.steps.some(step => step.name === LOCAL_CI_PREFLIGHT_CANVAS_GUARD_STEP && !step.localSkip)
      ? '，并因改动涉及画布插件加跑 guard:canvas'
      : '';
    console.log(`预检：与 ${options.changed} 的共同祖先 ${preflightChanges.base.slice(0, 9)} 比较，只跑受影响的公共测试${canvasExtra}；合入 main 仍需全量 ci:local`);
  }
  const parallelism = resolveLocalCiParallelism({
    cores: os.availableParallelism(),
    headroom: LOCAL_CI_TEST_WORKER_HEADROOM,
    defaultConcurrency: LOCAL_CI_DEFAULT_CONCURRENCY,
    defaultLoadSensitiveConcurrency: LOCAL_CI_DEFAULT_LOAD_SENSITIVE_CONCURRENCY,
    concurrency: options.concurrency ?? process.env.LINNYA_CI_LOCAL_CONCURRENCY,
    testWorkers: options.testWorkers ?? process.env.LINNYA_CI_LOCAL_TEST_WORKERS,
    loadSensitiveConcurrency: options.loadSensitiveConcurrency ?? process.env.LINNYA_CI_LOCAL_LOAD_SENSITIVE_CONCURRENCY,
  });
  if (options.list) {
    printPlan(plan, parallelism);
    if (fullScope && !options.inPlace) {
      console.log(`\n前端快速验收：${process.platform === 'darwin' ? '按干净检出与 origin/main 的差异选取，隔离重跑后串行执行' : '不在本平台运行'}`);
    }
    return 0;
  }
  if (!plan.steps.some(step => !step.localSkip)) {
    console.log('没有可执行的步骤，检查 --workflow / --job。');
    return 1;
  }

  const pruned = pruneOrphanedLocalCiCheckouts(repositoryRoot);
  if (pruned.length) console.log(`已回收 ${pruned.length} 份被强制结束的运行留下的检出`);
  const checkout = prepareLocalCiCheckout(repositoryRoot, { inPlace: options.inPlace, keep: options.keep, workingCopy: options.workingCopy, commit });
  const ciDirectory = path.join(repositoryRoot, '_dev_data/ci-local');
  const runName = timestamp();
  const logDirectory = path.join(ciDirectory, runName);
  mkdirSync(logDirectory, { recursive: true });
  const testTimeBudgetDirectory = path.join(logDirectory, LOCAL_CI_TEST_TIME_BUDGET_DIRECTORY);
  // 本次目录已建好，算在最近 N 个之内；清理失败只提示，不影响这次运行。
  try {
    const removed = pruneLocalCiRuns(repositoryRoot, { currentTree: checkout.tree });
    if (removed.length) {
      console.log(`已清理 ${removed.length} 份旧的本地 CI 结果（保留最近 ${LOCAL_CI_KEEP_RUNS} 份、${LOCAL_CI_RECEIPT_KEEP_DAYS} 天内通过的完整回执，以及各 worktree 当前 HEAD 的最新回执）`);
    }
  } catch (error) {
    console.log(`清理旧的本地 CI 结果失败（已忽略）：${error instanceof Error ? error.message : String(error)}`);
  }
  console.log(`本地 CI：提交 ${checkout.commit.slice(0, 9)}，${options.inPlace ? '当前目录' : `${checkout.clean ? '干净检出' : '含工作副本改动的临时检出'} ${checkout.root}`}`);
  if (checkout.clean && checkout.uncommitted.length) {
    console.log(`注意：有 ${checkout.uncommitted.length} 个未提交改动，干净检出不包含它们（CI 也只看提交）；要带上请先提交或用 --in-place。`);
  }
  console.log(
    `并行上限 ${parallelism.concurrency}，合并测试 worker ${parallelism.testWorkers}，负载敏感步骤并行 ${parallelism.loadSensitiveConcurrency}` +
      '（--concurrency / --test-workers / --load-sensitive-concurrency 可调）',
  );
  const undeclared = undeclaredSteps(plan, parallelism);
  if (undeclared.length) {
    console.log(`以下步骤没有声明调度类别，按${LOCAL_CI_STEP_KIND_REASON.loadSensitive}（请补到 definitions/localCiSchedule.ts）：`);
    for (const item of undeclared) console.log(`  - ${item}`);
  }
  const toolchain: LocalCiToolchain = { node: process.version, platform: process.platform, release: os.release(), arch: process.arch };
  const lanes = buildLocalCiLanes(plan, parallelism).map(lane => ({
    label: lane.label,
    inputKey: localCiLaneInputKey(plan, lane, { tree: checkout.tree, toolchain }),
    stepKeys: localCiLaneStepKeys(plan, lane),
  }));
  // 只有干净检出才是这份 tree 的结果：带工作副本改动或原地运行时内容与 tree 不一致，不复用也不作为来源。
  const reusedLanes: ReadonlyMap<string, LocalCiLaneReuse> = checkout.clean && !options.noReuse
    ? selectLocalCiLaneReuse(lanes, readLocalCiReuseSources(ciDirectory, checkout.tree))
    : new Map();
  for (const [label, reuse] of reusedLanes) console.log(`沿用 ${reuse.run} 的通过结果（输入相同）：${label}`);
  if (reusedLanes.size) console.log('要全部重新执行用 --no-reuse。');
  console.log(`日志：${logDirectory}\n`);

  const controller = new AbortController();
  const interrupt = () => {
    console.log('\n收到中断，停止当前步骤并清理…');
    controller.abort();
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  process.once('SIGHUP', interrupt);
  const started = Date.now();
  // 同一份代码时快时慢，多半是机器上同时在跑别的任务；负载写进回执和运行历史，复盘时据此区分。
  const loadSamples: number[] = [];
  const loadTimer = setInterval(() => loadSamples.push(os.loadavg()[0]!), LOCAL_CI_LOAD_SAMPLE_MS);
  loadTimer.unref();
  let outcome: LocalCiRunOutcome = { results: [], mergedTestRuns: [] };
  const requiresFrontend = fullScope && checkout.clean;
  let frontendPlan: ReturnType<typeof planLocalCiFrontend> | undefined;
  // 调度本身出错时没有完整结果，不能写出“通过”的回执。
  let completed = false;
  try {
    // 检出还没有任何构建产物时固定计划。定向、预检与工作副本运行都不加载前端门禁。
    const frontend = requiresFrontend ? await import('../orchestration/localCiFrontend') : undefined;
    frontendPlan = frontend?.planLocalCiFrontend(checkout.root);
    if (frontendPlan) {
      const base = frontendPlan.base ? `与 origin/main 的共同祖先 ${frontendPlan.base.slice(0, 9)} 比较，` : '';
      console.log(`前端快速验收：${base}${frontendPlan.reason}，${frontendPlan.ids.join('、') || '跳过'}`);
    }
    const context = {
      root: checkout.root,
      logDirectory,
      // 只跨干净检出保留锁定的下载包，每轮仍在自己的 extraResources 解包并验收。
      env: {
        LINNYA_RUNTIME_ARCHIVE_CACHE_DIR: path.join(repositoryRoot, '_dev_data', 'ci-local', 'runtime-archives'),
        // schemas 与插件制品只在这次干净全量检出内复用；定向、工作副本和原地运行仍独立构建。
        LINNYA_CI_ARTIFACT_CHECKOUT: checkout.clean && fullScope ? realpathSync(checkout.root) : '',
        // 临时检出每次路径唯一，tsx 磁盘缓存既无法跨次复用，又会让全局 $TMPDIR/tsx-* 持续膨胀成启动与内存瓶颈。
        TSX_DISABLE_CACHE: process.env.TSX_DISABLE_CACHE ?? '1',
        // 根 Vitest 配置看到它才挂耗时预算报告器；GitHub 上不设，CI 行为不变。
        [TEST_TIME_BUDGET_DIR_ENV]: testTimeBudgetDirectory,
      },
      signal: controller.signal,
    };
    outcome = await runLocalCiPlan(plan, {
      ...context,
      concurrency: parallelism.concurrency,
      loadSensitiveConcurrency: parallelism.loadSensitiveConcurrency,
      testWorkers: parallelism.testWorkers,
      reusedLanes,
      onStart: event => console.log(`… [${formatClock(event.elapsedMs)}] ${event.label} › ${event.step.name}  (${event.unit.kind})`),
      onStep: result => printStep(result, started),
      onIsolatedRerun: (result, rerun) => {
        console.log(`\n隔离重跑 ${result.jobLabel} › ${result.name} 的 ${rerun.files.length} 个失败文件：${rerun.outcome === 'success' ? '通过' : '仍失败'}（${formatDuration(rerun.durationMs)}）\n    ${rerun.log}`);
      },
    });
    // 所有执行线（包括隔离重跑）已退出。即使整轮沿用了旧线，也必须用本机当前基线重验。
    if (frontend && frontendPlan && !controller.signal.aborted) {
      if (frontendPlan.ids.length) console.log(`… [${formatClock(Date.now() - started)}] 前端快速验收 ${frontendPlan.ids.join('、')}`);
      const result = await frontend.runLocalCiFrontend(frontendPlan, context);
      printStep(result, started);
      outcome = { ...outcome, results: [...outcome.results, result] };
    }
    completed = outcome.results.length === plan.steps.length + Number(requiresFrontend);
  } finally {
    clearInterval(loadTimer);
    const { results, mergedTestRuns } = outcome;
    const evidence = !options.inPlace ? collectLocalCiEvidence(plan, results, checkout.root, logDirectory) : [];
    // 复用别的步骤结果（去重、合并分片）的失败只算一次：算在真正执行的那一步上。
    const failures = results.filter(result => result.outcome === 'failure' && !result.reusedFrom);
    const finished = Date.now();
    const runFacts = {
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(finished).toISOString(),
      commit: checkout.commit,
      tree: checkout.tree,
      clean: checkout.clean,
      fullScope,
      // 只有不加 --workflow / --job、计划里每一步都有结果的干净检出才代表“全部 CI 在这份代码上通过”。
      // 测试分片只在覆盖 1..N 每一片时才合并，覆盖记录见 mergedTestRuns。
      fullRun: fullScope && completed,
      passed: completed && failures.length === 0 && !controller.signal.aborted,
      durationMs: finished - started,
      interrupted: controller.signal.aborted,
      load: summarizeLocalCiLoad(os.availableParallelism(), loadSamples),
      reusedLanes: reusedLanes.size,
    };
    // 只作提示：不进 passed，也不进运行历史；回执合同（clean / fullRun / passed）不变。
    const testTimeBudget = readLocalCiTestTimeBudget(testTimeBudgetDirectory);
    const summaryFile = writeLocalCiSummary(logDirectory, {
      ...runFacts,
      schedule: { cores: os.availableParallelism(), ...parallelism },
      // 后续运行按每条线的输入键查找可复用的结果；见 definitions/localCiReuse.ts。
      toolchain,
      lanes: summarizeLocalCiLanes(lanes, results, reusedLanes),
      results,
      mergedTestRuns,
      frontendPlan,
      skippedJobs: plan.skippedJobs,
      evidence,
      testTimeBudget,
    });
    appendLocalCiHistory(ciDirectory, buildLocalCiHistoryEntry({ run: runName, ...runFacts, results }));
    if (!options.inPlace && !options.keep) checkout.remove();
    else if (!options.inPlace) console.log(`\n已保留临时检出：${checkout.root}（用完请 git worktree remove --force 回收）`);

    const passed = results.filter(result => result.outcome === 'success').length;
    const skipped = results.filter(result => result.outcome === 'skipped');
    console.log(`\n用时 ${formatDuration(Date.now() - started)}：通过 ${passed}，失败 ${failures.length}，跳过 ${skipped.length}`);
    for (const failure of failures) {
      const digest = failure.failureDigest;
      const signals = [
        digest?.networkFailure && '网络原因',
        digest?.isolatedRerun && `隔离重跑${digest.isolatedRerun.outcome === 'success' ? '通过' : '仍失败'}`,
      ].filter(Boolean);
      console.log(`  ✗ ${failure.jobLabel} › ${failure.name}${signals.length ? `（${signals.join('，')}）` : ''}\n    ${failure.log}`);
    }
    for (const run of mergedTestRuns) {
      const totals = [run.testFiles && `Test Files ${run.testFiles}`, run.tests && `Tests ${run.tests}`].filter(Boolean).join('；');
      console.log(`测试分片 ${run.shards.map(shard => `${shard}/${run.total}`).join('、')} 合并为一次运行（${formatDuration(run.durationMs)}）${totals ? `：${totals}` : ''}`);
    }
    for (const line of formatLocalCiTestTimeBudget(testTimeBudget, runFacts.load)) console.log(line);
    const notLocal = [...new Set(skipped.filter(result => result.note?.startsWith('本地无法判断')).map(result => `${result.jobLabel} › ${result.name}`))];
    if (notLocal.length) console.log(`本地无法判断、未执行：\n${notLocal.map(item => `  - ${item}`).join('\n')}`);
    if (plan.skippedJobs.length) {
      console.log(`只能由 GitHub 验证：\n${plan.skippedJobs.map(job => `  - ${job.workflow}/${job.job}：${job.reason}`).join('\n')}`);
    }
    if (evidence.length) console.log(`失败证据已复制到：${path.join(logDirectory, 'evidence')}`);
    console.log(`汇总：${summaryFile}`);
    process.exitCode = runFacts.passed ? 0 : 1;
  }
  return process.exitCode ?? 0;
}

if (import.meta.main) {
  const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
  try {
    process.exitCode = await runLocalCi(repositoryRoot, process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
