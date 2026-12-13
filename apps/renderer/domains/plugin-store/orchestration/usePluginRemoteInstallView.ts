import { storeToRefs } from 'pinia';
import { computed, type ComputedRef } from 'vue';

import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import type { PluginRemoteInstallView } from '../functions/pluginStoreItemState';
import { usePluginRemoteInstallStore } from '../store/pluginRemoteInstallStore';

/**
 * 把“来源是否开放”（Host 的插件状态）与“catalog、进度、结果”（远程安装 store）汇成一份只读快照，
 * 商店里判断条目能做什么、显示什么的规则函数都只读这份快照。
 */
export function usePluginRemoteInstallView(): ComputedRef<PluginRemoteInstallView> {
  const { remoteServiceEnabled } = storeToRefs(useEnabledPluginsStore());
  const { catalogItemsById, isCatalogUnavailable, progressByPluginId, outcomeByPluginId } =
    storeToRefs(usePluginRemoteInstallStore());

  return computed(() => ({
    remoteServiceEnabled: remoteServiceEnabled.value,
    isCatalogUnavailable: isCatalogUnavailable.value,
    catalogItemsById: catalogItemsById.value,
    progressByPluginId: progressByPluginId.value,
    outcomeByPluginId: outcomeByPluginId.value,
  }));
}
