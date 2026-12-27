import { readDocumentSourceKey } from '@plugin/backend/documentHistory';
import type { SemanticRecordPort, SemanticRecordValue } from '@plugin/backend/semanticRecords';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import {
  createHolderReader,
  handoffIdentity,
  handoffReply,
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
import { requireBaseProject } from '../baseDocument/content';
import {
  isHumanAction,
  mainLine,
  requireTakeover,
  transition,
  type TaskCaller,
} from './functions/taskRules';
import { TaskFailure, type TaskBindings } from './functions/resolveTaskBindings';
import { createHandlerNames } from './holder';
import { noteAuthor, presentNote, type NoteAuthor } from './noteAuthor';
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
      `未能登记领取对话（${result.kind}）。`
    );
  return result.receipt.revision;
}
/** 结论与状态必须在同一次记录写入中提交，选项改名或重排不改变含义。 */
function acceptanceCells(
  fields: TaskBindings,
  action: TaskAction['action'],
  caller: TaskCaller
): Record<string, { value: SemanticRecordValue | null }> {
  const column = fields.roles.acceptance;
  if (!column?.acceptance) return {};
  const { passedId, rejectedId } = column.acceptance;
  if (action === 'approve') return { [column.columnId]: { value: passedId } };
  if (action === 'return' && caller.kind === 'user')
    return { [column.columnId]: { value: rejectedId } };
  if (action === 'submit') return { [column.columnId]: { value: null } };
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
    // 审核和交接分开保存。Agent 退回也走审核记录，但幂等键按对话和执行线隔离。
    const audience = caller.kind === 'user' ? 'ui' : 'cli';
    const reviewKey =
      caller.kind === 'user'
        ? key
        : JSON.stringify(['return', caller.conversationId, caller.line, key]);
    if (isHumanAction(action) || action === 'return') {
      if (caller.kind !== 'user' && action !== 'return')
        throw new TaskFailure('user_interface_required', '请在界面中修改任务状态或审核任务。');
      if (action === 'return' && !note.trim())
        throw new TaskFailure('note_required', '请填写退回意见。');
      const previous = priorReview(db, table, reviewKey);
      if (previous) {
        if (
          previous.rowId !== rowId ||
          previous.action !== action ||
          previous.note !== note ||
          previous.version !== revision + 1
        )
          throw new TaskFailure('idempotency_conflict', '此幂等键已用于其他审核请求。');
        return presentNote(previous, audience);
      }
    }
    const handoff =
      action === 'claim' || action === 'submit' || action === 'release' || action === 'takeover';
    if (handoff) {
      if (caller.kind === 'user')
        throw new TaskFailure('conversation_required', '领取和交付需要可信对话。');
      const previous = replayHandoff(db, table, caller.conversationId, caller.line, request);
      if (previous) return handoffReply(previous, caller.conversationId);
    }
    const author = (): NoteAuthor =>
      caller.kind === 'user'
        ? { authorLabel: null, authorConversationId: null }
        : {
            authorLabel: createHandlerNames(db, project).executorLabel({
              agentId: null,
              executorName: null,
              external: false,
              ...handoffIdentity(caller),
            }),
            authorConversationId: caller.conversationId,
          };
    const scope = taskScope(db, project, records),
      fields = scope.requireBindings(table);
    const row = records.read(rowId);
    if (!row || row.containerId !== table || row.inTrash)
      throw new TaskFailure('record_unavailable', '本表中未找到此活动任务。');
    if (action === 'claim') {
      const problem = scope.claimProblem(row, fields, caller);
      if (problem) throw problem;
    }
    // 没有交接记录的领取（宿主直接建立的）按主 Agent 持有算。
    const owner = row.claimedByConversationId;
    const previous =
      !owner && (action === 'release' || action === 'claim') ? lastHandoff(db, table, rowId) : null;
    const holderLine = (owner && createHolderReader(db, table)(rowId, owner)?.line) || mainLine;
    const returnFeedback = () => {
      const last = latestPageReviews(db, table, [rowId]).get(rowId);
      return last?.action === 'return'
        ? { returnNote: last.note, returnNoteAuthor: noteAuthor.parse(last) }
        : { returnNote: null };
    };
    const edges = (col?: { columnId: string }) =>
      col ? describeHandoffTargets(db, access, records.readTargets(rowId, col.columnId)) : [];
    if (action === 'takeover') {
      const agent = requireTakeover(fields, row, caller, holderLine);
      if (row.revision !== revision)
        throw new TaskFailure('revision_conflict', `任务已更改，当前版本为 ${row.revision}。`);
      // 宿主只认对话，接手不改宿主领取和行版本，只换交接记录里的执行线。回执与领取一样带齐依据和产出。
      const saved = {
        ...handoffIdentity(agent),
        line: agent.line,
        rowId,
        version: row.revision,
        action,
        note,
        inputs: edges(fields.roles.inputs),
        outputs: edges(fields.roles.outputs),
        ...returnFeedback(),
      };
      saveHandoff(db, table, agent.conversationId, request, saved);
      return handoffReply(saved, agent.conversationId);
    }
    const locked = scope.statusLockProblem(table, fields);
    if (locked) throw locked;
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
            `任务内容已更新。请使用 read row 重新读取此记录（当前版本为 ${row.revision}），核对任务说明和依据后使用最新版本交付。`
          : `任务已更改，当前版本为 ${row.revision}。`
      );
    // 领取结束标记只能由当前版本的显式领取清除。先领取再写进行中，二者仍共用外层事务。
    const statusRevision =
      action === 'claim' ? changeOwnership(records, 'claim', rowId, revision) : revision;
    const cells = {
      [fields.status.columnId]: { value: status },
      ...acceptanceCells(fields, action, caller),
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
                caller.kind === 'user' || action === 'return'
                  ? `base:review:${table}:${reviewKey}`
                  : JSON.stringify(['base:handoff', table, caller.conversationId, key]),
            }
          );
    if (result.kind !== 'written')
      throw new TaskFailure(result.kind, `任务操作未提交（${result.kind}）。`);
    if (handoff && caller.kind !== 'user') {
      const version =
        action === 'claim'
          ? result.receipt.revision
          : changeOwnership(records, 'release', rowId, result.receipt.revision);
      const saved = {
        ...(action === 'claim' && previous?.action === 'release' && previous.note
          ? {
              releaseNote: previous.note,
              releaseNoteAuthor: {
                authorLabel: previous.authorLabel,
                authorConversationId: previous.conversation,
              },
            }
          : {}),
        ...handoffIdentity(caller),
        ...(note && { authorLabel: author().authorLabel }),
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
        ...returnFeedback(),
      };
      saveHandoff(db, table, caller.conversationId, request, saved, claimedFrom);
      return handoffReply(saved, caller.conversationId);
    }
    const version = result.receipt.revision;
    const reviewer = author();
    saveReview(db, table, rowId, version, action, note, reviewKey, reviewer);
    return presentNote({ rowId, version, action, note, ...reviewer }, audience);
  })();
}
