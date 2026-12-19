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

export function getFixedMarkdownReadPluginVersions(
  promptKey: string,
  options: { readonly includesBindingMigration: boolean; readonly enabledIds?: ReadonlySet<PluginId> },
) {
  // 内建正文经持久 inode 直读。只有旧描述符把派生 ToolContext 的迁移也作为必要贡献。
  return backendPluginRegistry.getFixedHostToolPluginVersions(
    resolveEnabledIds(options.enabledIds), 'read_file', promptKey, options.includesBindingMigration,
  );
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

export function getEnabledProjectTemplates() {
  return backendPluginRegistry.getProjectTemplates(resolveEnabledIds());
}

/** 启用的插件贡献的工作项来源；一个都没有时为空数组。 */
export function getEnabledProjectWorkItems() {
  return backendPluginRegistry.getProjectWorkItems(resolveEnabledIds());
}

export function readEnabledAgentDefinitions(enabledIds?: ReadonlySet<PluginId>) {
  return backendPluginRegistry.getAgentDefinitions(resolveEnabledIds(enabledIds));
}
