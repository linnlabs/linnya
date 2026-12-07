import type { RecordAnchor } from './recordCursor';

/** SQLite 的表达式排序键要先给出连续范围，再对并列值比较 ID，才会从游标起扫。 */
export function recordSeek(key: string, id: string, desc: boolean, reverse: boolean, anchor: RecordAnchor, include: boolean) {
  const [value, rowId] = anchor;
  const byId = reverse ? '<' : '>';
  if (value === null) return { sql: `${id} ${byId}${include ? '=' : ''} ?`, params: [rowId] };
  const byValue = desc !== reverse ? '<' : '>';
  return { sql: `${key} ${byValue}= ? AND (${key} ${byValue} ? OR (${key} = ? AND ${id} ${byId}${include ? '=' : ''} ?))`,
    params: [value, value, value, rowId] };
}
