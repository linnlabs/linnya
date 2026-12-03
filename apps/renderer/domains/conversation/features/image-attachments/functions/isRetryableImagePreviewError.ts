import type { ConversationImagePreviewErrorCode } from '../definitions/conversationImagePreview';

/**
 * 只有服务或网络错误可能在重试后恢复。文件不在（记录已删或磁盘文件缺失）和文件损坏、被改动
 * 都是持久状态，重新请求同一资产仍会得到同样的结果，界面不提供重试。
 */
export function isRetryableImagePreviewError(code: ConversationImagePreviewErrorCode): boolean {
  return code === 'conversation.image.preview_failed';
}
