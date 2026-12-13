import type { PluginId, PluginStoreListItem } from '@app/schemas';
import type { PluginRuntimeUserError } from '@/app/plugins/definitions/pluginRuntimeErrors';
import {
  formatLegacyStorageNotice,
  resolveBackgroundHint,
  resolveCardMetaLines,
  resolveInstallFailureMessage,
  resolveInstallPhaseText,
  resolvePluginChip,
} from '../functions/pluginInstallStatusPresentation';
import type { RemoteInstallProgressSummary } from '../functions/pluginRemoteInstallProgress';
import {
  installSummaryFor,
  isRemoteInstalling,
  remoteItemFor,
  resolvePluginActionControls,
  type PluginActionSurface,
} from '../functions/pluginStoreItemState';
import { canUninstallPlugin } from '../functions/pluginStorePresentation';
import { usePluginRemoteInstallView } from '../orchestration/usePluginRemoteInstallView';
import { usePluginStoreLocalization } from './usePluginStoreLocalization';

/**
 * 卡片与详情页共用的展示入口：把远程安装快照和当前语言绑定到 functions/ 里的规则函数上，
 * 组件在模板里直接调用，规则本身不在组件里。
 */
export function usePluginStorePresentation() {
  const { pluginStoreMessage, pluginStoreText } = usePluginStoreLocalization();
  const remoteView = usePluginRemoteInstallView();

  return {
    pluginStoreMessage,
    pluginStoreText,
    remoteView,
    isRemoteInstalling: (pluginId: PluginId) => isRemoteInstalling(remoteView.value, pluginId),
    installSummaryFor: (pluginId: PluginId) => installSummaryFor(remoteView.value, pluginId),
    remoteItemFor: (pluginId: PluginId) => remoteItemFor(remoteView.value, pluginId),
    outcomeFor: (pluginId: PluginId) => remoteView.value.outcomeByPluginId[pluginId] ?? null,
    resolveChip: (item: PluginStoreListItem) => resolvePluginChip(remoteView.value, item, pluginStoreText),
    resolveCardMeta: (item: PluginStoreListItem) => resolveCardMetaLines(remoteView.value, item, pluginStoreText),
    resolveActionControls: (item: PluginStoreListItem, surface: PluginActionSurface, busy: boolean) =>
      resolvePluginActionControls({
        view: remoteView.value,
        item,
        surface,
        busy,
        resolveMessage: pluginStoreMessage,
      }),
    resolveInstallPhaseText: (item: PluginStoreListItem, summary: RemoteInstallProgressSummary) =>
      resolveInstallPhaseText(remoteView.value, item, summary, pluginStoreText),
    resolveBackgroundHint: (summary: RemoteInstallProgressSummary) => resolveBackgroundHint(summary, pluginStoreText),
    resolveFailureMessage: (item: PluginStoreListItem, error: PluginRuntimeUserError) =>
      resolveInstallFailureMessage(remoteView.value, item, error, pluginStoreText),
    formatLegacyStorageNotice: (bytes: number) => formatLegacyStorageNotice(bytes, pluginStoreText),
    canUninstall: (item: PluginStoreListItem) => canUninstallPlugin(item, remoteView.value.remoteServiceEnabled),
  };
}
