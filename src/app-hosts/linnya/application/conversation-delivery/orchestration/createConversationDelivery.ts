import { errorToString } from '@linnya/foundation';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import { DELEGATION_PROJECT_RUN_LIMIT } from '@app/schemas/conversation-delegations';
import type { DelegationStore } from '../../../adapters/persistence/conversation-delegation';
import type { ConversationDeliveryStore } from '../../../adapters/persistence/conversation-delivery';
import type { FlowOrchestrator } from '../../../adapters/flow/flow.orchestrator';
import type { ConversationDeliveryPort } from '../definitions/conversationDelivery';
import { batchPermissionCeiling } from '../functions/permissionCeiling';
import {
  continuationBlock,
  mayStartDelivery,
  stoppedAt,
} from '../../conversation-delegation/functions/dispatchPolicy';

export class DeliveryAdmissionChanged extends Error {}

export function createConversationDelivery(input: {
  store: DelegationStore;
  deliveries: ConversationDeliveryStore;
  flow: Pick<FlowOrchestrator, 'nextDetached'>;
  checkAgent: (agent: string, dispatch: boolean, modelId: string | undefined) => void;
  hasUserAnswer: (conversationId: string, deliveryIds: readonly string[]) => boolean;
  onError: (error: unknown) => void;
}) {
  const { store, deliveries, flow } = input;
  const starting = new Map<string, Promise<void>>();
  let stopped = false;
  async function deliver(id: string) {
    const target = store.target(id);
    const batch = deliveries.batch(id);
    if (!target) {
      store.write(() => deliveries.cancelInTransaction(batch.map(item => item.id)));
      return;
    }
    const dispatch = batch.some(item => item.source === 'delegation_message');
    const answers = batch.filter(item => item.source === 'decision_answer').map(item => item.id);
    const explicitInput = dispatch || answers.length > 0;
    const recent = store.runs.recent(id);
    const previous = recent[0];
    if (batch.every(item => item.timing === 'with_next_round')) return;
    // 自动起轮用的是对话当前的角色。用户给主控换了角色或它没有可用模型时，结果留着，不替用户启动那个角色。
    if (!explicitInput && !store.canLead(target)) return;
    // 用户停下那一轮之后才登记的派单，登记时已经核对过他又在主控对话里表了态。
    // 之前就排着队的消息不能借他后来说的别的话把停下的活重新拉起来。
    const resumed =
      !!previous &&
      batch.some(item => item.dispatchedAt !== null && item.dispatchedAt > stoppedAt(previous));
    if (stopped || target.clearing || !mayStartDelivery(previous, explicitInput, resumed)) return;
    if (previous && store.runs.isSettling(previous)) return;
    // 主控代答也是明确输入，可以接续普通中断，但不能代替命令被拒后的用户表态。
    const userAnswered = answers.length > 0 && input.hasUserAnswer(id, answers);
    if (explicitInput && continuationBlock(recent, { waitingApproval: false, userAnswered, userSpoke: resumed })) return;
    const link = store.reader.findByConversation(id);
    if (link && store.runs.occupied(link.project_id, id).length >= DELEGATION_PROJECT_RUN_LIMIT)
      return;
    const interrupted = previous?.status === 'paused' ? previous : undefined;
    const eventIds = batch.map(item => item.eventId);
    try {
      const ceiling = batchPermissionCeiling(
        batch,
        link && !dispatch ? store.latestPermissionCeiling(link.id) : undefined
      );
      input.checkAgent(target.agent, dispatch, target.model?.model_id);
      await flow.nextDetached(
        {
          conversation_id: id,
          project_id: target.project ?? undefined,
          new_events: [],
          options: {
            run_lane: 'foreground',
            event_visibility: 'conversation',
            execution_start_node: 'llm',
            selected_agent_id: ConversationSelectedAgentIdSchema.parse(target.agent),
            project_metadata: target.project ? { id: target.project } : undefined,
            ...target.model,
          },
        },
        {
          eventIds,
          content: batch.map(item => item.content).join('\n\n'),
          ceiling,
          replaces:
            interrupted && interrupted.paused !== null
              ? { runId: interrupted.id, pausedAt: interrupted.paused }
              : undefined,
          commitInTransaction(runId) {
            // 此时新 run 已写入同一短事务。若用户先完成了一轮、改了角色或撤销了输入，一起回滚。
            const current = store.target(id);
            const prior = store.runs.recent(id).find(run => run.id !== runId);
            const pending = new Set(deliveries.batch(id).map(item => item.eventId));
            if (
              stopped ||
              !current ||
              current.agent !== target.agent ||
              current.project !== target.project ||
              prior?.id !== previous?.id ||
              !eventIds.every(event => pending.has(event))
            )
              throw new DeliveryAdmissionChanged();
            if (interrupted) store.superseded(interrupted.id);
            if (link) {
              if (store.runs.occupied(link.project_id, id).length >= DELEGATION_PROJECT_RUN_LIMIT)
                throw new DeliveryAdmissionChanged();
              store.admitted(link.id, runId, eventIds);
              store.reserved(id, false);
            }
          },
        }
      );
    } catch (error) {
      // 用户先取得前台，或先继续了中断的那一轮，都保留原请求。其他接纳错误只在用户重试或模型目录变化后再试。
      const current = store.runs.recent(id)[0];
      if (
        stopped ||
        error instanceof DeliveryAdmissionChanged ||
        !store.target(id) ||
        current?.id !== previous?.id ||
        current?.status !== previous?.status ||
        current?.paused !== previous?.paused
      )
        return;
      deliveries.fail(eventIds, errorToString(error));
    }
  }
  function start(id: string) {
    const existing = starting.get(id);
    if (existing) return existing;
    const attempt = deliver(id).finally(() => {
      starting.delete(id);
      store.reserved(id, false);
    });
    starting.set(id, attempt);
    return attempt;
  }
  const port: ConversationDeliveryPort = {
    enqueueInTransaction: deliveries.enqueueInTransaction,
    read: deliveries.read,
    cancelInTransaction: deliveries.cancelInTransaction,
    poke(id) {
      if (stopped) return;
      deliveries.retry({ conversationId: id });
      void start(id).catch(input.onError);
    },
  };
  return {
    port,
    start,
    async drain() {
      for (const { id } of deliveries.pendingConversations()) {
        if (!stopped) await start(id);
      }
    },
    async stop() {
      stopped = true;
      await Promise.allSettled(starting.values());
    },
  };
}
