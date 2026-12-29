import type { BaseStrandedTasks } from './columnOperations';
import type { BaseCsvIssue } from './csv';

export const BASE_INGEST_MODES = ['insert_only', 'update_only', 'upsert'] as const;
export type BaseIngestMode = (typeof BASE_INGEST_MODES)[number];

export const BASE_INGEST_RULE_STATUSES = ['draft', 'enabled', 'paused', 'unbound'] as const;
export type BaseIngestRuleStatus = (typeof BASE_INGEST_RULE_STATUSES)[number];

/** 活动布局在绑定列上投影的只读来源锁定状态，实际规则保存在插件自有表中。 */
export interface BaseColumnIngestSource {
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly locked: boolean;
  /** 草稿不锁列，启用后的修改锁定在暂停接收时仍然有效。 */
  readonly active: boolean;
}

export interface BaseIngestColumnProjection {
  readonly fieldId: string;
  readonly label: string | null;
  readonly available: boolean;
  readonly locked: boolean;
  readonly lockActive: boolean;
}

export interface BaseIngestRuleSpec {
  readonly ruleId?: string;
  readonly name: string;
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly mode: BaseIngestMode;
  readonly matchField?: string | null;
  readonly writableFields: readonly string[];
  readonly columnLocks?: Readonly<Record<string, boolean>>;
}

export interface BaseIngestRuleView {
  readonly tableId: string;
  readonly ruleId: string;
  readonly name: string;
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly mode: BaseIngestMode;
  readonly status: BaseIngestRuleStatus;
  readonly revision: number;
  readonly matchFieldId: string | null;
  readonly matchFieldLabel: string | null;
  readonly matchReadOnly: boolean;
  readonly writableFieldIds: readonly string[];
  readonly columns: readonly BaseIngestColumnProjection[];
  readonly invalidFieldIds: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface BaseIngestBatchProvenance {
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly ruleId: string;
  readonly ruleName: string;
  readonly ruleRevision: number;
  readonly callerKind: 'user' | 'run' | 'subrun' | 'plugin' | 'external' | 'automation' | 'unknown';
  readonly scheduled?: { readonly taskId: string; readonly runId: string };
  readonly conversationId: string | null;
  readonly agentRunId: string | null;
  readonly agentId: string | null;
  readonly externalSender?: { readonly entry: string; readonly name?: string };
}

export interface BaseIngestRowReceipt {
  readonly id: string;
  readonly revision: number;
  readonly op: 'add' | 'set';
}

export interface BaseIngestUserOverwrite {
  readonly row: number;
  readonly matchValue: string | number;
  readonly column: string;
}

export interface BaseIngestBatchReceipt {
  readonly tableId: string;
  readonly batchId: string;
  readonly mode: BaseIngestMode;
  readonly status: 'committed';
  readonly noData: boolean;
  readonly committedAt: number;
  readonly provenance: BaseIngestBatchProvenance;
  readonly totalRows: number;
  readonly committed: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly matchedCount?: number;
  readonly changedCount: number;
  readonly unchangedCount: number;
  readonly userOverwritesTotal?: number;
  readonly userOverwritesTruncated?: boolean;
  readonly userOverwrites?: readonly BaseIngestUserOverwrite[];
  readonly strandedTasks?: BaseStrandedTasks;
  readonly receipts: readonly BaseIngestRowReceipt[];
}

export interface BaseIngestCommitResult extends BaseIngestBatchReceipt {
  readonly replayed: boolean;
}

export interface BaseIngestPreviewResult {
  readonly tableId: string;
  readonly ruleId: string;
  readonly ruleName: string;
  readonly binding: string;
  readonly ruleStatus: Exclude<BaseIngestRuleStatus, 'unbound'>;
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly mode: BaseIngestMode;
  readonly matchFieldId: string | null;
  readonly writableFieldIds: readonly string[];
  readonly canCommit: boolean;
  readonly blockedReason?: string;
  readonly noData: boolean;
  readonly totalRows: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly matchedCount?: number;
  readonly changedCount: number;
  readonly unchangedCount: number;
  readonly conflictCount: number;
  readonly approvalRequiredCount: number;
  readonly issues: readonly BaseCsvIssue[];
  readonly issuesTotal: number;
  readonly issuesTruncated: boolean;
  readonly userOverwritesTotal?: number;
  readonly userOverwritesTruncated?: boolean;
  readonly userOverwrites?: readonly BaseIngestUserOverwrite[];
  readonly strandedTasks?: BaseStrandedTasks;
}

export interface BaseIngestColumnLockView {
  readonly fieldId: string;
  readonly label: string | null;
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly locked: boolean;
  readonly active: boolean;
}

export interface BaseIngestRulesListResult {
  readonly tableId: string;
  readonly rules: readonly BaseIngestRuleView[];
  readonly columnLocks: readonly BaseIngestColumnLockView[];
}

export interface BaseIngestBatchesListResult {
  readonly tableId: string;
  readonly batches: readonly BaseIngestBatchReceipt[];
}

export interface BaseIngestSourcePauseResult {
  readonly tableId: string;
  readonly sourceId: string;
  readonly pausedRuleIds: readonly string[];
  readonly rules: readonly BaseIngestRuleView[];
}

export interface BaseIngestSourceUnbindResult {
  readonly tableId: string;
  readonly sourceId: string;
  readonly unboundRuleIds: readonly string[];
  readonly releasedFieldIds: readonly string[];
}

export type BaseIngestReply<T> =
  | { readonly ok: true; readonly result: T }
  | { readonly ok: false; readonly code: string; readonly message: string };

export interface BaseIngestOperations {
  listRules(request: {
    readonly containerId: string;
    readonly sourceId?: string;
    readonly includeUnbound?: boolean;
  }): Promise<BaseIngestReply<BaseIngestRulesListResult>>;
  listBatches(request: {
    readonly containerId: string;
    readonly sourceId?: string;
    readonly ruleKey?: string;
    readonly limit?: number;
  }): Promise<BaseIngestReply<BaseIngestBatchesListResult>>;
  enableRule(request: {
    readonly containerId: string;
    readonly ruleKey: string;
  }): Promise<BaseIngestReply<BaseIngestRuleView>>;
  pauseRule(request: {
    readonly containerId: string;
    readonly ruleKey: string;
  }): Promise<BaseIngestReply<BaseIngestRuleView>>;
  pauseSource(request: {
    readonly containerId: string;
    readonly sourceId: string;
  }): Promise<BaseIngestReply<BaseIngestSourcePauseResult>>;
  unbindSource(request: {
    readonly containerId: string;
    readonly sourceId: string;
  }): Promise<BaseIngestReply<BaseIngestSourceUnbindResult>>;
}
