import type {
  SemanticRecordPort,
  SemanticRecordCursor,
  SemanticRecordObjectRef,
} from '@plugin/backend/semanticRecords';
import type { BaseView } from '../../../shared/definitions/view';

/** 宿主保证复制保留手动顺序（含相同位置键的相对次序）。只为筛选实际点名的本表活动行定位，不展开行的单元格。 */
export function copiedFilterTarget(
  records: SemanticRecordPort,
  views: readonly BaseView[],
  source: string,
  destination: string
) {
  const pending = new Set<string>();
  for (const { filter } of views) {
    if (!('terms' in filter)) continue;
    for (const term of filter.terms.flatMap(t => ('terms' in t ? t.terms : [t]))) {
      if (term.kind === 'references' && term.target.kind === 'record') pending.add(term.target.id);
    }
  }
  for (const id of pending) {
    const row = records.read(id);
    if (row?.containerId !== source || row.inTrash) pending.delete(id);
  }
  const mapped = new Map<string, string>();
  let cursor: SemanticRecordCursor | null = null,
    offset = 0;
  while (pending.size) {
    const page = records.readWindow({
      query: { containerId: source, sort: { kind: 'manual' } },
      fieldIds: [],
      limit: 256,
      start: cursor ? { kind: 'after', cursor } : undefined,
    });
    if (page.kind !== 'page') throw new Error('无法定位来源视图中的关系目标。');
    for (const [i, row] of page.rows.entries())
      if (pending.delete(row.id)) {
        const query = { containerId: destination, sort: { kind: 'manual' } } as const;
        const anchor = records.locate(query, offset + i);
        if (anchor.kind !== 'located' || !anchor.cursor)
          throw new Error('找不到副本视图中的关系目标。');
        const result = records.readWindow({
          query,
          fieldIds: [],
          limit: 1,
          start: { kind: 'at', cursor: anchor.cursor },
        });
        if (result.kind !== 'page' || !result.rows[0])
          throw new Error('无法读取副本视图中的关系目标。');
        mapped.set(row.id, result.rows[0].id);
      }
    if (!page.hasNext) break;
    offset += page.rows.length;
    cursor = page.last;
  }
  return (target: SemanticRecordObjectRef): SemanticRecordObjectRef =>
    target.kind === 'record'
      ? { ...target, id: mapped.get(target.id) ?? target.id }
      : target.id === source
        ? { ...target, id: destination }
        : target;
}
