
import { useConversationProjectionActions } from '@/domains/conversation/projectionActions';
import {
  cancelInteractiveRun,
  isInteractiveRunBusy,
  reconcileInteractiveRunTransportOutcome,
  useInteractiveRunStore,
} from '../../features/interactive-run';
import { captureConversationClientNotice, clientTransportNotice } from '../../features/client-notices';
/**
 * @file apps/renderer/domains/conversation/services/orchestration/annotationRunOrchestrator.ts
 * @description 编辑器批注 AI run 编排器
 *
 * 职责边界：
 * - 处理 Editor Annotation 发起的无状态 AI run；
 * - 持久化模式下只在 Host durable ack 后接纳 run 头与统一事件投影；
 * - 持久化模式的后台运行就是所在对话的前台运行：登记、取消与断线对账都走 interactive-run，
 *   这里只另外持有“能否写回编辑器”；
 * - 通过流式回调把最终文本交还 Annotation；
 * - ❌ 不处理直接聊天交互（由 chatFlowOrchestrator 负责）
 * - ❌ 不处理工具交互流程（由 toolingFlowOrchestrator 负责）
 */

import { invokeAssistant, type InvokeAssistantParams } from '../assistantService';
import { generateConversationId, generateMessageId } from '@shared/utils/idUtils';
import { useAssistantStore } from '../../store/assistantStore';
import { useNavigationScope } from '@/app/navigation';
import { useWorkspaceMetadata } from './helpers';
import { requestSaveBeforeAssistantInvoke } from './helpers/requestSaveBeforeAssistantInvoke';
import {
  ensureMaterializedConversation,
  hasRenderableConversationContent,
} from './ensureMaterializedConversation';
import { resolveCurrentConversationMessage } from '../../functions/resolveCurrentConversationMessage';
import type { AnnotationRunParams } from '../../definitions/annotationRun';
import { useAnnotationRunExecutionStore } from '../../features/annotation-run/store/annotationRunExecutionStore';
import { createConversationUserInputAdmission } from '../../features/user-input-admission';
import { orchestrateCommittedConversationTitle } from './orchestrateCommittedConversationTitle';

type AnnotationRunScope =
  | {
      readonly persistsToConversation: true;
      readonly messageId: string;
      readonly conversationId: string;
      readonly runId: string;
      readonly wasNewConversation: boolean;
    }
  | {
      readonly persistsToConversation: false;
      readonly conversationId: string;
      readonly runId: string;
    };

export function useAnnotationRunOrchestrator() {
  const assistantStore = useAssistantStore();
  const annotationExecutionState = useAnnotationRunExecutionStore();
  const interactiveRunStore = useInteractiveRunStore();
  const navigationScope = useNavigationScope();
  const { buildWorkspaceMetadata } = useWorkspaceMetadata();

  /** 准备请求身份；此阶段禁止创建正式用户消息。 */
  const prepareAnnotationRun = (
    persistToConversation: boolean,
  ): AnnotationRunScope => {
    const runId = generateMessageId();
    if (!persistToConversation) {
      return {
        persistsToConversation: false,
        conversationId: assistantStore.activeConversation?.id ?? generateConversationId(),
        runId,
      };
    }

    const conversation = ensureMaterializedConversation(assistantStore, navigationScope);
    if (!conversation) {
      throw new Error('[AnnotationRunOrchestrator] No active conversation available');
    }

    return {
      persistsToConversation: true,
      messageId: generateMessageId(),
      conversationId: conversation.id,
      runId,
      wasNewConversation: !hasRenderableConversationContent(
        conversation,
        assistantStore.activeMessages,
      ),
    };
  };

  /** 立即收回当前批注写回编辑器的资格，不等后台；不传对话时收回任意对话里的那一次。 */
  const stopAnnotationWriteback = (conversationId?: string): void => {
    if (conversationId && annotationExecutionState.conversationId !== conversationId) return;
    const controller = annotationExecutionState.currentAbortController;
    if (!controller) {
      annotationExecutionState.setError(null);
      return;
    }
    // 已登记为前台运行的请求要保持连接：Host 的运行编号可能还没送到，提前断开就无法按编号取消后台。
    // 取消收口后由 interactive-run 中止连接。
    if (annotationExecutionState.foregroundTransport?.controller !== controller) controller.abort();
    annotationExecutionState.settle({ controller, errorMessage: null });
  };

  /**
   * 换新一次前先让 Host 停下上一次批注并等它收口。
   *
   * 对话运行不随连接关闭而取消，只断开本地会让旧的一次继续请求模型并写进对话；
   * 同一对话只允许一个前台运行，旧的还在时新的一次也会被 Host 拒绝。
   * 用户刚点过停止、后台还没收口时同样要等。取消失败会抛出，新的一次不再开始，与编辑重发一致。
   */
  const settlePreviousAnnotationRun = async (): Promise<void> => {
    const previous = annotationExecutionState.foregroundTransport;
    if (!previous) return;
    const { conversationId, controller } = previous;
    if (
      !interactiveRunStore.isLatestTransport(conversationId, controller)
      || !isInteractiveRunBusy(interactiveRunStore.snapshotFor(conversationId))
    ) return;
    await cancelInteractiveRun(conversationId, { reason: 'rerun_replaced_foreground_run' });
  };

  /** 执行批注 AI run，并将同一事件流投影到侧边栏和批注写回回调。 */
  const executeAnnotationRun = async (params: AnnotationRunParams) => {
    const { prompt, options, streamHandlers, persistToConversation = true } = params;

    /**
     * ✅ 根因修复：历史会话列表会按 projectId 过滤。
     *
     * 必须在准备任务 command identity 前先确认项目归属，避免缺少 projectId 时污染当前草稿。
     */
    const { projectId, projectMetadata } = buildWorkspaceMetadata();
    if (!projectId) {
      const message = resolveCurrentConversationMessage('conversation.flow.missingProjectForRun');
      console.error(`[AnnotationRunOrchestrator] ${message}`);
      captureConversationClientNotice(assistantStore.activeConversationId, { error_kind: 'validation', operation: 'annotation', reason_code: 'missing_project' });
      annotationExecutionState.setError(message);
      return;
    }
    
    let runInfo: AnnotationRunScope;
    try {
      runInfo = prepareAnnotationRun(persistToConversation);
      
      console.log('[AnnotationRunOrchestrator] 批注请求已创建:', {
        messageId: runInfo.persistsToConversation ? runInfo.messageId : undefined,
        conversationId: runInfo.conversationId,
      });
    } catch (error) {
      console.error('[AnnotationRunOrchestrator] 创建批注请求失败:', error);
      const uiMessage = resolveCurrentConversationMessage('conversation.flow.taskInvocationFailed');
      captureConversationClientNotice(assistantStore.activeConversationId, { error_kind: 'annotation', operation: 'annotation' });
      annotationExecutionState.setError(uiMessage);
      streamHandlers.onError(uiMessage, 'api_error');
      return;
    }

    const { conversationId, runId } = runInfo;
    const userInputAdmission = runInfo.persistsToConversation
      ? createConversationUserInputAdmission({
          expectation: {
            conversationId,
            messageId: runInfo.messageId,
            operation: 'append',
          },
          commitUserInput: useConversationProjectionActions().commitUserInput,
          onCommitted: (_message, event) => {
            orchestrateCommittedConversationTitle({
              event,
              wasNewConversation: runInfo.wasNewConversation,
              scope: navigationScope.currentScope,
              onHistorySynced: () => assistantStore.setSelectedConversation(conversationId),
            });
          },
        })
      : null;

    /**
     * ✅ 根因对齐：知识库/工作区工具的项目作用域来自 `project_metadata.id`（即 workspaceProjectId），
     * 而不是 `project_id`。
     *
     * - chatFlowOrchestrator 会透传 `options.projectMetadata`，因此工具上下文完整；
     * - 任务流此前只传 `projectId`，导致后端 toolContext.workspaceProjectId 为空，从而报：
     *   “当前对话未绑定 Workspace 项目（缺少 workspaceProjectId）”。
     *
     * 这里显式补齐最小必要信息：只要 id 存在，工具即可按项目解析关联知识库。
     */
    const effectiveProjectMetadata =
      projectMetadata && typeof projectMetadata.id === 'string' && projectMetadata.id.length > 0
        ? projectMetadata
        : { id: projectId };

    // 4. 设置执行状态和 AbortController
    // 先占住写回资格再等旧的一次收口：等待期间又触发一次或点了停止时，以最后的动作为准。
    stopAnnotationWriteback();
    const abortController = new AbortController();
    annotationExecutionState.begin({ conversationId, runId, controller: abortController });
    const ownsWriteback = (): boolean => (
      annotationExecutionState.currentAbortController === abortController
    );
    let transportOutcomeObserved = false;
    const failWriteback = (
      messageKey: 'conversation.flow.streamFailed' | 'conversation.flow.taskInvocationFailed',
      type: 'stream_error' | 'api_error',
    ): void => {
      if (!ownsWriteback()) return;
      const uiMessage = resolveCurrentConversationMessage(messageKey);
      annotationExecutionState.settle({ controller: abortController, errorMessage: uiMessage });
      streamHandlers.onError(uiMessage, type);
    };

    const invokeParams: InvokeAssistantParams = {
      userMessage: { text: prompt },
      projectId,
      options: {
        ...options,
        // 说明：工具白名单/默认知识库由后端 AgentRegistry 统一决策，前端不再做 promptKey→tools 映射。
        // conversationId 决定事件归属；历史读取策略与持久化分别显式声明。
        conversationId,
        ...(runInfo.persistsToConversation ? { messageId: runInfo.messageId } : {}),
        historyIsolation: 'isolated',
        persist: runInfo.persistsToConversation,
        // ✅ 关键：透传项目元数据，供后端工具上下文构造 workspaceProjectId
        projectMetadata: effectiveProjectMetadata,
        activity: { runId, feature: 'annotation' },
      },
      // 纯编辑器任务不注入 conversation 投影端口，避免在侧边栏创建消息。
      eventDispatcher: runInfo.persistsToConversation ? useConversationProjectionActions().handleSseEvent : undefined,
    };

    try {
      await settlePreviousAnnotationRun();
      await requestSaveBeforeAssistantInvoke();
      if (!ownsWriteback()) return;
      if (runInfo.persistsToConversation) {
        interactiveRunStore.beginStart(conversationId, abortController);
        annotationExecutionState.holdForegroundTransport({ conversationId, controller: abortController });
      }
      await invokeAssistant(
        invokeParams,
        {
          ...(userInputAdmission
            ? {
                onUserInputCommitted: (event: Parameters<typeof userInputAdmission.accept>[0]) => {
                  userInputAdmission.accept(event);
                },
              }
            : {}),
          // 🔥 重构：简化回调，只保留必要的编辑器交互和错误处理
          // conversation SSE 由显式 dispatcher 处理，这里专注于“写回编辑器”。
          onStreamStart: () => {
            console.log('[AnnotationRunOrchestrator] AI开始响应');
            streamHandlers.onOpen?.();
          },
          /**
           * 核心修复：使用 SSE final_answer_chunk 事件驱动编辑器流式写入。
           * 是否注入 conversation dispatcher 都不会影响这里的编辑器回调（assistantService 中已保证）。
           */
          onFinalAnswerChunk: (event) => {
            // 取消要等 Host 收口，期间旧连接仍开着；已被停止或换掉的一次不能再写进批注。
            if (!ownsWriteback()) return;
            const textChunk = typeof event === 'string' ? event : event.chunk;
            if (!textChunk) return;

            // 关键：只将纯文本增量传递给上层 streamHandlers，
            // 由 useStreamingHandlers + WASM Parser 决定如何写回编辑器。
            streamHandlers.onStreamChunk(textChunk);
          },
          // 🔥 重构：移除 onThought, onToolCall, onToolOutput, onFinalAnswer 回调
          // 这些事件由请求级 conversation dispatcher 处理，避免重复投影。
          onTransportOutcome: async outcome => {
            transportOutcomeObserved = true;
            if (runInfo.persistsToConversation) {
              await reconcileInteractiveRunTransportOutcome(
                conversationId, abortController, outcome, 'annotation',
              );
            } else if (outcome.kind === 'failed') {
              captureConversationClientNotice(null, {
                operation: 'annotation', ...clientTransportNotice(outcome.failure),
              });
            }
            if (!ownsWriteback()) return;
            if (outcome.kind === 'failed') {
              failWriteback('conversation.flow.streamFailed', 'stream_error');
              return;
            }
            if (outcome.kind === 'ended' && userInputAdmission && !userInputAdmission.committedMessage) {
              throw new Error('Annotation run completed without a durable user input commit');
            }
            annotationExecutionState.settle({ controller: abortController, errorMessage: null });
            if (outcome.kind === 'ended') streamHandlers.onTransportEnd?.(true, 'normal_completion');
          },
          onError: (error) => {
            console.error('[AnnotationRunOrchestrator] AI执行出错:', error);
            if (runInfo.persistsToConversation && !transportOutcomeObserved) {
              // 请求没有走到传输收尾就失败，必须结束启动态，否则这个对话会一直被当作忙碌。
              interactiveRunStore.failRun(
                conversationId, resolveCurrentConversationMessage('conversation.flow.streamFailed'),
              );
            }
            failWriteback('conversation.flow.streamFailed', 'stream_error');
          },
        },
        abortController.signal
      );
    } catch (error: unknown) {
      console.error('[AnnotationRunOrchestrator] 调用失败:', error);
      if (!ownsWriteback()) return;
      captureConversationClientNotice(persistToConversation ? conversationId : null, { error_kind: 'annotation', operation: 'annotation' });
      failWriteback('conversation.flow.taskInvocationFailed', 'api_error');
    } finally {
      // 断线后后台可能仍在跑，此时保留登记，下一次批注才知道要先取消它。
      if (!isInteractiveRunBusy(interactiveRunStore.snapshotFor(conversationId))) {
        annotationExecutionState.releaseForegroundTransport(abortController);
      }
    }
  };

  return {
    executeAnnotationRun,
    stopAnnotationWriteback,
  };
}
