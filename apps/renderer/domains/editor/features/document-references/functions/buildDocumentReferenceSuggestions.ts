import type { DocumentReferenceCandidate } from '@app/schemas';
import type { ReferenceOutlineEntry } from '@linnya/markdown-document-core/references';
import type { DocumentReferenceSuggestion } from '../definitions/documentReferenceUi';

/**
 * Markdown 正文的节点类型（平台内置文档类型）；只有它有小节可引用。
 * 与 Host 其他判断 Markdown 正文的地方同一个值。
 */
export const MARKDOWN_DOCUMENT_NODE_TYPE = 'document';

/**
 * 输入了文字之后，最匹配的那篇 Markdown 文档下面列出它的各级小节，选小节就插入“文档 › 小节”引用。
 * 只展开一篇：每篇都展开时长文的几十个小节会把其他文档挤到看不见的地方；想引用别的文档的小节，多打几个字让它排到第一。
 * 只有“@”还没打字时按最近打开排序，第一篇未必是要找的，不展开。
 */
export function readSectionSource(keyword: string, candidates: readonly DocumentReferenceCandidate[]): DocumentReferenceCandidate | null {
  if (!keyword.trim()) return null;
  return candidates.find(candidate => candidate.nodeType === MARKDOWN_DOCUMENT_NODE_TYPE) ?? null;
}

export function buildDocumentReferenceSuggestions(
  candidates: readonly DocumentReferenceCandidate[],
  sectionSource: DocumentReferenceCandidate | null,
  outline: readonly ReferenceOutlineEntry[]
): DocumentReferenceSuggestion[] {
  return candidates.flatMap(candidate => [
    { kind: 'document' as const, candidate },
    ...(candidate === sectionSource ? outline.map(section => ({ kind: 'section' as const, candidate, section })) : []),
  ]);
}
