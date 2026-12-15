import type { LocalCiPlan } from '../definitions/localCiPlan';
import { classifyLocalCiStep } from './buildLocalCiLanes';
import { buildLocalCiPlan, type LocalCiPlanFilter, type ParsedWorkflow } from './buildLocalCiPlan';

/**
 * 预检基础范围是这三个任务：全仓 lint 与架构门禁、公共包与插件检查、公共测试。
 * 画布回归、对话实跑和平台构建主要是端到端与打包验证，留给合入前的全量；
 * 仅在改动涉及画布插件时，从画布回归工作流里额外挑出 guard:canvas 步骤。
 */
export const LOCAL_CI_PREFLIGHT_JOBS: readonly string[] = ['architecture', 'packages', 'test-shards'];

/** 改动文件落在这个目录下时，预检额外执行画布结构与格式门禁（guard:canvas）。 */
export const LOCAL_CI_PREFLIGHT_CANVAS_DIR = 'packages/plugins/canvas/';
const CANVAS_GUARD_WORKFLOW = 'canvas-regression.yml';
const CANVAS_GUARD_JOB = 'deterministic';
export const LOCAL_CI_PREFLIGHT_CANVAS_GUARD_STEP = 'Check Canvas architecture and frame closure';
/** 保留同任务的装依赖步骤，使该执行线在干净检出或单线复用时自洽；同轮内与 ci.yml 的装依赖自动去重。 */
const CANVAS_GUARD_REQUIRED_STEPS: ReadonlySet<string> = new Set(['Install dependencies', LOCAL_CI_PREFLIGHT_CANVAS_GUARD_STEP]);

/** 只改写走 CI 配置的公共测试命令；插件各自的测试脚本和其他 vitest 调用保持原样。 */
const PUBLIC_VITEST_COMMAND = /\bvitest\s+run\b.*--config\s+scripts\/test-runner\/vitest\.ci\.config\.ts/u;

export const LOCAL_CI_PREFLIGHT_LOAD_SENSITIVE_SKIP = '预检不跑负载敏感步骤，留给全量';

export function touchesCanvasPlugin(changedFiles: readonly string[]): boolean {
  return changedFiles.some(file => file.replaceAll('\\', '/').startsWith(LOCAL_CI_PREFLIGHT_CANVAS_DIR));
}

export interface LocalCiPreflightPlanOptions {
  readonly base: string;
  readonly changedFiles?: readonly string[];
  readonly filter?: LocalCiPlanFilter;
}

/**
 * 从工作流组装预检计划：默认选三个公共任务，改到画布插件时只追加 guard:canvas 及其去重前置，
 * 不拉入整条画布回归；显式传 `--workflow` / `--job` 时仍尊重调用方筛选。
 */
export function buildLocalCiPreflightPlanFromWorkflows(
  workflows: readonly ParsedWorkflow[],
  options: LocalCiPreflightPlanOptions,
): LocalCiPlan {
  const explicitWorkflows = options.filter?.workflows ?? [];
  const explicitJobs = options.filter?.jobs ?? [];
  const basePlan = buildLocalCiPlan(workflows, {
    workflows: explicitWorkflows,
    jobs: explicitJobs.length === 0 ? [...LOCAL_CI_PREFLIGHT_JOBS] : explicitJobs,
  });
  const shouldIncludeCanvasGuard =
    explicitWorkflows.length === 0 &&
    explicitJobs.length === 0 &&
    options.changedFiles !== undefined &&
    touchesCanvasPlugin(options.changedFiles);
  if (!shouldIncludeCanvasGuard) return buildLocalCiPreflightPlan(basePlan, options.base);

  const canvasPlan = buildLocalCiPlan(workflows, {
    workflows: [CANVAS_GUARD_WORKFLOW],
    jobs: [CANVAS_GUARD_JOB],
  });
  const canvasGuardSteps = canvasPlan.steps.filter(step => CANVAS_GUARD_REQUIRED_STEPS.has(step.name));
  if (!canvasGuardSteps.some(step => step.name === LOCAL_CI_PREFLIGHT_CANVAS_GUARD_STEP && step.command && !step.localSkip)) {
    throw new Error(`预检未在 ${CANVAS_GUARD_WORKFLOW}/${CANVAS_GUARD_JOB} 找到步骤「${LOCAL_CI_PREFLIGHT_CANVAS_GUARD_STEP}」`);
  }
  return buildLocalCiPreflightPlan(
    { ...basePlan, steps: [...basePlan.steps, ...canvasGuardSteps] },
    options.base,
  );
}

/**
 * 把预检任务的计划改成“只跑受影响的公共测试”：公共测试命令加 `--changed <base>`，
 * 由 Vitest 按模块依赖图选出依赖了改动文件的测试；负载敏感步骤（真实进程、Electron 探针）跳过。
 *
 * `--changed` 看不到子进程里加载的代码、运行时读取的文件这类依赖，所以预检只能提前发现问题，
 * 不能代替全量：它的回执 fullScope 为假，不满足 main 门禁。
 */
export function buildLocalCiPreflightPlan(plan: LocalCiPlan, base: string): LocalCiPlan {
  return {
    ...plan,
    steps: plan.steps.map(step => {
      if (step.localSkip) return step;
      if (classifyLocalCiStep(step).kind === 'loadSensitive') return { ...step, localSkip: LOCAL_CI_PREFLIGHT_LOAD_SENSITIVE_SKIP };
      if (step.command && PUBLIC_VITEST_COMMAND.test(step.command)) return { ...step, command: `${step.command} --changed ${base}` };
      return step;
    }),
  };
}
