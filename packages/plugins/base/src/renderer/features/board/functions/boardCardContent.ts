import { isSystemColumn, type BaseWindowRow } from '@plugin/base/shared';
import {
  resolveCellEditorRegistration,
  type BaseGridColumn,
  type GridCellDisplayKind,
  type GridCellEditorRegistry,
  type GridTranslateFn,
} from '../../grid';
import { formatBoardMessage } from '../definitions/boardMessages';

/** 排成一行标签的字段：值本身就是短标签或人名。 */
const TAG_KINDS: ReadonlySet<GridCellDisplayKind> = new Set([
  'select',
  'multi_select',
  'status',
  'assignee',
]);
/** 单看值就懂的字段，不写字段名；数字、日期、勾选等只看值分不清，保留字段名。 */
const SELF_EVIDENT_KINDS: ReadonlySet<GridCellDisplayKind> = new Set([
  'text',
  'url',
  'email',
  'phone',
]);

export interface BoardCardFieldLayout {
  readonly lines: readonly { readonly column: BaseGridColumn; readonly showLabel: boolean }[];
  readonly tags: readonly BaseGridColumn[];
}

/**
 * 卡片正文先逐行放普通字段，再把标签类字段合成一行；两组内部都保持视图里配置的顺序。
 * 修改人不进标签行：不写字段名的人名会被当成负责人。
 */
export function layoutBoardCardFields(
  columns: readonly BaseGridColumn[],
  editorRegistry: GridCellEditorRegistry
): BoardCardFieldLayout {
  const lines: { column: BaseGridColumn; showLabel: boolean }[] = [];
  const tags: BaseGridColumn[] = [];
  for (const column of columns) {
    const kind = resolveCellEditorRegistration(editorRegistry, column.type).displayKind ?? 'text';
    if (TAG_KINDS.has(kind) && !isSystemColumn(column.type)) tags.push(column);
    else lines.push({ column, showLabel: !SELF_EVIDENT_KINDS.has(kind) });
  }
  return { lines, tags };
}

export function formatBoardCardTitle(params: {
  readonly row: BaseWindowRow | undefined;
  readonly titleColumn: BaseGridColumn | null;
  readonly editorRegistry: GridCellEditorRegistry;
  readonly translate: GridTranslateFn;
}): string {
  const { row, titleColumn, editorRegistry, translate } = params;
  if (!row) return formatBoardMessage(translate, 'base.board.loadingCard');
  if (!titleColumn) return row.rowId;
  const text = resolveCellEditorRegistration(editorRegistry, titleColumn.type)
    .formatDisplay(row.cells[titleColumn.id], {
      column: titleColumn,
      presentationText: row.presentation?.[titleColumn.id]?.text,
      translate,
    })
    .trim();
  return text || formatBoardMessage(translate, 'base.board.emptyCardTitle');
}
