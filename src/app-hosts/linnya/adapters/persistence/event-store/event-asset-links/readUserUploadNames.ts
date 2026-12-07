import type Database from 'better-sqlite3';

/** 历史用户附件的原名随事件保存。沿资产索引和附件序号取值，不遍历对话历史。 */
export function readUserUploadNames(
  db: Database.Database,
  project: string,
  ids: readonly string[]
) {
  return db
    .prepare<[string, string], { assetId: string; name: string }>(
      `SELECT l.asset_id AS assetId,
    json_extract(e.payload,'$.attachments['||l.ordinal||'].fileName') AS name
    FROM json_each(?) wanted CROSS JOIN conversation_event_asset_links l ON l.asset_id=wanted.value
    JOIN conversations c ON c.conversation_id=l.conversation_id JOIN events e ON e.id=l.event_id
    WHERE l.source='user_input' AND c.project_id=? AND typeof(name)='text'
    ORDER BY l.created_at,l.event_id,l.ordinal`
    )
    .all(JSON.stringify(ids), project);
}
