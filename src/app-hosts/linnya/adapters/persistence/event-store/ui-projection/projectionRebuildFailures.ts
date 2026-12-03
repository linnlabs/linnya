import type Database from 'better-sqlite3';

/** 只留够定位问题的前缀；完整错误已写进启动维护日志，这里不随异常长度无限增长。 */
const MAX_REASON_LENGTH = 500;

interface ExistsRow {
  readonly exists_flag: number;
}

/**
 * 记下这次重建失败。旧事实导致的失败是确定性的，等待不会让它变成 ready；
 * 窗口接口据此改答“无法显示”，界面才不会一直停在加载骨架上。
 * 会话已不存在时不写，避免外键失败打断后续会话的维护。
 */
export function recordConversationUiProjectionRebuildFailure(
  db: Database.Database,
  conversationId: string,
  reason: string,
  failedAt: number = Date.now(),
): void {
  db.prepare(`
    INSERT INTO conversation_ui_projection_failures (conversation_id, failed_at, reason)
    SELECT conversation_id, ?, ? FROM conversations WHERE conversation_id = ?
    ON CONFLICT(conversation_id) DO UPDATE SET
      failed_at = excluded.failed_at,
      reason = excluded.reason
  `).run(failedAt, reason.slice(0, MAX_REASON_LENGTH), conversationId);
}

/** 由重建在提交 ready 的同一事务里调用，任何重建入口成功后都不会留下过期记录。 */
export function clearConversationUiProjectionRebuildFailure(
  db: Database.Database,
  conversationId: string,
): void {
  db.prepare('DELETE FROM conversation_ui_projection_failures WHERE conversation_id = ?').run(conversationId);
}

/**
 * 只在投影不是 ready 时才有意义：ready 会话即使残留记录也照常分页，
 * 因此调用方先看窗口状态，再用它区分“准备中”和“无法显示”。
 */
export function hasConversationUiProjectionRebuildFailure(
  db: Database.Database,
  conversationId: string,
): boolean {
  const row = db
    .prepare<[string], ExistsRow>(`
      SELECT EXISTS(
        SELECT 1 FROM conversation_ui_projection_failures WHERE conversation_id = ?
      ) AS exists_flag
    `)
    .get(conversationId);
  return row?.exists_flag === 1;
}
