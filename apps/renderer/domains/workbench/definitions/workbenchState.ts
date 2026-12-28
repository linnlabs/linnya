import type { OverviewIncomingEntry, OverviewNeedItem } from './overviewProjection';

/** `stale`：有上一次的结果，但最近一次重读失败了。 */
export type WorkbenchLoadState = 'idle' | 'loading' | 'ready' | 'stale' | 'error';

/** 展开的项目先列工作最多的几段对话，再点才全部列出。 */
export type ActivityExpansion = 'first' | 'all';

/** 离开总览时的位置。`day` 为空表示一直看到今天，隔夜回来自动换成新的一天。 */
export interface ActivityPosition {
  readonly day: number | null;
  /** 长范围里展开了对话的项目。 */
  readonly expanded: Readonly<Record<string, ActivityExpansion>>;
  readonly scrollTop: number;
}

export interface OverviewScroll {
  readonly list: number;
  readonly panel: number;
  readonly beforeOpen: number;
}

/** 从侧栏项目快捷方式、系统通知或“返回总览”进入总览时携带的一次性目标参数。 */
export interface WorkbenchEntryRequest {
  readonly returning: boolean;
  readonly projectId?: string | null;
  readonly needKind?: 'incoming' | null;
  readonly inboxItemId?: string | null;
  readonly visit?: number;
}

export type WorkbenchActivePanel =
  | { readonly kind: 'need'; readonly key: string; readonly snapshot: OverviewNeedItem }
  | {
      readonly kind: 'incoming';
      readonly key: string;
      readonly projectId: string;
      readonly itemId: string;
      readonly snapshot: OverviewIncomingEntry | null;
      /** 从通知直达具体来件时为 true，面板顶部临时显示来源并返回原筛选。 */
      readonly temporaryJump: boolean;
    }
  | { readonly kind: 'project'; readonly projectId: string };

export interface TaskReturnDraft {
  readonly open: boolean;
  readonly note: string;
  readonly pendingRequest: {
    readonly revision: number;
    readonly note: string;
    readonly requestId: string;
  } | null;
}

export interface TaskApproveRequest {
  readonly revision: number;
  readonly requestId: string;
}
