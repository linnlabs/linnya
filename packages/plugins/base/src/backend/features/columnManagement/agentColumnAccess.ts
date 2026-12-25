import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { agentLockReason } from '../../../shared/features/agentAccess/columnAccess';
import { documentLayout } from '../../../shared/features/baseDocument/layout';
import type { ColumnMessage } from '../../../shared/features/columnManagement/messages';
import { readLayout, readStoredContent } from '../baseDocument/content';
import type { BaseColumn } from '../baseDocument/layout';
import { findSourceLockedColumns, sourceColumnLockFailure } from '../ingest/locks';
import { agentLockFailure } from '../recordWrites/agentGuard';
import { readColumnChange } from './changeHistory';

/** 改名、格式、显示方式和新增选项不动已有值，自动录入锁定的列仍可以改。 */
function rewritesValues(
  request: Extract<ColumnMessage, { op: 'columnChange' }>['request'],
  column: BaseColumn
) {
  if (request.kind === 'options') {
    const kept = new Set(request.options.map(option => option.id));
    return !!column.options?.some(option => !kept.has(option.id));
  }
  return request.kind === 'remove' || request.kind === 'confirm' || request.kind === 'undo';
}

/**
 * Agent 改列结构前的检查。不允许 Agent 编辑的列，它也不能改名、改类型、改选项、改格式、
 * 改显示方式、删除，或撤回这一列上的更改，否则等于绕过列权限（例如删掉再建一列同名的）。
 * 自动录入锁定的列同理，会清空或改写已有值的更改都由用户解锁后再做。
 * 列权限只给界面上的人改，否则 Agent 能自己给自己放权。复制列、建新列不受限。
 */
export function agentColumnChangeProblem(
  db: PluginSqliteDatabasePort,
  message: ColumnMessage
): { code: string; message: string; fieldId?: string } | null {
  if (message.op !== 'columnChange') return null;
  const request = message.request;
  if (request.kind === 'agentAccess')
    return {
      code: 'user_interface_required',
      message: '仅用户可在界面中设置 Agent 编辑权限。',
    };
  if (request.kind === 'ingestLock')
    return {
      code: 'user_interface_required',
      message: '仅用户可在界面中修改自动录入列锁定设置。',
    };
  if (request.kind === 'create' || request.kind === 'duplicate') return null;
  const table = request.containerId;
  const history = request.kind === 'undo' ? readColumnChange(db, table, request.changeId) : undefined;
  const columnId = request.kind === 'undo' ? history?.field_id : request.columnId;
  if (history?.task_change?.before.taskRole === 'acceptance')
    return { code: 'agent_edit_disabled', fieldId: columnId, message: '仅用户可恢复验收列。' };
  const active = readLayout(db, table);
  const column = active.columns.find(c => c.columnId === columnId);
  if (column) {
    const reason = agentLockReason(column);
    if (reason) return failure(agentLockFailure(column, reason));
    const lock = rewritesValues(request, column) && findSourceLockedColumns(db, table).get(column.columnId);
    return lock ? failure(sourceColumnLockFailure(column, lock)) : null;
  }
  // 已删的列不在活动布局里；撤回删除时看存储布局里这一列原来的设置。
  const stored = documentLayout(readStoredContent(db, table)).columns.find(c => c.columnId === columnId);
  return stored?.agentEditable === false ? failure(agentLockFailure(stored, 'setting')) : null;
}
function failure(error: ReturnType<typeof agentLockFailure>) {
  return { code: error.code, message: error.message, ...(error.fieldId ? { fieldId: error.fieldId } : {}) };
}
