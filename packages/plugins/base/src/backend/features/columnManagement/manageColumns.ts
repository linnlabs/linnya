import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { BaseColumnMutation } from '../../../shared/definitions/columnOperations';
import { applyColumnMutation, type DuplicateField } from './columnMutation';

export {
  createColumns,
  findAvailableColumnName,
  previewColumnType,
  type ColumnCreateSpec,
  type DuplicateField,
} from './columnMutation';

export function changeColumn(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: BaseColumnMutation,
  recordChange?: BackendPluginDocumentChangeRecorder,
  duplicateField?: DuplicateField
) {
  return applyColumnMutation(
    db,
    projectId,
    request.kind === 'duplicate'
      ? {
          ...request,
          duplicateField:
            duplicateField ??
            (input => createSemanticRecordPort(db, projectId).duplicateField(input)),
        }
      : request,
    recordChange
  );
}
