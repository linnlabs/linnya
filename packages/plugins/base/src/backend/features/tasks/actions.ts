import type { BaseRecordAccess } from '../../adapters/baseHost';
import { replayHandoff, saveHandoff } from './handoffs';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { requireBaseProject } from '../baseDocument/content';
import { isHumanAction, transition, type TaskCaller } from './functions/taskRules';
import { TaskFailure } from './functions/resolveTaskBindings';
import { taskScope } from './query';
import { priorReview, latestPageReviews, saveReview } from './reviews';
export interface TaskAction {
  action: 'claim' | 'release' | 'submit' | 'approve' | 'return' | 'reclaim';
  rowId: string;
  revision: number;
  key: string;
  note: string;
}
export function actOnTask(
  db: PluginSqliteDatabasePort,
  project: string,
  access: BaseRecordAccess,
  table: string,
  caller: TaskCaller,
  request: TaskAction,
  event?: unknown
) {
  return createWorkspaceWriteTransaction(db, () => {
    requireBaseProject(db, table, project);
    const { records } = access;
    const { action, rowId, revision, key, note } = request;
    if (isHumanAction(action)) {
      if (caller.kind !== 'user')
        throw new TaskFailure('user_interface_required', '请在界面上收回或审核任务。');
      if (action === 'return' && !note.trim())
        throw new TaskFailure('note_required', '请填写退回意见。');
      const previous = priorReview(db, table, key);
      if (previous) {
        if (
          previous.rowId !== rowId ||
          previous.action !== action ||
          previous.note !== note ||
          previous.version !== revision + 1
        )
          throw new TaskFailure('idempotency_conflict', '该幂等键已经用于另一项审核。');
        return { rowId, version: previous.version, action, note };
      }
    }
    const handoff = action === 'claim' || action === 'submit' || action === 'release';
    if (handoff) {
      if (caller.kind === 'user')
        throw new TaskFailure('conversation_required', '领取和交付需要可信对话。');
      const previous = replayHandoff(db, table, caller.conversationId, request);
      if (previous) return previous;
    }
    const scope = taskScope(db, project, records),
      fields = scope.requireBindings(table);
    const row = records.read(rowId);
    if (!row || row.containerId !== table || row.inTrash)
      throw new TaskFailure('record_unavailable', '当前表中没有这条活动任务。');
    if (action === 'claim') {
      const problem = scope.claimProblem(row, fields, caller);
      if (problem) throw problem;
    }
    const status = transition(action, fields, row, caller);
    if (row.revision !== revision)
      throw new TaskFailure('revision_conflict', `任务已变更，当前版本 ${row.revision}。`);
    // 状态与系统领取者必须在同一笔写入中一起改变。只提交普通格子会留下无人拥有的进行中任务。
    const cells = { [fields.status.columnId]: { value: status } };
    const result =
      action === 'reclaim' && row.claimedByConversationId
        ? records.revokeClaim(event, { id: rowId, expectedRevision: revision, cells })
        : records.write(
            {
              kind: 'set',
              id: rowId,
              expectedRevision: revision,
              cells,
            },
            {
              assertions: [
                {
                  kind: 'object_revision',
                  object: { kind: 'record', id: rowId },
                  expectedRevision: revision,
                },
              ],
              idempotencyKey:
                caller.kind === 'user'
                  ? `base:review:${table}:${key}`
                  : JSON.stringify(['base:handoff', table, caller.conversationId, key]),
            }
          );
    if (result.kind !== 'written')
      throw new TaskFailure(result.kind, `任务操作未提交：${result.kind}`);
    if (handoff && caller.kind !== 'user') {
      const ownership = records.write({
        kind: action === 'claim' ? 'claim' : 'release',
        id: rowId,
        expectedRevision: result.receipt.revision,
      });
      if (ownership.kind !== 'written')
        throw new TaskFailure(
          ownership.kind === 'claimed_by_other' ? 'already_claimed' : ownership.kind,
          `宿主未能登记对话领取者：${ownership.kind}`
        );
      const version = ownership.receipt.revision;
      const review = latestPageReviews(db, table, [rowId]).get(rowId);
      const edges = (col?: { columnId: string }) =>
        col ? [...records.readTargets(rowId, col.columnId)] : [];
      const saved = {
        ...(action === 'claim' && caller.agentId ? { agentId: caller.agentId } : {}),
        rowId,
        version,
        action,
        note,
        inputs: edges(fields.roles.inputs),
        outputs: edges(fields.roles.outputs),
        returnNote: review?.action === 'return' ? review.note : null,
      };
      saveHandoff(db, table, caller.conversationId, request, saved);
      return saved;
    }
    const version = result.receipt.revision;
    saveReview(db, table, rowId, version, action, note, key);
    return { rowId, version, action, note };
  })();
}
