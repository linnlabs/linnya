import type { MarkdownDocJson } from '../../normalization';
import {
  insertPendingRootBlock,
  normalizeToolPendingIntent,
  removePendingRootBlock,
  resolvePendingOperation,
  type MarkdownRevisionProposal,
  type PendingRevisionMetadata,
} from '../../pending-revisions';
import type { MarkdownRevisionWrite } from '../../document-storage';
import type { MarkdownBlockWriteStep } from '../definitions/markdownBlockWritePlan';
import type { MarkdownFilePending, MarkdownFileRevisionPlan, MarkdownFileWriteEdit } from '../definitions/markdownDocumentWrite';

/** 两种写入模式共享块身份与撤销规则。占位仅在内存中构造，是否保存占位由最终提交决定。 */
export function planMarkdownRevisionBatch(input: {
  readonly documentId: string;
  readonly document: MarkdownDocJson;
  readonly pendings: readonly MarkdownFilePending[];
  readonly steps: readonly MarkdownBlockWriteStep[];
  readonly toolName: 'edit_file' | 'write_file';
  readonly createBlock: () => { blockId: string; ref: string; innerId: string };
  readonly target: (index: number) => { markdown: string; meta: PendingRevisionMetadata };
}): MarkdownFileRevisionPlan {
  const edits: MarkdownFileWriteEdit[] = [];
  const targets: { blockId: string; ref: string }[] = [];
  const clearBlockIds: string[] = [];
  const setRevisions: MarkdownRevisionWrite[] = [];
  const pendingByBlock = new Map(input.pendings.map(pending => [pending.target_block_id, pending]));
  let document = input.document;
  for (const step of input.steps) {
    if (step.kind === 'insert') {
      const anchorBlockId = targets[targets.length - 1]?.blockId ?? null;
      const { blockId, ref, innerId } = input.createBlock();
      document = insertPendingRootBlock({
        documentId: input.documentId, document, anchorBlockId, newBlockId: blockId, newInnerBlockId: innerId,
      });
      const target = input.target(step.targetIndex);
      targets.push({ blockId, ref });
      edits.push({ operation: 'insert', blockId, ref });
      setRevisions.push({
        blockId, newMarkdown: target.markdown, source: 'ai',
        meta: { ...target.meta, operation: 'insert', toolName: input.toolName, ...(anchorBlockId ? { anchorBlockId } : {}) },
      });
      continue;
    }
    const { blockId, ref } = step.candidate.block;
    if (step.kind !== 'delete') targets.push({ blockId, ref });
    if (step.kind === 'retain') continue;
    if (step.kind === 'cancel') {
      clearBlockIds.push(blockId);
      continue;
    }
    const target = step.kind === 'update' ? input.target(step.targetIndex) : undefined;
    const intent = normalizeToolPendingIntent({
      existingMetadataJson: pendingByBlock.get(blockId)?.meta_json ?? null,
      incomingMetadata: { ...target?.meta, operation: step.kind, toolName: input.toolName },
    });
    if (intent.action === 'cancel_insert') {
      document = removePendingRootBlock({ documentId: input.documentId, document, blockId });
      clearBlockIds.push(blockId);
      continue;
    }
    edits.push({ operation: step.kind, blockId, ref });
    setRevisions.push({ blockId, newMarkdown: target?.markdown ?? '', source: 'ai', meta: intent.metadata });
  }
  return { document, targets, edits, clearBlockIds, setRevisions };
}

/** Agent 按含修订的全文改写，同一块只接受本次写入后的最终提议，不能遗漏未触碰的旧 AI 修订。 */
export function selectAutomaticRevisions(
  pendings: readonly MarkdownFilePending[],
  batch: MarkdownFileRevisionPlan,
) {
  const touched = new Set([...batch.clearBlockIds, ...batch.edits.map(edit => edit.blockId)]);
  const proposals: MarkdownRevisionProposal[] = [];
  const clearBlockIds: string[] = [];
  for (const pending of pendings) {
    const blockId = pending.target_block_id;
    if (pending.source !== 'ai') {
      // 每块只能有一条提议，覆盖或删除这个块都会丢掉另一来源的未决修改。
      if (touched.has(blockId)) throw new Error('写入与非 AI 修订重叠，请先处理该块的修订后再重试。');
      continue;
    }
    clearBlockIds.push(blockId);
    if (!touched.has(blockId)) proposals.push(pending);
  }
  for (const revision of batch.setRevisions) {
    proposals.push({
      target_block_id: revision.blockId,
      new_markdown: revision.newMarkdown,
      operation: resolvePendingOperation({}, revision.meta ?? null),
      meta_json: revision.meta ? JSON.stringify(revision.meta) : null,
    });
  }
  return { proposals, clearBlockIds };
}
