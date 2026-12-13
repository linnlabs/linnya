import type { DocumentSoT } from '../../domain/block';

const MAX_CONTENT_LENGTH = 1000;

/** 按页提供正文预览，超出预览上限时引导读者继续使用按块阅读。 */
export function formatKnowledgeDocumentContent(
  sotData: DocumentSoT,
  docId: string,
  startPage: number,
  endPage: number,
): string {
  const blocks = Object.values(sotData.content_blocks || {});

  // 没有数字页码的文档整篇放在第一页，仍保留原文块顺序。
  const isPaginated = blocks.some(block => typeof block.source_info?.page_num === 'number');

  let blocksToProcess: typeof blocks;

  if (isPaginated) {
    const filteredBlocks = blocks.filter(block => {
      const pageNum = block.source_info?.page_num;
      if (typeof pageNum !== 'number') return false;
      return pageNum >= startPage && pageNum <= endPage;
    });

    if (filteredBlocks.length === 0) {
      return `文档 ${docId} 的页码 ${startPage}-${endPage} 没有内容。`;
    }

    filteredBlocks.sort((a, b) => {
      const aPage = a.source_info?.page_num || 0;
      const bPage = b.source_info?.page_num || 0;
      if (aPage !== bPage) return aPage - bPage;

      const aPos = a.source_info?.position?.y || 0;
      const bPos = b.source_info?.position?.y || 0;
      return aPos - bPos;
    });

    blocksToProcess = filteredBlocks;
  } else {
    if (startPage > 1) {
      return `文档 ${docId} 是一个无分页文档，所有内容都在第1页。`;
    }
    blocksToProcess = blocks;
  }

  if (blocksToProcess.length === 0) {
    return `文档 ${docId} 中没有可展示的内容。`;
  }

  let content = `title:${sotData.doc_title || '文档'}\n\n`;

  let currentPage = -1;
  for (const block of blocksToProcess) {
    // 仅为分页文档添加页眉
    if (isPaginated) {
      const pageNum = block.source_info?.page_num || 0;
      if (pageNum !== currentPage) {
        currentPage = pageNum;
        content += `\n--- 第 ${currentPage} 页 ---\n\n`;
      }
    }

    content += `${block.text || ''}\n\n`;
  }

  const finalContent = content.trim();

  if (finalContent.length > MAX_CONTENT_LENGTH) {
    const truncatedContent = finalContent.substring(0, MAX_CONTENT_LENGTH);
    return `${truncatedContent}\n\n[... 内容因过长被截断 ... 请使用 'knowledge_read' 工具分块阅读此文档。]`;
  }

  return finalContent;
}
