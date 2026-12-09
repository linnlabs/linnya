import { readRoles, setRoles } from './roles';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import { listSemanticTagNames } from '@plugin/backend/semanticTags';
import type { ColumnMessage } from '../../../shared/features/columnManagement/messages';
import { changeColumn, previewColumnType, type DuplicateField } from './manageColumns';
export function executeColumnMessage(
  db: PluginSqliteDatabasePort,
  projectId: string,
  message: ColumnMessage,
  recordChange?: BackendPluginDocumentChangeRecorder,
  duplicateField?: DuplicateField
) {
  switch (message.op) {
    case 'columnRoles':
      return readRoles(db, projectId, message.request);
    case 'columnSetRoles':
      return setRoles(db, projectId, message.request, recordChange);
    case 'columnTags':
      return { ok: true as const, result: listSemanticTagNames(db) };
    case 'columnPreview':
      return previewColumnType(db, projectId, message.request);
    case 'columnChange':
      return changeColumn(db, projectId, message.request, recordChange, duplicateField);
  }
}
