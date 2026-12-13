import { readDocumentSourceKey } from '@plugin/backend/documentHistory';
import type { SemanticRecord, SemanticRecordPort } from '@plugin/backend/semanticRecords';
import { listProjectAgents, type ProjectAgentEntry } from '@plugin/backend/projectReadRuntime';
import { readProjectConversationTitles } from '@plugin/backend/conversationProjection';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseGridTaskHandler, BaseGridTaskRowState } from '../../../shared/definitions/tasks';
import { categoryOf, executionLine, type TaskCaller } from './functions/taskRules';
import { taskBindings } from './bindings';
import { createDeliveryReader, createHolderReader } from './handoffs';
import { readLayout } from '../baseDocument/content';
import type { BaseLayout } from '../baseDocument/layout';

export function handoffCaller(records: SemanticRecordPort): TaskCaller {
  const caller = records.readCaller();
  if (!caller.conversationId) return { kind: 'user' };
  return {
    kind: caller.kind === 'external' ? 'external' : 'agent',
    conversationId: caller.conversationId,
    agentId: caller.agentId,
    line: executionLine(caller),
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

/**
 * “谁在哪个对话里做”的读法：Agent 名按项目目录取当前显示名，对话标题按宿主只读投影取。
 * 同一页里同一个对话、同一个 Agent 只查一次。
 */
function createHandlerNames(db: PluginSqliteDatabasePort, project: string) {
  let agents: readonly ProjectAgentEntry[] | undefined;
  const titles = new Map<string, string | null>();
  return {
    agent(agentId: string | null) {
      if (!agentId) return null;
      agents ??= listProjectAgents(project);
      return agents.find(a => a.id === agentId)?.displayName ?? agentId;
    },
    title(conversationId: string) {
      if (!titles.has(conversationId))
        titles.set(
          conversationId,
          readProjectConversationTitles(db, project, [conversationId]).get(conversationId) ?? null
        );
      return titles.get(conversationId) ?? null;
    },
  };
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
  const caller = handoffCaller(records);
  const names = createHandlerNames(db, project);
  const readHolder = createHolderReader(db, table);
  const readDelivery = createDeliveryReader(db, table);
  // 同一窗口中多条任务可交付同一份稿件，只在这一页的数据库快照内复用版本。
  const versions = new Map<string, string | null>();
  function changed(id: string, sourceKey: string) {
    if (!versions.has(id)) versions.set(id, readDocumentSourceKey(db, project, id));
    const current = versions.get(id);
    return current != null && current !== sourceKey;
  }
  return {
    fieldIds: [
      fields.status.columnId,
      ...(fields.roles.assignee ? [fields.roles.assignee.columnId] : []),
    ],
    row(row: SemanticRecord): BaseGridTaskRowState {
      const owner = row.claimedByConversationId,
        other = !!owner && (caller.kind === 'user' || owner !== caller.conversationId);
      const status = categoryOf(fields, row);
      // 指派对象可以和领取者不同。进行中看当前持有者（领取或主 Agent 接手），交付后看最近一次交付，
      // 人要能从这一行回到那个对话看过程。
      let handler: BaseGridTaskHandler | undefined;
      let reviewOutputs: BaseGridTaskRowState['reviewOutputs'];
      if (owner) {
        const holder = readHolder(row.id, owner);
        handler = {
          kind: 'claimed',
          agentLabel: names.agent(holder?.agentId ?? null),
          conversationId: owner,
          conversationTitle: names.title(owner),
          at: holder?.at ?? null,
        };
      } else if (status === 'review' || status === 'done') {
        const delivery = readDelivery(row.id);
        if (delivery && status === 'review') {
          // 旧回执没有来源版本，不能从时间或任务行版本推断正文变动。
          const documents = delivery.outputs.flatMap(({ target, sourceKey }) =>
            target.kind === 'document' && sourceKey !== undefined ? [{ id: target.id, sourceKey }] : []
          );
          if (documents.length) reviewOutputs = {
            documentIds: documents.map(doc => doc.id),
            changedDocumentIds: documents.filter(doc => changed(doc.id, doc.sourceKey)).map(doc => doc.id),
          };
        }
        if (delivery)
          handler = {
            kind: 'delivered',
            agentLabel: names.agent(delivery.agentId),
            conversationId: delivery.conversationId,
            conversationTitle: names.title(delivery.conversationId),
            at: delivery.at,
          };
      }
      const state = (visible: boolean, disabledReason?: string) => ({
        visible,
        disabled: !!disabledReason,
        ...(disabledReason ? { disabledReason } : {}),
      });
      return {
        rowId: row.id,
        claimantLabel: owner ? (handler?.agentLabel ?? owner) : null,
        claimedByOther: other,
        lastActivityAt: row.lastActivityAt,
        ...(handler ? { handler } : {}),
        ...(reviewOutputs ? { reviewOutputs } : {}),
        actions: {
          reclaim: state(caller.kind === 'user' && status === 'doing'),
          cancel: state(
            caller.kind === 'user' &&
              status === 'doing' &&
              !!fields.status.options?.some(o => o.category === 'canceled')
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
