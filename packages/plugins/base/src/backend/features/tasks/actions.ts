import { readDocumentSourceKey } from '@plugin/backend/documentHistory';
import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import { approvalGateState } from '../../../shared/features/agentAccess/columnAccess';
import type { BaseLayout } from '../baseDocument/layout';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import {
  createHolderReader,
  lastHandoff,
  readClaimedFrom,
  replayHandoff,
  saveHandoff,
} from './handoffs';
import { claimEndSummary } from '../../../shared/features/tasks/claimEndNotice';
import { recordTitle } from '../rowWindow/relationTitles';
import { describeHandoffTargets } from './handoffTargets';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { readLayout, requireBaseProject } from '../baseDocument/content';
import {
  isHumanAction,
  mainLine,
  requireTakeover,
  transition,
  type TaskCaller,
} from './functions/taskRules';
import { TaskFailure, type TaskBindings } from './functions/resolveTaskBindings';
import { taskScope } from './query';
import type { BaseClaimEndOptions } from '../../../shared/definitions/tasks';
import { priorReview, latestPageReviews, saveReview } from './reviews';
export interface TaskAction {
  action: 'claim' | 'release' | 'submit' | 'takeover' | 'approve' | 'return' | 'reclaim' | 'cancel';
  rowId: string;
  revision: number;
  key: string;
  note: string;
  /** 放回待办、取消任务时 Renderer 授权用的结束选项，原样交给 Host。 */
  claimEnd?: BaseClaimEndOptions;
}
function changeOwnership(
  records: SemanticRecordPort,
  kind: 'claim' | 'release',
  id: string,
  expectedRevision: number
) {
  const result = records.write({ kind, id, expectedRevision });
  if (result.kind !== 'written')
    throw new TaskFailure(
      result.kind === 'claimed_by_other' ? 'already_claimed' : result.kind,
      `宿主未能登记对话领取者：${result.kind}`
    );
  return result.receipt.revision;
}
/**
 * 通过时把验收门记为通过，和状态在同一次写入里提交，来源跟着这次操作记为人；
 * 重新交付或退回时门若还是“通过”就清掉，免得门和审核状态各说各的。门失效时什么都不写。
 */
function approvalGateCells(
  layout: BaseLayout,
  fields: TaskBindings,
  row: SemanticRecord,
  action: TaskAction['action']
): Record<string, { value: SemanticRecordValue | null }> {
  const gate = approvalGateState(layout);
  if (gate?.kind !== 'active' || gate.column.columnId === fields.status.columnId) return {};
  const id = gate.column.columnId;
  if (action === 'approve') return { [id]: { value: gate.value } };
  if ((action === 'submit' || action === 'return') && row.values[id] === gate.value)
    return { [id]: { value: gate.value === true ? false : null } };
  return {};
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
        throw new TaskFailure('user_interface_required', '请在界面上改任务状态或审核任务。');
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
    const handoff =
      action === 'claim' || action === 'submit' || action === 'release' || action === 'takeover';
    if (handoff) {
      if (caller.kind === 'user')
        throw new TaskFailure('conversation_required', '领取和交付需要可信对话。');
      const previous = replayHandoff(db, table, caller.conversationId, caller.line, request);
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
    // 没有交接记录的领取（宿主直接建立的）按主 Agent 持有算。
    const owner = row.claimedByConversationId;
    const previous =
      !owner && (action === 'release' || action === 'claim') ? lastHandoff(db, table, rowId) : null;
    const holderLine = (owner && createHolderReader(db, table)(rowId, owner)?.line) || mainLine;
    const review = () => latestPageReviews(db, table, [rowId]).get(rowId);
    const edges = (col?: { columnId: string }) =>
      col ? describeHandoffTargets(db, access, records.readTargets(rowId, col.columnId)) : [];
    if (action === 'takeover') {
      const agent = requireTakeover(fields, row, caller, holderLine);
      if (row.revision !== revision)
        throw new TaskFailure('revision_conflict', `任务已变更，当前版本 ${row.revision}。`);
      // 宿主只认对话，接手不改宿主领取和行版本，只换交接记录里的执行线。回执与领取一样带齐依据和产出。
      const last = review();
      const saved = {
        ...(agent.agentId ? { agentId: agent.agentId } : {}),
        line: agent.line,
        rowId,
        version: row.revision,
        action,
        note,
        inputs: edges(fields.roles.inputs),
        outputs: edges(fields.roles.outputs),
        returnNote: last?.action === 'return' ? last.note : null,
      };
      saveHandoff(db, table, agent.conversationId, request, saved);
      return saved;
    }
    const status = transition(
      action,
      fields,
      row,
      caller,
      holderLine,
      readClaimedFrom(db, table, rowId),
      previous
    );
    // 领取前的待办选项（例如“可开工”），之后释放、放回待办或退回时回到它。
    const before = row.values[fields.status.columnId];
    const claimedFrom = action === 'claim' && typeof before === 'string' ? before : undefined;
    if (row.revision !== revision)
      throw new TaskFailure(
        'revision_conflict',
        action === 'submit'
          ? // 领着的行上别人仍能补任务说明；交付前要看到补的内容，所以按版本挡下，并说清下一步，免得原样重试。
            `有人补充了内容，先重读再交付：用 read row 读这一行（当前版本 ${row.revision}），看过任务说明和依据后带新版本交付。`
          : `任务已变更，当前版本 ${row.revision}。`
      );
    // 领取结束标记只能由当前版本的显式领取清除。先领取再写进行中，二者仍共用外层事务。
    const statusRevision =
      action === 'claim' ? changeOwnership(records, 'claim', rowId, revision) : revision;
    const cells = {
      [fields.status.columnId]: { value: status },
      ...approvalGateCells(readLayout(db, table), fields, row, action),
    };
    const result =
      (action === 'reclaim' || action === 'cancel') && row.claimedByConversationId
        ? records.revokeClaim(event, {
            id: rowId,
            expectedRevision: revision,
            cells,
            ...request.claimEnd,
            summary: claimEndSummary(recordTitle(row, fields.titleId), { kind: action }),
          })
        : records.write(
            {
              kind: 'set',
              id: rowId,
              expectedRevision: statusRevision,
              cells,
            },
            {
              assertions: [
                {
                  kind: 'object_revision',
                  object: { kind: 'record', id: rowId },
                  expectedRevision: statusRevision,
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
      const version =
        action === 'claim'
          ? result.receipt.revision
          : changeOwnership(records, 'release', rowId, result.receipt.revision);
      const last = review();
      const saved = {
        ...(action === 'claim' && previous?.action === 'release' && previous.note
          ? { releaseNote: previous.note }
          : {}),
        ...(action === 'claim' && caller.agentId ? { agentId: caller.agentId } : {}),
        line: caller.line,
        rowId,
        version,
        action,
        note,
        inputs: edges(fields.roles.inputs),
        // 交付回执和任务状态同事务提交，重放原回执时不重新采样。
        outputs: edges(fields.roles.outputs).map(edge => {
          if (action !== 'submit' || edge.state !== 'active' || edge.target.kind !== 'document')
            return edge;
          const sourceKey = readDocumentSourceKey(db, project, edge.target.id);
          return sourceKey === null ? edge : { ...edge, sourceKey };
        }),
        returnNote: last?.action === 'return' ? last.note : null,
      };
      saveHandoff(db, table, caller.conversationId, request, saved, claimedFrom);
      return saved;
    }
    const version = result.receipt.revision;
    saveReview(db, table, rowId, version, action, note, key);
    return { rowId, version, action, note };
  })();
}
