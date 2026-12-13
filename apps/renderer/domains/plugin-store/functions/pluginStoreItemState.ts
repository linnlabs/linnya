import type { PluginId, PluginRemoteCatalogItem, PluginStoreListItem } from '@app/schemas';
import type { RemoteInstallOutcome } from '../definitions/pluginRemoteInstallOutcome';
import type { PluginStoreMessageResolver } from '../definitions/pluginStoreMessages';
import {
  canRetryRemoteFailure,
  hasRemoteUpdate,
  isRemoteInstallable,
} from './pluginRemoteInstallPresentation';
import {
  summarizeRemoteInstallProgress,
  type RemoteInstallProgressState,
  type RemoteInstallProgressSummary,
} from './pluginRemoteInstallProgress';
import {
  canInstallPluginFromBundled,
  canInstallPluginFromRemote,
  canTogglePlugin,
  isRequiredPlugin,
} from './pluginStorePresentation';

/**
 * 判断一个商店条目“现在能做什么”所依赖的远程安装事实：来源是否开放、catalog、进行中的进度与最近一次结果。
 * 由 orchestration 从两个 store 汇成一份快照，规则函数只读这份快照，不碰 store。
 */
export interface PluginRemoteInstallView {
  readonly remoteServiceEnabled: boolean;
  readonly isCatalogUnavailable: boolean;
  readonly catalogItemsById: ReadonlyMap<PluginId, PluginRemoteCatalogItem>;
  readonly progressByPluginId: Readonly<Record<PluginId, RemoteInstallProgressState>>;
  readonly outcomeByPluginId: Readonly<Record<PluginId, RemoteInstallOutcome>>;
}

/** 详情页与列表卡片共用同一套操作控件，只在“有更新时启停开关放哪里”上不同。 */
export type PluginActionSurface = 'detail' | 'list';

export function isRemoteInstalling(view: PluginRemoteInstallView, pluginId: PluginId): boolean {
  return Object.prototype.hasOwnProperty.call(view.progressByPluginId, pluginId);
}

export function installSummaryFor(
  view: PluginRemoteInstallView,
  pluginId: PluginId,
): RemoteInstallProgressSummary | null {
  const progress = view.progressByPluginId[pluginId];
  return progress ? summarizeRemoteInstallProgress(progress) : null;
}

export function remoteItemFor(
  view: PluginRemoteInstallView,
  pluginId: PluginId,
): PluginRemoteCatalogItem | undefined {
  return view.catalogItemsById.get(pluginId);
}

export function hasPluginRemoteUpdate(view: PluginRemoteInstallView, item: PluginStoreListItem): boolean {
  return view.remoteServiceEnabled
    && !isRemoteInstalling(view, item.meta.id)
    && hasRemoteUpdate(item, remoteItemFor(view, item.meta.id));
}

/** 远程安装需要来源开放、catalog 可用且列出本 Host 可装的版本。 */
export function canInstallRemotely(view: PluginRemoteInstallView, item: PluginStoreListItem): boolean {
  return canInstallPluginFromRemote(item, view.remoteServiceEnabled)
    && !view.isCatalogUnavailable
    && isRemoteInstallable(remoteItemFor(view, item.meta.id));
}

export function canInstallPlugin(view: PluginRemoteInstallView, item: PluginStoreListItem): boolean {
  const blockedByCleanup = item.data?.status === 'cleaning' || item.data?.status === 'failed';
  return !blockedByCleanup && (canInstallPluginFromBundled(item) || canInstallRemotely(view, item));
}

/** 来源已开放但暂时连不上：未安装且没有随包来源的插件显示不可点的安装按钮，原因由页面顶部提示说明。 */
export function isRemoteInstallBlocked(view: PluginRemoteInstallView, item: PluginStoreListItem): boolean {
  return view.remoteServiceEnabled
    && view.isCatalogUnavailable
    && item.state === 'missing'
    && !isRequiredPlugin(item)
    && !canInstallPluginFromBundled(item);
}

function resolveInstallActionText(
  view: PluginRemoteInstallView,
  item: PluginStoreListItem,
  resolveMessage: PluginStoreMessageResolver,
): string {
  const outcome = view.outcomeByPluginId[item.meta.id];
  return outcome?.kind === 'failed' && canRetryRemoteFailure(outcome.error)
    ? resolveMessage('pluginStore.action.retry')
    : resolveMessage('pluginStore.action.install');
}

/** 操作控件的显示条件。busy 由调用方给出：它还包含页面自己发起的本地操作，不止远程安装。 */
export function resolvePluginActionControls(input: {
  readonly view: PluginRemoteInstallView;
  readonly item: PluginStoreListItem;
  readonly surface: PluginActionSurface;
  readonly busy: boolean;
  readonly resolveMessage: PluginStoreMessageResolver;
}) {
  const { view, item, surface, busy, resolveMessage } = input;
  const canInstall = canInstallPlugin(view, item);
  const installBlocked = isRemoteInstallBlocked(view, item);
  const showUpdate = hasPluginRemoteUpdate(view, item);
  // 列表为更新留出原开关位置；详情同时显示更新和启停。
  return {
    installing: isRemoteInstalling(view, item.meta.id),
    enabled: item.state === 'enabled',
    showToggle: (surface === 'detail' || !showUpdate)
      && !item.runtimeUnavailable && !item.awaitingMigration && !canInstall && !installBlocked,
    toggleDisabled: !canTogglePlugin(item) || busy,
    toggleLabel: resolveMessage('pluginStore.toggle.ariaLabel', { pluginName: item.meta.name }),
    showUpdate,
    updateDisabled: busy || view.isCatalogUnavailable,
    showInstall: canInstall || installBlocked,
    installDisabled: busy || installBlocked,
    installLabel: resolveInstallActionText(view, item, resolveMessage),
  };
}
