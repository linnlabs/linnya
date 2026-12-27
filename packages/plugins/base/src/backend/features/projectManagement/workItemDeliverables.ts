import type { ProjectWorkItemDeliverable } from '@plugin/backend/pluginContribution';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import type { HandoffReceipt } from '../tasks/handoffs';

/** 目标和顺序以交付时为准，标题、归属和回收状态以本次读取为准。同一张表的多条记录只列一次。 */
export function projectDeliverables(
  db: PluginSqliteDatabasePort, projectId: string, records: SemanticRecordPort, outputs: HandoffReceipt['outputs']
): ProjectWorkItemDeliverable[] {
  const documents = new Map<string, ProjectWorkItemDeliverable>();
  for (const { target, table } of outputs) {
    const id = target.kind === 'document' ? target.id : table?.id ?? records.read(target.id)?.containerId;
    if (!id || documents.has(id)) continue;
    const node = readWorkspaceDocumentIdentity(db, id);
    if (node?.projectId === projectId && node.deletedAt === null && node.nodeType !== 'folder') {
      documents.set(id, { documentId: id, title: node.name, documentType: node.nodeType });
    }
  }
  return [...documents.values()];
}
