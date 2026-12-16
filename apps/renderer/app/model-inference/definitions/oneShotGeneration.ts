import type { OneShotFailureKind, OneShotPurpose } from '@app/schemas';

export interface OneShotRequestOptions {
  readonly signal?: AbortSignal | null;
}

export interface OneShotStreamOptions extends OneShotRequestOptions {
  /** 收到新增正文分片；仅用于流式展示，最终正文以返回值（result.text）为准。 */
  readonly onDelta?: (text: string) => void;
  /** 后端重试撤回了此前发出的分片；调用方必须丢掉已收分片，从头接收后续分片。 */
  readonly onReset?: () => void;
}

export interface OneShotGenerationErrorDetails {
  readonly kind: OneShotFailureKind;
  readonly code: string;
  readonly purpose: OneShotPurpose;
}

/**
 * 一次性 AI 调用失败（未配置模型、HTTP 错误、流内 failure 或协议异常）。
 * 用户取消不构造本错误，而是按标准抛 AbortError。
 */
export class OneShotGenerationError extends Error {
  readonly kind: OneShotFailureKind;
  readonly code: string;
  readonly purpose: OneShotPurpose;

  constructor(message: string, details: OneShotGenerationErrorDetails) {
    super(message);
    this.name = 'OneShotGenerationError';
    this.kind = details.kind;
    this.code = details.code;
    this.purpose = details.purpose;
  }
}

export function isOneShotModelUnavailableError(error: unknown): error is OneShotGenerationError {
  return error instanceof OneShotGenerationError && error.kind === 'model_unavailable';
}
