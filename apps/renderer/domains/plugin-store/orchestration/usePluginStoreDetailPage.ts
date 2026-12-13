import { storeToRefs } from 'pinia';
import { computed, ref, type Ref } from 'vue';
import type { PluginId, PluginStoreDetail } from '@app/schemas';

import { useNotificationStore } from '@/app/notification';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import type { PluginRuntimeUserError } from '@/app/plugins/definitions/pluginRuntimeErrors';
import { resolvePluginRuntimeUserErrorMessage } from '../functions/pluginRuntimeErrorPresentation';
import {
  isRemoteOnlyPlugin,
  resolveSelectedStoreDetail,
  type PluginStoreListing,
} from '../functions/pluginStoreListing';
import { usePluginRemoteInstallStore } from '../store/pluginRemoteInstallStore';
import { usePluginStoreLocalization } from '../ui/usePluginStoreLocalization';

/** 商店详情页：选中哪个插件、详情加载与读取失败、发布说明折叠，以及详情里的外链。 */
export function usePluginStoreDetailPage(listing: Readonly<Ref<PluginStoreListing>>) {
  const pluginsStore = useEnabledPluginsStore();
  const notificationStore = useNotificationStore();
  const { pluginStoreMessage } = usePluginStoreLocalization();
  const { storeItems, storeDetailsByPluginId } = storeToRefs(pluginsStore);
  const { catalogItemsById } = storeToRefs(usePluginRemoteInstallStore());

  const selectedPluginId = ref<PluginId | null>(null);
  const isDetailLoading = ref(false);
  const detailError = ref<PluginRuntimeUserError | null>(null);
  const releaseNotesExpanded = ref(false);

  const selectedDetail = computed<PluginStoreDetail | null>(() => {
    const pluginId = selectedPluginId.value;
    return resolveSelectedStoreDetail({
      selectedPluginId: pluginId,
      isRemoteOnly: pluginId !== null && isRemoteOnlyPlugin(listing.value, catalogItemsById.value, pluginId),
      remoteOnlyItems: listing.value.remoteOnlyItems,
      detail: pluginId === null ? null : storeDetailsByPluginId.value[pluginId] ?? null,
      liveItem: storeItems.value.find(item => item.meta.id === pluginId),
    });
  });
  const detailErrorMessage = computed(() =>
    detailError.value === null
      ? pluginStoreMessage('pluginStore.error.detailReadFallback')
      : resolvePluginRuntimeUserErrorMessage(detailError.value, pluginStoreMessage)
  );

  async function openPluginDetail(pluginId: PluginId): Promise<void> {
    selectedPluginId.value = pluginId;
    releaseNotesExpanded.value = false;
    detailError.value = null;
    if (isRemoteOnlyPlugin(listing.value, catalogItemsById.value, pluginId)) return;
    isDetailLoading.value = true;
    try {
      await pluginsStore.loadStoreDetail(pluginId);
    } catch (caught) {
      detailError.value = pluginsStore.normalizeUserError(caught);
      notificationStore.show(
        pluginStoreMessage('pluginStore.error.detailReadFailed', {
          errorMessage: resolvePluginRuntimeUserErrorMessage(detailError.value, pluginStoreMessage),
        }),
        'error',
        4000,
      );
    } finally {
      isDetailLoading.value = false;
    }
  }

  function closePluginDetail(): void {
    selectedPluginId.value = null;
    releaseNotesExpanded.value = false;
    detailError.value = null;
  }

  function toggleReleaseNotesExpanded(): void {
    releaseNotesExpanded.value = !releaseNotesExpanded.value;
  }

  /** 只刷新仍在查看的那个插件：操作完成时用户可能已经退回列表或换了别的插件。 */
  async function refreshSelectedPluginDetail(pluginId: PluginId): Promise<void> {
    if (selectedPluginId.value === pluginId) {
      await pluginsStore.loadStoreDetail(pluginId);
    }
  }

  async function openExternalHomepage(url: string | undefined): Promise<void> {
    if (!url) {
      return;
    }

    try {
      const result = await window.electronAPI?.openExternalUrl(url);
      if (result && !result.success) {
        throw new Error(result.error ?? pluginStoreMessage('pluginStore.error.unknown'));
      }
      if (!result) {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (caught) {
      notificationStore.show(
        pluginStoreMessage('pluginStore.error.homepageOpenFailed', {
          errorMessage: resolvePluginRuntimeUserErrorMessage(
            pluginsStore.normalizeUserError(caught),
            pluginStoreMessage,
          ),
        }),
        'error',
        3500,
      );
    }
  }

  return {
    selectedPluginId,
    isDetailLoading,
    selectedDetail,
    detailErrorMessage,
    releaseNotesExpanded,
    openPluginDetail,
    closePluginDetail,
    toggleReleaseNotesExpanded,
    refreshSelectedPluginDetail,
    openExternalHomepage,
  };
}
