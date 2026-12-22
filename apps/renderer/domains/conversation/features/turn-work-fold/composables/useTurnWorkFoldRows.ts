import { computed, type ComputedRef, type Ref } from 'vue';
import type {
  ConversationUiWindowLeadingTurn,
  ConversationUiWindowTurnAgents,
} from '@app/schemas';
import { isInteractiveRunUnfinished, useInteractiveRunStore } from '../../interactive-run';
import { useAnnotationRunExecutionStore } from '../../annotation-run';
import type { ToolCallMessage } from '../../../types';
import type {
  ConversationMessageVisualRow,
  ConversationTurnWorkFoldAgent,
  ConversationVisualRow,
} from '../../../ui/messageCanvas';
import { projectTurnWorkFolds } from '../functions/projectTurnWorkFolds';
import { toggleTurnWorkFold } from '../orchestration/toggleTurnWorkFold';
import { useTurnWorkFoldStore } from '../store/turnWorkFoldStore';

/**
 * 主时间线的折叠接线：在增量 visual-row 之上套一层折叠投影，交给虚拟列表与画布。
 * 只有主时间线使用；Subrun 详情直接渲染消息行，不折叠。
 */
export function useTurnWorkFoldRows(input: {
  readonly conversationId: () => string;
  readonly rows: Readonly<Ref<readonly ConversationMessageVisualRow[]>>;
  readonly leadingTurn: () => ConversationUiWindowLeadingTurn | null;
  readonly foldableTurnIds: () => readonly string[];
  readonly turnAgents: () => readonly ConversationUiWindowTurnAgents[];
  readonly foldRowEstimatedHeight: () => number;
  readonly isDeliverableTool: (message: ToolCallMessage) => boolean;
}): {
  readonly rows: ComputedRef<ConversationVisualRow[]>;
  readonly toggle: (rootUserMessageId: string) => Promise<void>;
} {
  const store = useTurnWorkFoldStore();
  const interactive = useInteractiveRunStore();
  const annotation = useAnnotationRunExecutionStore();

  // 进行中（含等回答、暂停）的运行都不折叠：暂停后还会继续，过程仍是用户正在看的内容。
  const busyRunIds = computed<ReadonlySet<string>>(() => {
    const conversationId = input.conversationId();
    const ids = new Set<string>();
    const snapshot = interactive.snapshotFor(conversationId);
    if (snapshot?.runId && isInteractiveRunUnfinished(snapshot)) ids.add(snapshot.runId);
    if (annotation.runId && annotation.isStreamingFor(conversationId)) ids.add(annotation.runId);
    return ids;
  });

  const foldableTurnIds = computed<ReadonlySet<string>>(() => new Set(input.foldableTurnIds()));
  const turnAgents = computed<ReadonlyMap<string, readonly ConversationTurnWorkFoldAgent[]>>(() => new Map(
    input.turnAgents().map(entry => [
      entry.user_message_id,
      entry.agents.map(agent => ({ agentId: agent.agent_id, name: agent.name })),
    ] as const),
  ));

  let previousRows = new Map<string, ConversationVisualRow>();
  const rows = computed(() => {
    const conversationId = input.conversationId();
    const next = projectTurnWorkFolds({
      rows: input.rows.value,
      leadingTurn: input.leadingTurn(),
      foldableTurnIds: foldableTurnIds.value,
      turnAgents: turnAgents.value,
      busyRunIds: busyRunIds.value,
      isExpanded: rootUserMessageId => store.isExpanded(conversationId, rootUserMessageId),
      isDeliverableTool: input.isDeliverableTool,
      foldRowEstimatedHeight: input.foldRowEstimatedHeight(),
      previousRows,
    });
    previousRows = new Map(next.map(row => [row.key, row] as const));
    return next;
  });

  return {
    rows,
    // 返回 Promise：重读失败时由 Vue 的事件错误处理接住，窗口自己的错误提示已由加载器给出。
    toggle: rootUserMessageId => toggleTurnWorkFold(input.conversationId(), rootUserMessageId),
  };
}
