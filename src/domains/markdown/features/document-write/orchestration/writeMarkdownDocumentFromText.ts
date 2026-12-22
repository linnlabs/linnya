import { alignMarkdownAnnotationComments } from '../functions/alignMarkdownAnnotationComments';
/**
 * @file writeMarkdownDocumentFromText.ts
 * @description 将 file-style 的 Markdown 全文写入转换为块级 pending revisions。
 */

import { v4 as uuidv4 } from 'uuid';
import { generateRefId } from '../../../../../shared/utils/refIdGenerator';
import {
  importPendingMarkdownRootBlock, parsePendingMetadata, projectMarkdownEditorPendingRevisions,
  resolvePendingOperation, type PendingRevisionMetadata,
} from '../../pending-revisions';
import { buildMarkdownCitationReadProjection } from '../../document-read';
import { planMarkdownBlocks } from '../../normalization';
import { countMarkdownTextCharacters, serializeMarkdownBlocks, type FlattenedMarkdownBlock } from '../../../shared';
import { normalizeMarkdownCitationTokenSpelling } from '../../../../citation';
import { identifyBlocksByAnnotation } from '../functions/alignMarkdownBlocks';
import { planMarkdownBlockWrites } from '../functions/planMarkdownBlockWrites';
import { collectAbsentBlockIds } from '../functions/collectAbsentBlockIds';
import { planMarkdownImageWrites } from '../functions/planMarkdownImageWrites';
import type { MarkdownImageAttrs, MarkdownRevisionSnapshot } from '@app/schemas';
import { assertMarkdownWriteSourceCurrent } from '../functions/assertMarkdownWriteSourceCurrent';
import { createMarkdownFileWriteSourceKey } from '../functions/projectMarkdownFileWriteSnapshot';
import { MarkdownFileWriteConflictError } from '../definitions/markdownDocumentWrite';
import {
  applyMarkdownAnnotationChanges,
  planMarkdownFileAnnotationChanges,
  type MarkdownAnnotationWriter,
} from '../../annotations';

import type {
  MarkdownDocumentWriteStore,
  MarkdownFileWriteEdit,
  MarkdownFileWriteOperation,
  MarkdownFileWriteResult,
  MarkdownToolPendingBatchOperation,
} from '../definitions/markdownDocumentWrite';
export type {
  MarkdownDocumentWriteStore,
  MarkdownFileWriteEdit,
  MarkdownFileWriteOperation,
  MarkdownFileWriteResult,
  MarkdownToolPendingBatchOperation,
  MarkdownToolPendingBatchOutcome,
} from '../definitions/markdownDocumentWrite';

function buildMeta(params: {
  readonly operation: MarkdownFileWriteOperation;
  readonly toolName: 'edit_file' | 'write_file';
  readonly anchorBlockId?: string;
  readonly extra?: PendingRevisionMetadata;
}): PendingRevisionMetadata {
  return {
    ...(params.extra ?? {}),
    operation: params.operation,
    toolName: params.toolName,
    ...(params.anchorBlockId ? { anchorBlockId: params.anchorBlockId } : {}),
  };
}

function setPending(params: {
  readonly markdownService: MarkdownDocumentWriteStore;
  readonly documentId: string;
  readonly block: FlattenedMarkdownBlock;
  readonly markdown: string;
  readonly operation: 'update' | 'delete';
  readonly toolName: 'edit_file' | 'write_file';
  readonly extraMeta?: PendingRevisionMetadata;
}): MarkdownFileWriteEdit | null {
  const result = params.markdownService.setPendingRevisionForToolIntent({
    documentId: params.documentId,
    blockId: params.block.blockId,
    newMarkdown: params.operation === 'delete' ? '' : params.markdown,
    source: 'ai',
    meta: buildMeta({
      operation: params.operation,
      toolName: params.toolName,
      extra: params.extraMeta,
    }),
  });

  if (result.cancelled) return null;
  return {
    operation: params.operation,
    blockId: params.block.blockId,
    ref: params.block.ref,
  };
}

function insertPending(params: {
  readonly markdownService: MarkdownDocumentWriteStore;
  readonly documentId: string;
  readonly anchorBlockId: string | null;
  readonly markdown: string;
  readonly toolName: 'edit_file' | 'write_file';
  readonly extraMeta?: PendingRevisionMetadata;
}): MarkdownFileWriteEdit {
  const blockId = uuidv4();
  params.markdownService.insertEmptyBlockAfter(params.documentId, params.anchorBlockId, blockId);
  params.markdownService.setPendingRevisionForToolIntent({
    documentId: params.documentId,
    blockId,
    newMarkdown: params.markdown,
    source: 'ai',
    meta: buildMeta({
      operation: 'insert',
      toolName: params.toolName,
      ...(params.anchorBlockId ? { anchorBlockId: params.anchorBlockId } : {}),
      extra: params.extraMeta,
    }),
  });

  return {
    operation: 'insert',
    blockId,
    ref: generateRefId(blockId),
  };
}

export async function writeMarkdownDocumentFromText(params: {
  readonly documentStore: MarkdownDocumentWriteStore;
  readonly documentId: string;
  readonly targetText: string;
  /** file edit 的完整 current 投影快照；全文覆盖写入不传。 */
  readonly expectedCurrentText?: string;
  readonly projectContent?: (content: import('../../normalization').MarkdownDocJson) => import('../../normalization').MarkdownDocJson;
  readonly projectPendings?: (pendings: readonly import('../../pending-revisions').MarkdownPendingRevisionLike[]) => readonly import('../../pending-revisions').MarkdownPendingRevisionLike[];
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
  const sourceKey = createMarkdownFileWriteSourceKey({
    content, pendings, versionNumber: params.documentStore.getLatestVersion(params.documentId)?.version_number ?? null,
  });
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

  const annotationChanges = planMarkdownFileAnnotationChanges({
    currentDocument: content,
    currentBlocks: baseline.baseBlocks,
    annotationComments: alignMarkdownAnnotationComments(steps, baseline.baseBlocks, planned.annotationComments),
    writer: params.annotationAdmission,
    absentBlockIds: collectAbsentBlockIds(candidates, steps),
    rewrittenBlockIds: new Set(params.toolName === 'write_file'
      ? steps.flatMap(step => step.kind === 'update' ? [step.candidate.block.blockId] : []) : []),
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

  // 单块序列化并不天然保证再解析仍是一块。逐条准入最终将入库的 Markdown，任何失败均早于正文/Pending 写入。
  for (const step of steps) {
    if (step.kind === 'insert' || step.kind === 'update') {
      await importPendingMarkdownRootBlock(
        imageWrites.get(step.targetIndex)?.markdown ?? step.markdown,
        undefined,
        metadataForTarget(step.targetIndex),
      );
    }
  }
  // 新增的异步导入期间也可能发生编辑；沿用完整来源快照检查，之后直到事务完成不再等待。
  if (sourceKey !== createMarkdownFileWriteSourceKey({
    content: params.documentStore.getDocument(params.documentId),
    pendings: params.documentStore.getPendingRevisions(params.documentId),
    versionNumber: params.documentStore.getLatestVersion(params.documentId)?.version_number ?? null,
  })) throw new MarkdownFileWriteConflictError();

  const writeResult = params.documentStore.runInTransaction(() => {
    params.assertReferenceBindings?.();
    const annotationMutation = applyMarkdownAnnotationChanges({
      store: params.documentStore,
      documentId: params.documentId,
      creations: annotationChanges.creations,
      updates: annotationChanges.updates,
      deletions: annotationChanges.deletions,
      author: params.annotationAdmission.author,
      meta: params.annotationAdmission.meta,
    });
    const executed: MarkdownFileWriteEdit[] = [];
    let cancelledCount = 0;
    let anchorBlockId: string | null = null;

    if (params.documentStore.applyToolPendingBatch) {
      const batchOps: MarkdownToolPendingBatchOperation[] = [];
      const opMeta: Array<
        | { readonly kind: 'insert'; readonly blockId: string; readonly ref: string }
        | { readonly kind: 'cancel' }
        | { readonly kind: 'set'; readonly operation: 'update' | 'delete'; readonly blockId: string; readonly ref: string }
      > = [];

      for (const step of steps) {
        if (step.kind === 'insert') {
          const blockId = uuidv4();
          const markdown = imageWrites.get(step.targetIndex)?.markdown ?? step.markdown;
          const extraMeta: PendingRevisionMetadata = metadataForTarget(step.targetIndex);
          batchOps.push({
            kind: 'insert',
            blockId,
            anchorBlockId,
            newMarkdown: markdown,
            source: 'ai',
            meta: buildMeta({
              operation: 'insert',
              toolName: params.toolName,
              ...(anchorBlockId ? { anchorBlockId } : {}),
              extra: extraMeta,
            }),
          });
          opMeta.push({ kind: 'insert', blockId, ref: generateRefId(blockId) });
          anchorBlockId = blockId;
          continue;
        }
        const block = step.candidate.block;
        if (step.kind === 'cancel') {
          batchOps.push({ kind: 'clear', blockId: block.blockId });
          opMeta.push({ kind: 'cancel' });
        } else if (step.kind !== 'retain') {
          const markdown = step.kind === 'delete' ? '' : imageWrites.get(step.targetIndex)?.markdown ?? step.markdown;
          const extraMeta = step.kind === 'update' ? metadataForTarget(step.targetIndex) : undefined;
          batchOps.push({
            kind: 'set',
            blockId: block.blockId,
            newMarkdown: markdown,
            source: 'ai',
            meta: buildMeta({
              operation: step.kind,
              toolName: params.toolName,
              extra: extraMeta,
            }),
          });
          opMeta.push({ kind: 'set', operation: step.kind, blockId: block.blockId, ref: block.ref });
        }
        if (step.kind !== 'delete') anchorBlockId = block.blockId;
      }

      const outcomes = params.documentStore.applyToolPendingBatch({
        documentId: params.documentId,
        operations: batchOps,
      });
      for (let index = 0; index < outcomes.length; index += 1) {
        const outcome = outcomes[index];
        const meta = opMeta[index];
        if (!outcome || !meta) continue;
        if (meta.kind === 'insert') {
          executed.push({ operation: 'insert', blockId: meta.blockId, ref: meta.ref });
        } else if (meta.kind === 'cancel') {
          if (outcome.kind === 'cleared') cancelledCount += outcome.removed;
        } else if (outcome.kind === 'cancelled') {
          cancelledCount += 1;
        } else {
          executed.push({ operation: meta.operation, blockId: meta.blockId, ref: meta.ref });
        }
      }
    } else {
      for (const step of steps) {
        if (step.kind === 'insert') {
          const inserted = insertPending({
            markdownService: params.documentStore,
            documentId: params.documentId,
            anchorBlockId,
            markdown: imageWrites.get(step.targetIndex)?.markdown ?? step.markdown,
            toolName: params.toolName,
            extraMeta: metadataForTarget(step.targetIndex),
          });
          executed.push(inserted);
          anchorBlockId = inserted.blockId;
          continue;
        }
        const block = step.candidate.block;
        if (step.kind === 'cancel') {
          cancelledCount += params.documentStore.clearPendingRevision(params.documentId, block.blockId);
        } else if (step.kind !== 'retain') {
          const edit = setPending({
            markdownService: params.documentStore,
            documentId: params.documentId,
            block,
            markdown: step.kind === 'delete' ? '' : imageWrites.get(step.targetIndex)?.markdown ?? step.markdown,
            operation: step.kind,
            toolName: params.toolName,
            extraMeta: step.kind === 'update' ? metadataForTarget(step.targetIndex) : undefined,
          });
          if (edit) executed.push(edit);
          else cancelledCount += 1;
        }
        if (step.kind !== 'delete') anchorBlockId = block.blockId;
      }
    }

    if (executed.length > 0 || cancelledCount > 0) {
      params.touchDocumentUpdatedAt(params.documentId, Date.now());
    }

    // 必须统计实际提交后的 current（含 pending），不能把输入 token 或局部编辑当成全文。
    const { content: committedContent, pendings: committedPendings, versionNumber } =
      params.documentStore.getEditorSnapshot(params.documentId);
    // 与结果计量共用同一次读取。编辑器重开看到的是原始正文和待审清单，不能用投影后的预览文本估算。
    params.checkSnapshot?.({
      content: committedContent, versionNumber,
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
      edits: executed,
      cancelledCount,
      pendingCount: committedPendings.length,
      citationSourceCount: committedProjection.citationProjection.sources.length,
      textMetrics: countMarkdownTextCharacters(committedProjection.viewBlocks),
      createdAnnotationIds: annotationMutation.created.map(item => item.annotation.id),
      updatedAnnotationIds: annotationMutation.updated.map(item => item.annotation.id),
      deletedAnnotationIds: annotationMutation.deleted.map(item => item.annotationId),
      retainedAnnotations: annotationChanges.retainedAnnotations,
    };
    params.commitResult?.(result);
    return result;
  });

  return writeResult;
}
