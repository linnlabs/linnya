import { InlineDocumentReferenceAttrsSchema, type JsonValue } from '@app/schemas';
import { referenceChildren, referenceObject, type ReferenceJsonObject } from '@linnya/markdown-document-core/references';
import { parsePendingMetadata, type MarkdownPendingRevisionLike } from '../../pending-revisions';
import { readPendingDocumentReferenceBindings } from '../../document-references';
import type { ExtractedBlocksRetarget, ExtractedBlocksTarget } from '../definitions/blockExtraction';
import { readRootBlocks } from './readBlockExtractionSelection';

/** 逐个节点改写（先改自己，再改子节点）。 */
export function mapJsonNodes(value: JsonValue, visit: (node: ReferenceJsonObject) => ReferenceJsonObject): JsonValue {
  const node = referenceObject(value);
  if (!node) return value;
  const children = referenceChildren(node);
  const next = visit(node);
  return children ? { ...next, content: children.map(child => mapJsonNodes(child, visit)) } : next;
}

/** 引用整篇原文的不算：抽走一部分后原文还在，整篇引用照旧指向它。 */
function pointsInto(node: ReferenceJsonObject, target: ExtractedBlocksTarget): boolean {
  if (node.type !== 'documentReference') return false;
  const attrs = InlineDocumentReferenceAttrsSchema.parse(node.attrs);
  return attrs.documentId === target.sourceDocumentId && typeof attrs.blockId === 'string' && target.blockIds.has(attrs.blockId);
}

function countInto(value: JsonValue, target: ExtractedBlocksTarget): number {
  const node = referenceObject(value);
  if (!node) return 0;
  return (pointsInto(node, target) ? 1 : 0) + (referenceChildren(node) ?? []).reduce<number>((sum, child) => sum + countInto(child, target), 0);
}

/** 一篇正文里指向被抽走部分的引用数。 */
export function countExtractedBlockReferences(content: JsonValue, target: ExtractedBlocksTarget): number {
  return countInto(content, target);
}

/** 原文里抽走部分以外指向抽走部分的引用数：抽走部分内部互相指的引用跟着一起搬，不算“别处”。 */
export function countSourceReferencesOutsideExtraction(source: JsonValue, target: ExtractedBlocksTarget): number {
  return readRootBlocks(source).filter(root => !target.blockIds.has(root.id)).reduce((sum, root) => sum + countInto(root.node, target), 0);
}

/**
 * 把指向被抽走部分的引用改指新笔记里对应的块。引用目标不能原地改（引用身份与目标绑定，历史和撤回靠它对账），
 * 所以每处换一个新的出现位置 ID。返回 null 表示这篇正文里没有这样的引用。
 */
export function retargetExtractedBlockReferences(content: JsonValue, retarget: ExtractedBlocksRetarget, referenceId: () => string): JsonValue | null {
  let changed = false;
  const next = mapJsonNodes(content, node => {
    if (node.type !== 'documentReference') return node;
    const attrs = InlineDocumentReferenceAttrsSchema.parse(node.attrs);
    const blockId = attrs.documentId === retarget.sourceDocumentId && attrs.blockId ? retarget.blockIds.get(attrs.blockId) : undefined;
    if (!blockId) return node;
    changed = true;
    return { ...node, attrs: { documentId: retarget.newDocumentId, referenceId: referenceId(), blockId } };
  });
  return changed ? next : null;
}

/**
 * 这篇文档里有没有挡住抽出的待处理修订：修订所在的段落里有指向被抽走部分的引用，或修订本身带着这样的引用。
 * 修订接受时整段替换，会把旧引用原样写回（指向原文里已经不在的块），或者让改写落空，所以要用户先处理修订。
 */
export function hasExtractionPendingConflict(content: JsonValue, pendings: readonly MarkdownPendingRevisionLike[], target: ExtractedBlocksTarget): boolean {
  if (!pendings.length) return false;
  const referencingRoots = new Set(readRootBlocks(content).filter(root => countInto(root.node, target) > 0).map(root => root.id));
  return pendings.some(pending => referencingRoots.has(pending.target_block_id)
    || readPendingDocumentReferenceBindings(parsePendingMetadata(pending.meta_json)).some(binding =>
      binding.targetDocumentId === target.sourceDocumentId && binding.blockId !== undefined && target.blockIds.has(binding.blockId)));
}
