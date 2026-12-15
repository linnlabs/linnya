import { describeClaim } from '../tasks/holder';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecord, SemanticRecordChange } from '@plugin/backend/semanticRecords';
import {
  agentLockedColumns,
  type BaseAgentLockReason,
} from '../../../shared/features/agentAccess/columnAccess';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import type { TaskBindings } from '../tasks/functions/resolveTaskBindings';
import { guardAgentWrite, providedCell } from '../tasks/functions/taskRules';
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
  context: { db: PluginSqliteDatabasePort; projectId: string }
): SemanticRecordChange {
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
    ? guardAgentWrite(change, bindings, current, conversationId, (row, owner) =>
        describeClaim(context.db, context.projectId, row, owner)
      )
    : change;
}
