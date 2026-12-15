import { createSqliteRecordCollection } from 'src/domains/semantic-layer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type Database from 'better-sqlite3';
import * as schemas from '@app/schemas';
import * as manifest from '@app/schemas/plugins/manifest';
import type { PluginFieldWorkerEntry } from '@linnya/plugin-host-contract/backend/semanticFields';
import type { PluginWorkspaceDocumentUpdatedPayload } from '@linnya/plugin-host-contract/backend/workspaceRuntime';
import type { ActionActor } from 'src/domains/action-ledger';
import * as semanticTags from 'src/domains/semantic-layer/infrastructure/sqlite/semanticTagProjection';
import * as workspaceDocumentProjection from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { saveWorkspaceNodeTextSnapshot } from 'src/features/workspace/infrastructure/sqlite/node-text-snapshot/nodeTextSnapshot.service';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { withScopedPluginModules } from 'src/shared/host-module-resolution/functions/withScopedPluginModules';
import { createHostSemanticLayer } from '../../application/semantic-schema/orchestration/createHostSemanticLayer';
import {
  createSemanticFieldPort,
  createRecordUniquePort,
} from '../../application/semantic-schema/orchestration/createSemanticFieldPort';
import { readDatabasePluginRuntimeState } from '../../plugin-registry/pluginRuntimeState';
import { recordPluginDocumentChange } from '../../application/run-document-changes/orchestration/recordPluginDocumentChange';
import type { SchemaWorkerInput } from './schemaWorker';

function isFieldEntry(module: unknown): module is { run: PluginFieldWorkerEntry } {
  return (
    typeof module === 'object' &&
    module !== null &&
    'run' in module &&
    typeof module.run === 'function'
  );
}

/** 只在已准入的插件制品目录解析字段、文档和布局事务所用的合同。SQL、账本和文本投影共用工作线程连接。 */
export function executePluginFieldWork(
  db: Database.Database,
  work: Extract<SchemaWorkerInput['work'], { entry: 'plugin' }>,
  actor: ActionActor,
  check: () => void,
  publishing: Int32Array<SharedArrayBuffer>
) {
  const assertEnabled = () => {
    if (readDatabasePluginRuntimeState(db, work.pluginId) !== 'enabled')
      throw new Error('插件已停用，字段作业已取消');
  };
  assertEnabled();
  let changed = false;
  const documents: PluginWorkspaceDocumentUpdatedPayload[] = [];
  const layer = createHostSemanticLayer(db);
  function transaction<T>(connection: Database.Database, write: () => T) {
    return () => {
      if (connection.inTransaction) return createWorkspaceWriteTransaction(connection, write)();
      try {
        const committed = createWorkspaceWriteTransaction(connection, () => {
          check();
          assertEnabled();
          Atomics.store(publishing, 0, 1);
          const before = layer.readDefinitionRevision();
          const result = write();
          check();
          return { result, definitionChanged: before !== layer.readDefinitionRevision() };
        })();
        changed ||= committed.definitionChanged;
        return committed.result;
      } finally {
        Atomics.store(publishing, 0, 0);
      }
    };
  }
  const modules = new Map<string, unknown>([
    ['@app/schemas', schemas],
    ['@app/schemas/plugins/manifest', manifest],
    ['@plugin/backend/workspaceDocumentProjection', workspaceDocumentProjection],
    ['@plugin/backend/semanticTags', semanticTags],
    // 字段线程没有文档钩子注册表。只开放本插件文档的记录窗口，供改型在写锁内核对记录状态。
    [
      '@plugin/backend/semanticRecords',
      {
        createSemanticRecordPort(connection: Database.Database, project: string) {
          const plugin = schemas.parsePluginManifest(
            JSON.parse(readFileSync(join(work.artifactDirectory, 'plugin.json'), 'utf8'))
          );
          if (plugin.id !== work.pluginId) throw new Error('字段作业与插件清单中的标识不一致。');
          const { readWindow } = createSqliteRecordCollection(connection, project, {
            documents: {
              read: id => workspaceDocumentProjection.readWorkspaceDocumentIdentity(connection, id),
            },
            acceptsRecords: type => !!plugin.ownedFileTypes?.some(file => file.nodeType === type),
          });
          return { readWindow };
        },
      },
    ],
    ['@plugin/backend/semanticFields', { createSemanticFieldPort, createRecordUniquePort }],
    ['@plugin/backend/workspaceWriteTransaction', { createWorkspaceWriteTransaction: transaction }],
    [
      '@plugin/backend/workspaceRuntime',
      {
        saveWorkspaceNodeTextSnapshot,
        publishWorkspaceDocumentUpdated: (event: PluginWorkspaceDocumentUpdatedPayload) =>
          documents.push(event),
      },
    ],
  ]);
  const entry: unknown = withScopedPluginModules(work.artifactDirectory, modules, () =>
    createRequire(__filename)(work.entryPath)
  );
  if (!isFieldEntry(entry)) throw new Error('插件字段线程入口缺少 run');
  const pluginResult = entry.run(db, work.payload, change =>
    recordPluginDocumentChange(db, actor, change)
  );
  // 发布已经完成时保留它的回执和通知，即使请求恰好在返回前取消。
  if (!documents.length) check();
  return { changed, result: { pluginResult, documents } };
}
