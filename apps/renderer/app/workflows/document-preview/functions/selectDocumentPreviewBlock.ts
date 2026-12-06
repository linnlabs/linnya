import type { DocumentPreviewResult } from '@app/schemas';
import {
  readReferenceBlockLabel,
  readWorkspaceReferenceRoots,
  selectReferenceBlockDocument,
} from '@linnya/markdown-document-core/references';

/**
 * 引用一节或一段时，悬停预览只显示这一部分，标题写成“文档 › 小节”。
 * 只有 Markdown 正文有块结构；其他类型或还没读到正文时原样返回。
 * 目标块已不在时正文换成一句说明，不显示整篇，免得把别处的内容当成被引用的部分。
 */
export function selectDocumentPreviewBlock(
  preview: DocumentPreviewResult,
  blockId: string,
  missingText: string
): DocumentPreviewResult {
  const content = preview.content;
  const detail = content?.detail;
  if (preview.status !== 'ready' || !content || detail?.format !== 'workspace-markdown')
    return preview;
  const document = selectReferenceBlockDocument(detail.document, blockId);
  if (!document)
    return { ...preview, content: { ...content, overview: 'title', detail: { format: 'text', text: missingText } } };
  const label = readReferenceBlockLabel(readWorkspaceReferenceRoots(detail.document), blockId, preview.title);
  return {
    ...preview,
    title: label && preview.title ? `${preview.title} › ${label}` : preview.title,
    content: { ...content, overview: 'title', detail: { ...detail, document } },
  };
}
