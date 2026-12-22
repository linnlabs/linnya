import { PromptKeys } from '@app/schemas';
import type {
  ExecuteTableFillRunDependencies,
  TableFillWorkflowInput,
} from '../definitions/tableFillWorkflow';
import {
  assertCompletedBatchUnitsWereWritten,
  readTableFillWriteCommand,
} from '../functions/tableFillStreamContracts';

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function createAbortError(): Error {
  const error = new Error('Table fill was cancelled');
  error.name = 'AbortError';
  return error;
}

export async function executeTableFillRun(
  input: TableFillWorkflowInput,
  dependencies: ExecuteTableFillRunDependencies,
): Promise<void> {
  // 表格写入权与后台运行是两件事：用户退出时写入权立即收回，后台要按运行编号另行取消，
  // 期间连接保持打开（编号可能还没送到）。
  const writeAccess = new AbortController();
  const runController = new AbortController();
  dependencies.executionState.begin(writeAccess);

  const sessionId = dependencies.createSessionId();
  const successfulWriteCounts = new Map<string, number>();
  let sessionStarted = false;
  let failure: Error | null = null;
  let finishLocally!: () => void;
  const locallyFinished = new Promise<void>(resolve => { finishLocally = resolve; });
  writeAccess.signal.addEventListener('abort', () => finishLocally(), { once: true });
  /** 流程完整性失败：本次填写到此为止，不再等后台总结。 */
  const failIntegrity = (error: unknown): void => {
    failure = toError(error);
    finishLocally();
  };

  try {
    const rowPlans = dependencies.buildRowPlans({
      editor: input.editor,
      table: input.table,
      outputRect: input.outputRect,
      activeInputRefs: input.activeInputRefs,
      promptTemplate: input.prompt,
    });
    const batch = dependencies.buildBatchPlan(rowPlans.rows);

    const activeConversationId = dependencies.readActiveConversationId();
    if (activeConversationId) {
      await dependencies.ensureHistoryTail(activeConversationId);
    }

    const prepared = await dependencies.prepareRunCommand({
      signal: writeAccess.signal,
    });
    if (!prepared.ok) {
      if (prepared.reason === 'cancelled') throw createAbortError();
      throw new Error(prepared.message);
    }
    const userInputAdmission = dependencies.createUserInputAdmission({
      run: prepared.run,
      prompt: input.prompt,
    });

    await dependencies.requestSave();
    await dependencies.foregroundRun.settlePrevious();
    if (writeAccess.signal.aborted) throw createAbortError();
    dependencies.writeSessions.beginSession({
      sessionId,
      editor: input.editor,
      table: rowPlans.table,
      units: batch.writeTargets,
      insertedColumnUndoStep: input.insertedColumnUndoStep,
      signal: writeAccess.signal,
    });
    sessionStarted = true;

    const { conversationId } = prepared.run;
    const acceptsResults = (): boolean => (
      !failure
      && !writeAccess.signal.aborted
      && !dependencies.foregroundRun.isStopping(conversationId)
    );

    const run = dependencies.foregroundRun.invoke({
      conversationId,
      controller: runController,
      params: {
        userMessage: { text: input.prompt },
        projectId: prepared.run.projectId,
        options: {
          promptKey: PromptKeys.SYSTEM_BATCH_SUMMARIZER,
          conversationId,
          messageId: prepared.run.messageId,
          projectMetadata: prepared.run.projectMetadata,
          activity: { runId: prepared.run.runId, feature: 'table_fill' },
          context: {
            modelPurposeSnapshot: input.modelPurposeSnapshot,
            ...(input.imageGenerationModelId
              ? { imageGenerationModelId: input.imageGenerationModelId }
              : {}),
          },
          hostToolCall: {
            tool_name: 'subrun_batch',
            args: {
              worker_prompt_key: batch.args.worker_prompt_key,
              subruns: batch.args.subruns,
            },
          },
        },
      },
      callbacks: {
        onUserInputCommitted: (event) => {
          userInputAdmission.accept(event);
        },
        onSubRunTrace: async (event) => {
          if (!acceptsResults()) return;
          try {
            const command = readTableFillWriteCommand({
              event,
              sessionId,
              unitIdBySubrunId: batch.unitIdBySubrunId,
            });
            if (!command) return;
            await dependencies.writePort.enqueueWrite(command);
            successfulWriteCounts.set(
              command.unitId,
              (successfulWriteCounts.get(command.unitId) ?? 0) + 1,
            );
          } catch (error) {
            // 在途写入被用户退出打断属于取消，不是写入失败。
            if (!writeAccess.signal.aborted) failIntegrity(error);
          }
        },
        onToolOutput: (event) => {
          if (!('status' in event) || !acceptsResults()) return;
          try {
            assertCompletedBatchUnitsWereWritten({
              event,
              expectedUnitIds: batch.unitIds,
              successfulWriteCounts,
            });
          } catch (error) {
            failIntegrity(error);
          }
        },
      },
    });

    // 用户退出或本地写入失败后不等后台收口：表格和输入框立即可用，后台的停止与断线提示归 interactive-run。
    const endedBy = await Promise.race([
      run.then(() => 'run' as const),
      locallyFinished.then(() => 'local' as const),
    ]);
    if (endedBy === 'local') dependencies.foregroundRun.cancel(conversationId, runController);
    if (writeAccess.signal.aborted) throw createAbortError();
    if (failure) throw failure;
    if (!userInputAdmission.committedMessage) {
      throw new Error('Table fill completed without a durable user input commit');
    }
  } catch (error) {
    failure = toError(error);
  } finally {
    const cancelled = writeAccess.signal.aborted || failure?.name === 'AbortError';
    if (sessionStarted) {
      if (cancelled) {
        try {
          // signal listener 负责尽快阻止新写入；编排层仍显式确认取消终态，避免 session 生命周期依赖隐式监听。
          await dependencies.writePort.cancelSession(sessionId);
        } catch (error) {
          failure ??= toError(error);
        }
      } else {
        try {
          await dependencies.writePort.flush(sessionId);
        } catch (error) {
          failure ??= toError(error);
        }
      }
      try {
        await dependencies.writePort.endSession(sessionId);
      } catch (error) {
        failure ??= toError(error);
      }
    }

    dependencies.executionState.settle({
      controller: writeAccess,
      errorMessage: failure && !cancelled
        ? dependencies.resolveProcessingFailureMessage()
        : null,
    });
  }

  if (failure) throw failure;
}
