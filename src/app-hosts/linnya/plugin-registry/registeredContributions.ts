import type { PluginId } from '@app/schemas';
import { backendPluginRegistry } from './registry';
import { getRuntimeEnabledPluginIds } from './pluginRuntimeState';

/** App 完成注册后使用的运行查询。这里只读贡献，不加载磁盘插件或执行启动装配。 */
export function resolveEnabledIds(enabledIds?: ReadonlySet<PluginId> | null): ReadonlySet<PluginId> | null {
  return enabledIds === undefined ? getRuntimeEnabledPluginIds() : enabledIds;
}

export function getRegisteredToolContextBindingMigrators(
  enabledIds?: ReadonlySet<PluginId> | null
) {
  return backendPluginRegistry.getToolContextBindingMigrators(resolveEnabledIds(enabledIds));
}

export function getFixedMarkdownReadPluginVersions(promptKey: string) {
  // 固定读使用内建工具，插件不能覆盖已注册工具。只采集可进入本次调用的装配贡献。
  return backendPluginRegistry.getFixedHostToolPluginVersions(resolveEnabledIds(), 'read_file', promptKey);
}

export function getRegisteredAgentFenceDescriptors(enabledIds?: ReadonlySet<PluginId> | null) {
  return backendPluginRegistry
    .getAgentFenceRegistrations(resolveEnabledIds(enabledIds))
    .map(registration => registration.descriptor);
}

export function canRetryRegisteredProductTool(name: string): boolean {
  return backendPluginRegistry.getProductTools(resolveEnabledIds()).some(tool => tool.name === name && tool.recovery === 'retry-read');
}

export function getBackendPluginRegistryRevision(): number {
  return backendPluginRegistry.getRevision();
}

export function getRegisteredSubagentTypes(enabledIds?: ReadonlySet<PluginId> | null) {
  return backendPluginRegistry.getSubagentTypes(resolveEnabledIds(enabledIds));
}

export function getRegisteredBackendPluginRendererPushChannels(
  pluginId: PluginId,
  enabledIds?: ReadonlySet<PluginId> | null
) {
  return backendPluginRegistry.getRendererPushChannelsForPlugin(
    pluginId,
    resolveEnabledIds(enabledIds)
  );
}
