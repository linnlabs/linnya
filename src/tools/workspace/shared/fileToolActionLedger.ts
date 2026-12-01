import type Database from 'better-sqlite3';

import type { ToolContext } from '../../types';
import {
  createSqliteActionLedger,
  currentActionActor,
  resolveToolWriteActor,
  type ActionActor,
  type ActionLedgerRecorder,
} from '../../../domains/action-ledger';

/** 文件工具的 Host 粗账端口；执行者取自工具上下文，没有运行编号的上下文不入账。 */
export function createFileToolActionLedger(
  context: ToolContext,
  db: Database.Database
): ActionLedgerRecorder | undefined {
  const actor = resolveFileToolActor(context);
  return actor ? createSqliteActionLedger(db).recorderFor(actor, 'coarse') : undefined;
}

/** 执行者规则见 {@link resolveToolWriteActor}：外部入口接纳的那次原始 Host 工具调用记为 external，其余记为运行。 */
function resolveFileToolActor(context: ToolContext): ActionActor | undefined {
  return resolveToolWriteActor({
    identity: context,
    entry: currentActionActor(),
    entryHostToolCallId: context.authorizedHostToolCall?.toolCallId,
  });
}

/** 可选端口按存在与否展开，避免向 resolver 传入显式 undefined。 */
export function withActionLedger(
  actionLedger: ActionLedgerRecorder | undefined
): { readonly actionLedger?: ActionLedgerRecorder } {
  return actionLedger ? { actionLedger } : {};
}
