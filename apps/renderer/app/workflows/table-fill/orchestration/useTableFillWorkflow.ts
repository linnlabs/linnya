
import { useConversationProjectionActions } from '@/domains/conversation/assistantActions';
import { generateMessageId } from '@shared/utils/idUtils';
import { useUIStore } from '@/shared/stores/ui';
import { captureModelPurposeSnapshot, readEffectiveModelPurposeBinding } from '@/domains/model-configuration';
import { useNavigationScope } from '@/app/navigation';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { cancelInteractiveRunStartedBy, useInteractiveRunStore } from '@/domains/conversation/features/interactive-run';
import { createConversationUserInputAdmission } from '@/domains/conversation/features/user-input-admission';
import { prepareTableFillRunCommand } from './prepareTableFillRunCommand';
import { ensureHistoryWindowTailForBottom } from '@/domains/conversation/history';
import { invokeForegroundRun } from '@/domains/conversation/services/orchestration/invokeForegroundRun';
import { requestSaveBeforeAssistantInvoke } from '@/domains/conversation/services/orchestration/helpers/requestSaveBeforeAssistantInvoke';
import { resolveCurrentTableFillMessage } from '../functions/resolveCurrentTableFillMessage';
import {
  deactivateTableAiMode,
  useTableAiModeStore,
} from '@/domains/editor/features/table-ai-mode';
import {
  buildTableFillRowPlans,
  tableFillWritePort,
  tableFillWriteSessions,
  type TableFillInputReference,
} from '@/domains/editor/features/table-fill-write';
import { buildTableFillBatchPlan } from '../functions/buildTableFillBatchPlan';
import { executeTableFillRun } from './executeTableFillRun';
import type { TableFillWorkflow } from '../definitions/tableFillWorkflow';
import { orchestrateCommittedConversationTitle } from '@/domains/conversation/services/orchestration/orchestrateCommittedConversationTitle';

interface ActiveColumnRef {
  readonly rect: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
  };
}

function mapActiveInputRefs(
  refs: Readonly<Record<string, ActiveColumnRef>>,
): TableFillInputReference[] {
  return Object.entries(refs).map(([key, value]) => ({
    refKey: key,
    label: key,
    rect: { ...value.rect },
  }));
}

export function useTableFillWorkflow(): TableFillWorkflow {
  const uiStore = useUIStore();
  const assistantStore = useAssistantStore();
  const tableAiModeStore = useTableAiModeStore();
  const navigationScope = useNavigationScope();
  const interactiveRunStore = useInteractiveRunStore();
  /** 最近一次填写的后台运行。退出表格模式不清掉它，下一次填写才知道要等谁停下。 */
  let latestRun: { readonly conversationId: string; readonly controller: AbortController } | null = null;

  /** 只收回写入权；后台由 executeTableFillRun 随即按运行编号取消。 */
  const cancel = (): void => {
    const controller = tableAiModeStore.session?.execution.controller;
    if (!controller) return;
    controller.abort();
    tableAiModeStore.clearExecution();
  };

  return {
    async submit(prompt: string): Promise<void> {
      const session = tableAiModeStore.session;
      if (!tableAiModeStore.isActive || !session) {
        throw new Error('[TableFillWorkflow] table mode is not active');
      }
      const editor = uiStore.getEditor();
      const outputRect = session.context.outputRect;
      if (!editor || !outputRect || !session.table.rootBlockId) {
        throw new Error('[TableFillWorkflow] table context is incomplete');
      }

      await executeTableFillRun(
        {
          prompt,
          editor,
          table: {
            initialPos: session.table.lastKnownPos,
            rootBlockId: session.table.rootBlockId,
          },
          outputRect,
          activeInputRefs: mapActiveInputRefs(session.context.activeColumnRefs),
          imageGenerationModelId: readEffectiveModelPurposeBinding('image_generation') ?? undefined,
          modelPurposeSnapshot: captureModelPurposeSnapshot(),
        },
        {
          executionState: {
            begin: (controller) => {
              tableAiModeStore.beginExecution(controller);
            },
            settle: (params) => {
              tableAiModeStore.settleExecution(params);
            },
          },
          readActiveConversationId: () => assistantStore.activeConversation?.id ?? null,
          ensureHistoryTail: ensureHistoryWindowTailForBottom,
          prepareRunCommand: ({ signal }) => prepareTableFillRunCommand({
            signal,
            assistantStore,
            navigationScope,
          }),
          createUserInputAdmission: ({ run }) => (
            createConversationUserInputAdmission({
              expectation: {
                conversationId: run.conversationId,
                messageId: run.messageId,
                operation: 'append',
              },
              commitUserInput: useConversationProjectionActions().commitUserInput,
              onCommitted: (_message, event) => {
                orchestrateCommittedConversationTitle({
                  event,
                  wasNewConversation: run.wasNewConversation,
                  scope: navigationScope.currentScope,
                  onHistorySynced: () => assistantStore.setSelectedConversation(run.conversationId),
                });
              },
            })
          ),
          buildRowPlans: buildTableFillRowPlans,
          buildBatchPlan: (rows) => buildTableFillBatchPlan(rows, {
            createUnitId: () => `table-fill-unit-${generateMessageId()}`,
            createSubrunId: () => `table-fill-subrun-${generateMessageId()}`,
            describeRow: (row) => resolveCurrentTableFillMessage(
              'tableFill.card.step',
              { index: row.rowIndex + 1 },
            ),
          }),
          createSessionId: () => `table-fill-session-${generateMessageId()}`,
          writePort: tableFillWritePort,
          writeSessions: tableFillWriteSessions,
          requestSave: requestSaveBeforeAssistantInvoke,
          foregroundRun: {
            settlePrevious: async () => {
              if (!latestRun) return;
              await cancelInteractiveRunStartedBy(latestRun.conversationId, latestRun.controller, {
                reason: 'rerun_replaced_foreground_run',
              });
            },
            invoke: (run) => {
              latestRun = { conversationId: run.conversationId, controller: run.controller };
              return invokeForegroundRun({
                ...run,
                params: {
                  ...run.params,
                  eventDispatcher: useConversationProjectionActions().handleSseEvent,
                },
              });
            },
            cancel: (conversationId, controller) => {
              // 失败提示和状态恢复已由 interactive-run 写入对话，与正文停止一致。
              void cancelInteractiveRunStartedBy(conversationId, controller).catch((error: unknown) => {
                console.error('[TableFillWorkflow] background run cancellation failed', error);
              });
            },
            isStopping: (conversationId) => (
              interactiveRunStore.snapshotFor(conversationId)?.status === 'cancelling'
            ),
          },
          resolveProcessingFailureMessage: () => resolveCurrentTableFillMessage(
            'tableFill.flow.processingFailed',
          ),
        },
      );
    },
    cancel,
    async deactivate(): Promise<void> {
      const session = tableAiModeStore.session;
      cancel();
      await deactivateTableAiMode({
        editor: uiStore.getEditor(),
        shouldUndoColumnAddition: session?.context.outputColumnAdded === true,
      });
    },
  };
}
