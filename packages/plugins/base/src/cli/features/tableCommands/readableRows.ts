import type { BaseRecordAccess } from '../../../backend/adapters/baseHost';
import { columnContext } from '../../../backend/features/baseDocument/columns';
import type { BaseColumn } from '../../../backend/features/baseDocument/layout';
import { baseColumnTypes } from '../../../backend/features/columnTypes';
import type { BaseWindowRow } from '../../../shared/definitions/rowWindow';

type ProjectedRow = Pick<BaseWindowRow, 'cells' | 'presentation'>;

/**
 * 命令行读行时补上每个有值格子的显示文字，并给出本次所读各列的列名。
 *
 * 为什么只在命令行补：网格按选项定义自己显示，行窗口只给结构化格（关系、执行者等）带文字；
 * Agent 拿到的单选、状态、多选格只有选项 ID，试用里它为此读结构、写脚本对照选项名。
 * 界面用的行窗口不变，避免网格乐观更新时拿到过期的显示文字。
 * 原值与显示文字相同的格子（文字、网址、数字）不重复给，控制输出体积。
 */
export function withDisplayText<Row extends ProjectedRow>(
  rows: readonly Row[],
  columns: readonly BaseColumn[],
  access: BaseRecordAccess
) {
  const typed = columns.map(col => ({
    col,
    context: columnContext(access, col),
    rule: baseColumnTypes[col.type],
  }));
  return {
    columnLabels: Object.fromEntries(columns.map(col => [col.columnId, col.label])),
    rows: rows.map(row => {
      const presentation = { ...row.presentation };
      for (const { col, context, rule } of typed) {
        const value = row.cells[col.columnId];
        if (value === undefined || value === null || presentation[col.columnId]) continue;
        const text = rule.displayText(value, context);
        if (typeof value !== 'object' && String(value) === text) continue;
        presentation[col.columnId] = { text, sortKey: rule.sortKey(value, context) };
      }
      return Object.keys(presentation).length ? { ...row, presentation } : row;
    }),
  };
}
