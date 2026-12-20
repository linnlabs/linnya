import type { OverviewNeedItem } from './overviewProjection';

/** `stale`：有上一次的结果，但最近一次重读失败了。 */
export type WorkbenchLoadState = 'idle' | 'loading' | 'ready' | 'stale' | 'error';

export interface ActivityPosition {
  readonly day: number;
  readonly days: number;
  readonly scrollTop: number;
}

export interface OverviewScroll {
  readonly list: number;
  readonly panel: number;
  readonly beforeOpen: number;
}

export type WorkbenchActivePanel =
  | { readonly kind: 'need'; readonly key: string; readonly snapshot: OverviewNeedItem }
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
