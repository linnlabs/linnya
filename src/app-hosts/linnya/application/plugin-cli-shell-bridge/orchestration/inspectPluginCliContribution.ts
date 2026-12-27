import { devNull } from 'node:os';
import type { BackendPluginCliAccessPlan, BackendPluginCliInputFile } from '@linnya/plugin-host-contract/backend';

import { parsePluginCliExecutionResult, type PluginCliExecutionResult } from '../definitions/pluginCliBridgeProtocol';
import type { PluginCliInvocationDependencies, PluginCliInvocationTarget } from '../definitions/pluginCliInvocation';
import { parsePluginCliAccessPlan, parsePluginCliInputFiles } from '../functions/parsePluginCliAccessPlan';
import { acquireCli } from './acquireCli';

export type PluginCliInspection =
  | { readonly status: 'requires_file'; readonly inputFiles: readonly BackendPluginCliInputFile[] }
  | { readonly status: 'completed'; readonly result: PluginCliExecutionResult }
  | {
      readonly status: 'ready';
      readonly access: BackendPluginCliAccessPlan;
      readonly inputFiles: readonly BackendPluginCliInputFile[];
    };

/**
 * 只问不做：参数对不对、要用到什么。`prepare` 只解析参数，不碰数据库、文件和模型，所以可以在还没有对话时先问一遍；
 * 真正运行时 `invokePluginCliContribution` 重新 prepare，并按那时的权限放行。
 */
export function inspectPluginCliContribution(input: {
  readonly target: PluginCliInvocationTarget;
  readonly argv: readonly string[];
  readonly dependencies: Pick<PluginCliInvocationDependencies, 'coreCli' | 'resolveCli' | 'createInvocationId'>;
}): PluginCliInspection {
  const { cli, lease } = acquireCli(input.target, input.dependencies);
  try {
    const preparation = cli.prepare({
      argv: [...input.argv],
      invocationId: `check_cli_${input.dependencies.createInvocationId()}`,
      // 这时还没有会话目录。给一个放不了任何文件的位置，prepare 若违反约定去读写文件会当场失败。
      conversationRoot: devNull,
    });
    if (preparation.status === 'requires_file') return { status: 'requires_file', inputFiles: preparation.inputFiles };
    return preparation.status === 'completed'
      ? { status: 'completed', result: parsePluginCliExecutionResult(preparation.result) }
      : {
          status: 'ready',
          access: parsePluginCliAccessPlan(preparation.plan.access),
          inputFiles: parsePluginCliInputFiles(preparation.plan.inputFiles),
        };
  } finally {
    lease?.release();
  }
}
