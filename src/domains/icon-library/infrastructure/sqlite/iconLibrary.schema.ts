/**
 * 图标库只有一张表，存在工作区数据库里。内容直接存 BLOB：单个图标最多约 256 KB，
 * 几百个也很小，不需要接入受管素材的引用统计和清理。
 *
 * - `content_sha256` 唯一：同样内容只保留一条，已移除的条目再次导入时恢复原条目。
 * - `removed_at` 非空表示已从库中移除；内容继续保留，供正在引用它的 Agent 正常显示。
 */
export const ICON_LIBRARY_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS icon_library_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    tintable INTEGER NOT NULL,
    content BLOB NOT NULL,
    content_sha256 TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    removed_at INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_icon_library_items_content_sha256
    ON icon_library_items(content_sha256)`,
  `CREATE INDEX IF NOT EXISTS idx_icon_library_items_active_created
    ON icon_library_items(created_at DESC, id) WHERE removed_at IS NULL`,
] as const;
