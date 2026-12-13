import { ref } from 'vue';
import type { PluginId, PluginStoreListItem } from '@app/schemas';

import { useNotificationStore } from '@/app/notification';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { loadRuntimeRendererPlugins } from '@/app/plugins/loader/runtimeRendererPluginLoader';
import {
  normalizePluginRuntimeUserError,
  type PluginRuntimeUserError,
} from '@/app/plugins/definitions/pluginRuntimeErrors';
import type { PluginStoreMessageKey } from '../definitions/pluginStoreMessages';
import { resolveInstallFailureMessage } from '../functions/pluginInstallStatusPresentation';
import { resolvePluginRuntimeUserErrorMessage } from '../functions/pluginRuntimeErrorPresentation';
import {
  canInstallRemotely,
  hasPluginRemoteUpdate,
  isRemoteInstalling,
} from '../functions/pluginStoreItemState';
import {
  canInstallPluginFromBundled,
  canTogglePlugin,
} from '../functions/pluginStorePresentation';
import { usePluginStoreLocalization } from '../ui/usePluginStoreLocalization';
import {
  cancelRemoteInstall as requestRemoteInstallCancel,
  installRemotePlugin,
} from './pluginRemoteInstall';
import { usePluginRemoteInstallView } from './usePluginRemoteInstallView';

interface RemotePluginInstallOptions {
  readonly notifyCurrent: boolean;
  readonly failureMessageKey: Extract<
    PluginStoreMessageKey,
    'pluginStore.error.installFailed' | 'pluginStore.error.updateFailed'
  >;
}

/**
 * 商店里针对单个插件的操作：启停、从随包或远程安装、更新、取消，以及它们共用的“忙碌”标记。
 * 同一个插件同一时间只做一件事；失败时提示原因并回刷列表，不在这里判断业务规则。
 */
export function usePluginStoreOperations(
  refreshSelectedPluginDetail: (pluginId: PluginId) => Promise<void>,
) {
  const pluginsStore = useEnabledPluginsStore();
  const notificationStore = useNotificationStore();
  const { pluginStoreMessage, pluginStoreText } = usePluginStoreLocalization();
  const remoteView = usePluginRemoteInstallView();

  const busyPluginIds = ref<ReadonlySet<PluginId>>(new Set());

  /** 页面自己正在操作，或 Host 正在为它做远程安装。 */
  function isPluginBusy(pluginId: PluginId): boolean {
    return busyPluginIds.value.has(pluginId) || isRemoteInstalling(remoteView.value, pluginId);
  }

  function setPluginBusy(pluginId: PluginId, busy: boolean): void {
    const next = new Set(busyPluginIds.value);
    if (busy) {
      next.add(pluginId);
    } else {
      next.delete(pluginId);
    }
    busyPluginIds.value = next;
  }

  function readErrorMessage(caught: unknown): PluginRuntimeUserError {
    return pluginsStore.normalizeUserError(caught);
  }

  function resolveErrorMessage(error: PluginRuntimeUserError): string {
    return resolvePluginRuntimeUserErrorMessage(error, pluginStoreMessage);
  }

  /** 启停与卸载失败时，只有“插件正在被工具使用”这类用户能据此行动的原因才展示，其余用固定文案。 */
  function resolveDeactivationFailure(
    caught: unknown,
    fallback: 'pluginStore.error.toggleFailed' | 'pluginStore.error.uninstallFailed',
  ): string {
    const error = readErrorMessage(caught);
    return error.code === 'pluginOperationActiveTool' ? resolveErrorMessage(error) : pluginStoreMessage(fallback);
  }

  async function refreshPluginStoreItems(): Promise<void> {
    try {
      await pluginsStore.refreshStoreItems();
    } catch (caught) {
      notificationStore.show(
        pluginStoreMessage('pluginStore.error.listRefreshFailed', {
          errorMessage: resolveErrorMessage(readErrorMessage(caught)),
        }),
        'error',
        4000,
      );
    }
  }

  async function cancelRemoteInstall(pluginId: PluginId): Promise<void> {
    await requestRemoteInstallCancel(pluginId);
  }

  async function handlePluginEnabledChange(
    item: PluginStoreListItem,
    enabled: boolean
  ): Promise<void> {
    if (!canTogglePlugin(item) || isPluginBusy(item.meta.id)) {
      return;
    }

    setPluginBusy(item.meta.id, true);
    try {
      await pluginsStore.setPluginEnabled(item.meta.id, enabled);
      await loadRuntimeRendererPlugins();
      await refreshSelectedPluginDetail(item.meta.id);
      notificationStore.show(
        pluginStoreMessage(enabled ? 'pluginStore.toast.enabled' : 'pluginStore.toast.disabled', {
          pluginName: item.meta.name,
        }),
        'success',
        2500,
      );
    } catch (caught) {
      notificationStore.show(
        resolveDeactivationFailure(caught, 'pluginStore.error.toggleFailed'),
        'error',
        4000,
      );
      await refreshPluginStoreItems();
    } finally {
      setPluginBusy(item.meta.id, false);
    }
  }

  async function runRemotePluginInstall(
    item: PluginStoreListItem,
    options: RemotePluginInstallOptions
  ): Promise<void> {
    if (isPluginBusy(item.meta.id)) {
      return;
    }

    setPluginBusy(item.meta.id, true);
    try {
      const result = await installRemotePlugin(item.meta.id);

      if (result.status === 'awaiting-restart') {
        await refreshSelectedPluginDetail(item.meta.id);
        notificationStore.show(pluginStoreMessage('pluginStore.toast.migrationRestart', { pluginName: item.meta.name }), 'warning', 5000);
        return;
      }
      if (result.status === 'installed') {
        if (item.state !== 'disabled') {
          await loadRuntimeRendererPlugins();
        }
        await refreshSelectedPluginDetail(item.meta.id);
        notificationStore.show(
          pluginStoreMessage(
            result.restartRequired
              ? (item.state === 'missing'
                ? 'pluginStore.toast.installedRestart'
                : 'pluginStore.toast.updatedRestart')
              : (item.state === 'missing' ? 'pluginStore.toast.installed' : 'pluginStore.toast.updated'),
            { pluginName: item.meta.name },
          ),
          result.restartRequired ? 'warning' : 'success',
          5000
        );
      } else if (result.status === 'failed') {
        throw normalizePluginRuntimeUserError({
          code: result.errorCode ?? 'unknown',
          pluginId: result.pluginId,
        });
      } else if (result.reason === 'current') {
        if (options.notifyCurrent) {
          notificationStore.show(
            pluginStoreMessage('pluginStore.toast.current', { pluginName: item.meta.name }),
            'info',
            3000,
          );
        }
      } else {
        notificationStore.show(
          pluginStoreMessage('pluginStore.toast.incompatible', {
            pluginName: item.meta.name,
          }),
          'warning',
          5000
        );
      }
    } catch (caught) {
      const error = readErrorMessage(caught);
      // 用户主动取消不是错误：详情页显示“已取消”，不再弹出失败提示。
      if (error.code !== 'pluginOperationCancelled') {
        notificationStore.show(
          pluginStoreMessage(options.failureMessageKey === 'pluginStore.error.installFailed'
            ? 'pluginStore.error.installFailedWithReason'
            : options.failureMessageKey, {
            errorMessage: resolveInstallFailureMessage(remoteView.value, item, error, pluginStoreText),
          }),
          'error',
          5000,
        );
      }
      await refreshPluginStoreItems();
    } finally {
      setPluginBusy(item.meta.id, false);
    }
  }

  async function handleRemoteInstall(item: PluginStoreListItem): Promise<void> {
    if (!canInstallRemotely(remoteView.value, item)) {
      return;
    }

    await runRemotePluginInstall(item, {
      notifyCurrent: true,
      failureMessageKey: 'pluginStore.error.installFailed',
    });
  }

  async function handleBundledInstall(item: PluginStoreListItem): Promise<void> {
    if (!canInstallPluginFromBundled(item) || isPluginBusy(item.meta.id)) {
      return;
    }

    setPluginBusy(item.meta.id, true);
    try {
      const result = await pluginsStore.installPluginFromBundled(item.meta.id);
      if (result.status === 'installed') {
        if (!result.restartRequired) {
          await loadRuntimeRendererPlugins();
        }
        await refreshSelectedPluginDetail(item.meta.id);
        notificationStore.show(
          pluginStoreMessage(
            result.restartRequired
              ? 'pluginStore.toast.installedRuntimeRefresh'
              : 'pluginStore.toast.installed',
            { pluginName: item.meta.name },
          ),
          result.restartRequired ? 'warning' : 'success',
          5000,
        );
      } else if (result.status === 'failed') {
        throw normalizePluginRuntimeUserError({
          code: result.errorCode ?? 'unknown',
          pluginId: result.pluginId,
        });
      }
    } catch (caught) {
      notificationStore.show(
        pluginStoreMessage('pluginStore.error.installFailedWithReason', {
          errorMessage: resolveErrorMessage(readErrorMessage(caught)),
        }),
        'error',
        5000,
      );
      await refreshPluginStoreItems();
    } finally {
      setPluginBusy(item.meta.id, false);
    }
  }

  async function handleInstall(item: PluginStoreListItem): Promise<void> {
    if (canInstallPluginFromBundled(item)) {
      await handleBundledInstall(item);
      return;
    }
    await handleRemoteInstall(item);
  }

  async function handleRemoteUpdate(item: PluginStoreListItem): Promise<void> {
    if (!hasPluginRemoteUpdate(remoteView.value, item) || remoteView.value.isCatalogUnavailable) {
      return;
    }
    await runRemotePluginInstall(item, {
      notifyCurrent: false,
      failureMessageKey: 'pluginStore.error.updateFailed',
    });
  }

  return {
    isPluginBusy,
    setPluginBusy,
    readErrorMessage,
    resolveErrorMessage,
    resolveDeactivationFailure,
    refreshPluginStoreItems,
    cancelRemoteInstall,
    handlePluginEnabledChange,
    handleInstall,
    handleRemoteUpdate,
  };
}
