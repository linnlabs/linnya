import type { TextGenerationFailureKind, TextGenerationPort, TextGenerationRequest, TextGenerationResult } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
export type { TextGenerationImageMediaType, TextGenerationContentBlock, TextGenerationMessage, TextGenerationRequest, TextGenerationFinishReason, TextGenerationResult, TextGenerationFailureKind, TextGenerationPort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';

export class TextGenerationFailure extends Error {
  constructor(
    readonly kind: TextGenerationFailureKind,
    readonly code: string,
    readonly retryable: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'TextGenerationFailure';
  }
}

/** Host 内部流式消费方。插件仍只依赖单次 generate 合同。 */
export interface TextGenerationObserver {
  readonly traceId: string;
  readonly onAnswerDelta: (text: string) => void;
  /** 供应商可能在失败或取消之前已报告用量，不能只在成功返回后记账。 */
  readonly onUsage: (usage: NonNullable<TextGenerationResult['usage']>) => void;
}

export interface StreamingTextGenerationPort extends TextGenerationPort {
  stream(request: TextGenerationRequest, observer: TextGenerationObserver): Promise<TextGenerationResult>;
}
