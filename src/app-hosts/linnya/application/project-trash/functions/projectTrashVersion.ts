import { createHash } from 'node:crypto';
import type { ProjectTrashRestore } from '@app/schemas';

/** 两个 owner 按稳定 ID 交付快照；同数量的替换及同毫秒的重复删除都是另一个预览。 */
export function projectTrashVersion(
  projectId: string,
  item: ProjectTrashRestore['item'] | null,
  nodes: readonly { id: string; parentId: string | null; generation: string | number }[],
  records: readonly { id: string; container_id: string; changed_revision: number; content_revision: number | null }[]
) {
  const hash = createHash('sha256').update(JSON.stringify([projectId, item?.kind, item?.id]));
  for (const n of nodes) hash.update(JSON.stringify(['document', n.id, n.parentId, n.generation]));
  for (const r of records)
    hash.update(JSON.stringify(['record', r.id, r.container_id, r.changed_revision,r.content_revision]));
  return hash.digest('hex');
}
