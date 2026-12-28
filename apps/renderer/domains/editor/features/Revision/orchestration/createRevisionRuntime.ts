import { createRevisionPendingPerfSession } from '../observability/revisionPendingPerf';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { getRevisionState } from '../store/revisionState';
import type { CanonicalPendingSession, RevisionStore, PendingProjectionResult, RevisionCommit } from '../definitions/revision';
import { hasEditedInsertion, mergeEditedAcceptances, readRevisionBaseline, stripRevisionRoot } from '../functions/revisionProjectionBaseline';
import { hasTableRevisionStructureChanges, isInsideStructuralTableCell } from '../functions/tableRevisionStructure';
import { batchPendingDispatches, batchPendingDispatchesSync } from './batchPendingProjection';
import { serializeEditorMutation } from '../../../shared/orchestration/serializeEditorMutation';
import { DocumentRebaseConflictError } from '../../../functions/rebaseEditorDocument';
import { planPlainTextProjection } from '../utils/pending/nonInsertPendingRevisionBatchApplier';
import { applyParsedPendingRevisions, parsePendingRevision } from '../utils/pending/applyPendingRevisions';
import { mapWorkspacePendingToProjection } from '../functions/projectPendingSnapshot';
import { findRootBlockPosById } from '../utils/pending/pendingRevisionHelpers';
import { getFlag } from '../../../ui/services/editorFeatureFlags';
import { markdownSerializer } from '../../../services/markdownConversion';
import { alignEditorDocument } from '../../../functions/alignEditorDocument';
import { keepCurrentProjections } from '../functions/keepCurrentProjections';
import { markCitationDerivationTransaction, markPendingRevisionProjectionTransaction, markRemoteDocumentTransaction } from '../../../core/transactions/editorTransactionMeta';
import { restorePendingPresentation } from '../functions/restorePendingPresentation';
import { pendingListMayAffectCitationDerivation } from '../store/workspacePendingCitation';
import { assertPendingDecisionPreview } from '../functions/assertPendingDecisionPreview';
import { TABLE_REVISION_STRUCTURE_REFRESH_META } from '../extension/TableRevisionStructureExtension';

/** 装载、显示与用户动作的编排门面；数据库提交能力由文档会话绑定。 */
export function createRevisionRuntime(editor: Editor): RevisionStore {
  const state = getRevisionState(editor);
  let epoch = 0;
  let commit: RevisionCommit = async () => {
    throw new Error('当前编辑器尚未绑定文档会话');
  };
  const readBaseline = (document = editor.state.doc) => readRevisionBaseline(document, state.projections, state.projectionOnlyRoots);
  const keepShown = (document: ProseMirrorNode, pending: Parameters<RevisionStore['updateDocument']>[1]) => (
    keepCurrentProjections({ document, pending, current: editor.state.doc, currentBaseline: readBaseline(),
      sessions: state.canonicalPendingSessions.value, projections: state.projections })
  );
  const assertInsertionsUnedited: RevisionStore['assertInsertionsUnedited'] = (document, pending) => {
    if (!hasEditedInsertion(editor.state.doc, state.projections, keepShown(document, pending).keptBlockIds)) return;
    throw new DocumentRebaseConflictError('提议的新增文字里有本地编辑，无法换上更新后的建议。',
      'workspace.fileManager.markdown.editedInsertionConflict');
  };
  const rootAt = (blockId: string) => {
    const position = findRootBlockPosById(editor, blockId);
    return position === null ? null : editor.state.doc.nodeAt(position);
  };

  function project(blockIds: readonly string[]): Promise<PendingProjectionResult>;
  function project(blockIds: readonly string[], syncOnly: true): Promise<PendingProjectionResult | null>;
  async function project(blockIds: readonly string[], syncOnly = false): Promise<PendingProjectionResult | null> {
    const started = performance.now();
    const dtos = [...new Set(blockIds)].flatMap(id => {
      const dto = state.pendingDTOs.get(id);
      return dto && state.canonicalPendingSessions.value[id]?.projection === 'deferred' ? [dto] : [];
    });
    if (syncOnly && dtos.length !== blockIds.length) return null;
    // 没有要显示的修订就不进批次：批次会临时锁定编辑，普通的外部更新不该打断正在输入的用户。
    if (dtos.length === 0) return { requestedCount: blockIds.length, batchCount: 0, projectedCount: 0,
      skippedCount: blockIds.length, failedCount: 0, totalMs: performance.now() - started, flushMs: 0 };
    const perf = createRevisionPendingPerfSession(dtos.length);
    const before = new Map(dtos.flatMap(dto => { const root = rootAt(dto.blockId); return root ? [[dto.blockId, root] as const] : []; }));
    const parseStarted = performance.now();
    const inputs = dtos.map(dto => parsePendingRevision(mapWorkspacePendingToProjection(dto)));
    perf.addStage('parse', performance.now() - parseStarted);
    const planStarted = performance.now();
    const plain = planPlainTextProjection(editor, inputs);
    perf.addStage('plan', performance.now() - planStarted);
    if (syncOnly && !plain) return null;
    let success = 0, failed = 0, flushMs = 0;
    const options = { onFlush: (ms: number) => { flushMs = ms; } };
    const record = (failedIds: Set<string>, historyRootIds?: ReadonlyMap<unknown, string>) => {
      success = dtos.length - failedIds.size;
      failed = failedIds.size;
      for (const dto of dtos) {
        const baseline = before.get(dto.blockId), projected = rootAt(dto.blockId);
        if (baseline && projected) state.recordProjection(dto.blockId, baseline, projected, failedIds.has(`${dto.id}-${dto.revision}`),
          historyRootIds?.get(dto.blockId));
        else state.markProjectionFailed(dto.blockId);
      }
    };
    const fail = (error: unknown) => {
      console.error('[RevisionProjection] 投影失败，保留数据库快照与原始基线', { blocks: dtos.map(dto => dto.blockId), error });
      return new Set(inputs.map(dto => dto.id));
    };
    if (plain) {
      // 同一调用栈只变更段内文字，没有异步输入窗口、历史表或待还原的行内样式。
      batchPendingDispatchesSync(editor, () => {
        const started = performance.now();
        let failedIds: Set<string>;
        try {
          failedIds = new Set(plain().filter(detail => !detail.success).map(detail => detail.id));
        } catch (error) {
          failedIds = fail(error);
        }
        perf.addStage('apply', performance.now() - started);
        record(failedIds);
      }, options);
    } else {
      const beforeIds = new Set<string>();
      editor.state.doc.forEach(node => { if (typeof node.attrs.id === 'string') beforeIds.add(node.attrs.id); });
      await batchPendingDispatches(editor, async () => {
        let failedIds: Set<string>;
        try {
          const result = await applyParsedPendingRevisions(editor, inputs, {
            onStage: (stage, ms) => perf.addStage(stage, ms),
          });
          failedIds = new Set(result.failedIds);
        } catch (error) {
          failedIds = fail(error);
        }
        const presentation = editor.state.tr;
        restorePendingPresentation(presentation, before);
        if (presentation.docChanged) editor.view.dispatch(markPendingRevisionProjectionTransaction(presentation));
        // 只作对照的旧表插在它所属的表格前面。
        const historyRootIds = new Map<unknown, string>();
        let historyRootId: string | undefined;
        editor.state.doc.forEach(node => {
          const id: unknown = node.attrs.id;
          if (typeof id === 'string' && !beforeIds.has(id)) {
            state.projectionOnlyRoots.set(id, node);
            historyRootId = id;
            return;
          }
          if (historyRootId) historyRootIds.set(id, historyRootId);
          historyRootId = undefined;
        });
        record(failedIds, historyRootIds);
      }, options);
      // 账本在投影事务之后才登记：通知表格结构插件按新账本重建行列样式与结构锁。
      if (!editor.isDestroyed) {
        editor.view.dispatch(markPendingRevisionProjectionTransaction(editor.state.tr.setMeta(TABLE_REVISION_STRUCTURE_REFRESH_META, true)));
      }
    }
    const forceCitation = pendingListMayAffectCitationDerivation(dtos);
    if (forceCitation) {
      editor.view.dispatch(markCitationDerivationTransaction(editor.state.tr));
    }
    perf.addStage('flush', flushMs);
    perf.finish({ canonicalBlockCount: state.canonicalPendingBlockCount.value, activeRevisionCount: state.activeRevisionCount.value,
      successCount: success, failedCount: failed, forceCitation });
    return { requestedCount: blockIds.length, batchCount: dtos.length, projectedCount: success,
      skippedCount: blockIds.length - dtos.length, failedCount: failed, totalMs: performance.now() - started, flushMs };
  }

  async function installPendingSnapshot(pending: Parameters<RevisionStore['installPendingSnapshot']>[0]): Promise<void> {
    epoch++;
    state.replacePending(pending);
    await projectPendingSnapshot();
  }

  async function projectPendingSnapshot(): Promise<void> {
    if (getFlag('deferPendingProjectionForLargeDocuments')
      && (editor.state.doc.childCount >= 1500 || state.pendingDTOs.size >= 100)) return;
    await project([...state.pendingDTOs.keys()]);
  }

  /** 先算好事务再动账本：算差失败时，屏幕、账本和快照都还是原来那份。 */
  function updateDocument(document: ProseMirrorNode, pending: Parameters<RevisionStore['updateDocument']>[1],
    prepare: (transaction: Transaction) => void): void {
    const shown = keepShown(document, pending);
    const transaction = alignEditorDocument(editor.state.tr, shown.document);
    prepare(transaction);
    epoch++;
    state.replacePending(pending, shown.keptBlockIds);
    // 表格结构插件按账本画行列底色，账本换了就要重建。
    editor.view.dispatch(markRemoteDocumentTransaction(transaction.setMeta(TABLE_REVISION_STRUCTURE_REFRESH_META, true)));
  }

  async function projectPendingRevisionsForBlocks(
    blockIds: string[], scrollWindow?: readonly string[],
  ): Promise<PendingProjectionResult> {
    const requestedEpoch = epoch;
    return serializeEditorMutation(editor, async () => {
      if (requestedEpoch !== epoch || editor.isDestroyed) return {
        requestedCount: blockIds.length, batchCount: 0, projectedCount: 0, skippedCount: blockIds.length,
        failedCount: 0, totalMs: 0, flushMs: 0,
      };
      // 只在真正获得编辑队列后判断，不能跨等待复用旧文档的位置。混排仍先展开中心批。
      if (scrollWindow && editor.state.selection.empty && !editor.view.composing) {
        const combined = await project(scrollWindow, true);
        if (combined) return combined;
      }
      // 每批 20 块，避免大文档滚动把一次可见窗口扩展成全文投影。
      const aggregate: PendingProjectionResult = { requestedCount: blockIds.length, batchCount: 0,
        projectedCount: 0, skippedCount: 0, failedCount: 0, totalMs: 0, flushMs: 0 };
      for (let index = 0; index < blockIds.length; index += 20) {
        const result = await project(blockIds.slice(index, index + 20));
        aggregate.batchCount += result.batchCount; aggregate.projectedCount += result.projectedCount;
        aggregate.skippedCount += result.skippedCount; aggregate.failedCount += result.failedCount;
        aggregate.totalMs += result.totalMs; aggregate.flushMs += result.flushMs;
      }
      return aggregate;
    });
  }

  async function resolveInline(blockId: string, from: number, to: number, action: 'accept' | 'reject'): Promise<void> {
    const canonical = state.canonicalPendingSessions.value[blockId];
    const mark = editor.state.doc.nodeAt(from)?.marks.find(item => item.type.name === 'revisionMark');
    if (!canonical || !mark || mark.attrs.revisionId !== canonical.revisionId) return;
    const tableStructure = state.projections.get(blockId)?.tableStructure;
    // 新增、删除的行列整行整列一起处理：只接受其中的文字会被结构账本整行去掉，看起来什么都没发生。
    if (tableStructure && isInsideStructuralTableCell(editor.state.doc.resolve(from), blockId, tableStructure)) {
      throw new Error('新增或删除的整行整列请整表接受或拒绝。');
    }
    const remove = mark.attrs.changeType === (action === 'accept' ? 'delete' : 'insert');
    const transaction = remove ? editor.state.tr.delete(from, to) : editor.state.tr.removeMark(from, to, mark);
    const draft = transaction.doc;
    let root: ProseMirrorNode | undefined;
    draft.forEach(node => { if (node.attrs.id === blockId) root = node; });
    if (!root) return;
    let hasRemaining = !!tableStructure && hasTableRevisionStructureChanges(tableStructure);
    root.descendants(node => { if (node.marks.some(item => item.type.name === 'revisionMark')) hasRemaining = true; });
    const preview = stripRevisionRoot(root, 'preview', tableStructure);
    if (!preview) throw new Error('Cannot serialize revision root');
    await commit({ mode: 'resolve', blockId,
      remainingMarkdown: hasRemaining ? markdownSerializer.serialize(preview) : null }, draft);
  }

  /** 接受时把审阅期间用户改过的块按屏幕所见合并进同一次提交，整份接受仍是一个事务。 */
  async function acceptWithEdits(sessions: readonly CanonicalPendingSession[], blockId?: string): Promise<void> {
    const merged = mergeEditedAcceptances(editor.state.doc, sessions, state.projections);
    const mergedBlockIds = [...merged.keys()];
    await commit({ mode: 'accept', ...(blockId ? { blockId } : {}), ...(mergedBlockIds.length ? { mergedBlockIds } : {}) },
      undefined, merged);
  }

  return {
    canonicalPendingSessions: state.canonicalPendingSessions,
    canonicalPendingBlockCount: state.canonicalPendingBlockCount,
    canonicalHasAnyPending: state.canonicalHasAnyPending,
    canonicalPendingStats: state.canonicalPendingStats,
    activeRevisionCount: state.activeRevisionCount,
    pendingProjectionDeferred: state.pendingProjectionDeferred,
    hasPendingProjectionFailure: state.hasPendingProjectionFailure,
    canonicalPendingStatsComplete: state.canonicalPendingStatsComplete,
    bindCommit: next => { commit = next; },
    installPendingSnapshot,
    updateDocument,
    projectPendingSnapshot,
    readBaseline,
    assertInsertionsUnedited,
    readProjectionBaseline: blockId => state.projections.get(blockId)?.baseline ?? null,
    hasCanonicalPending: blockId => !!state.canonicalPendingSessions.value[blockId],
    getCanonicalSession: blockId => state.canonicalPendingSessions.value[blockId] ?? null,
    hasPendingRevision: blockId => !!state.canonicalPendingSessions.value[blockId],
    getRevisionState: blockId => state.activeRevisions.value[blockId] ?? null,
    startRevision: state.startRevision,
    clearAllRevisions: () => { epoch++; state.replacePending([]); },
    projectPendingRevisionsForBlocks,
    acceptAllRevisions: async blockId => {
      const sessions = Object.values(state.canonicalPendingSessions.value);
      assertPendingDecisionPreview(sessions, blockId);
      await acceptWithEdits(sessions.filter(session => session.blockId === blockId), blockId);
    },
    rejectAllRevisions: async blockId => { await commit({ mode: 'reject', blockId }); },
    acceptAllRevisionsInDocument: async () => {
      const sessions = Object.values(state.canonicalPendingSessions.value);
      assertPendingDecisionPreview(sessions);
      await acceptWithEdits(sessions);
    },
    rejectAllRevisionsInDocument: async () => { await commit({ mode: 'reject' }); },
    acceptSingleRevision: (blockId, from, to) => resolveInline(blockId, from, to, 'accept'),
    rejectSingleRevision: (blockId, from, to) => resolveInline(blockId, from, to, 'reject'),
  };
}
