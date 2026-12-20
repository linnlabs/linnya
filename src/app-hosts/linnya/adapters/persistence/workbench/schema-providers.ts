import type { ISchemaProvider } from '../../../../../shared/database/schema-provider';
import { PROJECT_PROGRESS_DOCUMENT_SCHEMAS } from './progressDocuments.schema';

export function getProjectProgressDocumentSchemaProviders(): ISchemaProvider[] {
  return [
    { name: 'project-progress-documents', getSchema: () => [...PROJECT_PROGRESS_DOCUMENT_SCHEMAS] },
    // 状态独立于进展文档，删除来源对话也不应抹去项目判断。
    { name: 'project-status-changes', getSchema: () => [
      `CREATE TABLE IF NOT EXISTS project_status_changes (
        id INTEGER PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        health TEXT, headline TEXT, updated_at INTEGER NOT NULL,
        updated_by TEXT NOT NULL, conversation_id TEXT,
        CHECK ((health IS NULL) = (headline IS NULL))
      )`,
      'CREATE INDEX IF NOT EXISTS idx_project_status_latest ON project_status_changes(project_id, id DESC)',
    ] },
  ];
}
