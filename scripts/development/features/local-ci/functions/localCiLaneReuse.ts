import { createHash } from 'node:crypto';
import type { LocalCiLane, LocalCiPlan, StepOutcome } from '../definitions/localCiPlan';
import {
  LOCAL_CI_REUSE_KEY_VERSION,
  type LocalCiLaneReceipt,
  type LocalCiLaneReuse,
  type LocalCiReuseSource,
  type LocalCiToolchain,
} from '../definitions/localCiReuse';

export function localCiLaneStepKeys(plan: LocalCiPlan, lane: LocalCiLane): readonly string[] {
  return lane.units.flatMap(unit => unit.steps.map(index => plan.steps[index]!.key));
}

/**
 * 执行线的输入键。tree 覆盖整个仓库（含工作流、CI 脚本、锁文件），所以任何文件变化都让所有线重跑；
 * 步骤定义另外计入，是因为同一份代码在不同参数下（例如 --test-workers 改了合并命令、预检改写了测试命令）
 * 执行的并不是同一件事。调度类别不影响结果，不计入。
 */
export function localCiLaneInputKey(
  plan: LocalCiPlan,
  lane: LocalCiLane,
  context: { readonly tree: string; readonly toolchain: LocalCiToolchain },
): string {
  const units = lane.units.map(unit => ({
    command: unit.command ?? null,
    steps: unit.steps.map(index => {
      const step = plan.steps[index]!;
      return [step.key, step.name, step.command ?? null, step.env, step.workingDirectory ?? null, step.shell ?? null,
        step.condition ?? null, step.stepId ?? null, step.localSkip ?? null, step.matrix];
    }),
  }));
  const material = JSON.stringify([LOCAL_CI_REUSE_KEY_VERSION, context.tree, context.toolchain, lane.label, units]);
  return createHash('sha256').update(material).digest('hex');
}

/**
 * 为每条线找最近一次可复用的通过结果：来源按新到旧排列，取第一份输入键相同、整条线通过、
 * 且线里每一步都有非失败结果的运行。找不到的线本轮照常执行。
 */
export function selectLocalCiLaneReuse(
  lanes: readonly { readonly label: string; readonly inputKey: string; readonly stepKeys: readonly string[] }[],
  sources: readonly LocalCiReuseSource[],
): ReadonlyMap<string, LocalCiLaneReuse> {
  const selected = new Map<string, LocalCiLaneReuse>();
  for (const lane of lanes) {
    for (const candidate of sources) {
      if (!candidate.lanes.some(receipt => receipt.inputKey === lane.inputKey && receipt.outcome === 'success')) continue;
      const results = passedLaneResults(candidate, lane.stepKeys);
      if (!results) continue;
      selected.set(lane.label, { run: candidate.run, results });
      break;
    }
  }
  return selected;
}

function passedLaneResults(source: LocalCiReuseSource, stepKeys: readonly string[]): LocalCiLaneReuse['results'] | null {
  const results = new Map<string, { readonly outcome: StepOutcome; readonly note?: string }>();
  for (const key of stepKeys) {
    const result = source.results.get(key);
    if (!result || result.outcome === 'failure') return null;
    results.set(key, result);
  }
  return results;
}

/** 本轮每条线的回执：每一步都有结果且没有失败才算通过；中断时没跑完的线算失败，不会被复用。 */
export function summarizeLocalCiLanes(
  lanes: readonly { readonly label: string; readonly inputKey: string; readonly stepKeys: readonly string[] }[],
  results: readonly { readonly key: string; readonly outcome: StepOutcome }[],
  reused: ReadonlyMap<string, LocalCiLaneReuse>,
): readonly LocalCiLaneReceipt[] {
  const outcomes = new Map(results.map(result => [result.key, result.outcome]));
  return lanes.map(lane => {
    const passed = lane.stepKeys.every(key => {
      const outcome = outcomes.get(key);
      return outcome !== undefined && outcome !== 'failure';
    });
    const source = reused.get(lane.label);
    return { label: lane.label, inputKey: lane.inputKey, outcome: passed ? 'success' : 'failure', ...(source ? { reusedFrom: source.run } : {}) };
  });
}
