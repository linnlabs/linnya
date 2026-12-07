import type { SemanticRecord, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import { listProjectAgents, type ProjectAgentEntry } from '@plugin/backend/projectReadRuntime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseGridTaskRowState } from '../../../shared/definitions/tasks';
import { taskScope } from './query';
import { reclaimUnavailable, categoryOf, type TaskCaller } from './functions/taskRules';
import { taskBindings } from './bindings';
import { readLayout } from '../baseDocument/content';
import type { BaseLayout } from '../baseDocument/layout';
import { z } from 'zod';

export function handoffCaller(records: SemanticRecordPort): TaskCaller {
  const caller = records.readCaller();
  if (!caller.conversationId) return { kind: 'user' };
  return {
    kind: caller.kind === 'external' ? 'external' : 'agent',
    conversationId: caller.conversationId,
    agentId: caller.agentId,
  };
}
export function gridTaskBindings(
  db: PluginSqliteDatabasePort,
  project: string,
  table: string,
  layout: BaseLayout
) {
  return layout.columns.some(c => c.type === 'status' || c.type === 'select')
    ? taskBindings(db, project, table, layout)
    : null;
}
export function gridTaskProjection(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  table: string,
  layout = readLayout(db, table)
) {
  const fields = gridTaskBindings(db, project, table, layout);
  if (!fields) return;
  const caller = handoffCaller(records),
    scope = taskScope(db, project, records);
  let agents: readonly ProjectAgentEntry[] | undefined;
  const readClaim = db.prepare(
    `SELECT json_extract(receipt_json,'$.agentId') AS agentId FROM base_task_handoffs WHERE table_id=? AND row_id=? AND action='claim' AND conversation_id=? ORDER BY version DESC LIMIT 1`
  );
  return {
    fieldIds: [
      fields.status.columnId,
      ...(fields.roles.assignee ? [fields.roles.assignee.columnId] : []),
    ],
    row(row: SemanticRecord): BaseGridTaskRowState {
      const owner = row.claimedByConversationId,
        other = !!owner && (caller.kind === 'user' || owner !== caller.conversationId);
      let label = owner;
      if (owner) {
        // 指派对象可以和领取者不同。用领取当时记录的 Agent 身份查当前项目目录。
        const fact = readClaim.get(table, row.id, owner);
        const agent = fact && z.object({ agentId: z.string().nullable() }).parse(fact).agentId;
        if (typeof agent === 'string') {
          agents ??= listProjectAgents(project);
          label = agents.find(a => a.id === agent)?.displayName ?? agent;
        }
      }
      const status = categoryOf(fields, row);
      const claimReason = owner
        ? '任务已被领取。'
        : caller.kind === 'user'
          ? '领取需要宿主提供当前对话。'
          : scope.claimProblem(row, fields, caller)?.message;
      const ownerReason = other
        ? '只有领取对话可以交付或释放。'
        : !owner
          ? '任务尚未领取。'
          : undefined;
      const state = (visible: boolean, disabledReason?: string) => ({
        visible,
        disabled: !!disabledReason,
        ...(disabledReason ? { disabledReason } : {}),
      });
      return {
        rowId: row.id,
        claimantLabel: label,
        claimedByOther: other,
        lastActivityAt: row.lastActivityAt,
        actions: {
          claim: state(status === 'todo', claimReason),
          submit: state(status === 'doing', ownerReason),
          release: state(status === 'doing', ownerReason),
          reclaim: state(
            caller.kind === 'user' && status === 'doing',
            owner ? reclaimUnavailable : undefined
          ),
          approve: state(
            caller.kind === 'user' && status === 'review',
            owner ? '任务仍由对话领取。' : undefined
          ),
          return: state(
            caller.kind === 'user' && status === 'review',
            owner ? '任务仍由对话领取。' : undefined
          ),
        },
      };
    },
  };
}
