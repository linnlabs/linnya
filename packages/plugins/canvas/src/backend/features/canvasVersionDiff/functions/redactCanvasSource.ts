import type { CanvasSource } from '../../../../shared';
import type { CanvasDiffRedactedActor } from '../definitions/canvasVersionDiff';

/** 对版本 Diff 中的创建者/修改者身份执行与 `changes` 同等的脱敏规则，绝不暴露 conversationId 或 runId。 */
export function redactCanvasSource(
  source: CanvasSource,
  viewerConversationId?: string
): CanvasDiffRedactedActor {
  if (source.kind === 'user') return { kind: 'user' };
  const currentConversation =
    typeof viewerConversationId === 'string' &&
    viewerConversationId.length > 0 &&
    source.conversationId === viewerConversationId;
  return { kind: 'agent', currentConversation };
}
