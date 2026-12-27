import type { Component } from 'vue';

export const SIDEBAR_NAV_LAYOUT_VERSION = 1;

/**
 * 侧边栏列表态顶部可自定义入口的默认顺序清单（“新对话”固定在最上，不在此清单中）。
 * 新增入口只需在此数组对应位置追加 ID，并在 SidebarListNav 补一条入口描述；
 * 读取已有本机偏好时，新入口会默认显示并按这里的相对位置插入。
 */
export const DEFAULT_SIDEBAR_NAV_IDS = [
  'workbench',
  'knowledge-base',
  'custom-agents',
  'plugins',
  'scheduled-tasks',
] as const;

export type SidebarNavEntryId = (typeof DEFAULT_SIDEBAR_NAV_IDS)[number];

export interface SidebarNavEntryState {
  readonly id: SidebarNavEntryId;
  readonly visible: boolean;
}

export interface SidebarNavLayout {
  readonly version: number;
  readonly entries: readonly SidebarNavEntryState[];
}

/** 侧边栏一条可自定义入口的渲染描述。 */
export interface SidebarNavEntryDescriptor {
  readonly id: SidebarNavEntryId;
  readonly label: string;
  readonly icon: Component;
  readonly selected: boolean;
  readonly unread?: number;
  /** 数字读不全时显示的短说明，代替未读数；这时已知部分不能当作总数。 */
  readonly unreadNote?: string;
  /** 点入口或从“更多”里选它时打开对应页面。 */
  readonly open: () => void;
  readonly testId?: string;
  readonly ariaCurrent?: 'page';
}

export type SidebarNavRowKey = 'new-conversation' | 'more' | SidebarNavEntryId;

export type SidebarNavContextAction = 'hide' | 'customize';
