import { listProjectAgents, type ProjectAgentEntry } from '@plugin/backend/projectReadRuntime';
import { readProjectConversationTitles } from '@plugin/backend/conversationProjection';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecord } from '@plugin/backend/semanticRecords';
import { formatAgentTimestamp } from '@app/schemas';
import { z } from 'zod';
import { mainLine, type TaskCaller } from './functions/taskRules';
import { createHolderReader, type HandoffExecutor } from './handoffs';

/**
 * “谁在哪个对话里做”的读法：Agent 名按项目目录取当前显示名，对话标题按宿主只读投影取。
 * 同一页里同一个对话、同一个 Agent 只查一次。
 */
export function createHandlerNames(db: PluginSqliteDatabasePort, project: string) {
  let agents: readonly ProjectAgentEntry[] | undefined;
  const titles = new Map<string, string | null>();
  function agentName(agentId: string | null) {
    if (!agentId) return null;
    agents ??= listProjectAgents(project);
    // 宿主目录在名称和说明均为空时展示 ID。它可供定位，但不能作为真实署名保存。
    const name = agents.find(a => a.id === agentId)?.displayName;
    return name && name !== agentId ? name : null;
  }
  return {
    agentName,
    /** 外部执行者用自报名称；受管 Agent 用项目目录里的当前显示名。 */
    executorLabel(executor: HandoffExecutor | null) {
      return executor && (executor.executorName ?? agentName(executor.agentId));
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

/** 只为已被占用的失败回执读姓名和原始领取时间。接手时间、最后一次写格的时间都不是领取时间。 */
export function describeClaim(
  db: PluginSqliteDatabasePort,
  project: string,
  row: SemanticRecord,
  owner: string,
  caller?: TaskCaller
) {
  const names = createHandlerNames(db, project);
  const holder = createHolderReader(db, row.containerId)(row.id, owner);
  // 同一对话中的子运行不能替其他执行线交付，只有当前持有者可以直接继续。
  if (
    caller &&
    caller.kind !== 'user' &&
    caller.conversationId === owner &&
    caller.line === (holder?.line ?? mainLine)
  )
    return { message: '当前对话已领取此任务，可直接继续执行，无需重复领取。' };
  const agentLabel = names.executorLabel(holder);
  const agent = agentLabel ?? holder?.agentId;
  const title = names.title(owner);
  const who = `对话${title ? `「${title}」` : ''}（${owner}）${agent ? `中的 ${agent} ` : ''}`;
  const claim = db
    .prepare(
      `SELECT created_at AS at FROM base_task_handoffs
    WHERE table_id=? AND row_id=? AND conversation_id=? AND action='claim' ORDER BY version DESC LIMIT 1`
    )
    .get(row.containerId, row.id, owner);
  const at = claim === undefined ? null : z.object({ at: z.number().nullable() }).parse(claim).at;
  return {
    message: `${who}已领取此任务（${at === null ? '领取时间未记录' : `领取时间 ${formatAgentTimestamp(at)}`}）。`,
    claim: {
      kind: 'claimed' as const,
      conversationId: owner,
      conversationTitle: title,
      agentLabel,
      at,
    },
  };
}
