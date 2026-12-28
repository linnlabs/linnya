import { ConversationTerminalToolInteractionSchema, JsonValueSchema } from '@app/schemas';
import type Database from 'better-sqlite3';
import { z } from 'zod';

const json = z.string().transform((value): unknown => JSON.parse(value));
const reply = z.object({
  interactionId: z.string().min(1), projectId: z.string().min(1), conversationId: z.string().min(1),
  conversationTitle: z.string(), at: z.number().int().nonnegative(), toolName: z.string().min(1),
  // 只需确认的工具可以只有提示文字，没有结构化表单。
  form: json.pipe(JsonValueSchema).nullable(), interaction: json.pipe(ConversationTerminalToolInteractionSchema),
});

/**
 * 先按类型索引读等待事实，再沿同一运行的追加顺序找该调用的答复。不能倒扫全部工具正文。
 * 等待和回复可能隔了几天，排序与翻页要用回复落库的时刻。只交付原表单与终态交互，不读恢复凭据。
 */
export function readInteractionReplies(db: Database.Database, before: number, limit: number) {
  return db.prepare<[number, number], unknown>(`
    WITH recent AS MATERIALIZED (
      SELECT q.rowid AS question, a.rowid AS answer, c.project_id AS projectId,
        c.conversation_id AS conversationId, c.title AS conversationTitle
      FROM events q INDEXED BY idx_events_type_ts
      CROSS JOIN events a ON a.rowid = (
        SELECT answer.rowid FROM events answer INDEXED BY idx_events_run_id
        WHERE answer.run_id = q.run_id AND answer.rowid > q.rowid AND answer.type = 'tool_output'
          AND json_extract(answer.payload, '$.tool_call_id') = json_extract(q.payload, '$.tool_call_id')
        ORDER BY answer.rowid LIMIT 1
      )
      JOIN runs r ON r.id = q.run_id JOIN conversations c ON c.conversation_id = r.conversation_id
      JOIN projects p ON p.id = c.project_id AND p.deleted_at IS NULL
      WHERE q.type = 'requires_user_interaction' AND a.ts < ?
        AND json_type(a.payload, '$.metadata.interaction') = 'object'
      ORDER BY a.ts DESC, a.rowid DESC LIMIT ?
    )
    SELECT json_extract(q.payload, '$.interaction_id') AS interactionId, q.payload -> '$.form.data' AS form,
      a.ts AS at, json_extract(a.payload, '$.tool_name') AS toolName,
      a.payload -> '$.metadata.interaction' AS interaction, projectId, conversationId, conversationTitle
    FROM recent JOIN events q ON q.rowid = recent.question JOIN events a ON a.rowid = recent.answer
    ORDER BY a.ts DESC, a.rowid DESC
  `).all(before, limit).map(row => reply.parse(row));
}
