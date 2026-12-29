import { defaultTextMeasureService } from '@linnya/text-measurement-core';
import { resolveLineHeightEm } from '@plugin/slides/shared/textLayout';
import type { TableCell, TextStyle } from '@plugin/slides/shared/deckSpec';
import { buildTableColumnWidths, estimateTableDensity } from '../../visual/presentationVisualDefaults';
import type {
  GeneratedTableCell, GeneratedTableCellPadding, GeneratedTableLayout, GeneratedTableLayoutInput,
} from '../definitions/generatedTableLayout';

/**
 * 生成表格的固有尺寸与格线唯一 owner。Yoga、RenderModel、PPTX 消费同一规则。
 * 测量复用 portable 文本引擎；它是确定性估算，不冒充 Host 最终字形测量。
 */
export function resolveGeneratedTableLayout(input: GeneratedTableLayoutInput): GeneratedTableLayout {
  const cells = placeCells(input);
  const columnCount = countPlacedColumns(cells);
  const rowCount = cells.reduce((max, cell) => Math.max(max, cell.row + cell.rowSpan), 1);
  if (input.columnWidths && input.columnWidths.length !== columnCount) {
    // 准入入口已按同一套占位规则校验；走到这里说明调用方绕过了准入。
    throw new Error(`Table.columnWidths 需要 ${columnCount} 个数，实际 ${input.columnWidths.length} 个。`);
  }
  // 样式不依赖最终高度，否则 auto-height 会在测量与物化之间产生循环定义。
  const dense = estimateTableDensity(input.headers, input.rows) > 110 || rowCount >= 5;
  const fontSize = input.fontSize ?? (dense ? 9.5 : 11);
  const headerFontSize = fontSize + 0.5;
  const automaticPadding = dense ? 0.03 : 0.05;
  const padding: GeneratedTableCellPadding = {
    x: input.cellPadding?.x ?? automaticPadding,
    y: input.cellPadding?.y ?? automaticPadding,
  };
  const naturalColumns = Array.from({ length: columnCount }, () => padding.x * 2);
  for (const placement of cells) {
    const style = resolveCellStyle(placement, fontSize, headerFontSize);
    const measured = measureCell(placement.cell.text, style, 1, padding, 'none');
    const required = measured.maxLineWidthInches + padding.x * 2;
    growSpan(naturalColumns, placement.column, placement.colSpan, required);
  }
  const width = input.width ?? sum(naturalColumns);
  // 作者给了比例就只按比例分宽，不再叠加内容权重；表格宽度仍按原规则决定。
  const columns = input.columnWidths
    ? [...input.columnWidths]
    : buildTableColumnWidths(width, input.headers, input.rows)
      ?? Array.from({ length: columnCount }, () => width / columnCount);
  // 比例归一到盒宽；同时消除旧列宽三位小数舍入的累计误差，格线总宽严格等于表格盒宽。
  const columnTotal = sum(columns);
  if (columnTotal > 0) columns.forEach((value, index) => { columns[index] = value * width / columnTotal; });
  const naturalRows = Array.from({ length: rowCount }, () => padding.y * 2);
  for (const placement of cells) {
    const style = resolveCellStyle(placement, fontSize, headerFontSize);
    const cellWidth = sum(columns.slice(placement.column, placement.column + placement.colSpan));
    const required = measureCell(placement.cell.text, style, cellWidth, padding, 'word').totalHeightInches;
    growSpan(naturalRows, placement.row, placement.rowSpan, required);
  }
  if (input.headers?.length) naturalRows[0] = Math.max(naturalRows[0], dense ? 0.28 : 0.32);
  const naturalHeight = sum(naturalRows);
  const height = input.height ?? naturalHeight;
  // 显式尺寸由作者拥有。压缩时同比缩放全部行，禁止首行 0 高、正文越出盒子的局部下限。
  // 有富余空间时分给正文，短表头不应因为整个表格变高而占据半张表。
  const firstExpandableRow = input.headers?.length && rowCount > 1 ? 1 : 0;
  const extraPerRow = (height - naturalHeight) / (rowCount - firstExpandableRow);
  const rows = naturalRows.map((value, index) => height < naturalHeight
    ? value * height / naturalHeight
    : value + (index >= firstExpandableRow ? extraPerRow : 0));
  // PowerPoint 表格不执行 normAutofit：行高放不下时撑高行、整张表越出盒子，预览却按缩字放进去。
  // 压缩时把字号与内边距按同一比例写定，预览与导出拿到同一组字号，过小的字号由 inspect 报告。
  const fontScale = height < naturalHeight ? height / naturalHeight : 1;
  return {
    columns, rows, cells, width, height, fontScale,
    fontSize: scaleTableFontSize(fontSize, fontScale),
    headerFontSize: scaleTableFontSize(headerFontSize, fontScale),
    padding: { x: padding.x * fontScale, y: padding.y * fontScale },
  };
}

/** 表格占据的列数：与布局相同的合并单元格占位规则，供准入入口校验 `columnWidths` 个数。 */
export function countGeneratedTableColumns(input: Pick<GeneratedTableLayoutInput, 'headers' | 'rows'>): number {
  return countPlacedColumns(placeCells(input));
}

function countPlacedColumns(cells: readonly GeneratedTableCell[]): number {
  return cells.reduce((max, cell) => Math.max(max, cell.column + cell.colSpan), 1);
}

/** 单元格声明字号与表格压缩比例的乘积；向下取到 0.1pt，保证不比行高要求的大。 */
function scaleTableFontSize(fontSize: number, fontScale: number): number {
  return fontScale >= 1 ? fontSize : Math.floor(fontSize * fontScale * 10) / 10;
}

function placeCells(input: Pick<GeneratedTableLayoutInput, 'headers' | 'rows'>): GeneratedTableCell[] {
  const cells: GeneratedTableCell[] = [];
  const occupied: Set<number>[] = [];
  const sourceRows: TableCell[][] = input.headers?.length
    ? [input.headers.map(text => ({ text })), ...input.rows]
    : input.rows;
  for (const [row, sourceCells] of sourceRows.entries()) {
    let column = 0;
    for (const cell of sourceCells) {
      const colSpan = cell.colspan ?? 1;
      const rowSpan = cell.rowspan ?? 1;
      // 后续行跳过上方 rowspan 占据的列；不能只在每一行从 0 累加 colspan。
      while (Array.from({ length: colSpan }, (_, offset) => column + offset)
        .some(candidate => occupied[row]?.has(candidate))) column += 1;
      cells.push({ cell, row, column, rowSpan, colSpan, isHeader: Boolean(input.headers?.length) && row === 0 });
      for (let r = row; r < row + rowSpan; r += 1) {
        const rowOccupancy = occupied[r] ?? new Set<number>();
        occupied[r] = rowOccupancy;
        for (let c = column; c < column + colSpan; c += 1) rowOccupancy.add(c);
      }
      column += colSpan;
    }
  }
  return cells;
}

/** 压缩后的表级字号已经缩放，只有作者显式指定的格内字号需要应用比例。 */
export function resolveCellStyle(
  cell: GeneratedTableCell, fontSize: number, headerFontSize: number, fontScale = 1,
): TextStyle & { fontSize: number } {
  const localSize = cell.cell.style?.fontSize;
  return {
    bold: cell.isHeader || undefined, ...cell.cell.style,
    fontSize: localSize != null ? scaleTableFontSize(localSize, fontScale) : cell.isHeader ? headerFontSize : fontSize,
  };
}

function measureCell(
  text: string,
  style: TextStyle & { fontSize: number },
  width: number,
  padding: GeneratedTableCellPadding,
  wrap: 'word' | 'none',
) {
  return defaultTextMeasureService.measure({
    paragraphs: [{ text }],
    style: {
      fontSizePt: style.fontSize,
      fontFamily: style.fontFamily,
      bold: style.bold,
      italic: style.italic,
      letterSpacingPt: style.letterSpacing,
      lineHeightMultiplier: resolveLineHeightEm(style.lineSpacing, style.fontSize),
    },
    box: { widthInches: width, wrap, padding: { top: padding.y, right: padding.x, bottom: padding.y, left: padding.x } },
    sourceKind: 'generated',
  });
}

function growSpan(sizes: number[], start: number, span: number, required: number): void {
  const current = sum(sizes.slice(start, start + span));
  if (required <= current) return;
  const addition = (required - current) / span;
  for (let index = start; index < start + span; index += 1) sizes[index] += addition;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
