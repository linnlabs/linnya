import type { Editor } from '@tiptap/core';
import { PromptKeys } from '@app/schemas';
import type { streamAgentRun } from '@app/model-inference';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import { getReviewContextConfig } from '../config/contextConfig';
import { IDLE_REVIEW_PROGRESS } from '../definitions/reviewProgress';
import {
  describeReviewFailure,
  hasReviewAnnotations,
  isReviewAbortError,
  resolveReviewPostTerminationStatus,
  ReviewWorkflowError,
} from '../functions/reviewRunPolicy';
import type { useReviewStore } from '../store/reviewStore';
import {
  type chunkReviewDocumentFromEditor,
  withReviewDocumentVersion,
} from '../utils/reviewDocumentChunker';

export type ReviewCancelReason = 'user' | 'panel-close' | 'document-switch' | 'superseded';

export interface ReviewAnnotationStoreLike {
  readonly annotations?: { readonly value?: unknown };
  readonly mergeAnnotationsFromDocumentJson?: (content: unknown) => unknown;
}

export interface ReviewEditorLike {
  readonly isDestroyed?: boolean;
  readonly annotationStore?: ReviewAnnotationStoreLike;
}

export interface ReadDocumentResponseLike {
  readonly success: boolean;
  readonly data?: {
    readonly versionNumber?: number;
    readonly content?: unknown;
  };
  readonly error?: unknown;
}

export interface ReviewRunOrchestratorDeps {
  readonly getEditor: () => (Editor & ReviewEditorLike) | null;
  readonly getCurrentDocumentId: () => string | null;
  readonly getEditorDocumentId: (editor: Editor) => string | null;
  readonly requestSaveBeforeAiInvoke: () => Promise<boolean>;
  readonly readDocument: (documentId: string) => Promise<ReadDocumentResponseLike>;
  readonly refreshDocumentSession: (editor: Editor, documentId: string) => Promise<void>;
  readonly chunkDocument: typeof chunkReviewDocumentFromEditor;
  readonly streamAgentRun: typeof streamAgentRun;
  readonly notifyError: (message: string) => void;
  readonly resolveMessage: EditorMessageResolver;
  readonly generateRunId: () => string;
}

interface ActiveReviewRun {
  readonly token: number;
  readonly runId: string;
  readonly documentId: string;
  readonly controller: AbortController;
  cancelReason: ReviewCancelReason | null;
}

function createReviewAbortError(): DOMException {
  return new DOMException('Review aborted', 'AbortError');
}

function isSupersededOrSwitched(run: ActiveReviewRun): boolean {
  return run.cancelReason === 'superseded' || run.cancelReason === 'document-switch';
}

export function createReviewRunOrchestrator(
  state: ReturnType<typeof useReviewStore>,
  deps: ReviewRunOrchestratorDeps,
) {
  const {
    getEditor,
    getCurrentDocumentId,
    getEditorDocumentId,
    requestSaveBeforeAiInvoke,
    readDocument,
    refreshDocumentSession,
    chunkDocument,
    streamAgentRun: runAgentStream,
    notifyError,
    resolveMessage,
    generateRunId,
  } = deps;

  let nextToken = 0;
  let activeRun: ActiveReviewRun | null = null;
  let lastDocumentId: string | null = getCurrentDocumentId();

  function isSameDocument(
    editor: Editor & ReviewEditorLike,
    documentId: string,
    hadBoundSession: boolean,
  ): boolean {
    if (editor.isDestroyed) return false;
    if (getCurrentDocumentId() !== documentId) return false;
    const boundDocumentId = getEditorDocumentId(editor);
    if (hadBoundSession) {
      // 文档会话在关闭或切换前会先解绑；只要解绑或换了文档，就不再把旧审阅结果写回编辑器。
      return boundDocumentId === documentId;
    }
    return boundDocumentId === null || boundDocumentId === documentId;
  }

  function assertRunStillCurrent(
    run: ActiveReviewRun,
    editor: Editor & ReviewEditorLike,
    hadBoundSession: boolean,
  ): void {
    if (run.controller.signal.aborted) {
      throw createReviewAbortError();
    }
    if (activeRun !== run || !isSameDocument(editor, run.documentId, hadBoundSession)) {
      run.cancelReason = run.cancelReason ?? 'document-switch';
      run.controller.abort('document-changed');
      throw createReviewAbortError();
    }
  }

  /**
   * 把后端已经落库的批注同步回当前文档会话：
   * - 有正式 document-session 时走 refreshMarkdownDocumentSession，让快照版本与基线同步前移，
   *   并由三方合并保留审阅期间的独立正文编辑，防止后续保存用旧视图覆盖已落库批注；
   * - 仅在无绑定会话的轻量测试环境回退到 annotationStore.mergeAnnotationsFromDocumentJson。
   */
  async function syncCommittedAnnotations(
    editor: Editor & ReviewEditorLike,
    annoStore: ReviewAnnotationStoreLike,
    documentId: string,
    hadBoundSession: boolean,
    prefetchedContent?: unknown,
  ): Promise<boolean> {
    if (!isSameDocument(editor, documentId, hadBoundSession)) return false;

    if (hadBoundSession) {
      await refreshDocumentSession(editor, documentId);
      return isSameDocument(editor, documentId, hadBoundSession);
    }

    let content = prefetchedContent;
    if (content === undefined) {
      const latest = await readDocument(documentId);
      if (!isSameDocument(editor, documentId, hadBoundSession)) return false;
      if (latest.success) content = latest.data?.content;
    }
    if (content !== undefined && typeof annoStore.mergeAnnotationsFromDocumentJson === 'function') {
      annoStore.mergeAnnotationsFromDocumentJson(content);
    }
    return isSameDocument(editor, documentId, hadBoundSession);
  }

  function applyCancelledStatus(annoStore: ReviewAnnotationStoreLike | undefined): void {
    const nextStatus = resolveReviewPostTerminationStatus({
      outcome: 'cancelled',
      hasReviewAnnotations: hasReviewAnnotations(annoStore?.annotations?.value),
    });
    state.progress = 0;
    state.progressState = IDLE_REVIEW_PROGRESS;
    state.currentReviewRunId = null;
    state.setStatus(nextStatus);
  }

  function cancelReview(reason: Extract<ReviewCancelReason, 'user' | 'panel-close'> = 'user'): void {
    const run = activeRun;
    if (!run) {
      if (state.status === 'processing') {
        state.resetReview();
      }
      return;
    }

    const currentDocumentId = getCurrentDocumentId();
    if (currentDocumentId !== run.documentId) {
      // 切换或关闭文档时，外壳可能先于侧边栏 watcher 卸载面板；此时当前文档已变化，
      // 按切换文档中止并立即重置状态，避免审阅界面卡在 processing。
      run.cancelReason = 'document-switch';
      run.controller.abort('document-switch');
      activeRun = null;
      lastDocumentId = currentDocumentId;
      state.resetReview();
      return;
    }

    run.cancelReason = reason;
    run.controller.abort(reason);

    // 先同步把 UI 从 processing 退出（保留已选角色、背景和目标），避免关闭后立即重开看到旧进度；
    // 异步收尾同步若拉回刚刚落库的批注，会再平滑切入结果页。
    const editor = getEditor();
    if (editor && !editor.isDestroyed) {
      applyCancelledStatus(editor.annotationStore);
    } else {
      state.resetReview();
    }
  }

  function handleDocumentSwitch(nextDocumentId: string | null): void {
    const documentChanged = lastDocumentId !== nextDocumentId;
    lastDocumentId = nextDocumentId;

    const run = activeRun;
    if (run && run.documentId !== nextDocumentId) {
      run.cancelReason = 'document-switch';
      run.controller.abort('document-switch');
      activeRun = null;
    }

    if ((documentChanged && state.status !== 'idle') || (!activeRun && state.status === 'processing')) {
      state.resetReview();
    }
  }

  async function startReview(): Promise<void> {
    const selectedAgents = [...state.selectedAgents];
    if (selectedAgents.length === 0) return;

    const editor = getEditor();
    const annoStore = editor?.annotationStore;
    const documentId = getCurrentDocumentId();

    if (!editor || !annoStore) {
      console.warn('[ReviewOrchestrator] 无法开始审阅：缺少必要的编辑器或批注状态实例', {
        hasEditor: !!editor,
        hasAnnotationStore: !!annoStore,
      });
      return;
    }

    if (!documentId) {
      console.warn('[ReviewOrchestrator] 无法开始审阅：当前没有打开的文档（documentId 为空）');
      return;
    }

    // 连续两次启动：先中止旧运行并标记 superseded，旧运行的异步收尾不会改写新运行状态。
    if (activeRun) {
      activeRun.cancelReason = 'superseded';
      activeRun.controller.abort('superseded');
    }

    const runId = generateRunId();
    const run: ActiveReviewRun = {
      token: ++nextToken,
      runId,
      documentId,
      controller: new AbortController(),
      cancelReason: null,
    };
    activeRun = run;
    lastDocumentId = documentId;

    const hadBoundSession = getEditorDocumentId(editor) === documentId;
    const reviewBackground = state.reviewBackground;
    const reviewGoal = state.reviewGoal;
    state.beginReview(runId);

    try {
      const saved = await requestSaveBeforeAiInvoke();
      assertRunStillCurrent(run, editor, hadBoundSession);
      if (!saved) {
        throw new ReviewWorkflowError(
          'save_before_review_failed',
          '审阅前保存文档失败，已停止审阅以避免覆盖未保存内容',
        );
      }

      const baselineDocument = await readDocument(documentId);
      assertRunStillCurrent(run, editor, hadBoundSession);
      if (
        !baselineDocument.success
        || typeof baselineDocument.data?.versionNumber !== 'number'
      ) {
        throw new ReviewWorkflowError(
          'document_version_unavailable',
          '无法读取审阅文档版本，已停止审阅',
        );
      }
      let expectedDocumentVersion = baselineDocument.data.versionNumber;

      // 1) 分段导出全文（按块）
      const config = getReviewContextConfig();
      const chunks = await chunkDocument({
        editor,
        documentId,
        config,
      });
      assertRunStillCurrent(run, editor, hadBoundSession);
      if (chunks.length === 0) {
        console.warn('[ReviewOrchestrator] 文档为空或无法导出分段，跳过审阅');
        state.progressState = { phase: 'completed' };
        state.setStatus('results');
        return;
      }

      // 2) 顺序执行：外层按角色，内层按 chunk
      const totalCalls = selectedAgents.length * chunks.length;
      let completedCalls = 0;

      for (const agent of selectedAgents) {
        for (const chunk of chunks) {
          assertRunStillCurrent(run, editor, hadBoundSession);

          const chunkIndex = chunk.chunkIndex;
          state.progressState = {
            phase: 'reviewingChunk',
            agentId: agent.id,
            chunkIndex,
            totalChunks: chunks.length,
          };

          const query = '请审阅你收到的 document_fragment，并严格通过 tool_calls 创建批注。';

          await runAgentStream(
            {
              prompt: query,
              promptKey: PromptKeys.REVIEW,
              enableTools: true,
              persist: false,
              historyMode: 'isolated',
              documentFragment: withReviewDocumentVersion(
                chunk.document_fragment,
                expectedDocumentVersion,
              ),
              reviewRunId: runId,
              agentId: agent.id,
              chunkIndex,
              totalChunks: chunks.length,
              reviewBackground,
              reviewGoal,
            },
            {
              onError: (streamError: Error) => {
                console.error('[ReviewOrchestrator] Review stream error:', streamError);
              },
            },
            run.controller.signal,
          );
          assertRunStillCurrent(run, editor, hadBoundSession);

          completedCalls += 1;
          state.progress = Math.round((completedCalls / totalCalls) * 100);

          // 3) 后端工具已创建新文档版本；读取最新版本号并通过文档会话刷新合并批注，
          // 确保本地会话基线前移且不覆盖审阅期间的本地正文编辑。
          const documentResult = await readDocument(documentId);
          assertRunStillCurrent(run, editor, hadBoundSession);

          if (documentResult.success && documentResult.data?.content) {
            if (typeof documentResult.data.versionNumber !== 'number') {
              throw new ReviewWorkflowError(
                'post_chunk_version_unavailable',
                '后端未返回审阅后的文档版本',
              );
            }
            expectedDocumentVersion = documentResult.data.versionNumber;
            await syncCommittedAnnotations(
              editor,
              annoStore,
              documentId,
              hadBoundSession,
              documentResult.data.content,
            );
            assertRunStillCurrent(run, editor, hadBoundSession);
          } else if (!documentResult.success) {
            console.warn('[ReviewOrchestrator] 合并审阅批注失败:', documentResult.error);
          } else {
            console.warn('[ReviewOrchestrator] 合并审阅批注失败: 后端未返回文档内容');
          }
        }
      }

      assertRunStillCurrent(run, editor, hadBoundSession);
      state.progressState = { phase: 'completed' };
      state.setStatus('results');
    } catch (error: unknown) {
      // 已被新启动替代或已切换文档：静默退出，不写新文档的审阅状态，也不合并旧文档内容。
      if (isSupersededOrSwitched(run)) {
        return;
      }
      if (activeRun !== run || !isSameDocument(editor, documentId, hadBoundSession)) {
        return;
      }

      const aborted = isReviewAbortError(error) || run.controller.signal.aborted;

      // 中止或失败时，后端工具可能已在当前段写入批注；仍在原文档时先同步回来，避免丢失或被旧编辑视图覆盖。
      try {
        await syncCommittedAnnotations(editor, annoStore, documentId, hadBoundSession);
      } catch (syncError: unknown) {
        console.warn('[ReviewOrchestrator] 审阅收尾同步已落库批注失败:', syncError);
      }

      // 同步完成后再次核对身份：期间若切换了文档或重新发起了审阅，不再改写状态。
      if (
        activeRun !== run
        || isSupersededOrSwitched(run)
        || !isSameDocument(editor, documentId, hadBoundSession)
      ) {
        return;
      }

      if (aborted) {
        applyCancelledStatus(annoStore);
        return;
      }

      console.error('[ReviewOrchestrator] 审阅执行失败:', error);
      notifyError(describeReviewFailure(error, resolveMessage));

      const nextStatus = resolveReviewPostTerminationStatus({
        outcome: 'failed',
        hasReviewAnnotations: hasReviewAnnotations(annoStore.annotations?.value),
      });
      if (nextStatus === 'results') {
        state.progressState = { phase: 'failed' };
        state.setStatus('results');
      } else {
        // 没有已落库的审阅批注时回到设置页（保留已选角色、背景和目标），避免显示误导的“暂无建议”空状态。
        state.resetReview();
      }
    } finally {
      if (activeRun === run) {
        activeRun = null;
      }
    }
  }

  return {
    startReview,
    cancelReview,
    handleDocumentSwitch,
  };
}
