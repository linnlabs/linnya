import { PromptKeys } from '@app/schemas';
import type { streamAgentRun } from '@app/model-inference';
import type { UiEditorInstance } from '@shared/types/ai-ui';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import { readAnnotationsFromDocument } from '../../Annotation/runtime';
import { readMarkdownDocumentSessionId, type syncMarkdownDocumentSession } from '../../document-session';
import { getReviewContextConfig } from '../config/contextConfig';
import {
  describeReviewFailure,
  hasReviewAnnotationsForRun,
  ReviewWorkflowError,
} from '../functions/reviewRunPolicy';
import type { useReviewStore } from '../store/reviewStore';
import {
  exportReviewDocumentChunk,
  groupReviewDocumentChunks,
} from '../utils/reviewDocumentChunker';

interface ReviewRunOrchestratorDeps {
  readonly getEditor: () => UiEditorInstance;
  readonly getCurrentDocumentId: () => string | null;
  readonly requestSaveBeforeAiInvoke: () => Promise<boolean>;
  readonly syncDocument: typeof syncMarkdownDocumentSession;
  readonly streamAgentRun: typeof streamAgentRun;
  readonly openCommentsList: () => void;
  readonly notifyError: (message: string) => void;
  readonly resolveMessage: EditorMessageResolver;
  readonly generateRunId: () => string;
}

export interface StartReviewOptions {
  /** 本次审阅写出新评论时关闭审阅面板，复用顶栏开关。 */
  readonly onClosePanel?: () => void;
}

interface ActiveReviewRun {
  readonly editor: NonNullable<UiEditorInstance>;
  readonly documentId: string;
  readonly runId: string;
  readonly controller: AbortController;
  readonly onClosePanel?: () => void;
}

export function createReviewRunOrchestrator(
  state: ReturnType<typeof useReviewStore>,
  deps: ReviewRunOrchestratorDeps,
) {
  let activeRun: ActiveReviewRun | null = null;
  let lastDocumentId = deps.getCurrentDocumentId();

  function isCurrentDocument(editor: NonNullable<UiEditorInstance>, documentId: string): boolean {
    return !editor.isDestroyed && deps.getEditor() === editor
      && deps.getCurrentDocumentId() === documentId && readMarkdownDocumentSessionId(editor) === documentId;
  }

  // 取消后仍需接收本段已落库的批注。切换文档或启动新审阅后，旧运行没有写入权。
  function runStatus(run: ActiveReviewRun) {
    if (activeRun !== run || !isCurrentDocument(run.editor, run.documentId)) return 'obsolete';
    return run.controller.signal.aborted ? 'cancelled' : 'running';
  }

  /** 批注、合并基线与版本由文档会话一起同步；审阅只取下一次调用要用的版本。 */
  async function syncVersion({ editor, documentId }: ActiveReviewRun): Promise<number> {
    const version = await deps.syncDocument(editor, documentId).catch((error: unknown) => {
      console.error('[ReviewOrchestrator] 同步文档失败:', error);
      return null;
    });
    if (version === null) throw new ReviewWorkflowError('document_version_unavailable', '无法同步审阅文档');
    return version;
  }

  function hasNewCommentsFromRun(run: ActiveReviewRun): boolean {
    return hasReviewAnnotationsForRun(readAnnotationsFromDocument(run.editor.state.doc), run.runId);
  }

  /** 本次审阅写出了新评论：回到选角色初态、关掉审阅面板、打开右侧评论列表。 */
  function openReviewResults(run: ActiveReviewRun): void {
    state.resetReview();
    run.onClosePanel?.();
    deps.openCommentsList();
  }

  function handleDocumentSwitch(nextDocumentId: string | null): void {
    if (lastDocumentId === nextDocumentId) return;
    lastDocumentId = nextDocumentId;
    activeRun?.controller.abort('document-switch');
    activeRun = null;
    state.resetReview();
  }

  function cancelReview(reason: 'user' | 'panel-close' = 'user'): void {
    // 外壳可能先于文档监听器卸载侧栏。
    handleDocumentSwitch(deps.getCurrentDocumentId());
    if (!activeRun) return;
    activeRun.controller.abort(reason);
    state.resetReview();
  }

  async function startReview(options?: StartReviewOptions): Promise<void> {
    const selectedAgents = [...state.selectedAgents];
    const editor = deps.getEditor();
    const documentId = deps.getCurrentDocumentId();
    if (!selectedAgents.length || !editor || !documentId || !isCurrentDocument(editor, documentId)) return;

    activeRun?.controller.abort('superseded');
    const runId = deps.generateRunId();
    const run: ActiveReviewRun = {
      editor,
      documentId,
      runId,
      controller: new AbortController(),
      onClosePanel: options?.onClosePanel,
    };
    activeRun = run;
    lastDocumentId = documentId;
    const { reviewBackground, reviewGoal } = state;
    state.beginReview(runId);

    try {
      const saved = await deps.requestSaveBeforeAiInvoke();
      if (runStatus(run) !== 'running') return;
      if (!saved) throw new ReviewWorkflowError('save_before_review_failed', '审阅前保存文档失败');

      // 先同步再分组：同步可能带入外部刚写入的段落，它们也属于本次审阅范围。
      let version = await syncVersion(run);
      if (runStatus(run) !== 'running') return;
      const groups = await groupReviewDocumentChunks({ editor, config: getReviewContextConfig() });
      if (runStatus(run) !== 'running') return;

      const totalCalls = selectedAgents.length * groups.length;
      let completed = 0;
      for (const agent of selectedAgents) {
        for (const group of groups) {
          const { chunkIndex } = group;
          state.reviewChunk(agent.id, chunkIndex, groups.length);
          const chunk = await exportReviewDocumentChunk({ editor, documentId, group, versionNumber: version });
          if (runStatus(run) !== 'running') return;
          if (chunk) {
            try {
              await deps.streamAgentRun({
                prompt: '请审阅你收到的 document_fragment，只通过工具调用写评论。',
                promptKey: PromptKeys.REVIEW,
                enableTools: true,
                persist: false,
                historyMode: 'isolated',
                documentFragment: chunk.document_fragment,
                reviewRunId: runId,
                agentId: agent.id,
                chunkIndex,
                totalChunks: groups.length,
                reviewBackground,
                reviewGoal,
              }, {}, run.controller.signal);
            } finally {
              // 工具可能在流中断或取消前已写入批注，仍要同步。
              if (runStatus(run) !== 'obsolete') version = await syncVersion(run);
            }
            if (runStatus(run) !== 'running') return;
          }
          state.setProgress(Math.round((++completed / totalCalls) * 100));
        }
      }
      if (runStatus(run) !== 'running') return;
      activeRun = null;
      if (hasNewCommentsFromRun(run)) {
        openReviewResults(run);
      } else {
        state.resetReview({ emptyResult: true });
      }
    } catch (error: unknown) {
      if (runStatus(run) !== 'running') return;
      console.error('[ReviewOrchestrator] 审阅执行失败:', error);
      activeRun = null;
      if (hasNewCommentsFromRun(run)) {
        openReviewResults(run);
      } else {
        state.resetReview();
      }
      deps.notifyError(describeReviewFailure(error, deps.resolveMessage));
    } finally {
      if (activeRun === run) {
        activeRun = null;
        state.resetReview();
      }
    }
  }

  return { startReview, cancelReview, handleDocumentSwitch };
}
