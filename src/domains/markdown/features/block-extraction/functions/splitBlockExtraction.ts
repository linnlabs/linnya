import { InlineDocumentReferenceAttrsSchema, type JsonValue } from '@app/schemas';
import { referenceChildren, referenceObject, type ReferenceJsonObject } from '@linnya/markdown-document-core/references';
import type { BlockExtractionIdentities, ExtractedBlocksRetarget } from '../definitions/blockExtraction';
import { mapJsonNodes, retargetExtractedBlockReferences } from './extractedBlockReferences';

export interface BlockExtractionSplit {
  readonly note: JsonValue;
  readonly source: JsonValue;
  readonly retarget: ExtractedBlocksRetarget;
}

/**
 * 新笔记里的块换新身份：原文的旧版本仍带着旧 ID，恢复旧版本时不能和新笔记撞上（图片出现位置的投影表按 ID 全局唯一），
 * 引用身份也按新文档重新发。指向被抽走部分的引用改指新笔记里对应的块，其他引用目标不变。
 */
function renewNoteRoot(root: JsonValue, rootId: string, retarget: ExtractedBlocksRetarget, ids: BlockExtractionIdentities): JsonValue {
  const retargeted = retargetExtractedBlockReferences(root, retarget, ids.referenceId) ?? root;
  return mapJsonNodes(retargeted, node => {
    const attrs = referenceObject(node.attrs);
    if (node.type === 'rootBlock') return { ...node, attrs: { ...attrs, id: rootId } };
    if (node.type === 'documentReference') {
      const reference = InlineDocumentReferenceAttrsSchema.parse(node.attrs);
      // 上一步改指新笔记的已经是新 ID；其余的在新文档里也要有自己的出现位置。
      if (reference.documentId === retarget.newDocumentId) return node;
      return { ...node, attrs: { ...attrs, referenceId: ids.referenceId() } };
    }
    return attrs && typeof attrs.id === 'string' ? { ...node, attrs: { ...attrs, id: ids.blockId() } } : node;
  });
}

/** 原处留下的一段：只有一个指向新笔记整篇的引用。 */
function referenceParagraph(newDocumentId: string, ids: BlockExtractionIdentities): JsonValue {
  const reference: ReferenceJsonObject = { type: 'documentReference', attrs: { documentId: newDocumentId, referenceId: ids.referenceId() } };
  return {
    type: 'rootBlock',
    attrs: { id: ids.rootBlockId() },
    content: [{ type: 'baseBlock', attrs: { id: ids.blockId(), blockType: 'base' }, content: [reference] }],
  };
}

/**
 * 把选中的根块从原文拆到新笔记。keep 为 reference 时原处留一段指向新笔记的引用，否则直接去掉。
 * 原文其他段落里指向被抽走部分的引用也改指新笔记。blockIds 由 readBlockExtractionSelection 给出，按正文顺序。
 */
export function splitBlockExtraction(document: JsonValue, input: {
  readonly sourceDocumentId: string;
  readonly newDocumentId: string;
  readonly blockIds: readonly string[];
  readonly keep: 'reference' | 'nothing';
}, ids: BlockExtractionIdentities): BlockExtractionSplit {
  const doc = referenceObject(document);
  const content = doc ? referenceChildren(doc) : null;
  if (!doc || !content) throw new Error('Markdown document must contain a top-level content array');
  const retarget: ExtractedBlocksRetarget = {
    sourceDocumentId: input.sourceDocumentId,
    newDocumentId: input.newDocumentId,
    blockIds: new Map(input.blockIds.map(id => [id, ids.rootBlockId()])),
  };
  const rootId = (value: JsonValue) => referenceObject(referenceObject(value)?.attrs)?.id;
  const noteRoots: JsonValue[] = [];
  const sourceRoots: JsonValue[] = [];
  for (const value of content) {
    const id = rootId(value);
    const newId = typeof id === 'string' ? retarget.blockIds.get(id) : undefined;
    if (newId === undefined) {
      sourceRoots.push(value);
      continue;
    }
    if (noteRoots.length === 0 && input.keep === 'reference') sourceRoots.push(referenceParagraph(input.newDocumentId, ids));
    noteRoots.push(renewNoteRoot(value, newId, retarget, ids));
  }
  if (noteRoots.length !== input.blockIds.length) throw new Error('Extracted blocks are no longer in the document');
  const remaining: JsonValue = { ...doc, content: sourceRoots };
  return {
    note: { type: 'doc', content: noteRoots },
    source: retargetExtractedBlockReferences(remaining, retarget, ids.referenceId) ?? remaining,
    retarget,
  };
}
