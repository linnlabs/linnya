import type Database from 'better-sqlite3';

/**
 * 外部 Agent 也能提决策卡后，卡上要记下它从外部入口来、答复读到没有。
 * 运行说明在运行结束后会清理，不能事后再去推断来源，所以随卡保存。
 *
 * 不回填：此前只有 Linnya 对话里的 Agent 能提卡，旧行留空就是事实。
 * 只加列，可重入；新建库的表由 provider 按当前 DDL 建好（已带这两列）。
 */
export function migrateV91ToV92ExternalDecisions(db: Database.Database): void {
  const columns = new Set(db.prepare<[], { name: string }>("SELECT name FROM pragma_table_info('conversation_decisions')").all().map(row => row.name));
  if (!columns.has('external_sender')) db.exec('ALTER TABLE conversation_decisions ADD COLUMN external_sender TEXT');
  if (!columns.has('answer_read_at')) db.exec('ALTER TABLE conversation_decisions ADD COLUMN answer_read_at INTEGER');
}
