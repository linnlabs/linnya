import type {
  SemanticRecordPort,
  SemanticRecordCursor,
  SemanticRecordWindowResult,
} from '@plugin/backend/semanticRecords';
import { InputFailure, nextAppendKey, lastPositionKey } from '../recordWrites/prepareChange';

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
  return null;
}
function placementGap(
  records: SemanticRecordPort,
  containerId: string,
  afterRowId: string | null,
  moving: ReadonlySet<string>
) {
  if (afterRowId !== null && moving.has(afterRowId))
    throw new InputFailure('invalid_position', '请选择一条未选中的记录作为移动位置。');
  const query = { containerId, sort: { kind: 'manual' as const } };
  let lower = '';
  let after: SemanticRecordCursor | null = null;
  if (afterRowId !== null) {
    const anchor = records.read(afterRowId);
    const located = records.locateRow(query, afterRowId);
    if (!anchor || located.kind !== 'located' || !located.cursor)
      throw new InputFailure('record_unavailable', '指定的前一条记录已不在这张表中。');
    lower = anchor.positionKey;
    after = located.cursor;
  }
  do {
    const page: SemanticRecordWindowResult = records.readWindow({
      query,
      fieldIds: [],
      limit: Math.min(256, moving.size + 1),
      start: after ? { kind: 'after', cursor: after } : undefined,
    });
    if (page.kind !== 'page') throw new InputFailure('order_changed', '记录顺序已改变，请刷新后重试。');
    for (const row of page.rows) {
      if (moving.has(row.id)) continue;
      return { lower, upper: row.positionKey };
    }
    after = page.hasNext ? page.last : null;
  } while (after);
  return { lower, upper: null };
}

export function positionForDuplicate(
  records: SemanticRecordPort,
  containerId: string,
  sourceId: string
) {
  const { lower, upper } = placementGap(records, containerId, sourceId, new Set());
  // 复制要保留内容；历史相邻键不可分时追加到表尾，不调整其他行的位置。
  return between(lower, upper) ?? nextAppendKey(lastPositionKey(records, containerId));
}

export function positionsAfter(
  records: SemanticRecordPort,
  containerId: string,
  afterRowId: string | null,
  moving: ReadonlySet<string>
) {
  // 同一块只扫描一次手动行序。先排除所有待移动行，再在同一对邻居之间按输入次序分配位置。
  const gap = placementGap(records, containerId, afterRowId, moving);
  let lower = gap.lower;
  return Array.from({ length: Math.max(1, moving.size) }, () => {
    const next = between(lower, gap.upper);
    if (next === null)
      throw new InputFailure('position_unavailable', '无法在这两条记录之间插入，请选择其他位置。');
    lower = next;
    return lower;
  });
}
