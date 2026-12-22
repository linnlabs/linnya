
import { useConversationProjectionActions } from '@/domains/conversation/assistantActions';
import { PromptKeys, type ConversationMessageExtension } from '@app/schemas';
import type {
  RendererConversationSubrunInvocationPort,
  StartConversationSubrunsRequest,
} from '@plugin/renderer/conversationSubrunInvocationPort';
import { generateMessageId } from '@shared/utils/idUtils';
import { useNavigationScope } from '@/app/navigation';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { ensureHistoryWindowTailForBottom } from '@/domains/conversation/history';
import { cancelInteractiveRunStartedBy } from '@/domains/conversation/features/interactive-run';
import { invokeForegroundRun } from '@/domains/conversation/services/orchestration/invokeForegroundRun';
import { requestSaveBeforeAssistantInvoke } from '@/domains/conversation/services/orchestration/helpers/requestSaveBeforeAssistantInvoke';
import { resolveCurrentConversationMessage } from '@/domains/conversation/functions/resolveCurrentConversationMessage';
import { prepareConversationSubrunRunCommand } from '@/domains/conversation/features/subrun-invocation';
import { createConversationUserInputAdmission } from '@/domains/conversation/features/user-input-admission';
import type { ConversationUserInputAdmission } from '@/domains/conversation/features/user-input-admission';
import { requireActiveConversationSubrunWorker } from '@/app/plugins/registry';
import { buildConversationSubrunBatchArgs } from '../functions/buildConversationSubrunBatchArgs';
import { orchestrateCommittedConversationTitle } from '@/domains/conversation/services/orchestration/orchestrateCommittedConversationTitle';

function createAbortError(): Error {
  const error = new Error('Conversation subrun invocation was cancelled');
  error.name = 'AbortError';
  return error;
}

function requireIdentity(value: string, field: string): void {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`[conversationSubrunInvocation] ${field} 不能为空`);
  }
  if (normalized !== value) {
    throw new Error(`[conversationSubrunInvocation] ${field} 不能包含首尾空白`);
  }
}

function requireContent(value: string, field: string): void {
  if (!value.trim()) {
    throw new Error(`[conversationSubrunInvocation] ${field} 不能为空`);
  }
}

async function executeConversationSubruns(options: {
  readonly request: StartConversationSubrunsRequest;
  readonly run: {
    readonly conversationId: string;
    readonly runId: string;
    readonly messageId: string;
    readonly projectId: string;
    readonly projectMetadata: { readonly id: string };
    readonly userInputExtension?: ConversationMessageExtension;
  };
  readonly batchArgs: ReturnType<typeof buildConversationSubrunBatchArgs>;
  readonly controller: AbortController;
  readonly eventDispatcher: ReturnType<typeof useConversationProjectionActions>['handleSseEvent'];
  readonly userInputAdmission: ConversationUserInputAdmission;
}): Promise<void> {
  await invokeForegroundRun({
    conversationId: options.run.conversationId,
    controller: options.controller,
    prepare: async () => {
      await ensureHistoryWindowTailForBottom(options.run.conversationId);
      await requestSaveBeforeAssistantInvoke();
    },
    params: {
      userMessage: { text: options.request.prompt },
      userInputExtension: options.run.userInputExtension,
      projectId: options.run.projectId,
      options: {
        promptKey: PromptKeys.SYSTEM_BATCH_SUMMARIZER,
        conversationId: options.run.conversationId,
        messageId: options.run.messageId,
        projectMetadata: options.run.projectMetadata,
        activity: {
          runId: options.run.runId,
          feature: options.request.activityFeature,
        },
        hostToolCall: {
          tool_name: 'subrun_batch',
          args: options.batchArgs,
        },
      },
      eventDispatcher: options.eventDispatcher,
    },
    callbacks: {
      onUserInputCommitted: (event) => {
        options.userInputAdmission.accept(event);
      },
    },
  });
  if (!options.userInputAdmission.committedMessage) {
    throw new Error('Subrun invocation completed without a durable user input commit');
  }
}

export function createConversationSubrunInvocationPort(): RendererConversationSubrunInvocationPort {
  return {
    start(request) {
      const assistantStore = useAssistantStore();
      if (assistantStore.isBusy) {
        throw new Error('[conversationSubrunInvocation] 当前已有 conversation run 正在执行');
      }

      requireIdentity(request.pluginId, 'pluginId');
      requireIdentity(request.workerId, 'workerId');
      requireContent(request.prompt, 'prompt');
      requireIdentity(request.activityFeature, 'activityFeature');
      const worker = requireActiveConversationSubrunWorker(request.pluginId, request.workerId);
      const batchArgs = buildConversationSubrunBatchArgs({
        request,
        workerPromptKey: worker.promptKey,
        createId: generateMessageId,
      });
      const runId = generateMessageId();
      const controller = new AbortController();
      const navigationScope = useNavigationScope();

      const prepared = prepareConversationSubrunRunCommand({
        runId,
        userInputExtension: request.messageExtension,
        assistantStore,
        navigationScope,
        signal: controller.signal,
        resolveMissingConversationMessage: () => resolveCurrentConversationMessage(
          'conversation.flow.subrun.noConversation',
        ),
        resolveMissingProjectMessage: () => resolveCurrentConversationMessage(
          'conversation.flow.subrun.missingProject',
        ),
      });
      if (!prepared.ok) {
        if (prepared.reason === 'cancelled') throw createAbortError();
        throw new Error(prepared.message);
      }

      const admission = createConversationUserInputAdmission({
        expectation: {
          conversationId: prepared.run.conversationId,
          messageId: prepared.run.messageId,
          operation: 'append',
        },
        commitUserInput: useConversationProjectionActions().commitUserInput,
        onCommitted: (_message, event) => {
          orchestrateCommittedConversationTitle({
            event,
            wasNewConversation: prepared.run.wasNewConversation,
            scope: navigationScope.currentScope,
            onHistorySynced: () => assistantStore.setSelectedConversation(
              prepared.run.conversationId,
            ),
          });
        },
      });

      const { conversationId } = prepared.run;
      const completion = executeConversationSubruns({
        request,
        run: prepared.run,
        batchArgs,
        controller,
        eventDispatcher: useConversationProjectionActions().handleSseEvent,
        userInputAdmission: admission,
      });

      void completion.catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        assistantStore.setError(resolveCurrentConversationMessage(
          'conversation.flow.subrun.executionFailed',
        ));
      });

      return {
        runId,
        completion,
        cancel: () => {
          // 失败提示和状态恢复已由 interactive-run 写入对话，与正文停止一致。
          void cancelInteractiveRunStartedBy(conversationId, controller).catch((error: unknown) => {
            console.error('[conversationSubrunInvocation] run cancellation failed', error);
          });
        },
      };
    },
  };
}
