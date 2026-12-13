import type { Component } from 'vue';
import type {
  PluginId,
  PluginRemoteCatalogItem,
  PluginStoreDetail,
  PluginStoreListItem,
} from '@app/schemas';
import type { SegmentedTabItem } from '@linnya/renderer-ui';
import type { DocumentTypeContribution } from '@/app/plugins/types';
import type { PluginStoreMessageResolver } from '../definitions/pluginStoreMessages';
import { toRemoteOnlyStoreItem } from './pluginRemoteInstallPresentation';
import { isRequiredPlugin } from './pluginStorePresentation';

export type PluginStoreTabId = 'installed' | 'market';

/** 商店页把“本机登记的插件”与“只在已验签 catalog 中的插件”合成一份可管理列表，并按安装状态分成两个页签。 */
export interface PluginStoreListing {
  readonly localPluginIds: ReadonlySet<PluginId>;
  /** 只在已验签 catalog 中、本机从未登记的插件（例如不随安装包分发的插件）。 */
  readonly remoteOnlyItems: readonly PluginStoreListItem[];
  readonly manageableItems: readonly PluginStoreListItem[];
  readonly installedItems: readonly PluginStoreListItem[];
  readonly marketplaceItems: readonly PluginStoreListItem[];
}

export function projectPluginStoreListing(
  storeItems: readonly PluginStoreListItem[],
  catalogItemsById: ReadonlyMap<PluginId, PluginRemoteCatalogItem>,
): PluginStoreListing {
  const localPluginIds = new Set(storeItems.map(item => item.meta.id));
  const remoteOnlyItems = [...catalogItemsById.values()]
    .filter(item => !localPluginIds.has(item.id))
    .map(toRemoteOnlyStoreItem);
  const manageableItems = [
    ...storeItems.filter(item => !isRequiredPlugin(item)),
    ...remoteOnlyItems,
  ];
  return {
    localPluginIds,
    remoteOnlyItems,
    manageableItems,
    installedItems: manageableItems.filter(item => item.state !== 'missing'),
    marketplaceItems: manageableItems.filter(item => item.state === 'missing'),
  };
}

export function selectVisibleStoreItems(
  listing: PluginStoreListing,
  tab: PluginStoreTabId,
): readonly PluginStoreListItem[] {
  return tab === 'market' ? listing.marketplaceItems : listing.installedItems;
}

export function buildPluginStoreTabs(
  listing: PluginStoreListing,
  resolveMessage: PluginStoreMessageResolver,
): readonly SegmentedTabItem[] {
  return [
    {
      id: 'installed',
      label: resolveMessage('pluginStore.tabs.installed'),
      count: listing.installedItems.length,
    },
    {
      id: 'market',
      label: resolveMessage('pluginStore.tabs.market'),
      count: listing.marketplaceItems.length,
    },
  ];
}

export function resolvePluginStoreHeaderMeta(
  listing: PluginStoreListing,
  tab: PluginStoreTabId,
  resolveMessage: PluginStoreMessageResolver,
): string | undefined {
  if (listing.manageableItems.length === 0) {
    return undefined;
  }
  if (tab === 'market') {
    return resolveMessage('pluginStore.headerMeta.market', {
      count: listing.marketplaceItems.length,
    });
  }
  return resolveMessage('pluginStore.headerMeta.installed', {
    count: listing.installedItems.length,
  });
}

export function resolvePluginStoreEmptyTitle(
  tab: PluginStoreTabId,
  resolveMessage: PluginStoreMessageResolver,
): string {
  return tab === 'market'
    ? resolveMessage('pluginStore.empty.market')
    : resolveMessage('pluginStore.empty.installed');
}

/** 本机没有登记、只在 catalog 里出现的插件：没有 Host 详情，详情页改用 catalog 展示字段。 */
export function isRemoteOnlyPlugin(
  listing: PluginStoreListing,
  catalogItemsById: ReadonlyMap<PluginId, PluginRemoteCatalogItem>,
  pluginId: PluginId,
): boolean {
  return !listing.localPluginIds.has(pluginId) && catalogItemsById.has(pluginId);
}

/**
 * 详情接口会返回插件元信息和介绍，但启停/安装状态仍以运行态列表为准；
 * 否则后台刷新后卡片已更新，打开的详情还可能显示旧状态。
 */
export function resolveSelectedStoreDetail(input: {
  readonly selectedPluginId: PluginId | null;
  readonly isRemoteOnly: boolean;
  readonly remoteOnlyItems: readonly PluginStoreListItem[];
  readonly detail: PluginStoreDetail | null;
  readonly liveItem: PluginStoreListItem | undefined;
}): PluginStoreDetail | null {
  const { selectedPluginId, detail, liveItem } = input;
  if (!selectedPluginId) {
    return null;
  }
  if (input.isRemoteOnly) {
    // 本机没有该插件的详情来源；用 catalog 展示字段，安装完成后切回 Host 详情。
    return input.remoteOnlyItems.find(item => item.meta.id === selectedPluginId) ?? null;
  }
  if (!detail) {
    return null;
  }
  if (!liveItem) {
    return detail;
  }
  return {
    ...detail,
    ...liveItem,
  };
}

/** 商店图标取插件贡献的第一个（创建优先级最高的）文档类型图标；没有文档类型的插件用调用方的通用图标。 */
export function buildPluginIconComponents(
  documentTypes: readonly Pick<DocumentTypeContribution, 'pluginId' | 'createPriority' | 'iconComponent'>[],
): ReadonlyMap<PluginId, Component> {
  const byPluginId = new Map<PluginId, Component>();
  const sortedDocumentTypes = [...documentTypes].sort(
    (left, right) => left.createPriority - right.createPriority
  );
  for (const documentType of sortedDocumentTypes) {
    if (!byPluginId.has(documentType.pluginId)) {
      byPluginId.set(documentType.pluginId, documentType.iconComponent);
    }
  }
  return byPluginId;
}
