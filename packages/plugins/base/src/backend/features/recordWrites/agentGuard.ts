import { describeClaim } from '../tasks/holder';
import { createHolderReader, saveHandoff } from '../tasks/handoffs';
import type { BaseRowsFor } from '../rowWindow/runtime';
import type { SemanticRecord, SemanticRecordChange } from '@plugin/backend/semanticRecords';
import {
  agentLockedColumns,
  type BaseAgentLockReason,
} from '../../../shared/features/agentAccess/columnAccess';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import type { TaskBindings, TaskFailure } from '../tasks/functions/resolveTaskBindings';
import {
  guardAgentWrite,
  providedCell,
  mainLine,
  executionLine,
  type AgentWritePlan,
} from '../tasks/functions/taskRules';
import { InputFailure } from './prepareChange';

/** 列权限挡下 Agent 时的统一失败：写明列名和原因，并带 fieldId 供成批写入和 CSV 预检指出是哪一列。 */
export function agentLockFailure(column: BaseColumn, reason: BaseAgentLockReason) {
  const label = column.label ?? column.columnId;
  return new InputFailure(
    'agent_edit_disabled',
    reason === 'acceptance'
      ? `列「${label}」为验收列，验收结果仅可由用户填写。`
      : `列“${label}”不允许 Agent 编辑，请由用户在界面中修改。`,
    column.columnId
  );
}

/**
 * Agent 写格子的唯一入口检查（内置对话和外部命令行都走这里）：单格、批量、整列设值、CSV 导入、
 * 关联新建都在写锁内调用它。先看列权限，所有表都生效；再看任务表的流程规则。
 * 新建时不允许编辑的列留空即可，状态列留空时由任务规则落到默认选项，不算 Agent 写了它。
 */
export function guardAgentChange(
  change: SemanticRecordChange,
  layout: BaseLayout,
  bindings: TaskBindings | null,
  current: SemanticRecord | null,
  conversationId: string | undefined,
  context: ReturnType<BaseRowsFor>,
  preflight?: {
    onColumnIssue(issue: InputFailure): void;
    onProtectedCell(issue: TaskFailure): void;
  }
): AgentWritePlan {
  // 同步预检要把同一行的所有列权限问题一起交给调用方。普通写入仍在首个错误处拒绝。
  function rejectColumn(issue: InputFailure) {
    if (!preflight) throw issue;
    preflight.onColumnIssue(issue);
  }
  if ('cells' in change)
    for (const column of layout.columns)
      if (column.generation && Object.prototype.hasOwnProperty.call(change.cells, column.columnId))
        rejectColumn(
          new InputFailure('generated_column_readonly', '此操作不支持修改生成列。', column.columnId)
        );
  for (const { column, reason } of agentLockedColumns(layout))
    if (providedCell(change, column.columnId)) rejectColumn(agentLockFailure(column, reason));
  return bindings
    ? guardAgentWrite(
        change,
        bindings,
        current,
        conversationId,
        (row, owner) => describeClaim(context.db, context.projectId, row, owner),
        {
          gated: !!bindings.roles.acceptance,
          onProtectedCell: preflight?.onProtectedCell,
          lines: (row, owner) => ({
            holder:
              createHolderReader(context.db, row.containerId)(row.id, owner)?.line ?? mainLine,
            caller: executionLine(context.access.records.readCaller()),
          }),
        }
      )
    : { change };
}

/** 调用方持有写事务。先写整批格子，再结束本人领取，回执必须给出释放后的最终版本。 */
export function writeAgentPlans(
  runtime: ReturnType<BaseRowsFor>,
  plans: readonly AgentWritePlan[]
) {
  const { records } = runtime.access;
  const result = records.writeBatch(plans.map(plan => plan.change));
  if (result.kind === 'rejected') return result;
  const receipts = result.receipts.map((written, i) => {
    const { release, change } = plans[i];
    if (!release) return written;
    const ended = records.write({
      kind: 'release',
      id: written.id,
      expectedRevision: written.revision,
    });
    if (ended.kind !== 'written')
      throw new InputFailure(ended.kind, '未能结束领取，状态变更已撤回。');
    // 登记主动释放，否则再次 release 会误报“被人收回”。空说明不会出现在审核意见中。
    const action = 'release' as const;
    const rowId = written.id;
    saveHandoff(
      runtime.db,
      release.table,
      release.conversation,
      { action, rowId, revision: change.expectedRevision, key: crypto.randomUUID(), note: '' },
      {
        action,
        rowId,
        line: release.line,
        version: ended.receipt.revision,
        note: '',
        inputs: [],
        outputs: [],
        returnNote: null,
      }
    );
    return ended.receipt;
  });
  return { kind: 'written' as const, receipts };
}
