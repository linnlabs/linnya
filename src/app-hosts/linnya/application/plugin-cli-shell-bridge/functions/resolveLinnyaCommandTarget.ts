import { findLinnyaCommand } from '@app/schemas/linnya-commands';

import { LinnyaCommandArgvSchema } from '../definitions/pluginCliBridgeProtocol';
import { PluginCliBridgeFailure, type PluginCliInvocationTarget } from '../definitions/pluginCliInvocation';

/**
 * 核对整行参数放得下，再按 `linnya` 后面的第一个词决定由谁执行：内建命令归 Core CLI，
 * 插件 ID 归那个插件（`linnya slides export …`），其余也交给 Core CLI，由它说明这个命令为什么不能用。
 *
 * 对话 Shell 和外部终端都用这一条规则，同一行命令在两边不会走到不同的实现。
 */
export function resolveLinnyaCommandTarget(
  argv: readonly string[],
  isPluginCommand: (name: string) => boolean,
): { readonly target: PluginCliInvocationTarget; readonly argv: readonly string[] } {
  const admitted = LinnyaCommandArgvSchema.safeParse(argv);
  if (!admitted.success) {
    const reasons = new Set(admitted.error.issues.map(issue => issue.message));
    throw new PluginCliBridgeFailure('invalid_arguments', 2, [...reasons].join(' '));
  }
  const [name, ...rest] = argv;
  return name !== undefined && !findLinnyaCommand(name) && isPluginCommand(name)
    ? { target: { kind: 'plugin', pluginId: name }, argv: rest }
    : { target: { kind: 'core' }, argv };
}
