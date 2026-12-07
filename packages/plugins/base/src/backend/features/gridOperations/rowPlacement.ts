import type {
  SemanticRecordPort,
  SemanticRecordCursor,
  SemanticRecordWindowResult,
} from '@plugin/backend/semanticRecords';
import { InputFailure, nextAppendKey } from '../recordWrites/prepareChange';

// 合同允许 CLI 提供任意非空位置键，不能假设历史键来自同一种序号生成器。
function between(lower: string, upper: string | null) {
  const appended = nextAppendKey(lower);
  if (upper === null || Buffer.compare(Buffer.from(appended), Buffer.from(upper)) < 0)
    return appended;
  if (!upper.startsWith(lower)) return lower + 'U';
  const suffix = upper.slice(lower.length);
  let prefix = lower;
  for (const char of suffix) {
    const code = char.codePointAt(0);
    if (code !== undefined && code > 1 && !(char === ' ' && prefix.length + 1 < upper.length)) {
      // 中点后留尾数，连续插在表头或同一行后不会几次就耗尽前缀间隙。
      const floor = code > 32 ? 32 : 1;
      return prefix + String.fromCodePoint(Math.min(126, Math.floor((floor + code) / 2))) + 'U';
    }
    prefix += char;
  }
  if (suffix.length > 1) return lower + suffix.slice(0, -1);
  // 相邻键完全相同（由 ID 打破平局）或无可用间隙时不能保证精确落位。
  throw new InputFailure('position_unavailable', '相邻记录的位置键没有间隙，无法在这里插入。');
}
export function positionAfter(
  records: SemanticRecordPort,
  containerId: string,
  afterRowId: string | null,
  movingId?: string
) {
  if (movingId === afterRowId)
    throw new InputFailure('invalid_position', '不能把一行移到自己之后。');
  let lower: string | null = afterRowId === null ? '' : null;
  let after: SemanticRecordCursor | null = null;
  do {
    const page: SemanticRecordWindowResult = records.readWindow({
      query: { containerId, sort: { kind: 'manual' } },
      fieldIds: [],
      limit: 256,
      start: after ? { kind: 'after', cursor: after } : undefined,
    });
    if (page.kind !== 'page') throw new InputFailure('order_changed', '行序已变化，请刷新后重试。');
    for (const row of page.rows) {
      if (row.id === movingId) continue;
      if (lower !== null) return between(lower, row.positionKey);
      if (row.id === afterRowId) lower = row.positionKey;
    }
    after = page.hasNext ? page.last : null;
  } while (after);
  if (lower === null) throw new InputFailure('record_unavailable', '指定的前一行已不在这张表。');
  return between(lower, null);
}
