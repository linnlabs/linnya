import type { PluginStoreListItem } from '@app/schemas';
import type { ReadPluginTaskImpact } from '../definitions/pluginTaskImpact';
import type { usePluginStoreLocalization } from '../ui/usePluginStoreLocalization';

/**
 * 停用或卸载前要告诉用户的话。只有启用中、文件里带项目任务的插件，并且真有任务表时才有内容。
 * 数字读不到不能当成没有任务，仍然说明影响，只是不给数字。
 */
export async function describePluginTaskImpact(
  item: PluginStoreListItem,
  action: 'disable' | 'uninstall',
  readImpact: ReadPluginTaskImpact | undefined,
  message: ReturnType<typeof usePluginStoreLocalization>['pluginStoreMessage'],
): Promise<string | null> {
  if (!readImpact || item.state !== 'enabled' || !item.meta.ownedFileTypes?.some(type => type.workItems)) return null;
  const impact = await readImpact().catch(() => 'unknown' as const);
  if (impact === null) return null;
  const effect = action === 'disable'
    ? message('pluginStore.confirm.disableTasks', { pluginName: item.meta.name })
    : message('pluginStore.confirm.uninstallTasks');
  return impact === 'unknown' ? effect
    : `${effect}\n${message('pluginStore.confirm.taskCounts', { tables: impact.tables, waiting: impact.waiting })}`;
}
