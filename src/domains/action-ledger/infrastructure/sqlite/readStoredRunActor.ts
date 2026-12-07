import type Database from 'better-sqlite3';
import type { ActionActor, ActionRunActor } from '../../definitions/actionLedger';
import { resolveToolRunActor } from '../../functions/resolveToolRunActor';

const MAX_DEPTH = 64;

/**
 * 只拿到运行编号的入口（Shell 里的 `linnya` 命令）按运行记录找出父运行和根运行。
 * 编号来自 Host 冻结的执行身份，不来自命令参数。没有运行表或找不到运行时返回空，
 * 调用方按外部入口记账；链条中断时报错，不按父运行猜根运行。
 */
export function readStoredRunActor(db: Database.Database, runId: string, conversationId: string | null, toolCallId?: string): ActionRunActor | undefined {
  const hasRuns = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'runs'").get();
  if (!hasRuns) return undefined;
  const select = db.prepare<[string], { parent_run_id: string | null }>('SELECT parent_run_id FROM runs WHERE id = ?');
  const first = select.get(runId);
  if (!first) return undefined;
  let rootRunId = runId;
  let parent = first.parent_run_id;
  for (let depth = 0; parent; depth += 1) {
    if (depth >= MAX_DEPTH) throw new Error(`运行 ${runId} 的父运行链过长`);
    const row = select.get(parent);
    if (!row) throw new Error(`运行 ${runId} 的父运行 ${parent} 不存在，不能确定根运行`);
    rootRunId = parent;
    parent = row.parent_run_id;
  }
  return resolveToolRunActor({
    runId,
    rootRunId,
    parentToolCallId: toolCallId,
    ...(first.parent_run_id ? { parentRunId: first.parent_run_id } : {}),
    ...(conversationId ? { conversationId } : {}),
  });
}

/**
 * Shell 里的 `linnya` 命令（内建命令与插件命令）写入记到谁名下：按 Host 冻结的运行编号找出的运行；
 * 没有运行表或找不到运行记录时按外部入口记。
 */
export function readStoredCommandActor(db: Database.Database, runId: string, conversationId: string | null, toolCallId?: string): ActionActor {
  return readStoredRunActor(db, runId, conversationId, toolCallId) ?? { kind: 'external' };
}

/**
 * 作者运行所在的根运行与对话（用户批准某次运行留下的待确认改动时用），按运行记录查出。
 * 运行记录已随对话删除时返回空：改动仍记作者运行编号，只是按运行和对话查不到这一条。
 */
export function readStoredRunScope(
  db: Database.Database,
  runId: string,
): { readonly rootRunId: string; readonly conversationId: string | null } | undefined {
  const actor = readStoredRunActor(db, runId, null);
  if (!actor) return undefined;
  const row = db.prepare<[string], { conversation_id: string }>('SELECT conversation_id FROM runs WHERE id = ?').get(runId);
  return { rootRunId: actor.rootRunId, conversationId: row?.conversation_id ?? null };
}
