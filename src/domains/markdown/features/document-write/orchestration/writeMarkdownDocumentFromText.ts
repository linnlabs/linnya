import { v4 as uuidv4 } from 'uuid';
import type { MarkdownImageAttrs, MarkdownRevisionSettings, MarkdownRevisionSnapshot } from '@app/schemas';
import { generateEditorBlockId } from '../../../../../shared/utils/idUtils';
import { generateRefId } from '../../../../../shared/utils/refIdGenerator';
import {
  parsePendingMetadata, projectMarkdownEditorPendingRevisions, resolvePendingOperation,
  type MarkdownPendingRevisionLike, type PendingRevisionMetadata,
} from '../../pending-revisions';
import { buildMarkdownCitationReadProjection } from '../../document-read';
import { planMarkdownBlocks, type MarkdownDocJson } from '../../normalization';
import { countMarkdownTextCharacters, serializeMarkdownBlocks, type FlattenedMarkdownBlock } from '../../../shared';
import { normalizeMarkdownCitationTokenSpelling } from '../../../../citation';
import { identifyBlocksByAnnotation } from '../functions/alignMarkdownBlocks';
import { planMarkdownBlockWrites } from '../functions/planMarkdownBlockWrites';
import { collectPendingDeletionBlockIds, collectWithdrawnBlockIds } from '../functions/collectPendingDeletionBlockIds';
import { planMarkdownImageWrites } from '../functions/planMarkdownImageWrites';
import { alignMarkdownAnnotationComments } from '../functions/alignMarkdownAnnotationComments';
import { planMarkdownRevisionBatch } from '../functions/planMarkdownRevisionBatch';
import { prepareMarkdownRevisionBatch } from './prepareMarkdownRevisionBatch';
import { assertMarkdownWriteSourceCurrent } from '../functions/assertMarkdownWriteSourceCurrent';
import { createMarkdownFileWriteSourceKey } from '../functions/projectMarkdownFileWriteSnapshot';
import { MarkdownFileWriteConflictError } from '../definitions/markdownDocumentWrite';
import {
  prepareMarkdownAnnotationChanges,
  planMarkdownFileAnnotationChanges,
  type MarkdownAnnotationWriter,
} from '../../annotations';

import type { MarkdownDocumentWriteStore, MarkdownFileWriteResult } from '../definitions/markdownDocumentWrite';
export type {
  MarkdownDocumentWriteStore,
  MarkdownFileWriteEdit,
  MarkdownFileWriteOperation,
  MarkdownFileWriteResult,
} from '../definitions/markdownDocumentWrite';

export async function writeMarkdownDocumentFromText(params: {
  readonly documentStore: MarkdownDocumentWriteStore;
  readonly revisionMode?: MarkdownRevisionSettings['mode'];
  readonly documentId: string;
  readonly targetText: string;
  /** file edit 的完整 current 投影快照；全文覆盖写入不传。 */
  readonly expectedCurrentText?: string;
  readonly projectContent?: (content: MarkdownDocJson) => MarkdownDocJson;
  readonly projectPendings?: (pendings: readonly MarkdownPendingRevisionLike[]) => readonly MarkdownPendingRevisionLike[];
  readonly assertReferenceBindings?: () => void;
  /** 来源回投准备时捕获的完整结构/来源/pending 版本，不含会话别名。 */
  readonly expectedSourceKey?: string;
  readonly toolName: 'edit_file' | 'write_file';
  readonly pendingMetaByTargetIndex?: ReadonlyMap<number, PendingRevisionMetadata>;
  readonly pendingMetaByMarkdown?: ReadonlyMap<string, PendingRevisionMetadata>;
  readonly imageSources?: ReadonlyMap<string, MarkdownImageAttrs>;
  readonly annotationAdmission: MarkdownAnnotationWriter;
  readonly touchDocumentUpdatedAt: (documentId: string, updatedAt: number) => void;
  readonly checkSnapshot?: (snapshot: MarkdownRevisionSnapshot) => void;
  /** Host 的结果凭据必须与正文/pending 同事务；失败整体回滚，不传入任何运行时身份。 */
  readonly commitResult?: (result: MarkdownFileWriteResult) => void;
}): Promise<MarkdownFileWriteResult> {
  // 编译可能等待 worker；读取当前正文必须在等待之后，避免按旧块快照提交修订。
  const planned = await planMarkdownBlocks(params.targetText);
  const content = params.documentStore.getDocument(params.documentId);
  const pendings = params.documentStore.getPendingRevisions(params.documentId);
  const version = params.documentStore.getLatestVersion(params.documentId);
  if (!version) throw new Error(`文档不存在: ${params.documentId}`);
  const sourceKey = createMarkdownFileWriteSourceKey({ content, pendings, versionNumber: version.version_number });
  if (params.expectedSourceKey !== undefined && params.expectedSourceKey !== sourceKey) throw new MarkdownFileWriteConflictError();
  // edit_file 的 old_string 来自 citation-aware VFS 文本。写入规划必须复用同一当前视图，
  // 否则持久层里的 UI label（如 `[1]`）会和 Agent 看到的 `[@ref]` 不同，导致未修改的引用块被误写。
  const projectedPendings = params.projectPendings?.(pendings) ?? pendings;
  const projectedContent = params.projectContent?.(content) ?? content;
  const currentProjection = buildMarkdownCitationReadProjection({
    content: projectedContent,
    pendings: projectedPendings,
    viewMode: 'preview',
  });
  const currentBodyProjection = buildMarkdownCitationReadProjection({
    content: projectedContent,
    pendings: projectedPendings,
    viewMode: 'preview',
    includeAnnotations: false,
  });
  const currentBlocks: readonly FlattenedMarkdownBlock[] = currentBodyProjection.viewBlocks;
  const targetBlocks = planned.bodyBlocks;
  const targetComparisonBlocks = targetBlocks.map((text, index) =>
    planned.citationBlocks[index] ? normalizeMarkdownCitationTokenSpelling(text) : text
  );
  const currentText = serializeMarkdownBlocks(currentProjection.viewBlocks);
  // 初次解析期间可能发生编辑：先校验 Agent 的读取快照，最终单块准入后还会复核完整来源版本。
  assertMarkdownWriteSourceCurrent(params.expectedCurrentText, currentText);

  const baseline = buildMarkdownCitationReadProjection({
    content: projectedContent, pendings: [], viewMode: 'original', includeAnnotations: false,
  });
  const pendingOperations = new Map(pendings.map(pending => [
    pending.target_block_id, pending.operation ?? resolvePendingOperation(pending, parsePendingMetadata(pending.meta_json)),
  ]));
  const currentByBlock = new Map(currentBlocks.map(block => [block.blockId, block]));
  const candidates = baseline.baseBlocks.map(block => ({
    block,
    current: currentByBlock.get(block.blockId) ?? block,
    pendingOperation: pendingOperations.get(block.blockId),
  }));
  const steps = planMarkdownBlockWrites({
    candidates,
    markdown: targetBlocks,
    comparison: targetComparisonBlocks,
    listSeparators: planned.listSeparators,
    listLevels: planned.listLevels,
    identified: identifyBlocksByAnnotation(baseline.baseBlocks, planned.annotationComments),
  });

  const imageWrites = planMarkdownImageWrites({
    target: planned.docJson, baseline: content, pendings, steps, admittedSources: params.imageSources,
  });

  // 四列以上的列表续行离开列表会变成缩进代码。审阅只保存单块，必须携带全文已确认的类型。
  const metadataForTarget = (index: number): PendingRevisionMetadata => ({
    ...(params.pendingMetaByTargetIndex?.get(index) ?? params.pendingMetaByMarkdown?.get(targetBlocks[index])),
    ...(imageWrites.has(index) ? { image: imageWrites.get(index)?.image } : {}),
    ...(planned.docJson?.content[index]?.content?.[0]?.type === 'htmlBlock' ? { blockType: 'html' } : {}),
    listSeparatorBefore: planned.listSeparators[index] ?? null,
    listLevel: planned.listLevels[index],
  });

  const autoAccept = params.revisionMode === 'auto_accept';
  const batch = planMarkdownRevisionBatch({
    documentId: params.documentId, document: content, pendings, steps, toolName: params.toolName,
    createBlock: () => {
      const blockId = uuidv4();
      return { blockId, ref: generateRefId(blockId), innerId: generateEditorBlockId() };
    },
    target: index => ({
      markdown: imageWrites.get(index)?.markdown ?? targetBlocks[index],
      meta: metadataForTarget(index),
    }),
  });
  const deletedBlocks = steps.flatMap(step => step.kind === 'delete' ? [step.candidate.block] : []);
  const withdrawnBlockIds = collectWithdrawnBlockIds(steps);
  // 直接写入时新增块也有正式身份，可以同时接纳该块的批注。待审模式仍按原基线定位。
  const annotationChanges = planMarkdownFileAnnotationChanges(autoAccept ? {
    currentDocument: content,
    // 被删除的块排在目标末尾，没有目标批注。它们当场移除，没有可拒绝的提议，已有批注随块删除并计入回执。
    currentBlocks: [...batch.targets, ...deletedBlocks],
    annotationComments: planned.annotationComments,
    withdrawnBlockIds: new Set(deletedBlocks.map(block => block.blockId)),
    // 写入前已待删、这次又写回的块仍要保护：Agent 读到的当前稿里没有它的批注。
    pendingDeletionBlockIds: collectPendingDeletionBlockIds(candidates, []),
  } : {
    currentDocument: content,
    currentBlocks: baseline.baseBlocks,
    annotationComments: alignMarkdownAnnotationComments(steps, baseline.baseBlocks, planned.annotationComments),
    withdrawnBlockIds,
    pendingDeletionBlockIds: collectPendingDeletionBlockIds(candidates, steps),
  });
  const annotationMutation = prepareMarkdownAnnotationChanges(batch.document, {
    ...annotationChanges,
    // 撤掉的占位块已不在这份正文里，批注随它一起消失，只计入回执。
    deletions: annotationChanges.deletions.filter(item => !withdrawnBlockIds.has(item.blockId)),
    ...params.annotationAdmission,
  });
  const prepared = await prepareMarkdownRevisionBatch({
    store: params.documentStore, document: annotationMutation.document, pendings, batch, autoAccept,
  });

  return params.documentStore.runInTransaction(() => {
    // 导入期间可能发生编辑。持写锁复核正文、修订版本及引用绑定，之后直到提交不再等待。
    if (sourceKey !== createMarkdownFileWriteSourceKey({
      content: params.documentStore.getDocument(params.documentId),
      pendings: params.documentStore.getPendingRevisions(params.documentId),
      versionNumber: params.documentStore.getLatestVersion(params.documentId)?.version_number ?? null,
    })) throw new MarkdownFileWriteConflictError();
    params.assertReferenceBindings?.();
    // 自动模式撤回旧 AI 提议也属于一次明确的写入，即使目标恰好等于旧基线。
    const saveVersion = prepared.document !== content || (autoAccept && prepared.clearBlockIds.length > 0);
    const committed = params.documentStore.commitEditorRevisionBatch({
      documentId: params.documentId,
      ...(saveVersion ? { updatedDocument: prepared.document } : { currentDocument: content }),
      clearBlockIds: prepared.clearBlockIds,
      setRevisions: prepared.setRevisions,
    });
    const { latestVersion, documentContent: committedContent, pendingRevisions: committedPendings } = committed;
    if (!latestVersion && (batch.edits.length > 0 || batch.clearBlockIds.length > 0)) {
      params.touchDocumentUpdatedAt(params.documentId, Date.now());
    }

    // 必须统计实际提交后的 current（含 pending），不能把输入 token 或局部编辑当成全文。
    // 与结果计量共用同一次提交结果。编辑器重开看到的是原始正文和待审清单，不能用投影后的预览文本估算。
    params.checkSnapshot?.({
      content: committedContent,
      versionNumber: latestVersion?.version_number ?? version.version_number,
      pendingRevisions: projectMarkdownEditorPendingRevisions(committedPendings),
    });
    const committedProjection = buildMarkdownCitationReadProjection({
      content: params.projectContent?.(committedContent) ?? committedContent,
      pendings: params.projectPendings?.(committedPendings) ?? committedPendings,
      viewMode: 'preview',
    });
    const result: MarkdownFileWriteResult = {
      documentId: params.documentId,
      currentText,
      targetText: planned.text,
      edits: batch.edits,
      cancelledCount: batch.clearBlockIds.length,
      ...(autoAccept && latestVersion ? { directVersion: {
        beforeId: version.id, afterId: latestVersion.id, number: latestVersion.version_number,
      } } : {}),
      pendingCount: committedPendings.length,
      citationSourceCount: committedProjection.citationProjection.sources.length,
      textMetrics: countMarkdownTextCharacters(committedProjection.viewBlocks),
      createdAnnotationIds: annotationMutation.created.map(item => item.annotation.id),
      updatedAnnotationIds: annotationMutation.updated.map(item => item.annotation.id),
      deletedAnnotationIds: annotationChanges.deletions.map(item => item.annotationId),
      retainedUserAnnotations: annotationChanges.retainedUserAnnotations,
    };
    params.commitResult?.(result);
    return result;
  });
}
