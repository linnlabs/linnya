import type { GridNormalizedBounds } from './gridSelection';

export interface GridRectBounds {
  readonly startRow: number;
  readonly endRow: number;
  readonly startCol: number;
  readonly endCol: number;
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** 只解码合法的 Unicode 标量值：超出范围会让 fromCodePoint 抛错，代理区和 0 也按原文保留。 */
function decodeNumericHtmlEntity(raw: string, radix: 16 | 10, match: string): string {
  const codePoint = Number.parseInt(raw, radix);
  if (
    !Number.isInteger(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return match;
  }
  return String.fromCodePoint(codePoint);
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, token: string) => {
    const lower = token.toLowerCase();
    if (lower.startsWith('#x')) {
      return decodeNumericHtmlEntity(lower.slice(2), 16, match);
    }
    if (lower.startsWith('#')) {
      return decodeNumericHtmlEntity(lower.slice(1), 10, match);
    }
    return NAMED_HTML_ENTITIES[lower] ?? match;
  });
}

function normalizeMatrixWidth(rows: string[][]): string[][] {
  if (rows.length === 0) return [];
  let maxCols = 0;
  for (const row of rows) {
    if (row.length > maxCols) maxCols = row.length;
  }
  if (maxCols === 0) return [];
  return rows.map(row => {
    if (row.length === maxCols) return row;
    const padded = row.slice();
    while (padded.length < maxCols) padded.push('');
    return padded;
  });
}

/**
 * 解析 RFC 4180 风格的 TSV 剪贴板文本：保留引号内换行/制表符、转义双引号、空格子、
 * 末尾空列与前导零，并把公式样文本原样视为普通字符串。
 */
export function parseTsvToMatrix(rawText: string): string[][] {
  if (rawText.length === 0) return [];

  // 电子表格软件复制时通常会在末尾附加一个单独换行；仅剥离这一个外层尾换行，不破坏带引号字段内的换行。
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      continue;
    }
    if (ch === '\t') {
      currentRow.push(field);
      field = '';
      fieldStart = true;
      continue;
    }
    if (ch === '\n') {
      // 忽略紧跟整块数据末尾的单个尾换行。
      if (i === normalized.length - 1 && currentRow.length === 0 && field.length === 0) {
        break;
      }
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = '';
      fieldStart = true;
      continue;
    }
    field += ch;
    fieldStart = false;
  }

  if (currentRow.length > 0 || field.length > 0 || rows.length === 0) {
    // 若最后一行完全是单独尾换行造成的空尾行（已由循环末尾处理），这里只推入真实末行。
    const trailingEmptyAfterNewline =
      rows.length > 0 &&
      currentRow.length === 0 &&
      field.length === 0 &&
      normalized.endsWith('\n');
    if (!trailingEmptyAfterNewline) {
      currentRow.push(field);
      rows.push(currentRow);
    }
  }

  return normalizeMatrixWidth(rows);
}

/**
 * 解析剪贴板中的 HTML 表格片段；若是本网格复制出的 `data-base-grid="1"` 表格，
 * 优先读 `data-base-raw` 无损还原未加公式保护前缀的原值。
 */
export function parseHtmlTableToMatrix(html: string): string[][] | null {
  if (!html || !/<table\b/i.test(html)) return null;
  const tableMatch = html.match(/<table\b([^>]*)>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return null;

  const isInternalTable = /\bdata-base-grid\s*=\s*["']?1["']?/i.test(tableMatch[1] ?? '');
  const tableBody = tableMatch[2] ?? '';
  const rowMatches = tableBody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  const rows: string[][] = [];

  for (const rowMatch of rowMatches) {
    const rowHtml = rowMatch[1] ?? '';
    const cellMatches = rowHtml.matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi);
    const cells: string[] = [];
    for (const cellMatch of cellMatches) {
      const attrs = cellMatch[2] ?? '';
      const inner = cellMatch[3] ?? '';
      if (isInternalTable) {
        const rawAttrMatch = attrs.match(/\bdata-base-raw\s*=\s*"([^"]*)"/i);
        if (rawAttrMatch) {
          cells.push(decodeHtmlEntities(rawAttrMatch[1]));
          continue;
        }
      }
      const withNewlines = inner
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div)>/gi, '\n')
        .replace(/<[^>]+>/g, '');
      const decoded = decodeHtmlEntities(withNewlines);
      // 仅去掉外层块级标签闭合附带的单一末尾换行，保留单元格内显式 <br> 换行。
      const cleaned =
        /<\/(p|div)>\s*$/i.test(inner) && decoded.endsWith('\n')
          ? decoded.slice(0, -1)
          : decoded;
      cells.push(cleaned);
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  if (rows.length === 0) return null;
  return normalizeMatrixWidth(rows);
}

export function parseClipboardGrid(input: {
  readonly html?: string;
  readonly text?: string;
}): string[][] {
  if (input.html) {
    const htmlMatrix = parseHtmlTableToMatrix(input.html);
    if (htmlMatrix && htmlMatrix.length > 0) {
      return htmlMatrix;
    }
  }
  return parseTsvToMatrix(input.text ?? '');
}

/**
 * 粘贴展开规则：若剪贴板是单格且用户框选了多格，则把该单格铺满整个选区；
 * 否则以当前选区左上角（或活动格）为起点按剪贴板行列数展开。
 */
export function expandPasteMatrixToTarget(input: {
  readonly matrix: readonly (readonly string[])[];
  readonly selectionBounds: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null;
  readonly activeCell: { readonly rowIndex: number; readonly columnIndex: number } | null;
}): { readonly targetBounds: GridRectBounds; readonly expandedMatrix: string[][] } | null {
  if (input.matrix.length === 0 || input.matrix[0].length === 0) return null;

  const startRow = input.selectionBounds?.startRow ?? input.activeCell?.rowIndex ?? null;
  const startCol = input.selectionBounds?.startCol ?? input.activeCell?.columnIndex ?? null;
  if (startRow === null || startCol === null) return null;

  const srcRows = input.matrix.length;
  const srcCols = input.matrix[0].length;
  const isSingleCellClipboard = srcRows === 1 && srcCols === 1;

  if (isSingleCellClipboard && input.selectionBounds) {
    const targetRows = input.selectionBounds.endRow - input.selectionBounds.startRow + 1;
    const targetCols = input.selectionBounds.endCol - input.selectionBounds.startCol + 1;
    const value = input.matrix[0][0];
    return {
      targetBounds: {
        startRow: input.selectionBounds.startRow,
        endRow: input.selectionBounds.endRow,
        startCol: input.selectionBounds.startCol,
        endCol: input.selectionBounds.endCol,
      },
      expandedMatrix: Array.from({ length: targetRows }, () =>
        Array.from({ length: targetCols }, () => value)
      ),
    };
  }

  return {
    targetBounds: {
      startRow,
      endRow: startRow + srcRows - 1,
      startCol,
      endCol: startCol + srcCols - 1,
    },
    expandedMatrix: input.matrix.map(row => row.slice()),
  };
}
