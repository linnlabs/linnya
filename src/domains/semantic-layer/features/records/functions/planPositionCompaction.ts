import { generateNKeysBetween } from 'fractional-indexing';

/** 左移从头开始，右移从尾开始；每次单行修改都保序，两批之间的窗口也能正常读。 */
export function planPositionCompaction(rows: readonly { id: string; position_key: string }[]) {
  const keys = generateNKeysBetween(null, null, rows.length);
  const left: {id:string;key:string}[] = [];
  const right: typeof left = [];
  for (const [index, row] of rows.entries()) {
    const key = keys[index];
    const direction = Buffer.compare(Buffer.from(key), Buffer.from(row.position_key));
    if (direction !== 0) (direction < 0 ? left : right).push({ id: row.id, key });
  }
  return [...left, ...right.reverse()];
}
