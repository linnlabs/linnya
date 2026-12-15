import { editableTextEqual, type SlidesEditableTextContent, type SlidesManualEditOperation } from '@plugin/slides/shared/authoringEditing';
import { logSlidesVerbose } from '../../../shared/diagnosticLogging';
import { computed } from 'vue';
import { useSlidesManualSubmissionStore, type ManualEditSubmissionPort } from '../../manualEditing/submission';
import type { TextEditingTarget } from '../../textEditing';
import type { TextDraftPresentation } from '../definitions/editingInteractionTypes';
import { openTextInputSession, settleTextDraft } from '../functions/textInputTransitions';
import { useSlidesEditingInteractionStore } from '../store/slidesEditingInteractionStore';

/** 同步结束浏览器输入，异步回执只结算该操作的无焦点草稿。 */
export function useTextInputSession(submission: Pick<ManualEditSubmissionPort, 'enqueue'>) {
  const store = useSlidesEditingInteractionStore();
  const manual = useSlidesManualSubmissionStore();
  const target = computed(() => store.textSession.phase === 'editing' ? store.textSession.target : null);
  const sessionId = computed(() => store.textSession.phase === 'editing' ? store.textSession.sessionId : null);
  const composing = computed(() => store.textSession.phase === 'editing' && store.textSession.composing);
  const selectAll = computed(() => store.textSession.phase === 'editing' && store.textSession.selectAll === true);
  const draft = computed({
    get: () => store.textSession.phase === 'editing' ? store.textSession.draft : '',
    set: (value: SlidesEditableTextContent) => {
      const session = store.textSession;
      if (session.phase === 'editing') store.setTextSession({ ...session, draft: value });
    },
  });

  function open(next: TextEditingTarget, presentedDraft?: TextDraftPresentation, options: { readonly selectAll?: boolean } = {}): void {
    if (requestCommit() === 'blocked') return;
    const previous = presentedDraft ?? store.textDrafts.find(entry => entry.target.elementId === next.elementId);
    const opened = openTextInputSession(next, previous, crypto.randomUUID());
    const session = options.selectAll && opened.phase === 'editing' ? { ...opened, selectAll: true } : opened;
    store.setTextSession(session);
    if (session.phase === 'editing') logSlidesVerbose('EditingInteraction', 'text_open', { sessionId: session.sessionId, elementId: next.elementId });
  }

  function requestCommit(): 'submitted' | 'closed' | 'blocked' {
    const session = store.textSession;
    if (session.phase === 'idle') return 'closed';
    if (session.composing) {
      store.setTextSession({ ...session, finishRequested: true });
      return 'blocked';
    }
    // 必须先交还交互所有权；blur 重入、同步拒绝都不能重新锁住输入会话。
    store.setTextSession({ phase: 'idle' });
    const failed = store.textDrafts.some(entry => entry.target.elementId === session.target.elementId && entry.status === 'failed');
    if (failed && editableTextEqual(session.draft, session.target.content)) {
      discardRestoredDraft(session.target.elementId);
      return 'closed';
    }
    if (editableTextEqual(session.draft, session.baseline) && !failed) return 'closed';
    const operation: Extract<SlidesManualEditOperation, { op: 'set_text_content' }> = session.target.targetKind === 'shape'
      ? shapeTextOperation(session.target, session.draft)
      : { op: 'set_text_content', targetKind: 'text', target: session.target.authoringRef, content: session.draft };
    const ticket = submission.enqueue({ operation, visualPreviews: [{ elementId: session.target.elementId,
      affectedElementIds: [session.target.elementId], operation }] });
    store.setTextDrafts([
      ...store.textDrafts.filter(entry => entry.target.elementId !== session.target.elementId),
      { sessionId: session.sessionId, clientOperationId: ticket.clientOperationId,
        target: session.target, content: session.draft, status: 'pending' },
    ]);
    logSlidesVerbose('EditingInteraction', 'text_handoff', { sessionId: session.sessionId, clientOperationId: ticket.clientOperationId, elementId: session.target.elementId });
    void ticket.settled.then(result => {
      logSlidesVerbose('EditingInteraction', 'text_settled', { sessionId: session.sessionId, clientOperationId: ticket.clientOperationId, status: result.status });
      store.setTextDrafts(settleTextDraft(store.textDrafts, ticket.clientOperationId, result));
    });
    return 'submitted';
  }

  /**
   * 失败后保留的文字被改回了已保存内容：没有任何东西需要写入，草稿随之作废。
   * 否则构建持续失败时再写一次仍会失败，离开文稿的保存屏障会一直拒绝。
   */
  function discardRestoredDraft(elementId: string): void {
    dropTextDrafts(entry => entry.target.elementId === elementId);
    logSlidesVerbose('EditingInteraction', 'text_draft_restored', { elementId });
  }

  /**
   * 用户在失败横幅里明确放弃：只丢掉写入失败后保留的文字，不写入、不再确认。
   * 构建持续失败或对象已被删除（草稿再也打不开）时，这是离开文稿的出路。
   * 正在排队保存的文字和其他对象上的输入不受影响。
   */
  function discardFailedDrafts(): void {
    const failed = store.textDrafts.filter(entry => entry.status === 'failed');
    if (!failed.length) return;
    const session = store.textSession;
    // 正在重新编辑的正是失败草稿：直接收起输入，不能结束输入时把它再提交一遍。
    if (session.phase === 'editing' && failed.some(entry => entry.target.elementId === session.target.elementId)) {
      store.setTextSession({ phase: 'idle' });
    }
    dropTextDrafts(entry => entry.status === 'failed');
    logSlidesVerbose('EditingInteraction', 'text_drafts_discarded', { elementIds: failed.map(entry => entry.target.elementId) });
  }

  function dropTextDrafts(dropped: (entry: TextDraftPresentation) => boolean): void {
    const remaining = store.textDrafts.filter(entry => !dropped(entry));
    store.setTextDrafts(remaining);
    // 失败提示写着“未保存文字已保留”，最后一份草稿作废后一并撤下；已写入待刷新时的提示要留着。
    if (!remaining.some(entry => entry.status === 'failed') && manual.submission.phase !== 'awaiting_frame') {
      manual.setError(null);
    }
  }

  function cancel(): void { store.setTextSession({ phase: 'idle' }); }
  function beginComposition(): void {
    const session = store.textSession;
    if (session.phase === 'editing') store.setTextSession({ ...session, composing: true });
  }
  function endComposition(): void {
    const session = store.textSession;
    if (session.phase !== 'editing') return;
    store.setTextSession({ ...session, composing: false });
    if (session.finishRequested) requestCommit();
  }
  function handleEscape(event: KeyboardEvent): void {
    if (event.isComposing || composing.value) return;
    // 与 PowerPoint、Keynote 一致：Esc 结束输入并保留文字，回退交给文稿撤销。
    event.preventDefault(); event.stopPropagation(); requestCommit();
  }
  function handleCommitShortcut(event: KeyboardEvent): void {
    if (event.isComposing || composing.value) return;
    event.preventDefault(); event.stopPropagation(); requestCommit();
  }
  function reconcileTarget(next: TextEditingTarget | null): void {
    const session = store.textSession;
    if (session.phase !== 'editing') return;
    if (!next || next.elementId !== session.target.elementId) {
      // 外部更新删除了对象时仍保留用户输入，显式走后端冲突/失败回执。
      requestCommit();
      return;
    }
    store.setTextSession({ ...session, target: next });
  }
  return { target, sessionId, draft, composing, selectAll, open, requestCommit, cancel, discardFailedDrafts, beginComposition, endComposition,
    handleEscape, handleCommitShortcut, reconcileTarget };
}

function shapeTextOperation(target: TextEditingTarget, content: SlidesEditableTextContent): Extract<SlidesManualEditOperation, { op: 'set_text_content'; targetKind: 'shape' }> {
  if (typeof content !== 'string') throw new Error('Shape input must remain plain text.');
  return { op: 'set_text_content', targetKind: 'shape', target: target.authoringRef, content };
}
