import type Database from 'better-sqlite3';

import type { ToolContext } from '../../types';
import {
  createSqliteActionLedger,
  currentActionActor,
  resolveToolWriteActor,
  type ActionActor,
  type ActionLedgerRecorder,
} from '../../../domains/action-ledger';

/**
 * 文件工具交给文档 provider 的两个账本端口，执行者都取自工具上下文：
 * - `actionLedger`：Host 分发口的粗账，provider 成功写入后记一条；
 * - `pluginDocumentChangeLedger`：交给插件在自己的提交事务里登记的细账，可带版本引用。
 *   插件登记过细账后，同一调用同一文档的粗账由账本自动跳过，不会记两次。
 * 没有运行编号的上下文不入账，两者都省略。
 */
export interface FileToolActionLedgers {
  readonly actionLedger?: ActionLedgerRecorder;
  readonly pluginDocumentChangeLedger?: ActionLedgerRecorder;
}

export function createFileToolActionLedgers(
  context: ToolContext,
  db: Database.Database
): FileToolActionLedgers {
  const actor = resolveFileToolActor(context);
  if (!actor) return {};
  const ledger = createSqliteActionLedger(db);
  return {
    actionLedger: ledger.recorderFor(actor, 'coarse'),
    pluginDocumentChangeLedger: ledger.recorderFor(actor, 'fine'),
  };
}

/** 执行者规则见 {@link resolveToolWriteActor}：外部入口接纳的那次原始 Host 工具调用记为 external，其余记为运行。 */
function resolveFileToolActor(context: ToolContext): ActionActor | undefined {
  return resolveToolWriteActor({
    identity: context,
    entry: currentActionActor(),
    entryHostToolCallId: context.authorizedHostToolCall?.toolCallId,
  });
}
