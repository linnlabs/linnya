import { onScopeDispose, watch } from 'vue';
import { documentSaveNotificationKey, getActiveFileSession, hideWorkspaceNotification, markActiveFileDirty } from '@plugin/renderer/workspaceRuntime';
import { registerSlidesDocumentSaveParticipant } from '../../features/documentRuntime';
import { useTextInputSession, useSlidesEditingInteractionStore } from '../../features/editingInteraction';
import { useSlidesManualSubmissionStore, type ManualEditSubmissionPort } from '../../features/manualEditing/submission';
import { useManualEditingLocalization } from '../../features/manualEditing/ui';
import { useSlidesStore } from '../../features/documentRuntime';

/** 页面组合根连接输入、写队列和文档生命周期；各 feature 不反向依赖对方。 */
export function useSlidesDocumentSave(submission: ManualEditSubmissionPort): void {
  const slides = useSlidesStore();
  const editing = useSlidesEditingInteractionStore();
  const manual = useSlidesManualSubmissionStore();
  const text = useTextInputSession(submission);
  const { manualEditingMessage: message } = useManualEditingLocalization();
  onScopeDispose(registerSlidesDocumentSaveParticipant({
    readDocumentId: () => slides.currentDeckId,
    async save(finishInput) {
      // 实时编辑已在结束输入时自动提交；后台定时器不能打断正在输入的会话。
      if (!finishInput && editing.textSession.phase === 'editing') return false;
      do {
        if (text.requestCommit() === 'blocked') {
          throw new Error(message('slides.manualEditing.error.compositionUnfinished'));
        }
        await submission.flush();
        // 等待期间仍允许交互；退出前把这段时间的新输入也交给同一队列。
      } while (editing.textSession.phase === 'editing' && editing.textSession.draft !== editing.textSession.baseline);
      if (editing.hasFailedTextDraft) {
        throw new Error(message('slides.manualEditing.error.textDraftRetained'));
      }
      return true;
    },
  }));
  watch(() => {
    const session = editing.textSession;
    return manual.submission.phase === 'submitting' || manual.queue.length > 0
      || editing.hasFailedTextDraft
      || (session.phase === 'editing' && session.draft !== session.baseline);
  }, dirty => {
    const documentId = slides.currentDeckId;
    if (!documentId || getActiveFileSession()?.documentId !== documentId) return;
    markActiveFileDirty(dirty);
    // 结束输入时的自动提交和放弃失败草稿都能解除保存阻塞。队列失败清空时仍要保留报错。
    if (!dirty && !manual.errorMessage) hideWorkspaceNotification(documentSaveNotificationKey(documentId));
  });
}
