import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { saveFieldDisplay } from '../columnManagement/displaySnapshot';
import type { BaseLayout } from './layout';

function createTitleField(fields: ReturnType<typeof createSemanticFieldPort>, name: string) {
  // 文档名允许比字段名长；取可读短名，并给重名序号留出空间。
  const tableName = [...name.normalize('NFKC').replace(/\.base$/iu, '')].slice(0, 32).join('');
  // 字段名称在工作区判重。每张表持有独立字段，显示名只在字段仍用初始名称时生效。
  for (let suffix = 0; ; suffix++) {
    const fieldName = suffix === 0 ? '标题' : `标题（${tableName}${suffix === 1 ? '' : suffix}）`;
    try {
      return fields.create({ name: fieldName, valueType: 'text', allowSimilar: true });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'name_conflict'))
        throw error;
    }
  }
}

export function initialLayout(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableTagId: string,
  name: string
): BaseLayout {
  const field = createTitleField(createSemanticFieldPort(db, projectId, tableTagId), name);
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
        label: '标题',
        defaultTitleFieldName: field.name,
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
