import { DOCUMENT_NOT_FOUND_ERROR_CODE, type UserFacingMessage } from '@app/schemas';

/**
 * 后端读取或提交文档失败。`message` 是后端原文（只用于日志排查）；`userMessage` 是后端给出的用户可读原因，
 * 如正文损坏、格式不正确、正文里有无法保存的引用。界面优先显示 `userMessage`。
 * `code` 是后端给出的稳定业务错误码，用于判断失败类别，不匹配错误文字。
 */
export class DocumentOperationFailedError extends Error {
  constructor(
    message: string,
    readonly userMessage?: UserFacingMessage,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'DocumentOperationFailedError';
  }
}

export function isDocumentOperationNotFoundError(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && Reflect.get(error, 'code') === DOCUMENT_NOT_FOUND_ERROR_CODE;
}
