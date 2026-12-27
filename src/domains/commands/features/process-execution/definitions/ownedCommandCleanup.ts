import type { OwnedProcessRootExit, OwnedProcessTreeStopResult, OwnedProcessResourceReleaseResult } from 'src/shared/process-runtime';

export type StopCause = 'timed_out' | 'interrupted' | 'output_limit_exceeded';

/** 即使是用户取消，也要保留平台报告的两项独立事实。平台错误只进宿主日志。 */
export class OwnedCommandCleanupError extends Error {
  readonly facts;
  readonly errors: readonly Error[];
  constructor(
    tree: OwnedProcessTreeStopResult, release: OwnedProcessResourceReleaseResult,
    stopped?: StopCause, exit?: OwnedProcessRootExit | null,
  ) {
    super(tree.status === 'failed' ? 'Cannot confirm process tree is empty' : 'Failed to release process resources');
    this.errors = [tree, release].flatMap(result => result.status === 'failed' ? [result.error] : []);
    this.facts = {
      tree_empty: tree.status === 'succeeded', resources_released: release.status === 'succeeded',
      started: exit !== undefined,
      ...(stopped && { stop_cause: stopped }),
      ...(exit && { exit_code: exit.exitCode, signal: exit.signal }),
    };
  }
}
