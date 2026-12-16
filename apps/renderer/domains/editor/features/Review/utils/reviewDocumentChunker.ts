/**
 * @file apps/renderer/domains/editor/features/Review/utils/reviewDocumentChunker.ts
 * @description Review（审阅）专用分段器：开始时按块身份规划分组，发送前从当前编辑器重新导出这一段。
 *
 * 关键约束：
 * - 必须按块分段（rootBlock），禁止把一个块的内容切断
 * - 分组只决定哪些块属于同一段；正文在每次发送前按最新编辑器内容重新导出
 * - 输出使用 DocumentView 协议（<workspace_document> + `[#ref] 文本`），版本号随正文一起写入
 */

import type { Editor } from '@tiptap/core';
import {
  buildDocumentView,
  flattenBlocksFromEditor,
  type FlattenedBlock,
} from '@/domains/editor/context';
import type { DocumentViewMeta } from '@app/schemas';
import { generateRefId } from '../../../../../shared/utils/refIdGenerator';
import type { ReviewContextConfig } from '../config/contextConfig';

export interface ReviewDocumentChunkGroup {
  /** chunk 索引（从 0 开始） */
  chunkIndex: number;
  /** 本组包含的块身份；发送前按这些身份从当前正文重新导出 */
  blockIds: readonly string[];
}

export interface ReviewDocumentChunk {
  /** chunk 索引（从 0 开始） */
  chunkIndex: number;
  /** DocumentView 协议的文本（将作为 conversation/next 的 document_fragment 传给后端） */
  document_fragment: string;
  /** 本 chunk 实际导出的块数量（用于调试/统计） */
  blocksCount: number;
}

interface BlockWithRef {
  blockId: string;
  ref: string;
  markdown: string;
}

async function buildBlocksWithRefs(blocks: FlattenedBlock[]): Promise<BlockWithRef[]> {
  const out: BlockWithRef[] = [];
  for (const b of blocks) {
    const ref = await generateRefId(b.blockId);
    out.push({
      blockId: b.blockId,
      ref,
      markdown: b.markdown,
    });
  }
  return out;
}

function buildBodyFromBlocks(blocks: BlockWithRef[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    const trimmedMarkdown = b.markdown.trim();
    lines.push(`[${b.ref}] ${trimmedMarkdown}`);
  }
  return lines.join('\n\n');
}

function requireReviewDocumentVersion(versionNumber: number): number {
  if (!Number.isSafeInteger(versionNumber) || versionNumber <= 0) {
    throw new Error(`Review document version must be a positive integer: ${versionNumber}`);
  }
  return versionNumber;
}

/**
 * 开始时只按块数/字符数规划分组，记录每段包含的 rootBlock 身份。
 * 分组之后新增的块不进入任何组，删除的块在导出时自然跳过。
 */
export async function groupReviewDocumentChunks(params: {
  editor: Editor;
  config: ReviewContextConfig;
}): Promise<ReviewDocumentChunkGroup[]> {
  const { editor, config } = params;
  const flattened = flattenBlocksFromEditor(editor);
  if (!flattened || flattened.length === 0) {
    return [];
  }

  const blocksWithRefs = await buildBlocksWithRefs(flattened);
  const maxBlocks = Math.max(1, Math.floor(config.maxBlocksPerChunk));
  const maxChars = config.maxCharsPerChunk;
  const groups: ReviewDocumentChunkGroup[] = [];

  // 分段策略：块数和字符数取先满足者
  let start = 0;
  while (start < blocksWithRefs.length) {
    let end = start;
    let currentChars = 0;

    // 逐块累加，直到达到块数或字符数限制
    while (end < blocksWithRefs.length) {
      const block = blocksWithRefs[end];
      // 每行格式: "[ref] markdown\n\n"，计算实际字符数
      const blockChars = `[${block.ref}] ${block.markdown.trim()}`.length + 2; // +2 for "\n\n"

      // 如果是第一个块，无论多大都要包含（避免死循环）
      if (end === start) {
        currentChars += blockChars;
        end++;
        continue;
      }

      // 检查是否会超限
      if (end - start >= maxBlocks || currentChars + blockChars > maxChars) {
        break;
      }

      currentChars += blockChars;
      end++;
    }

    groups.push({
      chunkIndex: groups.length,
      blockIds: blocksWithRefs.slice(start, end).map(block => block.blockId),
    });
    start = end;
  }

  return groups;
}

/**
 * 发送前用当前编辑器内容重新导出这一组块，并写入与正文同一时刻的版本号。
 * 本组块已全部被删除时返回 null，调用方不再发请求。
 */
export async function exportReviewDocumentChunk(params: {
  editor: Editor;
  documentId: string;
  group: ReviewDocumentChunkGroup;
  versionNumber: number;
}): Promise<ReviewDocumentChunk | null> {
  const { editor, documentId, group, versionNumber } = params;
  const version = requireReviewDocumentVersion(versionNumber);
  const flattened = flattenBlocksFromEditor(editor);
  if (!flattened || flattened.length === 0) {
    return null;
  }

  const blocksWithRefs = await buildBlocksWithRefs(flattened);
  const groupBlockIds = new Set(group.blockIds);
  const selectedBlocks = blocksWithRefs.filter(block => groupBlockIds.has(block.blockId));
  if (selectedBlocks.length === 0) {
    return null;
  }

  const fullBody = buildBodyFromBlocks(blocksWithRefs);
  const meta: DocumentViewMeta = {
    documentId,
    documentVersion: version,
    docType: 'markdown',
    offsetChars: 0,
    truncatedByChars: false,
    totalTextLength: fullBody.length,
    nextOffset: null,
    blocksShown: selectedBlocks.length,
    blocksTotal: blocksWithRefs.length,
  };

  return {
    chunkIndex: group.chunkIndex,
    document_fragment: buildDocumentView(meta, buildBodyFromBlocks(selectedBlocks)),
    blocksCount: selectedBlocks.length,
  };
}
