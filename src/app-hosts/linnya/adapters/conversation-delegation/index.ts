import type Database from 'better-sqlite3';
import { PromptKeys } from '@app/schemas';
import { findRegisteredAgentDefinitionById } from '../../agent-registry/agentDefinitionResolver';
import { resolveModelIdFromPolicy } from '../../agent-registry/modelPolicyResolver';
import { createDefaultModelResolver } from '../runtime-assembly/graphRuntimeFactory';
import { createConversationDeliveryStore } from '../persistence/conversation-delivery';
import { hasUserDecisionAnswer } from '../persistence/conversation-decisions';
import { createDelegationStore } from '../persistence/conversation-delegation';
import { subscribeRunActivity } from '../persistence/run-activity-signal';
import { SqliteRunDescriptorStore } from '../persistence/run-descriptors';
import { SQLiteRunRegistryStore } from '../persistence/run-registry';
import type { FlowOrchestrator } from '../flow/flow.orchestrator';
import {
  connectConversationActivityChanges,
  type ConversationActivityPorts,
} from '../../application/conversation-activity';
import { createConversationDelivery } from '../../application/conversation-delivery';
import {
  DELEGATION_STOP,
  delegationAccess,
  executeDelegation,
  reconcileDelegatedRuns,
  type DelegationCommandPort,
} from '../../application/conversation-delegation';

function independentAgent(id: string, requireSelectable = true) {
  const definition = findRegisteredAgentDefinitionById(id);
  if (
    !definition ||
    definition.internal ||
    (requireSelectable && !definition.conversationSelectable) ||
    definition.newRunUnavailableReason ||
    definition.hostEntry
  ) {
    throw new Error(`Agent is unavailable for independent conversation runs: ${id}`);
  }
  return definition;
}

export function createConversationDelegationRuntime(input: {
  db: Database.Database;
  flow: Pick<FlowOrchestrator, 'nextDetached' | 'pendingExecution' | 'cancelRun'>;
  approvals: ConversationActivityPorts['approvals'];
  subscribeApprovals?: (listener: () => void) => () => void;
  subscribeModels?: (listener: () => void) => () => void;
  modelAvailable: (id: string) => boolean;
  onError: (error: unknown) => void;
}) {
  const { db, flow } = input;
  const deliveries = createConversationDeliveryStore(db);
  function checkAgent(id: string, dispatch: boolean, chosenModel: string | undefined) {
    const agent = independentAgent(id, dispatch);
    const modelId = createDefaultModelResolver().resolveModelId(
      chosenModel ?? resolveModelIdFromPolicy(agent.config?.modelPolicy, {})
    );
    if (!input.modelAvailable(modelId)) throw new Error(`Chat model is unavailable: ${modelId}`);
  }
  const observed = new WeakSet<Promise<void>>();
  // cancelled 只代表请求已接纳。等原执行排空，再释放名额、登记唤醒。重启后以持久状态为准。
  function settling(runId: string) {
    const pending = flow.pendingExecution(runId);
    if (!pending) return false;
    if (!observed.has(pending)) {
      observed.add(pending);
      const settled = () => {
        if (active) void refresh();
      };
      void pending.then(settled, error => {
        input.onError(error);
        settled();
      });
    }
    return true;
  }
  const store = createDelegationStore(db, deliveries, input.approvals, settling, {
    canLead(agent, modelId) {
      if (agent !== PromptKeys.DEFAULT) return false;
      try {
        checkAgent(agent, true, modelId);
        return true;
      } catch {
        return false;
      }
    },
    hasOwnModel: agent =>
      resolveModelIdFromPolicy(independentAgent(agent).config?.modelPolicy, {}) !== undefined,
  });
  const delivery = createConversationDelivery({
    store,
    deliveries,
    flow,
    checkAgent,
    hasUserAnswer: (id, deliveryIds) => hasUserDecisionAnswer(db, id, deliveryIds),
    onError: input.onError,
  });
  const registry = new SQLiteRunRegistryStore(db);
  const descriptors = new SqliteRunDescriptorStore(db);
  const commands: DelegationCommandPort = {
    async execute({ conversationId, projectId, runId, signal }, command) {
      const descriptor = await descriptors.load(runId);
      const run = await registry.load(runId);
      signal.throwIfAborted();
      if (
        !run ||
        run.status !== 'running' ||
        run.parentRunId ||
        run.metadata?.lane !== 'foreground' ||
        run.agentSpecId !== PromptKeys.DEFAULT ||
        run.conversationId !== conversationId ||
        !descriptor ||
        descriptor.conversationId !== conversationId ||
        descriptor.child ||
        descriptor.options?.scheduled_run ||
        descriptor.agentSpec.id !== PromptKeys.DEFAULT ||
        descriptor.request.promptKey !== PromptKeys.DEFAULT ||
        descriptor.options?.host_tool_call ||
        !descriptor.request.availableTools?.includes('shell') ||
        store.target(conversationId)?.project !== projectId ||
        store.reader.findByConversation(conversationId)
      ) {
        throw new Error('Only a default foreground lead run can manage delegations.');
      }
      const permission = descriptor.commandPermission;
      if (permission.status !== 'available' || permission.snapshot.internal_data_access !== 'allowed')
        throw new Error('Delegation requires internal data access.');
      if (
        delegationAccess(command.kind) === 'write' &&
        permission.snapshot.permission_level === 'read_only'
      )
        throw new Error('This delegation command requires write access.');
      return executeDelegation({
        store,
        command,
        actor: { conversationId, projectId, runId, ...permission.snapshot },
        checkAgent: independentAgent,
        start: delivery.start,
        stop: (id, conversation) => flow.cancelRun(id, conversation, DELEGATION_STOP),
      });
    },
  };
  let active = false;
  let dirty = false;
  let current: Promise<void> | undefined;
  let unsubscribe: (() => void) | undefined;
  function refresh() {
    dirty = true;
    current ??= (async () => {
      while (active && dirty) {
        dirty = false;
        reconcileDelegatedRuns(store, deliveries);
        if (active) await delivery.drain();
      }
    })()
      .catch(input.onError)
      .finally(() => {
        current = undefined;
      });
    return current;
  }
  function start() {
    if (active) return;
    active = true;
    store.releaseReservations();
    deliveries.retry();
    unsubscribe = connectConversationActivityChanges({
      subscribe(listener) {
        const runs = subscribeRunActivity(db, listener);
        const approvals = input.subscribeApprovals?.(listener);
        const models = input.subscribeModels?.(() => {
          deliveries.retry();
          listener();
        });
        return () => {
          runs();
          approvals?.();
          models?.();
        };
      },
      publish: () => {
        void refresh();
      },
      onPublishFailure: input.onError,
    });
    void refresh();
  }
  async function stop() {
    active = false;
    unsubscribe?.();
    await Promise.all([current, delivery.stop()]);
  }
  return {
    commands,
    delivery: delivery.port,
    reader: store.reader,
    links: store.links,
    start,
    stop,
    refresh,
  };
}
export type ConversationDelegationRuntime = ReturnType<typeof createConversationDelegationRuntime>;
