import { JsonValueSchema } from '@app/schemas';
import { isStructuredStorage } from '@app/schemas/semantic-field-values';
import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordRelationTarget,
} from '@plugin/backend/semanticRecords';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import type { BaseColumn } from '../baseDocument/layout';
import { columnContext } from '../baseDocument/columns';
import { baseColumnTypes } from '../columnTypes';

const stateText = {
  active: '',
  in_trash: '（已移入回收站）',
  dangling: '（目标已删除）',
  hidden: '（不可见）',
  tag_mismatch: '（目标标签已变更）',
} satisfies Record<SemanticRecordRelationTarget['state'], string>;
export function projectRowValues(
  row: SemanticRecord,
  columns: readonly BaseColumn[],
  access: BaseRecordAccess,
  title: (edge: SemanticRecordRelationTarget) => string
) {
  const cells = Object.fromEntries(
    columns.map(
      ({ columnId }) =>
        [
          columnId,
          JsonValueSchema.parse(
            Object.prototype.hasOwnProperty.call(row.values, columnId) ? row.values[columnId] : null
          ),
        ] as const
    )
  );
  const presentation: Record<string, { text: string; sortKey: string | number | null }> = {};
  for (const col of columns) {
    const value = cells[col.columnId];
    const rule = baseColumnTypes[col.type];
    if (value === null || !isStructuredStorage(rule.storage)) continue;
    const ctx = columnContext(access, col);
    const text =
      col.type === 'relation'
        ? access.records
            .readTargets(row.id, col.columnId)
            .map(edge => `${title(edge)}${stateText[edge.state]}`)
            .join('、')
        : rule.displayText(value, ctx);
    presentation[col.columnId] = { text, sortKey: rule.sortKey(value, ctx) };
  }
  return {
    rowId: row.id,
    version: row.revision,
    cells,
    ...(Object.keys(presentation).length ? { presentation } : {}),
  };
}

export function projectRow(
  row: SemanticRecord,
  columns: readonly BaseColumn[],
  access: BaseRecordAccess,
  title: (edge: SemanticRecordRelationTarget) => string
) {
  // 清空格子也会留下来源；只查本次窗口请求的字段。
  const sources = Object.fromEntries(
    columns.map(({ columnId }) => [columnId, access.records.readCellSource(row.id, columnId)])
  );
  return { ...projectRowValues(row, columns, access, title), inTrash: row.inTrash, sources };
}

/** 行 ID 由外部传入，先核对归属。反查本身交给宿主裁剪当前项目可见的来源。 */
export function readBaseBacklinks(
  records: Pick<SemanticRecordPort, 'read' | 'readBacklinks'>,
  table: string,
  rowId?: string
) {
  if (rowId === undefined) return records.readBacklinks({ kind: 'document', id: table });
  if (records.read(rowId)?.containerId !== table) throw new Error('目标行不属于这张表。');
  return records.readBacklinks({ kind: 'record', id: rowId });
}
