import type {
  BaseIngestBatchReceipt,
  BaseIngestColumnLockView,
  BaseIngestRuleStatus,
  BaseIngestRuleView,
} from '@plugin/base/shared';

export type IngestSourceStatus = BaseIngestRuleStatus;

export interface IngestSourceGroup {
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly displayName: string;
  readonly status: IngestSourceStatus;
  readonly isBound: boolean;
  readonly enabledRuleCount: number;
  readonly rules: readonly BaseIngestRuleView[];
  readonly columnLocks: readonly BaseIngestColumnLockView[];
  readonly batches: readonly BaseIngestBatchReceipt[];
}
