/**
 * GFM pipe table 行切分规则。
 *
 * 规则：
 * - 表格切分发生在行内解析之前，`\|` 在普通正文和行内代码里都表示单元格内容里的字面 `|`；
 * - 其余反斜杠转义（如 `\*`、`\\`）保持原样，留给后续行内解析；
 * - 只有行首与行尾是未转义的 `|` 时才视为外围边框去掉，行尾 `\|` 必须保留为单元格内容里的 `|`。
 */
export function splitPipeTableRow(line: string): string[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const rawCells: string[] = [];
  let current = '';

  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (ch === '\\' && trimmed[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (ch === '|') {
      rawCells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  rawCells.push(current);

  if (rawCells.length > 0 && rawCells[0] === '') {
    rawCells.shift();
  }
  if (rawCells.length > 0 && rawCells[rawCells.length - 1] === '') {
    rawCells.pop();
  }

  return rawCells.map(cell => cell.trim());
}

/** 判断一行中是否包含至少一个未转义的 `|`（用于区分真正的表格行与仅含 `\|` 的普通文本）。 */
export function hasUnescapedPipe(line: string): boolean {
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (ch === '\\' && line[index + 1] === '|') {
      index += 1;
      continue;
    }
    if (ch === '|') {
      return true;
    }
  }
  return false;
}

/**
 * 转义 GFM 表格单元格内容中的竖线，避免被当作列分隔符。
 * 单元格只能占一行，写出阶段对整格应用同一条规则，覆盖普通文字、行内代码、链接、公式与引用等全部行内节点。
 */
export function escapePipeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|');
}
