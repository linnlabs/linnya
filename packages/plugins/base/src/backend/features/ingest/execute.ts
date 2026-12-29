import { createHash } from 'node:crypto';
import type { ConversationExternalSender, JsonValue } from '@app/schemas';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type {
  BaseIngestBatchProvenance,
  BaseIngestBatchReceipt,
  BaseIngestCommitResult,
  BaseIngestPreviewResult,
} from '../../../shared/definitions/ingest';
import { ingestPayloadSchema } from '../../../shared/features/ingest/messages';
import { requireBaseProject } from '../baseDocument/content';
import type { BaseLayout } from '../baseDocument/layout';
import { commitMatchedRows, MatchFailure } from '../recordWrites/matchRows';
import {
  issueSummary,
  preflightRows,
  sampleLimit,
  type SyncInput,
} from '../recordWrites/preflightRows';
import { createCellPreparation, InputFailure, resolveColumn } from '../recordWrites/prepareChange';
import type { BaseRowsFor } from '../rowWindow/runtime';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';
import { publishIngestChanged } from './events';
import {
  insertIngestBatch,
  listIngestBatches,
  readIngestBatch,
  type StoredIngestRule,
} from './repository';
import { resolveRuleForTable, validateRuleColumns } from './rules';

type Runtime = ReturnType<BaseRowsFor>;

/** 绑定接收规则本身，改名或同名重建不能将授权转交给另一条规则。 */
function ruleBinding(rule: StoredIngestRule): string {
  return JSON.stringify([rule.ruleId, rule.revision]);
}

export interface IngestCallerContext {
  readonly expectedBinding?: string;
  readonly scheduled?: BaseIngestBatchProvenance['scheduled'];
  readonly conversationId?: string;
  readonly agentRunId?: string;
  readonly externalSender?: ConversationExternalSender;
}

/** 确定性序列化输入载荷，完整区分省略、null、0、false 与空数组，避免对象键序抖动影响重放去重。 */
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function batchDigest(rows: readonly Readonly<Record<string, JsonValue>>[]): string {
  return createHash('sha256')
    .update(canonicalJson([...rows]))
    .digest('hex');
}

function prepareIngestInputs(
  runtime: Runtime,
  layout: BaseLayout,
  rule: StoredIngestRule,
  rows: readonly Readonly<Record<string, JsonValue>>[],
  batchId?: string
): SyncInput[] {
  const source = batchId
    ? {
        kind: 'automation' as const,
        sourceId: rule.sourceId,
        ...(rule.sourceLabel && { sourceLabel: rule.sourceLabel }),
        ruleId: rule.ruleId,
        batchId,
      }
    : undefined;
  const parse = createCellPreparation(runtime, layout);
  const writableSet = new Set(rule.writableFieldIds);
  const matchFieldId = rule.matchFieldId;
  return rows.map((row, index) => {
    const item: SyncInput = { row: index + 1, cells: {}, errors: [] };
    const seenKeys = new Set<string>();
    for (const [name, raw] of Object.entries(row)) {
      try {
        const column = resolveColumn(layout, name);
        const id = column.columnId;
        const isWritable = writableSet.has(id);
        const isMatch = id === matchFieldId;
        if (!isWritable && !isMatch) {
          throw new InputFailure(
            'column_not_allowed',
            `列「${column.label ?? column.columnId}」不在录入规则「${rule.name}」的可写列范围内。`,
            id
          );
        }
        if (seenKeys.has(id)) {
          throw new InputFailure('invalid_cell', '不可同时使用列名和字段 ID 填写同一列。', id);
        }
        seenKeys.add(id);
        const [, cell] = parse(id, raw);
        if (isMatch) {
          item.matchKey = cell.value;
          if (typeof raw === 'string' || typeof raw === 'number') item.matchValue = raw;
        }
        if (isWritable) {
          // 预检随后会剔除未改变的值，未改动的格子保留原作者与原批次。
          item.cells[id] = source ? { ...cell, source } : cell;
        }
      } catch (error) {
        if (!(error instanceof InputFailure)) throw error;
        item.errors.push(error);
      }
    }
    return item;
  });
}

function buildProvenance(
  runtime: Runtime,
  rule: StoredIngestRule,
  callerContext: IngestCallerContext
): BaseIngestBatchProvenance {
  const caller = runtime.access.records.readCaller();
  return {
    sourceId: rule.sourceId,
    ...(rule.sourceLabel ? { sourceLabel: rule.sourceLabel } : {}),
    ruleId: rule.ruleId,
    ruleName: rule.name,
    ruleRevision: rule.revision,
    callerKind: caller.kind,
    ...(callerContext.scheduled && { scheduled: callerContext.scheduled }),
    conversationId: callerContext.conversationId ?? caller.conversationId ?? null,
    agentRunId: callerContext.agentRunId ?? caller.runId ?? null,
    agentId: caller.agentId ?? null,
    ...(callerContext.externalSender
      ? {
          externalSender: {
            entry: callerContext.externalSender.entry,
            ...(callerContext.externalSender.name
              ? { name: callerContext.externalSender.name }
              : {}),
          },
        }
      : {}),
  };
}

function blockedReasonForStatus(rule: StoredIngestRule): string | undefined {
  if (rule.status === 'draft') return `规则「${rule.name}」当前为草稿状态，请先启用后再提交。`;
  if (rule.status === 'paused') return `规则「${rule.name}」当前已暂停，请先恢复启用后再提交。`;
  return undefined;
}

export function previewIngestBatch(
  runtime: Runtime,
  tableId: string,
  ruleKey: string,
  rawPayload: unknown,
  callerContext: IngestCallerContext
): BaseIngestPreviewResult {
  const { rows } = ingestPayloadSchema.parse(rawPayload);
  return runtime.db
    .transaction((): BaseIngestPreviewResult => {
      requireBaseProject(runtime.db, tableId, runtime.projectId);
      const rule = resolveRuleForTable(runtime.db, tableId, ruleKey);
      if (rule.status === 'unbound')
        throw new InputFailure('rule_unbound', `录入规则「${rule.name}」已解绑，不可预览。`);
      const layout = runtime.layoutFor(tableId);
      validateRuleColumns(layout, rule.mode, rule.matchFieldId, rule.writableFieldIds);
      const blockedReason = blockedReasonForStatus(rule);
      const base = {
        tableId,
        ruleId: rule.ruleId,
        ruleName: rule.name,
        ruleStatus: rule.status,
        binding: ruleBinding(rule),
        sourceId: rule.sourceId,
        ...(rule.sourceLabel ? { sourceLabel: rule.sourceLabel } : {}),
        mode: rule.mode,
        matchFieldId: rule.matchFieldId,
        writableFieldIds: [...rule.writableFieldIds],
        ...(blockedReason ? { blockedReason } : {}),
      };
      if (!rows.length) {
        return {
          ...base,
          canCommit: rule.status === 'enabled',
          noData: true,
          totalRows: 0,
          createdCount: 0,
          updatedCount: 0,
          ...(rule.matchFieldId ? { matchedCount: 0 } : {}),
          changedCount: 0,
          unchangedCount: 0,
          conflictCount: 0,
          approvalRequiredCount: 0,
          issues: [],
          issuesTotal: 0,
          issuesTruncated: false,
        };
      }
      const writableSet = new Set(rule.writableFieldIds);
      const inputs = prepareIngestInputs(runtime, layout, rule, rows);
      const check = preflightRows(runtime, tableId, layout, inputs, {
        field: rule.matchFieldId ?? undefined,
        mode: rule.mode,
        readOnlyMatchField: rule.matchFieldId !== null && !writableSet.has(rule.matchFieldId),
        exemptSourceLock: { sourceId: rule.sourceId, writableFieldIds: writableSet },
        agent: { conversationId: callerContext.conversationId },
        columnNames: new Map(layout.columns.map(col => [col.columnId, col.label ?? col.columnId])),
      });
      const changedCount = check.counts.changedCount ?? 0;
      const unchangedCount = Math.max(0, check.counts.updatedCount - changedCount);
      return {
        ...base,
        ...check.notices,
        ...check.counts,
        ...issueSummary(check.issues),
        canCommit: rule.status === 'enabled' && check.issues.length === 0,
        noData: false,
        totalRows: rows.length,
        changedCount,
        unchangedCount,
      };
    })
    .deferred();
}

export function commitIngestBatch(
  runtime: Runtime,
  tableId: string,
  ruleKey: string,
  batchId: string,
  rawPayload: unknown,
  callerContext: IngestCallerContext,
  signal?: AbortSignal
) {
  const normalizedBatchId = batchId.trim();
  if (!normalizedBatchId || normalizedBatchId.length > 180)
    throw new InputFailure('invalid_input', '批次号不能为空且长度不能超过 180 个字符。');
  const { rows } = ingestPayloadSchema.parse(rawPayload);
  const digest = batchDigest(rows);
  try {
    const outcome = createWorkspaceWriteTransaction(runtime.db, () => {
      requireBaseProject(runtime.db, tableId, runtime.projectId);
      const rule = resolveRuleForTable(runtime.db, tableId, ruleKey);
      // 已提交的重发只读旧回执，不产生写入；暂停只能阻止新批次。
      const prior = readIngestBatch(
        runtime.db,
        tableId,
        rule.sourceId,
        rule.ruleId,
        normalizedBatchId
      );
      if (prior) {
        if (prior.digest !== digest)
          throw new InputFailure(
            'idempotency_conflict',
            '此批次号已用于不同数据内容，请核对后更换新批次号。'
          );
        const replayed: BaseIngestCommitResult = { ...prior.receipt, replayed: true };
        return { ok: true as const, result: replayed };
      }

      // 允许查询已成功的旧批次。新写入必须在同一事务中核对授权时的版本。
      if (callerContext.expectedBinding && callerContext.expectedBinding !== ruleBinding(rule))
        throw new InputFailure('rule_changed', '接收规则已变更，请重新预览授权。');
      if (rule.status === 'draft')
        throw new InputFailure(
          'rule_not_enabled',
          `录入规则「${rule.name}」仍为草稿，请先启用后再提交。`
        );
      if (rule.status === 'paused')
        throw new InputFailure(
          'rule_paused',
          `录入规则「${rule.name}」已暂停，恢复启用后才可提交。`
        );
      if (rule.status === 'unbound')
        throw new InputFailure('rule_unbound', `录入规则「${rule.name}」已解绑，不可提交。`);

      const layout = runtime.layoutFor(tableId);
      validateRuleColumns(layout, rule.mode, rule.matchFieldId, rule.writableFieldIds);
      const provenance = buildProvenance(runtime, rule, callerContext);
      const committedAt = Date.now();

      if (!rows.length) {
        const emptyReceipt: BaseIngestBatchReceipt = {
          tableId,
          batchId: normalizedBatchId,
          mode: rule.mode,
          status: 'committed',
          noData: true,
          committedAt,
          provenance,
          totalRows: 0,
          committed: 0,
          createdCount: 0,
          updatedCount: 0,
          ...(rule.matchFieldId ? { matchedCount: 0 } : {}),
          changedCount: 0,
          unchangedCount: 0,
          receipts: [],
        };
        insertIngestBatch(runtime.db, {
          tableId,
          sourceId: rule.sourceId,
          ruleId: rule.ruleId,
          batchId: normalizedBatchId,
          digest,
          receipt: emptyReceipt,
          committedAt,
        });
        const result: BaseIngestCommitResult = { ...emptyReceipt, replayed: false };
        return { ok: true as const, result };
      }

      const writableSet = new Set(rule.writableFieldIds);
      const inputs = prepareIngestInputs(runtime, layout, rule, rows, normalizedBatchId);
      const check = preflightRows(runtime, tableId, layout, inputs, {
        field: rule.matchFieldId ?? undefined,
        mode: rule.mode,
        readOnlyMatchField: rule.matchFieldId !== null && !writableSet.has(rule.matchFieldId),
        exemptSourceLock: { sourceId: rule.sourceId, writableFieldIds: writableSet },
        agent: { conversationId: callerContext.conversationId },
        columnNames: new Map(layout.columns.map(col => [col.columnId, col.label ?? col.columnId])),
      });
      if (check.first) {
        const { index, error } = check.first;
        return {
          ok: false as const,
          code: error.code,
          committed: 0,
          failedIndex: index,
          fieldId: error.fieldId,
          message: `第 ${index + 1} 项：${error.message}`,
          ...issueSummary(check.issues),
          conflictCount: check.counts.conflictCount,
          approvalRequiredCount: check.counts.approvalRequiredCount,
          ...(error instanceof MatchFailure &&
            error.inputIndices && { inputIndices: error.inputIndices }),
          ...(error instanceof MatchFailure && error.rowIds && { rowIds: error.rowIds }),
          ...(check.conflicts.length && { conflicts: check.conflicts.slice(0, sampleLimit) }),
        };
      }

      const { receipts, changedCount } = commitMatchedRows(
        runtime,
        tableId,
        check.valid.map(item => item.plan),
        signal
      );
      const batchReceipt: BaseIngestBatchReceipt = {
        ...check.notices,
        ...check.counts,
        tableId,
        batchId: normalizedBatchId,
        mode: rule.mode,
        status: 'committed',
        noData: false,
        committedAt,
        provenance,
        totalRows: rows.length,
        committed: receipts.length,
        changedCount,
        unchangedCount: Math.max(0, check.counts.updatedCount - changedCount),
        receipts,
      };
      insertIngestBatch(runtime.db, {
        tableId,
        sourceId: rule.sourceId,
        ruleId: rule.ruleId,
        batchId: normalizedBatchId,
        digest,
        receipt: batchReceipt,
        committedAt,
      });
      const result: BaseIngestCommitResult = { ...batchReceipt, replayed: false };
      return { ok: true as const, result };
    })();
    // 改动了记录的批次，已打开的表格会收到记录变更通知。内容都没变时只多了一份回执，要单独通知。
    if (
      outcome.ok &&
      !outcome.result.replayed &&
      outcome.result.createdCount === 0 &&
      outcome.result.changedCount === 0
    )
      publishIngestChanged(runtime.projectId, tableId);
    return outcome;
  } catch (error) {
    if (!(error instanceof InputFailure || error instanceof TaskFailure)) throw error;
    return {
      ok: false as const,
      code: error.code,
      committed: 0,
      fieldId: error.fieldId,
      message: error.message,
    };
  }
}

export function getIngestBatchReceipt(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  ruleKey: string,
  batchId: string
): BaseIngestBatchReceipt {
  return db
    .transaction(() => {
      requireBaseProject(db, tableId, projectId);
      const rule = resolveRuleForTable(db, tableId, ruleKey, { allowUnbound: true });
      const batch = readIngestBatch(db, tableId, rule.sourceId, rule.ruleId, batchId);
      if (!batch)
        throw new InputFailure(
          'batch_not_found',
          `未找到规则「${rule.name}」的批次「${batchId}」回执。`
        );
      return batch.receipt;
    })
    .deferred();
}

export function listIngestBatchReceipts(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  options?: { ruleKey?: string; sourceId?: string; limit?: number }
) {
  return db
    .transaction(() => {
      requireBaseProject(db, tableId, projectId);
      let ruleId: string | undefined;
      let sourceId = options?.sourceId;
      if (options?.ruleKey) {
        const rule = resolveRuleForTable(db, tableId, options.ruleKey, { allowUnbound: true });
        ruleId = rule.ruleId;
        if (sourceId && sourceId !== rule.sourceId) {
          return { tableId, batches: [] as BaseIngestBatchReceipt[] };
        }
        sourceId = rule.sourceId;
      }
      const batches = listIngestBatches(db, tableId, {
        sourceId,
        ruleId,
        limit: options?.limit,
      }).map(item => item.receipt);
      return { tableId, batches };
    })
    .deferred();
}
