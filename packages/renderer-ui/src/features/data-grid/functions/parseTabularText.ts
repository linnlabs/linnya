import type { DataGridPasteBlock } from '../definitions/dataGrid';

/**
 * 把剪贴板里的表格文字（Excel、Numbers、Google 表格复制出来的制表符分隔文本）拆成行与格。
 *
 * - 行用换行分隔，格用制表符分隔；末尾多出的一个空行（表格软件复制时总会带上）丢掉。
 * - 含换行或制表符的格子会被表格软件包在双引号里，内部的双引号写成两个；这里按同样规则还原。
 * 只有一格、且不含制表符与换行时返回 null：交给输入框按普通文字粘贴。
 */
export function parseTabularText(text: string): DataGridPasteBlock | null {
  if (!/[\t\r\n]/.test(text)) return null;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let index = 0;
  let quoted = false;

  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 2; continue; }
      if (char === '"') { quoted = false; index += 1; continue; }
      cell += char;
      index += 1;
      continue;
    }
    if (char === '"' && cell === '') { quoted = true; index += 1; continue; }
    if (char === '\t') { row.push(cell); cell = ''; index += 1; continue; }
    if (char === '\r' || char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
      continue;
    }
    cell += char;
    index += 1;
  }
  // 末尾没有换行时，最后一行还在缓冲里；以换行结尾时缓冲为空，不追加空行。
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.length > 0 ? rows : null;
}
