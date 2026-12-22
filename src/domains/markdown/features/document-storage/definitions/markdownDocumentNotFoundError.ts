import { DOCUMENT_NOT_FOUND_ERROR_CODE } from '@app/schemas';

/** 文档节点或正文版本已不存在（包括随项目删除）；调用方据错误码而不是错误文字判断。 */
export class MarkdownDocumentNotFoundError extends Error {
  readonly code = DOCUMENT_NOT_FOUND_ERROR_CODE;

  constructor(readonly documentId: string) {
    super(`Document not found: ${documentId}`);
    this.name = 'MarkdownDocumentNotFoundError';
  }
}
