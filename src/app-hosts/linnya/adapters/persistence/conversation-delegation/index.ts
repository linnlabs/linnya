import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { CommandRunPermissionSnapshotV1Schema } from '@app/schemas/commands';
import { generateConversationId } from '@linnlabs/linnkit/contracts';
import { PromptKeys, readConversationSelectedAgentId } from '@app/schemas';
import {
  ConversationDelegationSchema,
  ConversationDelegationLinkListSchema,
  type ConversationDelegation,
} from '@app/schemas/conversation-delegations';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import type { ConversationActivityPorts } from '../../../application/conversation-activity';
import type { ConversationDelegationReader } from '../../../application/conversation-delegation/definitions/conversationDelegation';
import type {
  DelegationActor,
  DispatchCommand,
  DelegationWakeTarget,
} from '../../../application/conversation-delegation/definitions/dispatch';
import type { ConversationDeliveryStore } from '../conversation-delivery';
import {
  inheritConversationModelChoice,
  readConversationModelChoice,
} from '../conversation-model-choice';
import { materializeConversation } from '../event-store/functions/materializeConversation';
import { notifyRunActivityChanged } from '../run-activity-signal';
import { createDelegationRunFacts } from './runFacts';

const permissionCeiling = CommandRunPermissionSnapshotV1Schema.pick({
  permission_level: true,
  internal_data_access: true,
});
const selectLink = `SELECT id, project_id, title, agent_id, lead_conversation_id, conversation_id, created_at FROM conversation_delegations`;
type Link = Omit<ConversationDelegation, 'dispatches'>;

export function createDelegationStore(
  db: Database.Database,
  deliveries: ConversationDeliveryStore,
  approvals: ConversationActivityPorts['approvals'],
  settling: (runId: string) => boolean,
  agents: {
    /** 这段主控对话现在能不能起一轮。 */
    canLead: (agentId: string, modelId: string | undefined) => boolean;
    /** 角色自己指定了模型，派给它时不沿用主控的选择。 */
    hasOwnModel: (agentId: string) => boolean;
  }
) {
  const runs = createDelegationRunFacts(db, approvals, settling);
  function target(conversationId: string) {
    const row = db
      .prepare<
        [string],
        { project: string | null; agent: string | null; cleanup: string | null; deleting: number }
      >(
        `
      SELECT c.project_id AS project, c.selected_agent_id AS agent, j.operation_kind AS cleanup,
        EXISTS(SELECT 1 FROM project_deletion_conversations WHERE project_id=c.project_id) AS deleting
      FROM conversations c LEFT JOIN conversation_directory_cleanup_jobs j ON j.conversation_id=c.conversation_id
      WHERE c.conversation_id=?`
      )
      .get(conversationId);
    if (!row || row.deleting || row.cleanup === 'delete_conversation') return null;
    return {
      project: row.project,
      clearing: !!row.cleanup,
      agent: readConversationSelectedAgentId(row.agent) ?? PromptKeys.DEFAULT,
      model: readConversationModelChoice(db, conversationId),
    };
  }
  function project(link: Link) {
    const dispatches = db
      .prepare<[string]>(
        `SELECT c.request_id,c.kind,c.created_at,
      CASE WHEN d.state IN ('failed','cancelled') THEN d.state
        WHEN c.started_run_id IS NOT NULL OR d.state='delivered' THEN 'started' ELSE 'accepted' END AS state,
      COALESCE(c.started_run_id,r.run_id) AS run_id, d.failure
      FROM conversation_dispatches c JOIN conversation_deliveries d ON c.delivery_id=d.id
      LEFT JOIN conversation_delegated_runs r ON r.run_id=d.run_id AND r.delegation_id=c.delegation_id
      WHERE c.delegation_id=? ORDER BY d.ordinal`
      )
      .all(link.id);
    return ConversationDelegationSchema.parse({ ...link, dispatches });
  }
  /** 这段对话现在能不能以主控的身份起一轮。 */
  function canLead(conversation: NonNullable<ReturnType<typeof target>>) {
    return agents.canLead(conversation.agent, conversation.model?.model_id);
  }
  const reader: ConversationDelegationReader = {
    findByConversation(conversationId) {
      const link = db
        .prepare<[string], Link>(`${selectLink} WHERE conversation_id=?`)
        .get(conversationId);
      return link ? project(link) : null;
    },
    listByLead(lead) {
      return db
        .prepare<
          [string],
          Link
        >(`${selectLink} WHERE lead_conversation_id=? ORDER BY created_at DESC, rowid DESC`)
        .all(lead)
        .map(project);
    },
    isLeadReachable(delegation) {
      if (!delegation.lead_conversation_id) return false;
      const lead = target(delegation.lead_conversation_id);
      return !!lead && lead.project === delegation.project_id && canLead(lead);
    },
  };
  function links() {
    return ConversationDelegationLinkListSchema.parse({
      links: db
        .prepare(
          `SELECT conversation_id,lead_conversation_id
      FROM conversation_delegations WHERE lead_conversation_id IS NOT NULL`
        )
        .all(),
    });
  }
  function direct(actor: DelegationActor, id: string) {
    const link = db
      .prepare<
        [string, string, string],
        Link
      >(`${selectLink} WHERE id=? AND project_id=? AND lead_conversation_id=?`)
      .get(id, actor.projectId, actor.conversationId);
    if (!link || target(link.conversation_id)?.project !== actor.projectId)
      throw new Error('Direct delegation not found.');
    return project(link);
  }
  // 只比较请求本身。面向模型的发话说明升级后，原编号仍然指向原派单。
  function promptDigest(command: DispatchCommand) {
    return createHash('sha256').update(command.prompt).digest('hex');
  }
  function replay(actor: DelegationActor, command: DispatchCommand) {
    const row = db
      .prepare<[string, string], { id: string; kind: string; prompt: string; deliveryId: string }>(
        `SELECT l.id, c.kind, c.prompt_digest AS prompt, c.delivery_id AS deliveryId
      FROM conversation_dispatches c JOIN conversation_delegations l ON c.delegation_id=l.id
      WHERE l.lead_conversation_id=? AND c.request_id=?`
      )
      .get(actor.conversationId, command.requestId);
    if (!row) return null;
    const link = direct(actor, row.id);
    if (
      row.kind !== command.kind ||
      row.prompt !== promptDigest(command) ||
      (command.kind === 'start'
        ? command.title !== link.title || command.agentId !== link.agent_id
        : command.id !== link.id)
    ) {
      throw new Error('Request ID was reused with different input.');
    }
    // 只重试这个请求的失败投递。若续接或名额检查不通过，外层派单事务一并回滚。
    return { link, retry: deliveries.retry({ deliveryId: row.deliveryId }) > 0 };
  }
  function message(actor: DelegationActor, command: DispatchCommand) {
    return `Delegation from lead conversation ${actor.conversationId} (request ${command.requestId}). Follow the user's latest instructions first.\n${command.prompt}`;
  }
  function register(
    actor: DelegationActor,
    command: DispatchCommand,
    existing: ConversationDelegation | null
  ) {
    const link =
      command.kind === 'start'
        ? { conversation_id: generateConversationId(), id: randomUUID(), title: command.title }
        : existing;
    if (!link) throw new Error('Continuation requires an existing delegation.');
    const { conversation_id: conversationId, id, title } = link;
    const at = Date.now();
    const deliveryId = randomUUID();
    if (command.kind === 'start') {
      materializeConversation(db, {
        conversationId,
        projectId: actor.projectId,
        at,
        title: command.title,
        agent: command.agentId,
      });
      db.prepare(
        `INSERT INTO conversation_delegations(id,project_id,lead_conversation_id,conversation_id,title,agent_id,created_at)
        VALUES(?,?,?,?,?,?,?)`
      ).run(
        id,
        actor.projectId,
        actor.conversationId,
        conversationId,
        command.title,
        command.agentId,
        at
      );
      if (!agents.hasOwnModel(command.agentId))
        inheritConversationModelChoice(db, actor.conversationId, conversationId);
      notifyRunActivityChanged(db, conversationId);
    }
    deliveries.enqueueInTransaction({
      id: deliveryId,
      conversationId,
      source: 'delegation_message',
      timing: 'next_step',
      content: message(actor, command),
      summary: { key: `conversation.delegation.${command.kind}`, params: { title } },
    });
    db.prepare(
      `INSERT INTO conversation_dispatches(delivery_id,delegation_id,request_id,lead_run_id,kind,created_at,permission_level,internal_data_access,prompt_digest)
      VALUES(?,?,?,?,?,?,?,?,?)`
    ).run(
      deliveryId,
      id,
      command.requestId,
      actor.runId,
      command.kind,
      at,
      actor.permission_level,
      actor.internal_data_access,
      promptDigest(command)
    );
    return { id, conversationId };
  }
  function latestPermissionCeiling(delegationId: string) {
    // 关系与首次派单同事务建立。缺失或无效时拒绝起轮，不能放宽到全局档位。
    return permissionCeiling.parse(
      db
        .prepare(
          `SELECT c.permission_level,c.internal_data_access
      FROM conversation_dispatches c JOIN conversation_deliveries d ON c.delivery_id=d.id
      WHERE c.delegation_id=? ORDER BY d.ordinal DESC LIMIT 1`
        )
        .get(delegationId)
    );
  }
  function reserved(conversationId: string, value: boolean) {
    db.prepare('UPDATE conversation_delegations SET reserved=? WHERE conversation_id=?').run(
      Number(value),
      conversationId
    );
  }
  function admitted(delegationId: string, runId: string, eventIds: readonly string[]) {
    db.prepare(`INSERT INTO conversation_delegated_runs(run_id,delegation_id) VALUES (?,?)`).run(
      runId,
      delegationId
    );
    db.prepare(
      `UPDATE conversation_dispatches SET started_run_id=? WHERE delegation_id=? AND delivery_id IN
      (SELECT id FROM conversation_deliveries WHERE event_id IN (SELECT value FROM json_each(?)))`
    ).run(runId, delegationId, JSON.stringify(eventIds));
  }
  function unsettled() {
    return db
      .prepare<[], DelegationWakeTarget>(
        `SELECT 'delegation' AS origin,r.run_id AS runId,d.id,d.conversation_id AS conversationId,
      d.title,d.lead_conversation_id AS lead,(SELECT request_id FROM conversation_dispatches
        WHERE started_run_id=r.run_id ORDER BY rowid DESC LIMIT 1) AS requestId
      FROM conversation_delegated_runs r JOIN conversation_delegations d ON d.id=r.delegation_id
      WHERE r.terminal_notified=0
      UNION ALL
      SELECT 'user',u.run_id,d.id,d.conversation_id,d.title,d.lead_conversation_id,NULL
      FROM conversation_delegation_user_runs u JOIN conversation_delegations d ON d.id=u.delegation_id
      JOIN runs r ON r.id=u.run_id
      WHERE u.delivery_id IS NULL AND d.lead_conversation_id IS NOT NULL
        AND r.status IN ('completed','failed','cancelled')`
      )
      .all();
  }
  function recordWake(run: DelegationWakeTarget, deliveryId: string, waitId: string | null) {
    const { runId } = run;
    if (run.origin === 'user') {
      db.prepare('UPDATE conversation_delegation_user_runs SET delivery_id=? WHERE run_id=?').run(
        deliveryId,
        runId
      );
      return;
    }
    db.prepare(
      `INSERT INTO conversation_delegation_wakes(delivery_id,run_id,wait_id) VALUES(?,?,?)`
    ).run(deliveryId, runId, waitId);
  }
  function clearObsoleteWaits(runId: string, valid: string[]) {
    const obsolete = db
      .prepare<[string, string], { id: string }>(
        `SELECT delivery_id AS id FROM conversation_delegation_wakes
      WHERE run_id=? AND wait_id IS NOT NULL AND wait_id NOT IN (SELECT value FROM json_each(?))`
      )
      .all(runId, JSON.stringify(valid));
    if (obsolete.length) deliveries.cancelInTransaction(obsolete.map(item => item.id));
  }
  function settled(runId: string) {
    db.prepare('UPDATE conversation_delegated_runs SET terminal_notified=1 WHERE run_id=?').run(
      runId
    );
  }
  /** Host 用新一轮取代了中断的旧运行：结果由新一轮汇报，旧运行不再单独提醒主控。 */
  function superseded(runId: string) {
    clearObsoleteWaits(runId, []);
    settled(runId);
    db.prepare(
      'DELETE FROM conversation_delegation_user_runs WHERE run_id=? AND delivery_id IS NULL'
    ).run(runId);
  }
  return {
    reader,
    canLead,
    links,
    runs,
    target,
    replay,
    direct,
    register,
    latestPermissionCeiling,
    reserved,
    admitted,
    unsettled,
    recordWake,
    clearObsoleteWaits,
    settled,
    superseded,
    releaseReservations() {
      db.prepare('UPDATE conversation_delegations SET reserved=0 WHERE reserved=1').run();
    },
    owns(id: string, runId: string) {
      return !!db
        .prepare('SELECT 1 FROM conversation_delegated_runs WHERE delegation_id=? AND run_id=?')
        .get(id, runId);
    },
    write<T>(commit: () => T) {
      return createWorkspaceWriteTransaction(db, commit)();
    },
  };
}
export type DelegationStore = ReturnType<typeof createDelegationStore>;
