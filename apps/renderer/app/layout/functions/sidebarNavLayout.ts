import { isRecord } from '@linnya/foundation';
import type { VisibilityOrderPanelItem } from '@/shared/visibility-order-panel';
import {
  DEFAULT_SIDEBAR_NAV_IDS,
  SIDEBAR_NAV_LAYOUT_VERSION,
  type SidebarNavEntryDescriptor,
  type SidebarNavEntryId,
  type SidebarNavEntryState,
  type SidebarNavLayout,
} from '../definitions/sidebarNavLayout';

const DEFAULT_ENTRIES: readonly SidebarNavEntryState[] = Object.freeze(
  DEFAULT_SIDEBAR_NAV_IDS.map(id => Object.freeze({ id, visible: true })),
);

export const DEFAULT_SIDEBAR_NAV_LAYOUT: SidebarNavLayout = Object.freeze({
  version: SIDEBAR_NAV_LAYOUT_VERSION,
  entries: DEFAULT_ENTRIES,
});

function isSidebarNavEntryId(value: unknown): value is SidebarNavEntryId {
  return typeof value === 'string' && DEFAULT_SIDEBAR_NAV_IDS.some(id => id === value);
}

// 本机偏好来自 localStorage，可能被旧版本或手改写坏：任一字段缺失或类型不对，这一项丢掉，由默认清单补上。
function readSavedEntry(value: unknown): SidebarNavEntryState | null {
  if (!isRecord(value)) return null;
  const { id, visible } = value;
  if (!isSidebarNavEntryId(id) || typeof visible !== 'boolean') return null;
  return { id, visible };
}

/**
 * 读回保存的侧边栏入口配置：版本不对或格式坏了就用默认；认不出的入口丢掉；
 * 后续新增的入口默认显示，按默认顺序里的相对位置插入，保证每个入口恰好出现一次。
 */
export function normalizeSidebarNavLayout(saved: unknown): SidebarNavLayout {
  if (!isRecord(saved) || saved.version !== SIDEBAR_NAV_LAYOUT_VERSION || !Array.isArray(saved.entries)) {
    return DEFAULT_SIDEBAR_NAV_LAYOUT;
  }
  const entries: SidebarNavEntryState[] = [];
  const seen = new Set<SidebarNavEntryId>();
  for (const value of saved.entries) {
    const entry = readSavedEntry(value);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
  }
  DEFAULT_ENTRIES.forEach((entry, defaultIndex) => {
    if (seen.has(entry.id)) return;
    const before = DEFAULT_ENTRIES.slice(0, defaultIndex).map(item => item.id);
    const insertAt = entries.reduce((index, item, position) => (before.includes(item.id) ? position + 1 : index), 0);
    entries.splice(insertAt, 0, entry);
  });
  return { version: SIDEBAR_NAV_LAYOUT_VERSION, entries };
}

export function isDefaultSidebarNavLayout(layout: SidebarNavLayout): boolean {
  if (layout.entries.length !== DEFAULT_ENTRIES.length) return false;
  return layout.entries.every((entry, index) => (
    entry.visible && entry.id === DEFAULT_ENTRIES[index]?.id
  ));
}

export function toggleSidebarNavEntry(layout: SidebarNavLayout, id: SidebarNavEntryId): SidebarNavLayout {
  return {
    ...layout,
    entries: layout.entries.map(entry => (entry.id === id ? { ...entry, visible: !entry.visible } : entry)),
  };
}

/** 右键菜单“从侧边栏隐藏”：只隐藏，不是切换。 */
export function hideSidebarNavEntry(layout: SidebarNavLayout, id: SidebarNavEntryId): SidebarNavLayout {
  return {
    ...layout,
    entries: layout.entries.map(entry => (entry.id === id ? { ...entry, visible: false } : entry)),
  };
}

/** 把一个入口移到另一个入口的位置；停用或隐藏的其余入口保持相对位置不变。 */
export function moveSidebarNavEntry(
  layout: SidebarNavLayout,
  id: SidebarNavEntryId,
  targetId: SidebarNavEntryId,
): SidebarNavLayout {
  if (id === targetId) return layout;
  const entries = [...layout.entries];
  const from = entries.findIndex(entry => entry.id === id);
  const to = entries.findIndex(entry => entry.id === targetId);
  if (from < 0 || to < 0) return layout;
  const [moved] = entries.splice(from, 1);
  if (!moved) return layout;
  entries.splice(to, 0, moved);
  return { ...layout, entries };
}

export interface ProjectedSidebarNavEntries {
  readonly shown: readonly SidebarNavEntryDescriptor[];
  readonly hidden: readonly SidebarNavEntryDescriptor[];
  readonly panelItems: readonly VisibilityOrderPanelItem<SidebarNavEntryId>[];
  readonly hiddenUnreadTotal: number;
  readonly hasSelectedHidden: boolean;
}

/**
 * 把持久化的显隐与顺序投影到当前可用的入口描述上。
 * 插件停用时对应描述缺失，投影结果里自然跳过，不改动持久化清单，重新启用后回到原位置和显隐状态。
 */
export function projectSidebarNavEntries(
  layout: SidebarNavLayout,
  descriptors: readonly SidebarNavEntryDescriptor[],
): ProjectedSidebarNavEntries {
  const byId = new Map<SidebarNavEntryId, SidebarNavEntryDescriptor>(
    descriptors.map(descriptor => [descriptor.id, descriptor]),
  );
  const shown: SidebarNavEntryDescriptor[] = [];
  const hidden: SidebarNavEntryDescriptor[] = [];
  const panelItems: VisibilityOrderPanelItem<SidebarNavEntryId>[] = [];
  let hiddenUnreadTotal = 0;
  let hasSelectedHidden = false;

  for (const state of layout.entries) {
    const descriptor = byId.get(state.id);
    if (!descriptor) continue;
    panelItems.push({
      id: descriptor.id,
      label: descriptor.label,
      icon: descriptor.icon,
      visible: state.visible,
    });
    if (state.visible) {
      shown.push(descriptor);
    } else {
      hidden.push(descriptor);
      hiddenUnreadTotal += descriptor.unread ?? 0;
      if (descriptor.selected) hasSelectedHidden = true;
    }
  }

  return { shown, hidden, panelItems, hiddenUnreadTotal, hasSelectedHidden };
}
