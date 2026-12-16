import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseColumnMutation } from '../../../shared/definitions/columnOperations';
import type { BaseLayout } from '../baseDocument/layout';
import { readLayout } from '../baseDocument/content';
import { ColumnFailure } from './typePreview';

export function applyColumnRule(
  db: PluginSqliteDatabasePort,
  layout: BaseLayout,
  request: Extract<BaseColumnMutation, { kind: 'agentAccess' }>
) {
  const column = readLayout(db, request.containerId).columns.find(
    c => c.columnId === request.columnId
  );
  if (!column) throw new ColumnFailure('field_not_available', '本表中未找到此列。');
  if (column.generation)
    throw new ColumnFailure(
      'invalid_definition',
      'AI 生成列不支持直接写入，无需设置 Agent 编辑权限。'
    );
  if (column.taskRole === 'acceptance')
    throw new ColumnFailure('invalid_definition', '验收结果仅可由用户填写。');
  return {
    layout: {
      ...layout,
      columns: layout.columns.map(c => {
        if (c.columnId !== column.columnId) return c;
        const updated = { ...c };
        if (request.agentEditable) delete updated.agentEditable;
        else updated.agentEditable = false;
        return updated;
      }),
    },
    result: { columnId: column.columnId, changeId: null },
    changed: (column.agentEditable !== false) !== request.agentEditable,
  };
}
