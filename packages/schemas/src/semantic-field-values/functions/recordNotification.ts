import type {
  RecordNotificationFact,
  SemanticRecordNotification,
} from '../definitions/recordNotification';

export const RECORD_NOTIFICATION_ROW_LIMIT = 100;

/** 同一行写多个格只计一次；第 101 个不同行出现后只保留容器身份。 */
export function recordNotification(
  projectId: string,
  container: string | null,
  definitionChanged: boolean,
  facts: Iterable<RecordNotificationFact>
): SemanticRecordNotification | null {
  const rows = new Map<string, Set<string> | null>();
  for (const { projectId: project, containerId, rowId } of facts) {
    if (project !== projectId || (container !== null && container !== containerId)) continue;
    const ids = rows.get(containerId);
    if (ids === null) continue;
    if (rowId === null) rows.set(containerId, null);
    else {
      const distinct = ids ?? new Set<string>();
      distinct.add(rowId);
      rows.set(containerId, distinct.size > RECORD_NOTIFICATION_ROW_LIMIT ? null : distinct);
    }
  }
  if (!definitionChanged && !rows.size) return null;
  return {
    projectId,
    definitionChanged,
    containers: Array.from(rows, ([containerId, ids]) => ({
      containerId,
      rowIds: ids && [...ids],
    })),
  };
}
