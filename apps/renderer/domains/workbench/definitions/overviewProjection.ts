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

export const NEED_TYPES = ['blocking', 'decision', 'handoff', 'review'] as const;

export interface OverviewNeedGroup {
  readonly key: string;
  readonly title: string | null;
  readonly items: readonly OverviewNeedItem[];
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
