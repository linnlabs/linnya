import type { ProjectTrashEntry, ProjectTrashList, ProjectTrashResult } from '@app/schemas';

export function mergeTrashPage(
  entries: ProjectTrashEntry[],
  request: ProjectTrashList
): ProjectTrashResult {
  // SQLite 的 BINARY 顺序按 UTF-8 字节比较；合并时必须和两个 owner 的游标完全一致。
  entries.sort(
    (a, b) =>
      b.deletedAt - a.deletedAt ||
      (a.kind === b.kind
        ? Buffer.compare(Buffer.from(a.id), Buffer.from(b.id))
        : a.kind === 'document'
          ? -1
          : 1)
  );
  const items = entries.slice(0, request.limit);
  const last = items[items.length - 1];
  const next =
    last && entries.length > items.length
      ? {
          kind: last.kind,
          id: last.id,
          deletedAt: last.deletedAt,
          projectId: request.projectId,
          filter: request.filter ?? null,
        }
      : null;
  return { kind: 'page', items, next };
}
