import type { SemanticRecordPort, SemanticRecordQuery } from '@plugin/backend/semanticRecords';

export function readAt(
  records: SemanticRecordPort,
  query: SemanticRecordQuery,
  start: number,
  limit: number,
  fieldIds: readonly string[]
) {
  const location = records.locate(query, start);
  if (location.kind !== 'located') throw new Error('无法定位请求的行号。');
  if (!location.cursor) return null;
  return records.readWindow({
    query,
    fieldIds,
    limit,
    start: { kind: 'at', cursor: location.cursor },
  });
}
