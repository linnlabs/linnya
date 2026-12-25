const SINGLE_ROW_LIMIT = 10;
const WRAPPED_COLUMNS = 8;

/** 十格以内排一行；更多时每行八格，各处色板的宽度因此一致。 */
export function colorSwatchColumns(count: number): number {
  return count <= SINGLE_ROW_LIMIT ? count : WRAPPED_COLUMNS;
}

/**
 * 方向键在色块间移动后的位置。返回 null 表示这个键不归色板处理：
 * 停在第一列按左键时交还给外层，子菜单里的色板才能用左键退回上一级。
 */
export function moveColorSwatchIndex(
  key: string,
  index: number,
  count: number,
  columns: number,
): number | null {
  switch (key) {
    case 'ArrowLeft':
      return index % columns === 0 ? null : index - 1;
    case 'ArrowRight':
      return Math.min(index + 1, count - 1);
    case 'ArrowUp':
      return index - columns >= 0 ? index - columns : index;
    case 'ArrowDown':
      return index + columns < count ? index + columns : index;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
