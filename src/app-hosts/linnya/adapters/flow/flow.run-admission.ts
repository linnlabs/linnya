import { DeliveryAdmissionChanged } from '../../application/conversation-delivery';
import { restrictDeliveryPermission } from '../../application/conversation-delivery/functions/permissionCeiling';
import type { FlowDeliveryStart } from '../../application/conversation-delivery/definitions/flowDeliveryStart';
import { RunDescriptorSchema } from '../../application/run-resumption';
import { ExecutionIdSchema, generateRunId, type AgentSpec } from '@linnlabs/linnkit/contracts';
import type { ConversationNextRequest } from '@app/schemas';
import type { FlowRuntimePort } from './flow.runtime';
import type { FlowAgentRunnerPort } from './flow.runner-handoff';
import type { PreparedFlowRunInput } from './flow.run-preparation.service';
import type { FlowHostSessionService } from './flow.host-session.service';
import { externalSenderRunMetadata } from './functions/externalSenderRunMetadata';

/** 原输入先物化，run / descriptor / incoming 在同一个 admission 事务进入事实库。 */
export async function admitDurableFlowStart(input: {
  runtime: FlowRuntimePort;
  runner: FlowAgentRunnerPort;
  host: FlowHostSessionService;
  prepared: PreparedFlowRunInput;
  delivery?: FlowDeliveryStart;
  request: ConversationNextRequest;
  conversationId: string;
  turnId: string;
  agentSpec: AgentSpec;
  lane: 'foreground' | 'auxiliary';
  visibility: 'conversation' | 'none';
  signal?: AbortSignal;
}) {
  const admission = input.runtime.runAdmissionCommit;
  const prepare = input.runner.prepareRecoveryInputs?.bind(input.runner);
  if (!admission || !prepare) throw new Error('Durable Flow admission is not assembled');
  const runId = generateRunId();
  input.host.bindRunIdentity({ runId, lane: input.lane, visibility: input.visibility });
  const incoming = input.host.routeIncomingEventBatch(input.prepared.incomingBatch);
  const prepared = await prepare({
    conversationId: input.conversationId,
    turnId: input.turnId,
    runId,
    agentSpec: input.agentSpec,
    request: input.prepared.agentInvokeReq,
    history: input.prepared.contextHistoryEvents,
    newEvents: [...incoming.events],
    options: input.prepared.effectiveOptions,
  });
  const descriptor = input.delivery ? RunDescriptorSchema.parse({
    ...prepared, deliveryEventIds: input.delivery.eventIds,
    commandPermission: restrictDeliveryPermission(prepared.commandPermission, input.delivery.ceiling),
  }) : prepared;
  const active =
    input.lane === 'foreground'
      ? (await input.runtime.supervisor.findActiveByConversation(input.conversationId)).find(
          run => run.metadata?.lane === 'foreground'
        )
      : undefined;
  const expected = input.delivery?.replaces;
  const mayReplace = !input.delivery || (expected && active?.runId === expected.runId);
  const replacesPausedRun =
    mayReplace && active?.status === 'paused' && active.pausedAt !== undefined
      ? {
          runId: active.runId,
          expectedUpdatedAt: active.updatedAt,
          expectedExecutionId: ExecutionIdSchema.parse(active.metadata?.executionId),
        }
      : undefined;
  const handle = await input.runtime.supervisor.registerRun({
    runId,
    parentSignal: input.signal,
    concurrencyKey:
      input.lane === 'foreground' ? `conversation:${input.conversationId}:foreground` : undefined,
    conversationId: input.conversationId,
    agentSpec: descriptor.agentSpec,
    request: descriptor.request,
    eventBus: input.host.eventBus,
    eventStore: input.runtime.eventStore,
    costCollector: input.runtime.costCollector,
    replacesPausedRun,
    metadata: {
      // 与 run 接纳一起持久化；切档和重启都不能改变这个任务后半段的记录规则。
      auditLevel: input.runtime.audit.level,
      executionId: input.host.sequencer.getExecutionId(),
      turnId: input.turnId,
      traceId: descriptor.runContext.traceId,
      originalSource: 'flow',
      lane: input.lane,
      visibility: input.visibility,
      ...externalSenderRunMetadata(input.request),
    },
    admissionCommit: (record, replacement) => {
      // 准备期间用户可能已经停止原运行。指定取代时必须有匹配的旧断点，不能改按普通新建提交。
      const previous = replacement?.previous;
      if (
        expected &&
        (previous?.status !== 'paused' || previous.runId !== expected.runId || previous.pausedAt !== expected.pausedAt)
      )
        throw new DeliveryAdmissionChanged();
      return admission.start({
        record,
        replacement,
        commitDelivery: input.delivery?.commitInTransaction,
        descriptor,
        incoming: { ...incoming, replaceTargetId: input.request.options?.truncateFromMessageId },
      });
    },
  });
  return { handle, descriptor, incoming, replacedRunId: replacesPausedRun?.runId };
}
