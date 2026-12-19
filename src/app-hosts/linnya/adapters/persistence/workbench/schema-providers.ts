import type { ISchemaProvider } from '../../../../../shared/database/schema-provider';
import { PROJECT_PROGRESS_DOCUMENT_SCHEMAS } from './progressDocuments.schema';

export function getProjectProgressDocumentSchemaProviders(): ISchemaProvider[] {
  return [{ name: 'project-progress-documents', getSchema: () => [...PROJECT_PROGRESS_DOCUMENT_SCHEMAS] }];
}
