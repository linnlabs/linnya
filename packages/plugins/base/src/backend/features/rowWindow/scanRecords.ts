import type {
  SemanticRecordPort,
  SemanticRecordQuery,
  SemanticRecordCursor,
} from '@plugin/backend/semanticRecords';
export function* scanRecordPages(
  records: Pick<SemanticRecordPort, 'readWindow'>,
  query: SemanticRecordQuery,
  fieldIds: readonly string[]
) {
  let cursor: SemanticRecordCursor | null = null;
  do {
    const page = records.readWindow({
      query,
      fieldIds,
      limit: 256,
      start: cursor ? { kind: 'after', cursor } : undefined,
    });
    if (page.kind !== 'page') throw new Error('读取记录窗口时数据已变化。');
    yield page;
    cursor = page.hasNext ? page.last : null;
  } while (cursor);
}

export function* scanRecords(
  records: Pick<SemanticRecordPort, 'readWindow'>,
  query: SemanticRecordQuery,
  fieldIds: readonly string[]
) {
  for (const page of scanRecordPages(records, query, fieldIds)) yield* page.rows;
}
