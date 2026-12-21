import { InlineDocumentReferenceAttrsSchema, type DocumentReferencePresentation } from '@app/schemas';
import { encodedReferencePath } from '@linnya/markdown-document-core/references';

export function readDocumentReferenceAttrs(value: unknown) { return InlineDocumentReferenceAttrsSchema.parse(value); }
export function formatDocumentReferenceMarkdown(presentation: DocumentReferencePresentation): string {
  if (!['available', 'plugin_unavailable'].includes(presentation.status) || !presentation.path || !presentation.title) return '[文档当前不可访问]';
  const title = presentation.title.replace(/[\[\]\\]/g, value => '\\' + value);
  return `[${title}](${encodedReferencePath(presentation.path)})`;
}
