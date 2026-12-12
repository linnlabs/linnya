import type Database from 'better-sqlite3';
import type { BackendPluginDocumentChange } from '@linnya/plugin-host-contract/backend/documentChange';
import { createSqliteActionLedger, type ActionActor } from 'src/domains/action-ledger';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';

export function recordPluginDocumentChange(
  db: Database.Database,
  actor: ActionActor,
  change: BackendPluginDocumentChange
): void {
  const node = readWorkspaceDocumentIdentity(db, change.documentId);
  if (!node) throw new Error(`插件登记的文档不存在：${change.documentId}`);
  // 不属于任何项目的文档没有项目概览，账本按项目组织，不记。
  if (!node.projectId) return;
  createSqliteActionLedger(db)
    .recorderFor(actor, 'fine')
    .record({ ...change, projectId: node.projectId });
}
