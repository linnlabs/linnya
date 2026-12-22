import { AISDKError } from '@ai-sdk/provider';
import type { StreamProviderError } from 'ai';

/**
 * 同步错误分类不能加载整个 ai。沿用锁定版 StreamProviderError.isInstance 的跨版本标记，
 * 仍由 SDK 检查，升级时用真实 StreamProviderError 验证，不按错误名称或文案猜测。
 */
export class AiSdkErrorMarker extends AISDKError {
  static isStreamProviderError(error: unknown): error is StreamProviderError {
    return this.hasMarker(error, 'vercel.ai.error.AI_StreamProviderError');
  }
}
