import type Database from 'better-sqlite3';

/** 项目最近由执行者（不含用户本人）写过的一份文档。 */
export interface RecentProjectOutput {
  readonly projectId: string;
  readonly documentId: string;
  readonly documentType: string;
  readonly title: string;
  readonly action: 'created' | 'updated';
  readonly at: number;
  readonly conversationId: string | null;
}

/** 每个项目只回看这么多条账：一份文档连改几十次也够凑出几份不同的，又不随账本增长变慢。 */
const ENTRIES_PER_PROJECT = 200;

/**
 * 一次查出多个项目各自最近的几份产出，新的在前。只算仍在该项目里的活动文档；
 * 打标签、改属性不算产出。回看范围内见到新建那条就算新建，否则算更新。
 */
export function readRecentProjectOutputs(
  db: Database.Database, projectIds: readonly string[], perProject: number,
): RecentProjectOutput[] {
  return db.prepare<[{ projects: string; entries: number; limit: number }], RecentProjectOutput>(`
    WITH recent AS (
      SELECT entry.* FROM json_each($projects) project
      JOIN action_ledger_entries entry ON entry.id IN (
        SELECT id FROM action_ledger_entries
        WHERE project_id = project.value AND actor_kind <> 'user' AND action IN ('create', 'update')
        ORDER BY recorded_at DESC, id DESC LIMIT $entries
      )
    ), documents AS (
      -- 同一组里只有 MAX 一个聚合取值时，SQLite 的裸列取最大值所在的那一行；新建标记单独用 EXISTS 查。
      SELECT recent.project_id, recent.document_id, recent.document_type, recent.conversation_id, MAX(recent.recorded_at) AS at
      FROM recent GROUP BY recent.project_id, recent.document_id
    ), ranked AS (
      SELECT documents.*, node.name AS title,
        ROW_NUMBER() OVER (PARTITION BY documents.project_id ORDER BY documents.at DESC, documents.document_id) AS position
      FROM documents JOIN workspace_nodes node
        ON node.id = documents.document_id AND node.project_id = documents.project_id AND node.deleted_at IS NULL
    )
    SELECT project_id AS projectId, document_id AS documentId, document_type AS documentType, title, at,
      conversation_id AS conversationId,
      CASE WHEN EXISTS (SELECT 1 FROM recent WHERE recent.project_id = ranked.project_id
        AND recent.document_id = ranked.document_id AND recent.action = 'create')
        THEN 'created' ELSE 'updated' END AS action
    FROM ranked WHERE position <= $limit
    ORDER BY project_id, position
  `).all({ projects: JSON.stringify(projectIds), entries: ENTRIES_PER_PROJECT, limit: perProject });
}
