import type { PluginStoreListItem } from '@app/schemas';
import type { PluginRuntimeUserError } from '@/app/plugins/definitions/pluginRuntimeErrors';
import type { PluginStoreText } from '../definitions/pluginStoreMessages';
import {
  resolveRemoteFailureMessage,
  resolveRemoteFailureShortMessage,
  resolveRuntimeDisplayName,
} from './pluginRemoteInstallPresentation';
import {
  downloadItemKey,
  type RemoteInstallProgressSummary,
} from './pluginRemoteInstallProgress';
import {
  hasPluginRemoteUpdate,
  installSummaryFor,
  isRemoteInstalling,
  remoteItemFor,
  type PluginRemoteInstallView,
} from './pluginStoreItemState';
import {
  canInstallPluginFromBundled,
  getPluginStateLabel,
  getPluginStateTone,
  type PluginStoreStateTone,
} from './pluginStorePresentation';

export type PluginChipTone = PluginStoreStateTone | 'error';

export function formatLegacyStorageNotice(bytes: number, text: PluginStoreText): string {
  return text.message('pluginStore.state.legacyStorage', { bytes: text.formatBytes(bytes) });
}

export function resolvePluginStateLabel(item: PluginStoreListItem, text: PluginStoreText): string {
  const { message } = text;
  if (item.awaitingMigration) return message('pluginStore.state.awaitingMigration');
  if (item.runtimeUnavailable) return message('pluginStore.state.runtimeUnavailable');
  if (item.data?.status === 'cleaning') return message('pluginStore.data.status.cleaning');
  if (item.data?.status === 'failed') return message('pluginStore.data.status.failed');
  if (item.data?.status === 'unavailable') return message('pluginStore.data.status.unavailable');
  if (item.data?.status === 'retained') return message('pluginStore.data.status.retained');
  return getPluginStateLabel(item.state, message);
}

/** 状态标签：安装中与安装失败优先于安装状态；失败用错误色调，便于在列表里一眼认出。 */
export function resolvePluginChip(
  view: PluginRemoteInstallView,
  item: PluginStoreListItem,
  text: PluginStoreText,
): { readonly label: string; readonly tone: PluginChipTone } {
  const { message } = text;
  if (isRemoteInstalling(view, item.meta.id)) return { label: message('pluginStore.state.installing'), tone: 'warning' };
  if (view.outcomeByPluginId[item.meta.id]?.kind === 'failed') {
    return { label: message('pluginStore.state.installFailed'), tone: 'error' };
  }
  if (hasPluginRemoteUpdate(view, item)) return { label: message('pluginStore.state.updateAvailable'), tone: 'warning' };
  return {
    label: resolvePluginStateLabel(item, text),
    tone: item.awaitingMigration || item.runtimeUnavailable ? 'warning' : getPluginStateTone(item.state),
  };
}

export function resolveInstallPhaseLabel(
  item: PluginStoreListItem,
  summary: RemoteInstallProgressSummary,
  text: PluginStoreText,
): string {
  const { message } = text;
  const current = summary.current;
  if (!current) return message('pluginStore.install.phase.preparing');
  if (current.stage === 'installing') return message('pluginStore.install.phase.installing');
  return current.item.kind === 'runtime'
    ? message('pluginStore.install.phase.runtime', { runtimeName: resolveRuntimeDisplayName(current.item.id, message) })
    : message('pluginStore.install.phase.plugin', { pluginName: item.meta.name });
}

export function resolveInstallPhaseText(
  view: PluginRemoteInstallView,
  item: PluginStoreListItem,
  summary: RemoteInstallProgressSummary,
  text: PluginStoreText,
): string {
  const phase = resolveInstallPhaseLabel(item, summary, text);
  const current = summary.current;
  if (current?.stage !== 'downloading' || current.item.totalBytes === null) return phase;
  const progress = view.progressByPluginId[item.meta.id];
  return text.message('pluginStore.install.phaseBytes', {
    phase,
    received: text.formatBytes(Math.min(progress?.receivedByItem[downloadItemKey(current.item)] ?? 0, current.item.totalBytes)),
    total: text.formatBytes(current.item.totalBytes),
  });
}

export function resolveBackgroundHint(summary: RemoteInstallProgressSummary, text: PluginStoreText): string {
  return summary.totalBytes === null
    ? text.message('pluginStore.install.backgroundHintNoTotal')
    : text.message('pluginStore.install.backgroundHint', { total: text.formatBytes(summary.totalBytes) });
}

export function resolveInstallFailureMessage(
  view: PluginRemoteInstallView,
  item: PluginStoreListItem,
  error: PluginRuntimeUserError,
  text: PluginStoreText,
): string {
  return resolveRemoteFailureMessage({
    error,
    pluginName: item.meta.name,
    remote: remoteItemFor(view, item.meta.id),
    resolveMessage: text.message,
    formatBytes: text.formatBytes,
  });
}

/** 卡片第三行：安装中写进度，失败写一句原因，有更新写版本与大小，其余写版本与开发者。 */
export function resolveCardMetaLines(
  view: PluginRemoteInstallView,
  item: PluginStoreListItem,
  text: PluginStoreText,
): string[] {
  const { message, formatBytes } = text;
  const summary = installSummaryFor(view, item.meta.id);
  if (summary) {
    return [summary.totalBytes === null
      ? resolveInstallPhaseLabel(item, summary, text)
      : message('pluginStore.card.downloading', {
        received: formatBytes(summary.receivedBytes),
        total: formatBytes(summary.totalBytes),
      })];
  }
  const outcome = view.outcomeByPluginId[item.meta.id];
  if (outcome?.kind === 'failed') return [resolveRemoteFailureShortMessage(outcome.error, message)];
  const remote = remoteItemFor(view, item.meta.id);
  if (remote && hasPluginRemoteUpdate(view, item) && remote.availability.status === 'installable') {
    return [
      message('pluginStore.card.updateFromTo', { current: item.meta.version, latest: remote.version }),
      message('pluginStore.card.downloadSize', { size: formatBytes(remote.availability.downloadBytes) }),
    ];
  }
  const version = `${message('pluginStore.fact.version')} ${item.meta.version}`;
  if (remote && item.state === 'missing' && !canInstallPluginFromBundled(item)) {
    const availability = remote.availability;
    if (availability.status === 'installable') {
      return [version, message('pluginStore.card.downloadSize', { size: formatBytes(availability.downloadBytes) })];
    }
    if (availability.status === 'requires-app-update') {
      return [version, message('pluginStore.card.requiresAppUpdate', { minApp: availability.minApp })];
    }
    return [version, message(availability.status === 'incompatible'
      ? 'pluginStore.card.incompatible'
      : 'pluginStore.card.unsupportedPlatform')];
  }
  return [
    version,
    `${message('pluginStore.fact.developer')} ${item.meta.developer}`,
    ...(item.data?.status === 'legacy' ? [formatLegacyStorageNotice(item.data.bytes, text)] : []),
  ];
}
