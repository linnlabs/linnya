import type { StructuredElement, TextStyle } from '@plugin/slides/shared';
import { resolveCellStyle, resolveGeneratedTableLayout } from './resolveGeneratedTableLayout';
import { resolveTableDefaultFills, resolveTableTextColor } from './resolveTableDefaultFills';

type Table = Extract<StructuredElement, { type: 'table' }>;

/** Yoga 只测量固有尺寸。拿到最终外框后，预览与原生编译在此按同一格线解析单元格。 */
export function resolveGeneratedTable(
  table: Table,
  box: Pick<Table['position'], 'w' | 'h'>,
  colors?: Readonly<Record<string, string>>,
  pageColor?: string,
) {
  const layout = resolveGeneratedTableLayout({
    width: box.w, height: box.h, headers: table.headers, rows: table.rows,
    fontSize: typeof table.options?.fontSize === 'number' ? table.options.fontSize : undefined,
    columnWidths: table.columnWidths, cellPadding: table.cellPadding,
  });
  const fills = resolveTableDefaultFills(colors, pageColor);
  const cells = layout.cells.map(placement => {
    const fill = placement.cell.fill ?? (placement.isHeader ? fills.header : fills.body);
    const text = resolveCellStyle(placement, layout.fontSize, layout.headerFontSize, layout.fontScale);
    const style = {
      ...text,
      color: text.color ?? resolveTableTextColor(fill, colors),
      align: text.align ?? 'left',
      valign: text.valign ?? 'middle',
    } satisfies TextStyle;
    return { ...placement, fill, style };
  });
  return { ...layout, cells };
}
