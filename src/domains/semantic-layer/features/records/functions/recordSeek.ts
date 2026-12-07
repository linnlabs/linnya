export interface RecordOrderColumn {
  readonly sql: string;
  readonly desc: boolean;
}
export type RecordSqlValue = string | number;

export function orderSql(columns: readonly RecordOrderColumn[], reverse = false) {
  return columns.map(c => `${c.sql} ${c.desc !== reverse ? 'DESC' : 'ASC'}`).join(',');
}
/** 方向相同的末尾列用行值比较一次定位。混合方向按并列前缀分段，各段互斥且直接从复合索引下界起读。 */
export function recordSeek(
  columns: readonly RecordOrderColumn[],
  values: readonly RecordSqlValue[],
  reverse: boolean,
  include: boolean
) {
  const ranges: { sql: string; params: RecordSqlValue[] }[] = [];
  let end = columns.length;
  while (end > 0) {
    let start = end - 1;
    while (start > 0 && columns[start - 1].desc === columns[end - 1].desc) start--;
    const keys = columns.slice(start, end).map(c => c.sql);
    const op =
      (columns[start].desc !== reverse ? '<' : '>') +
      (include && end === columns.length ? '=' : '');
    const terms = columns.slice(0, start).map(c => `${c.sql}=?`);
    terms.push(`(${keys.join(',')}) ${op} (${keys.map(() => '?').join(',')})`);
    ranges.push({ sql: terms.join(' AND '), params: values.slice(0, end) });
    end = start;
  }
  return ranges;
}
