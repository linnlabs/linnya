import { describeClaim } from '../tasks/holder';
import { createHolderReader, submissionNotes, saveHandoff } from '../tasks/handoffs';
import type { BaseRowsFor } from '../rowWindow/runtime';
import type { SemanticRecord, SemanticRecordChange } from '@plugin/backend/semanticRecords';
import {
  agentLockedColumns,
  type BaseAgentLockReason,
} from '../../../shared/features/agentAccess/columnAccess';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import type { TaskBindings } from '../tasks/functions/resolveTaskBindings';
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
    reason === 'approvalGate'
      ? `列「${label}」是“通过”的验收门，只在人点通过时写入，不允许 Agent 编辑。`
      : `列「${label}」设为不允许 Agent 编辑，由人在界面里改。`,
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
  context: ReturnType<BaseRowsFor>
): AgentWritePlan {
  const generated = layout.columns.find(
    column =>
      column.generation &&
      'cells' in change &&
      Object.prototype.hasOwnProperty.call(change.cells, column.columnId)
  );
  if (generated)
    throw new InputFailure(
      'generated_column_readonly',
      '生成列不能通过此写入入口修改。',
      generated.columnId
    );
  for (const { column, reason } of agentLockedColumns(layout))
    if (providedCell(change, column.columnId)) throw agentLockFailure(column, reason);
  return bindings
    ? guardAgentWrite(
        change,
        bindings,
        current,
        conversationId,
        (row, owner) => describeClaim(context.db, context.projectId, row, owner),
        {
          gated: !!layout.approvalGate,
          lines: (row, owner) => ({
            holder:
              createHolderReader(context.db, row.containerId)(row.id, owner)?.line ?? mainLine,
            caller: executionLine(context.access.records.readCaller()),
          }),
          delivered: row => submissionNotes(context.db, row.containerId, [row.id]).has(row.id),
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
