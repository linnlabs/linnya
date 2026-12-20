import type { ISchemaProvider } from '../../../../../shared/database/schema-provider';
import { PROJECT_PROGRESS_DOCUMENT_SCHEMAS } from './progressDocuments.schema';

export function getProjectProgressDocumentSchemaProviders(): ISchemaProvider[] {
  return [
    { name: 'project-progress-documents', getSchema: () => [...PROJECT_PROGRESS_DOCUMENT_SCHEMAS] },
    // 状态独立于进展文档，删除来源对话也不应抹去项目判断。
    { name: 'project-statuses', getSchema: () => [`CREATE TABLE IF NOT EXISTS project_statuses (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      health TEXT NOT NULL, headline TEXT NOT NULL, updated_at INTEGER NOT NULL,
      updated_by TEXT NOT NULL, conversation_id TEXT
    )`] },
  ];
}
