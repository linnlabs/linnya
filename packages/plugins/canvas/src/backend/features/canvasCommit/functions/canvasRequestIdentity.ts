import { createHash } from 'node:crypto';
import type { CanvasCommitActor } from '../definitions/canvasCommit';
import type { CanvasAgentExecutor, CanvasCommitRequest } from '../../../../shared';

/** run 与工具视图不是 Agent 请求身份；同一对话重试必须命中同一回执。 */
export function canvasSourceKey(actor: CanvasCommitActor): string {
  return actor.source.kind === 'agent'
    ? canvasAgentSourceKey(actor.source.conversationId, actor.executor)
    : JSON.stringify(['user', actor.viewId]);
}
/**
 * Agent 来源键：对话，加上外部执行者。两个外部 Agent 可能进同一段 CLI 会话（用 `--conversation`
 * 接着别人的会话），执行者进键才能各自成组、各自查回执。Linnya 自己的 Agent 没有执行者，键与以前完全相同，已有组与回执不受影响。
 */
export function canvasAgentSourceKey(
  conversationId: string | null,
  executor?: CanvasAgentExecutor
): string {
  return JSON.stringify(
    executor
      ? ['agent', conversationId, executor.entry, executor.name ?? null]
      : ['agent', conversationId]
  );
}
export function canvasPayloadHash(payload: unknown): string {
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) throw new Error('canvas_payload_missing');
  return createHash('sha256').update(serialized).digest('hex');
}
export function canvasOperationsPayload(request: CanvasCommitRequest) {
  return (
    request.payloadIdentity ?? {
      kind: 'operations',
      operations: request.operations,
      ...(request.referenceBindings ? { referenceBindings: request.referenceBindings } : {}),
      ...(request.layoutGroups ? { layoutGroups: request.layoutGroups } : {}),
    }
  );
}
