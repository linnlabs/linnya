import type { LocalCiPlan } from '../definitions/localCiPlan';
import { classifyLocalCiStep } from './buildLocalCiLanes';

/**
 * 预检只跑这三个任务：全仓 lint 与架构门禁、公共包与插件检查、公共测试。
 * 画布回归、对话实跑和平台构建主要是端到端与打包验证，留给合入前的全量。
 */
export const LOCAL_CI_PREFLIGHT_JOBS: readonly string[] = ['architecture', 'packages', 'test-shards'];

/** 只改写走 CI 配置的公共测试命令；插件各自的测试脚本和其他 vitest 调用保持原样。 */
const PUBLIC_VITEST_COMMAND = /\bvitest\s+run\b.*--config\s+scripts\/test-runner\/vitest\.ci\.config\.ts/u;

export const LOCAL_CI_PREFLIGHT_LOAD_SENSITIVE_SKIP = '预检不跑负载敏感步骤，留给全量';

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
