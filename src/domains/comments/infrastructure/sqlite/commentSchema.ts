import type { ISchemaProvider } from 'src/shared/database/schema-provider';

/**
 * 共用评论表。讨论的第一条评论和回复放在一起：操作只给一个评论编号，它可以是其中任意一条，编号必须在两者之间唯一。
 *
 * - 第一条的 `thread_id` 为空，带评论的是哪里；回复只带 `thread_id`。
 * - `deleted_at` 记在被删的那一条上。删除整条讨论只标第一条，单独删掉的回复标自己，撤回整条时才分得清哪些该一起回来。
 * - 编号由界面和命令行生成，只在一份文档里要求唯一。
 * - 随文档节点级联删除；移到别的项目时节点编号不变，不用跟着改。
 */
export const DOCUMENT_COMMENT_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS document_comments (
    document_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    thread_id TEXT,
    part TEXT,
    quote_json TEXT,
    label_json TEXT,
    excerpt TEXT,
    author_json TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    deleted_at INTEGER,
    PRIMARY KEY (document_id, id),
    FOREIGN KEY (document_id, thread_id) REFERENCES document_comments(document_id, id) ON DELETE CASCADE,
    CHECK ((thread_id IS NULL) = (part IS NOT NULL AND label_json IS NOT NULL))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_document_comments_thread ON document_comments(document_id, thread_id)`,
];

export function getDocumentCommentSchemaProviders(): ISchemaProvider[] {
  return [{ name: 'document-comments', getSchema: () => [...DOCUMENT_COMMENT_SCHEMAS] }];
}
