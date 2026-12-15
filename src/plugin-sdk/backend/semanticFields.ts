import { pluginMigrationConnection } from '../../features/plugins/infrastructure/sqlite/plugin-migration.runner';
import { currentActionActor } from 'src/domains/action-ledger';
import { listFormatOwnershipRecords } from '../../app-hosts/linnya/plugin-registry/formatOwnershipCatalog';
import { getRegisteredBackendPluginDirectory } from '../../app-hosts/linnya/plugin-registry/registeredPluginDirectories';
import { resolvePluginWorkerEntry } from '../../app-hosts/linnya/adapters/plugin-worker-queue/functions/resolvePluginWorkerEntry';
import { workspaceSchemaWorker } from '../../app-hosts/linnya/adapters/semantic-schema-worker/schemaWorker';
import { readBackendPluginRendererContext } from './pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from './pluginRuntime';
import { publishWorkspaceDocumentUpdated, Logger } from './workspaceRuntime';
import type * as Contract from '@linnya/plugin-host-contract/backend/semanticFields';
import { documentHookConnection } from '../../app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import { createSemanticFieldPort as openFields, createRecordUniquePort as openUnique } from '../../app-hosts/linnya/application/semantic-schema';
import { runPluginRecordWrite } from '../../app-hosts/linnya/application/semantic-records/orchestration/pluginRecordActor';
import { requirePluginHostDatabase } from './pluginHostDatabase';

export type * from '@linnya/plugin-host-contract/backend/semanticFields';
export const createSemanticFieldPort: typeof Contract.createSemanticFieldPort = (
  database,
  projectId,
  tagId
) => {
  const fields = openFields(
    requirePluginHostDatabase(documentHookConnection(database) ?? pluginMigrationConnection(database) ?? database, 'Semantic fields'),
    projectId,
    tagId
  );
  function bind<Args extends unknown[], Result>(write: (...args: Args) => Result) {
    return (...args: Args) => runPluginRecordWrite(() => write(...args));
  }
  return {
    ...fields,
    create: bind(fields.create),
    remove: bind(fields.remove),
    rename: bind(fields.rename),
    setBindings: bind(fields.setBindings),
    updateOptions: bind(fields.updateOptions),
    withTypeConfirmation: (field, type, confirmation, run, numberToText, targetTagId) =>
      fields.withTypeConfirmation(field, type, confirmation, commit => run(bind(commit)), numberToText, targetTagId),
    withUndo: (change, run) => fields.withUndo(change, commit => run(bind(commit))),
    confirmType: bind(fields.confirmType),
    undo: bind(fields.undo),
  };
};

export const createRecordUniquePort: typeof Contract.createRecordUniquePort = (database, projectId, containerId) => {
  const port = openUnique(requirePluginHostDatabase(database, 'Semantic fields'), projectId, containerId);
  return { ...port, set: (...args) => runPluginRecordWrite(() => port.set(...args)) };
};

export const runRendererFieldWork: typeof Contract.runRendererFieldWork = async (
  database,
  event,
  payload
) => {
  const actor = currentActionActor();
  const context = readBackendPluginRendererContext(event);
  const pluginId = context?.pluginId;
  if (!pluginId || actor?.kind !== 'user') throw new Error('字段作业需要已绑定用户身份的界面请求');
  assertPluginRuntimeEnabled({ pluginId, pluginName: pluginId, action: '执行字段作业' });
  const artifactDirectory = getRegisteredBackendPluginDirectory(pluginId);
  if (!artifactDirectory) throw new Error('字段作业所属的插件尚未加载');
  const documentTypes = listFormatOwnershipRecords()
    .filter(file => file.pluginId === pluginId)
    .map(file => file.nodeType);
  const entryPath = resolvePluginWorkerEntry(artifactDirectory, 'dist/backend/field-work.cjs');
  const owner = workspaceSchemaWorker(requirePluginHostDatabase(database, 'Semantic fields'));
  const { pluginResult, documents } = await owner.plugin(
    { entry: 'plugin', pluginId, documentTypes, artifactDirectory, entryPath, payload },
    actor,
    context.signal
  );
  // 插件在布局事务提交后产生的文档通知必须回到拥有订阅的主线程。
  for (const document of documents) {
    try {
      publishWorkspaceDocumentUpdated(document);
    } catch (error) {
      new Logger('SemanticFields').error('字段已提交，文档通知失败', {
        documentId: document.documentId,
        error: String(error),
      });
    }
  }
  return pluginResult;
};
