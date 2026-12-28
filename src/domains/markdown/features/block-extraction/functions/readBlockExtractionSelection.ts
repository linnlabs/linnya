import type { JsonValue } from '@app/schemas';
import {
  readReferenceBlockLabel,
  readReferenceBlockRange,
  readWorkspaceReferenceRoots,
  referenceChildren,
  referenceObject,
} from '@linnya/markdown-document-core/references';
import type { BlockExtractionSelection } from '../definitions/blockExtraction';

/** 由编辑器自动维护的系统块：引用的文献增减时它会自己重建，不跟着某一节走。 */
const SYSTEM_BLOCK_TYPES = new Set(['bibliographyBlock']);
/** 预填名称的长度上限：段落开头太长时不适合当文档名。 */
const NAME_LIMIT = 40;
/** 标题前的序号：一、（一）(1) 1. 1、1) 1.2 第一章。新笔记名称不带它，序号只在原文的排列里有意义。 */
const ORDINAL_PREFIX = /^(?:第[一二三四五六七八九十百零〇两\d]+[章节部篇条]|[（(][一二三四五六七八九十\d]+[)）]|[一二三四五六七八九十百零〇]+[、．.]|\d+(?:\.\d+)+\.?|\d+[、．.)）])\s*/u;
/** 段落取到第一句话结束为止。 */
const SENTENCE_END = /[。！？；!?;]/u;

function rootContentType(value: JsonValue): string | null {
  const root = referenceObject(value);
  const content = root ? referenceObject((referenceChildren(root) ?? [])[0]) : null;
  return typeof content?.type === 'string' ? content.type : null;
}

/** 正文里每个根块的 ID 与是否系统块，按顺序。 */
export function readRootBlocks(document: JsonValue): Array<{ readonly id: string; readonly node: JsonValue; readonly system: boolean }> {
  const doc = referenceObject(document);
  return ((doc ? referenceChildren(doc) : null) ?? []).flatMap(value => {
    const id = referenceObject(referenceObject(value)?.attrs)?.id;
    if (referenceObject(value)?.type !== 'rootBlock' || typeof id !== 'string' || !id) return [];
    return [{ id, node: value, system: SYSTEM_BLOCK_TYPES.has(rootContentType(value) ?? '') }];
  });
}

function readAnnotationIds(node: JsonValue): string[] {
  const annotations = referenceObject(referenceObject(node)?.attrs)?.annotations;
  return !Array.isArray(annotations) ? [] : annotations.flatMap(annotation => {
    const id = referenceObject(annotation)?.id;
    return typeof id === 'string' ? [id] : [];
  });
}

export function suggestExtractedNoteName(kind: BlockExtractionSelection['kind'], text: string): string {
  const compact = text.replace(/\s+/gu, ' ').trim();
  if (kind === 'section') {
    const stripped = compact.replace(ORDINAL_PREFIX, '').trim();
    return [...(stripped || compact)].slice(0, NAME_LIMIT).join('').trim();
  }
  const sentenceEnd = compact.search(SENTENCE_END);
  const sentence = sentenceEnd > 0 ? compact.slice(0, sentenceEnd) : compact;
  return [...sentence].slice(0, NAME_LIMIT).join('').trim();
}

/**
 * 选中块要抽走的部分：标题抽整节（到下一个同级或更高标题之前，含下级小节），其他块只抽自己，与小节引用的范围相同。
 * 系统块不能单独抽，落在范围里时留在原文。抽走的正好是全部正文时返回 whole_document：那等于把文档改个名。
 * 找不到块时返回 null。
 */
export function readBlockExtractionSelection(document: JsonValue, blockId: string): BlockExtractionSelection | 'whole_document' | null {
  const roots = readWorkspaceReferenceRoots(document);
  const blocks = readRootBlocks(document);
  const system = new Set(blocks.filter(block => block.system).map(block => block.id));
  const range = readReferenceBlockRange(roots, blockId);
  if (!range || system.has(blockId)) return null;
  const selected = roots.slice(range.start, range.end).filter(root => !system.has(root.id));
  const moved = new Set(selected.map(root => root.id));
  if (blocks.every(block => block.system || moved.has(block.id))) return 'whole_document';
  const next = roots.slice(range.end).find(root => !system.has(root.id));
  // 不传文档名：文档开头的标题也按普通标题说明，对话框里要说清抽的是哪一节。
  const label = readReferenceBlockLabel(roots, blockId, null) ?? '';
  return {
    kind: range.kind,
    blockIds: selected.map(root => root.id),
    label,
    endBefore: next ? readReferenceBlockLabel(roots, next.id, null) || null : null,
    subsections: selected.slice(1).flatMap(root => root.headingLevel !== null && root.text.trim() ? [root.text.trim()] : []),
    annotationIds: blocks.filter(block => moved.has(block.id)).flatMap(block => readAnnotationIds(block.node)),
    suggestedName: suggestExtractedNoteName(range.kind, roots[range.start].text),
  };
}
