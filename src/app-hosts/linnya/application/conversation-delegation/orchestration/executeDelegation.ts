import {
  DELEGATION_PROJECT_RUN_LIMIT,
  type ConversationDelegation,
} from '@app/schemas/conversation-delegations';
import type { DelegationStore } from '../../../adapters/persistence/conversation-delegation';
import { ACTIVE_RUN_STATUSES } from '../../conversation-control';
import type { DelegationActor, DelegationCommand } from '../definitions/dispatch';
import { continuationBlock, mayStartDelivery, userPauseBlock } from '../functions/dispatchPolicy';

export class DelegationCapacityError extends Error {
  constructor(readonly running: ReturnType<DelegationStore['runs']['occupied']>) {
    super('Project delegation limit reached. Wait for the running tasks to report back.');
  }
}
function receipt(link: ConversationDelegation, requestId?: string) {
  const dispatch = requestId
    ? link.dispatches.find(item => item.request_id === requestId)
    : link.dispatches[link.dispatches.length - 1];
  if (!dispatch) throw new Error('Dispatch request not found.');
  return {
    id: link.id,
    conversation_id: link.conversation_id,
    title: link.title,
    agent_id: link.agent_id,
    dispatch,
  };
}

export async function executeDelegation(input: {
  store: DelegationStore;
  actor: DelegationActor;
  command: DelegationCommand;
  checkAgent: (id: string) => void;
  start: (id: string) => Promise<void>;
  stop: (runId: string, conversationId: string) => Promise<unknown>;
}) {
  const { store, actor, command } = input;
  if (command.kind === 'list') {
    return Promise.all(
      store.reader.listByLead(actor.conversationId).map(async link => {
        const current = store.runs.recent(link.conversation_id)[0];
        return {
          ...link,
          current_run: current ? await store.runs.state(link.conversation_id, current.id) : null,
        };
      })
    );
  }
  if (command.kind === 'show' || command.kind === 'stop') {
    const link = store.direct(actor, command.id);
    // 只含决策答复的后台轮次也有独立结果，不能拿最近一份派单冒认该轮。
    if ('runId' in command) {
      if (!store.owns(link.id, command.runId)) throw new Error('Delegated run not found.');
      return {
        id: link.id,
        conversation_id: link.conversation_id,
        title: link.title,
        run: await store.runs.result(link.conversation_id, command.runId),
      };
    }
    const current = receipt(link, command.requestId);
    const latest = store.runs.recent(link.conversation_id)[0];
    // 工具结算前续派还没有运行编号。无请求号时按关系找当前执行，不能把它写成续派已送达。
    const useCurrent =
      !command.requestId && latest && ACTIVE_RUN_STATUSES.includes(latest.status) && store.owns(link.id, latest.id);
    const runId = useCurrent ? latest.id : current.dispatch.run_id;
    const owned = useCurrent || (!!runId && store.owns(link.id, runId));
    if (command.kind === 'stop') {
      if (!runId || !owned || latest?.id !== runId) {
        throw new Error('Only the current run started by this delegation can be stopped.');
      }
      const pause = userPauseBlock(latest, store.runs.userSpokeToLead(link.conversation_id, latest));
      if (pause) throw new Error(pause);
      return input.stop(runId, link.conversation_id);
    }
    return {
      ...current,
      started_by_delegation: owned,
      run: owned && runId ? await store.runs.result(link.conversation_id, runId) : null,
      current_run_id: latest?.id ?? null,
    };
  }
  if (command.kind !== 'start' && command.kind !== 'continue')
    throw new Error('Unknown dispatch command.');
  const accepted = store.write(() => {
    const replay = store.replay(actor, command);
    const existing = replay && { id: replay.link.id, conversationId: replay.link.conversation_id };
    if (existing && !replay.retry) return { ...existing, start: false };
    const link = replay?.link ?? (command.kind === 'start' ? null : store.direct(actor, command.id));
    const target = link && store.target(link.conversation_id);
    if (target) input.checkAgent(target.agent);
    else if (command.kind === 'start') input.checkAgent(command.agentId);
    const recent = link ? store.runs.recent(link.conversation_id) : [];
    const latest = recent[0];
    const userSpoke = !!link && !!latest && store.runs.userSpokeToLead(link.conversation_id, latest);
    if (link && latest) {
      const reason = continuationBlock(recent, {
        waitingApproval: store.runs.waiting(link.conversation_id, latest).length > 0,
        userAnswered: false,
        userSpoke,
      });
      if (reason) throw new Error(reason);
    }
    const start = mayStartDelivery(latest, true, userSpoke) && !target?.clearing;
    if (start) {
      const occupied = store.runs.occupied(actor.projectId, link?.conversation_id);
      if (occupied.length >= DELEGATION_PROJECT_RUN_LIMIT)
        throw new DelegationCapacityError(occupied);
    }
    // 预占与身份、派单、投递同一事务。Flow 接纳后以真实运行取代预占，不等待模型。
    const registered = existing ?? store.register(actor, command, link);
    if (start) store.reserved(registered.conversationId, true);
    return { ...registered, start };
  });
  if (accepted.start) await input.start(accepted.conversationId);
  return receipt(store.direct(actor, accepted.id), command.requestId);
}
