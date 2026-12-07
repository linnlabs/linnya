import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { saveFieldDisplay } from '../columnManagement/displaySnapshot';
import type { BaseLayout } from './layout';

export function initialLayout(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableTagId: string
): BaseLayout {
  const field = createSemanticFieldPort(db, projectId, tableTagId).create({
    name: '标题',
    valueType: 'text',
  });
  saveFieldDisplay(db, field);
  return {
    formatVersion: 2,
    revision: 0,
    tableTagId,
    columns: [
      {
        columnId: field.id,
        tagId: tableTagId,
        type: 'text',
        label: field.name,
      },
    ],
    views: [
      {
        id: 'grid',
        name: '表格',
        type: 'grid',
        visibleColumns: [{ columnId: field.id }],
        order: { hasSort: false, sorts: [] },
        group: null,
        filter: { kind: 'all', terms: [] },
        rowHeight: 36,
      },
    ],
  };
}
