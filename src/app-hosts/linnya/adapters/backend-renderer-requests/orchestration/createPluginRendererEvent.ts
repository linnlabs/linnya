import type Database from 'better-sqlite3';
import type { BackendPluginDocumentChange, BackendPluginDocumentChangeRecorder } from '@linnya/plugin-host-contract/backend';
import { createBackendPluginRendererEvent } from '@plugin/backend/pluginIpcRuntime';
import { createSqliteActionLedger, currentActionActor, type ActionActor } from 'src/domains/action-ledger';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import type { BackendRendererRequestContext } from '../definitions/backendRendererRequest';

/**
 * 插件界面请求交给插件的事件：会话、取消信号，以及行动账本登记口。
 *
 * 执行者取注册表在入口绑定的身份（Renderer 请求是用户），在这里固定下来，插件之后的异步续写也记到同一身份；
 * 项目按文档所在的工作区节点得出，插件只给文档、部分、版本引用、计数与作者运行，因此记为细账。
 * 登记与插件写入共用同一个数据库连接，插件在自己的提交事务里调用，账本写不进去时整批回滚。
 */
export function createPluginRendererEvent(
  context: BackendRendererRequestContext,
  readDb: () => Database.Database,
): object {
  const recordDocumentChange = createRendererDocumentChangeRecorder(readDb);
  return createBackendPluginRendererEvent({
    rendererSessionId: context.rendererSessionId,
    signal: context.signal,
    // 只有注册表绑定了入口身份时才能登记；测试直接调用分发器时没有身份，改动不入账。
    ...(recordDocumentChange ? { recordDocumentChange } : {}),
  });
}

/** 历史面板和插件 IPC 都取本次入口身份，不能等到异步提交时再推测执行者。 */
export function createRendererDocumentChangeRecorder(readDb: () => Database.Database): BackendPluginDocumentChangeRecorder | undefined {
  const actor = currentActionActor();
  return actor ? change => recordPluginDocumentChange(readDb(), actor, change) : undefined;
}

function recordPluginDocumentChange(db: Database.Database, actor: ActionActor, change: BackendPluginDocumentChange): void {
  const node = new WorkspaceService(db).getNode(change.documentId);
  if (!node) throw new Error(`插件登记的文档不存在：${change.documentId}`);
  // 不属于任何项目的文档没有项目概览，账本按项目组织，不记。
  if (!node.project_id) return;
  createSqliteActionLedger(db).recorderFor(actor, 'fine').record({ ...change, projectId: node.project_id });
}
