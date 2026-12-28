import type { WorkbenchNeed, WorkbenchProject, WorkbenchProjectHealth } from '@app/schemas/workbench';
import type { WorkbenchTarget } from './workbenchPresentation';

export interface OverviewNeedItem {
  readonly key: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly need: WorkbenchNeed;
  readonly title: string;
  readonly group: typeof NEED_TYPES[number];
  readonly groupLabel: string;
  readonly supplement: string | null;
  /** 决策卡是谁提出的；其余待办没有单独的提出者。 */
  readonly proposer: string | null;
  readonly waitingText: string;
  readonly shortWaitingText: string;
  readonly openTarget: WorkbenchTarget;
  readonly openActionLabel: string;
}

export const NEED_TYPES = ['blocking', 'decision', 'todo', 'review'] as const;

/** 「等你处理」统一列表的类型顺序：阻塞运行的审批与提问在前，其次决策、待办与验收，最后是普通来件。 */
export const OVERVIEW_NEED_GROUPS = [...NEED_TYPES, 'incoming'] as const;
export type OverviewNeedGroupKey = typeof OVERVIEW_NEED_GROUPS[number];
export type OverviewNeedTypeFilter = 'all' | OverviewNeedGroupKey;
export type OverviewIncomingStatus = 'pending' | 'handled' | 'all';

/** 由应用层装配进总览的外部来件摘要投影；workbench 域不依赖 inbox 域内部实现，也不把来件塞进 WorkbenchNeed。 */
export interface OverviewIncomingEntry {
  readonly key: string;
  readonly projectId: string;
  readonly itemId: string;
  readonly title: string;
  readonly source: string;
  readonly sender: string | null;
  readonly summary: string | null;
  readonly direction: 'incoming' | 'outgoing';
  readonly receivedAt: number;
  readonly unread: boolean;
  readonly handled: boolean;
}

/** 应用层向总览提供的来件读取状态与操作回调。 */
export interface OverviewIncomingFeed {
  readonly available: boolean;
  readonly items: readonly OverviewIncomingEntry[];
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly failed: boolean;
  readonly hasMore: boolean;
  readonly loadMore: () => void;
  readonly retry: () => void;
  readonly openSettings?: (projectId: string | null) => void;
}

export interface OverviewNativeNeedRowItem {
  readonly source: 'need';
  readonly key: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly group: typeof NEED_TYPES[number];
  readonly groupLabel: string;
  readonly needItem: OverviewNeedItem;
}

export interface OverviewIncomingRowItem {
  readonly source: 'incoming';
  readonly key: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly itemId: string;
  readonly title: string;
  readonly group: 'incoming';
  readonly groupLabel: string;
  readonly supplement: string | null;
  readonly receivedAt: number;
  readonly unread: boolean;
  readonly handled: boolean;
  readonly outgoing: boolean;
  readonly entry: OverviewIncomingEntry;
}

export type OverviewQueueItem = OverviewNativeNeedRowItem | OverviewIncomingRowItem;

export interface OverviewNeedGroup {
  readonly key: string;
  readonly title: string | null;
  readonly items: readonly OverviewNeedItem[];
}

export interface OverviewQueueGroup {
  readonly key: string;
  readonly title: string | null;
  readonly items: readonly OverviewQueueItem[];
  /** 仅当组内来件分页尚未读完时为 true，用于在组尾渲染「再看本组」。 */
  readonly hasMoreInGroup: boolean;
}

export type OverviewProjectProgress =
  | {
    readonly state: 'ready';
    readonly done: number;
    readonly total: number;
    readonly ratio: number;
    readonly overdueCount: number;
    readonly dueSoonCount: number;
  }
  | { readonly state: 'unavailable' };

export interface OverviewProjectItem {
  readonly project: WorkbenchProject;
  readonly health: WorkbenchProjectHealth | null;
  readonly staleStatusDays: number | null;
  readonly progress: OverviewProjectProgress | null;
  readonly runningTitle: string | null;
}
