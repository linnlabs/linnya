/** 引号内的换行和引号属于单元格；不能先按行拆分再补引号。 */
export function parseCsv(input: string) {
  const text = input.replace(/^\uFEFF/u, '');
  const lines: string[][] = [];
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false,
    pending = false;
  const cell = () => {
    row.push(value);
    value = '';
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    pending = true;
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (ch === ',') cell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      cell();
      lines.push(row);
      row = [];
      pending = false;
    } else if (ch === '"' && !closed && !value) quoted = true;
    else if (closed || ch === '"') throw new Error(`CSV 第 ${lines.length + 1} 行引号无效。`);
    else value += ch;
  }
  if (quoted) throw new Error('CSV 引号未闭合。');
  if (pending) {
    cell();
    lines.push(row);
  }
  const names = lines.shift();
  if (!names?.length || names.some(name => !name.trim()) || new Set(names).size !== names.length)
    throw new Error('CSV 需要非空且唯一的列名。');
  const wrong = lines.findIndex(r => r.length !== names.length);
  if (wrong >= 0) throw new Error(`CSV 第 ${wrong + 2} 行的列数与表头不符。`);
  return { names, rows: lines };
}
export function csvLine(row: readonly string[]) {
  return (
    row.map(s => (/[",\r\n]/u.test(s) || s === '' ? `"${s.replace(/"/gu, '""')}"` : s)).join(',') +
    '\r\n'
  );
}
