import { JsonValueSchema } from '@app/schemas';
import { isStructuredStorage } from '@app/schemas/semantic-field-values';
import type {
  SemanticRecord,
  SemanticRecordPort,
  SemanticRecordRelationTarget,
} from '@plugin/backend/semanticRecords';
import type { BaseCellPresentation } from '../../../shared/definitions/rowWindow';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import type { BaseColumn } from '../baseDocument/layout';
import { columnContext } from '../baseDocument/columns';
import { baseColumnTypes } from '../columnTypes';

/** 关系目标不再活动时附在标题后的说明；任务回执的前置、产出说明也用这一份。 */
export const relationStateText = {
  active: '',
  in_trash: '（已移入回收站）',
  dangling: '（目标已删除）',
  hidden: '（不可见）',
  tag_mismatch: '（目标标签已变更）',
} satisfies Record<SemanticRecordRelationTarget['state'], string>;
/** 仅格式化展示投影，原数值仍用于排序、编辑及 CSV；单位后缀不会缩放数值。 */
export function formatNumberCell(value: number, settings: NonNullable<BaseColumn['settings']>) {
  const { prefix = '', suffix = '', decimalPlaces, useGrouping = false } = settings;
  const precision =
    decimalPlaces === undefined
      ? { maximumSignificantDigits: 21 }
      : { minimumFractionDigits: decimalPlaces, maximumFractionDigits: decimalPlaces };
  return prefix + new Intl.NumberFormat('en-US', { useGrouping, ...precision }).format(value) + suffix;
}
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
  const presentation: Record<string, BaseCellPresentation> = {};
  for (const col of columns) {
    const value = cells[col.columnId];
    const rule = baseColumnTypes[col.type];
    if (col.type === 'number' && typeof value === 'number' && col.settings) {
      presentation[col.columnId] = { text: formatNumberCell(value, col.settings), sortKey: value };
      continue;
    }
    if (value === null || !isStructuredStorage(rule.storage)) continue;
    const ctx = columnContext(access, col);
    const sortKey = rule.sortKey(value, ctx);
    if (col.type === 'relation') {
      const relationItems = access.records.readTargets(row.id, col.columnId).map(edge => ({
        ...edge.target,
        title: `${title(edge)}${relationStateText[edge.state]}`,
        inTrash: edge.state === 'in_trash' || edge.state === 'dangling',
      }));
      presentation[col.columnId] = {
        relationItems,
        text: relationItems.map(item => item.title).join('、'),
        sortKey,
      };
    } else {
      presentation[col.columnId] = { text: rule.displayText(value, ctx), sortKey };
    }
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
  title: (edge: SemanticRecordRelationTarget) => string,
  sourcesByRow: ReturnType<SemanticRecordPort['readCellSources']>
) {
  // 清空格子也会留下来源；只查本次窗口请求的字段。
  const sources = Object.fromEntries(
    columns.map(({ columnId }) => [columnId, sourcesByRow.get(row.id)?.get(columnId) ?? null])
  );
  return { ...projectRowValues(row, columns, access, title), inTrash: row.inTrash, sources };
}
