/**
 * @file markdownBlockProjection.ts
 * @description 将 Markdown 文档内部块结构投影为稳定的块级 Markdown。
 */

import { generateRefMapWithCollisionCheck } from 'src/shared/utils/refIdGenerator';
import type { MarkdownAnnotation } from '@app/schemas';
import {
  appendMarkdownAnnotations,
  readRootBlockAnnotations,
  serializeRootBlockToMarkdown,
  type MarkdownInlineNodeProjector,
  type MarkdownInlineTextProjector,
} from '../features/normalization/markdownJsonSerializer';
import { isRecord } from '@linnya/foundation';
import { createMarkdownListLayout, markdownListItem, type MarkdownListLayout } from './functions/markdownListLayout';

export function isValidDocumentBlockId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

export interface FlattenedMarkdownBlock {
  readonly index: number;
  readonly blockId: string;
  readonly ref: string;
  readonly text: string;
  readonly html?: true;
  /** 已经写在 `text` 末尾的批注。正文要换成待确认的文字时，靠它把批注接回去。 */
  readonly annotations?: readonly MarkdownAnnotation[];
  readonly listItem?: MarkdownListLayout;
  /** 仅列表项携带；旧 JSON 无属性时按既有松散投影，不猜测原始空行。 */
  readonly listSeparatorBefore?: 'tight' | 'loose';
}

interface ProseMirrorNode {
  readonly type?: unknown;
  readonly attrs?: unknown;
  readonly content?: unknown;
}

function asNode(value: unknown): ProseMirrorNode | null {
  return isRecord(value) ? value : null;
}

function getAttrs(node: ProseMirrorNode | null): Record<string, unknown> {
  return isRecord(node?.attrs) ? node.attrs : {};
}

function getContent(node: ProseMirrorNode | null): unknown[] {
  return Array.isArray(node?.content) ? node.content : [];
}

export function flattenMarkdownDocumentBlocks(
  content: unknown,
  options: {
    readonly projectInlineText?: MarkdownInlineTextProjector;
    readonly projectInlineNode?: MarkdownInlineNodeProjector;
    readonly includeAnnotations?: boolean;
    /** 仅需要正文文本（如 VFS/grep 读取）时跳过每块 SHA-256 短引用生成。 */
    readonly skipBlockRefs?: boolean;
  } = {}
): FlattenedMarkdownBlock[] {
  const doc = asNode(content);
  if (!doc) return [];

  const tempBlocks: Array<Omit<FlattenedMarkdownBlock, 'ref'>> = [];
  const blockIds: string[] = [];
  const admittedBlockIds = new Set<string>();
  const lists = createMarkdownListLayout();
  let index = 0;

  for (const rawNode of getContent(doc)) {
    const node = asNode(rawNode);
    if (!node || node.type !== 'rootBlock') continue;

    index += 1;
    const rawBlockId = getAttrs(node)['id'];
    if (!isValidDocumentBlockId(rawBlockId)) {
      throw new Error(`Markdown root block ${index} is missing its admitted block identity`);
    }
    const blockId = rawBlockId;
    if (admittedBlockIds.has(blockId)) {
      throw new Error(`Markdown root block ${index} repeats block identity ${blockId}`);
    }
    admittedBlockIds.add(blockId);
    blockIds.push(blockId);
    const child = asNode(getContent(node)[0]);
    const spacing = getAttrs(child).separatorBefore;
    const listItem = child?.type === 'listItemBlock' ? lists.next(markdownListItem(getAttrs(child))) : undefined;
    const annotations = options.includeAnnotations === false ? [] : readRootBlockAnnotations(node);
    const body = serializeRootBlockToMarkdown(node, { ...options, includeAnnotations: false, listLayout: listItem });
    const text = appendMarkdownAnnotations(body, annotations, listItem);
    // 空占位块没有可见正文，不应打断父项与后面的子项。
    if (!listItem && text) lists.reset();
    tempBlocks.push({
      ...(listItem ? { listItem, listSeparatorBefore: spacing === 'tight' ? 'tight' : 'loose' } : {}),
      ...(annotations.length ? { annotations } : {}),
      ...(child?.type === 'htmlBlock' ? { html: true as const } : {}),
      index,
      blockId,
      text,
    });
  }

  if (options.skipBlockRefs) {
    return tempBlocks.map(block => ({ ...block, ref: '' }));
  }

  const refMap = generateRefMapWithCollisionCheck(blockIds);
  return tempBlocks.map(block => {
    const ref = refMap.get(block.blockId);
    if (!ref) {
      throw new Error(`Markdown root block is missing its generated reference: ${block.blockId}`);
    }
    return { ...block, ref };
  });
}

/** 列表相邻项的行间隔属于正文语义；跨块类型仍保留段落边界。 */
export function markdownBlockSeparator(previous: FlattenedMarkdownBlock | undefined, current: FlattenedMarkdownBlock): string {
  return previous?.listSeparatorBefore && current.listSeparatorBefore === 'tight' ? '\n' : '\n\n';
}

export function serializeMarkdownBlocks(blocks: readonly FlattenedMarkdownBlock[]): string {
  let text = '';
  let previous: FlattenedMarkdownBlock | undefined;
  for (const block of blocks) {
    const part = block.text;
    if (!part) continue;
    if (previous) text += markdownBlockSeparator(previous, block);
    text += part;
    previous = block;
  }
  return text;
}
