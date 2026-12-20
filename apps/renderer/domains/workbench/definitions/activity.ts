import type { WorkbenchActivitySegment, WorkbenchActivityQuery } from '@app/schemas/workbench';
import type { OverviewNeedItem } from './overviewProjection';
import type { WorkbenchTarget } from './workbenchPresentation';

export type ActivityDocument = WorkbenchActivitySegment['outputs'][number];
export type ActivityStatus = WorkbenchActivitySegment['outcome'];

/** 图形与清单用日内区间；悬停保留原始起止，不能拿合并后的跨度当工时。 */
export interface ActivitySpan {
  readonly start: number;
  readonly end: number;
  readonly actualStart: number;
  readonly actualEnd: number | null;
  readonly work: number;
  readonly totalWork: number;
  readonly outputs: readonly ActivityDocument[];
  readonly status: ActivityStatus;
}

export interface ActivityRow extends ActivitySpan {
  readonly target: Extract<WorkbenchTarget, { kind: 'conversation' }>;
  readonly title: string;
  readonly project: string;
  readonly bars: readonly ActivitySpan[];
  readonly need: OverviewNeedItem | null;
  readonly step: string;
}

export interface ActivityDay extends WorkbenchActivityQuery {
  readonly today: boolean;
  readonly rows: readonly ActivityRow[];
}

export interface ActivityGroup {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly ActivityRow[];
}
