/**
 * 项目的进展文档：一个项目至多指定一份。按节点身份存，改名和移动后仍是同一份。
 *
 * 文档进回收站时这一行保留，读取时按“没指定”处理，恢复后接着生效；节点彻底清除或项目删除时随之删除。
 */
export const PROJECT_PROGRESS_DOCUMENT_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS project_progress_documents (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    document_node_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_progress_documents_node
    ON project_progress_documents(document_node_id)`,
];
