import { ref, type Ref } from 'vue';
import type { PluginId, PluginStoreListItem } from '@app/schemas';

import { useNotificationStore } from '@/app/notification';
import { confirm } from '@/shared/composables/confirmDialog';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { normalizePluginRuntimeUserError } from '@/app/plugins/definitions/pluginRuntimeErrors';
import type { ReadPluginTaskImpact } from '../definitions/pluginTaskImpact';
import { canUninstallPlugin } from '../functions/pluginStorePresentation';
import { usePluginStoreLocalization } from '../ui/usePluginStoreLocalization';
import { describePluginTaskImpact } from './describePluginTaskImpact';
import type { usePluginStoreOperations } from './usePluginStoreOperations';
import { usePluginRemoteInstallView } from './usePluginRemoteInstallView';

/** 卸载与插件数据的生命周期：卸载确认、是否同时删除数据、清理重试与停止、统计暂停、打开数据位置。 */
export function usePluginUninstallFlow(input: {
  readonly operations: ReturnType<typeof usePluginStoreOperations>;
  readonly selectedDetail: Readonly<Ref<PluginStoreListItem | null>>;
  readonly refreshSelectedPluginDetail: (pluginId: PluginId) => Promise<void>;
  readonly readTaskImpact?: ReadPluginTaskImpact;
}) {
  const { operations, selectedDetail, refreshSelectedPluginDetail } = input;
  const pluginsStore = useEnabledPluginsStore();
  const notificationStore = useNotificationStore();
  const { pluginStoreMessage, pluginStoreText } = usePluginStoreLocalization();
  const remoteView = usePluginRemoteInstallView();

  const uninstallDialogItem = ref<PluginStoreListItem | null>(null);
  const deleteDataChecked = ref(false);

  async function handlePluginUninstall(item: PluginStoreListItem): Promise<void> {
    if (!canUninstallPlugin(item, remoteView.value.remoteServiceEnabled) || operations.isPluginBusy(item.meta.id)) {
      return;
    }
    if (item.data?.canDelete) {
      uninstallDialogItem.value = item;
      deleteDataChecked.value = false;
      return;
    }
    const impact = await describePluginTaskImpact(item, 'uninstall', input.readTaskImpact, pluginStoreMessage);
    const message = pluginStoreMessage('pluginStore.confirm.uninstall', { pluginName: item.meta.name });
    const confirmed = await confirm({
      title: pluginStoreMessage('pluginStore.dialog.uninstallTitle'),
      message: impact ? `${message}\n${impact}` : message,
      confirmText: pluginStoreMessage('pluginStore.action.uninstall'),
      isDangerousAction: true,
    });
    if (!confirmed) {
      return;
    }

    await executeUninstall(item, false);
  }

  function closeUninstallDialog(): void {
    uninstallDialogItem.value = null;
    deleteDataChecked.value = false;
  }

  async function confirmUninstall(): Promise<void> {
    const item = uninstallDialogItem.value;
    if (!item) return;
    const deleteData = deleteDataChecked.value;
    closeUninstallDialog();
    if (item.state === 'missing') await retryDataCleanup(item);
    else await executeUninstall(item, deleteData);
  }

  function openDataDelete(item: PluginStoreListItem): void {
    uninstallDialogItem.value = item;
    deleteDataChecked.value = true;
  }

  function showDataLocation(item: PluginStoreListItem): void {
    void (async () => {
      try {
        const result = await window.electronAPI?.plugins.revealData(item.meta.id);
        if (!result?.success) throw new Error('file manager reveal failed');
      } catch {
        notificationStore.show(pluginStoreMessage('pluginStore.data.revealFailed'), 'error');
      }
    })();
  }

  async function retryDataCleanup(item: PluginStoreListItem): Promise<void> {
    if (operations.isPluginBusy(item.meta.id)) return;
    operations.setPluginBusy(item.meta.id, true);
    try {
      const result = await window.electronAPI?.plugins.cleanupData(item.meta.id);
      if (!result?.success) throw normalizePluginRuntimeUserError(result?.error);
      await operations.refreshPluginStoreItems();
      await refreshSelectedPluginDetail(item.meta.id);
      notificationStore.show(pluginStoreMessage('pluginStore.toast.cleanupCompleted', {
        pluginName: item.meta.name,
        bytes: pluginStoreText.formatBytes(result.data?.releasedBytes ?? 0),
      }), 'success');
    } catch (caught) {
      notificationStore.show(pluginStoreMessage('pluginStore.error.uninstallFailed', {
        errorMessage: operations.resolveErrorMessage(operations.readErrorMessage(caught)),
      }), 'error');
    } finally {
      operations.setPluginBusy(item.meta.id, false);
    }
  }

  async function stopDataCleanup(item: PluginStoreListItem): Promise<void> {
    await window.electronAPI?.plugins.stopCleanup(item.meta.id);
    await operations.refreshPluginStoreItems();
    await refreshSelectedPluginDetail(item.meta.id);
  }

  async function setSelectedDataMeasurementPaused(paused: boolean): Promise<void> {
    const item = selectedDetail.value;
    if (!item) return;
    try {
      const result = await window.electronAPI?.plugins.setDataMeasurementPaused(item.meta.id, paused);
      if (!result?.success) throw normalizePluginRuntimeUserError(result?.error);
      // Host 通知后只刷新列表和当前数据；不会触发插件重新装配。
    } catch {
      notificationStore.show(pluginStoreMessage('pluginStore.data.measurementControlFailed'), 'error');
    }
  }

  async function executeUninstall(item: PluginStoreListItem, deleteData: boolean): Promise<void> {
    operations.setPluginBusy(item.meta.id, true);
    try {
      const result = await pluginsStore.uninstallPlugin(item.meta.id, deleteData ? { deleteData: true } : {});
      await refreshSelectedPluginDetail(item.meta.id);
      if (result?.cleanupIncomplete) return;
      notificationStore.show(
        pluginStoreMessage(deleteData ? 'pluginStore.toast.cleanupCompleted' : 'pluginStore.toast.uninstalledRetained', {
          pluginName: item.meta.name,
          bytes: pluginStoreText.formatBytes(result?.releasedBytes ?? 0),
        }),
        'success',
      );
    } catch (caught) {
      notificationStore.show(
        operations.resolveDeactivationFailure(caught, 'pluginStore.error.uninstallFailed'),
        'error',
      );
      await operations.refreshPluginStoreItems();
    } finally {
      operations.setPluginBusy(item.meta.id, false);
    }
  }

  return {
    uninstallDialogItem,
    deleteDataChecked,
    handlePluginUninstall,
    closeUninstallDialog,
    confirmUninstall,
    openDataDelete,
    showDataLocation,
    retryDataCleanup,
    stopDataCleanup,
    setSelectedDataMeasurementPaused,
  };
}
