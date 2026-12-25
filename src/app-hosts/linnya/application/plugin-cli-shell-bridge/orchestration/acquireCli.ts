import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';

import {
  acquireBackendPluginCliInvocation,
  type BackendPluginCliInvocationLease,
} from '../../../plugin-registry/pluginCliInvocationRuntime';
import {
  PluginCliBridgeFailure,
  type PluginCliInvocationDependencies,
  type PluginCliInvocationTarget,
} from '../definitions/pluginCliInvocation';

/** 取得执行命令的 CLI。插件要先拿到使用租约，停用和升级期间不接受新命令；调用方用完必须 release。 */
export function acquireCli(
  target: PluginCliInvocationTarget,
  dependencies: Pick<PluginCliInvocationDependencies, 'coreCli' | 'resolveCli'>,
): { readonly cli: BackendPluginCliContribution; readonly lease?: BackendPluginCliInvocationLease } {
  if (target.kind === 'core') {
    if (!dependencies.coreCli) throw new PluginCliBridgeFailure('runtime_failure', 69, 'Core CLI is unavailable.');
    return { cli: dependencies.coreCli };
  }
  const registration = dependencies.resolveCli(target.pluginId);
  if (!registration) {
    throw new PluginCliBridgeFailure('plugin_unavailable', 69, `Plugin ${target.pluginId} is not installed, not turned on, or waiting for Linnya to restart after an update.`);
  }
  const lease = acquireBackendPluginCliInvocation(registration);
  if (!lease) {
    throw new PluginCliBridgeFailure('plugin_unavailable', 69, `Plugin ${target.pluginId} is being updated or turned off. Try again in a moment.`);
  }
  return { cli: registration.cli, lease };
}
