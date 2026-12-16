import type { OneShotGenerationEvent, OneShotGenerationRequest } from '@app/schemas';
import type { ModelReasoningConfig } from '@linnlabs/linnkit/contracts';
import type { StreamingTextGenerationPort } from 'src/domains/model-inference';
import type { OneShotAttempt } from '../../../adapters/token-accounting';

export type OneShotTerminal = Extract<OneShotGenerationEvent, { type: 'result' | 'failure' }>;
export type OneShotProgress = Exclude<OneShotGenerationEvent, OneShotTerminal>;
export type OneShotFailure = Extract<OneShotTerminal, { type: 'failure' }>;
export interface OneShotDependencies {
  /** 模型目录启动失败时仍可返回正式 SSE 终态，但不能访问半加载的目录。 */
  readonly text: Pick<StreamingTextGenerationPort, 'stream'> | null;
  readonly getModelReasoning: (modelId: string) => ModelReasoningConfig | undefined;
  readonly record: (attempt: OneShotAttempt) => void;
}

export interface OneShotGenerationUseCase {
  runOneShot(request: OneShotGenerationRequest, signal?: AbortSignal): Promise<OneShotTerminal>;
  streamOneShot(
    request: OneShotGenerationRequest,
    onProgress: (event: OneShotProgress) => void,
    signal?: AbortSignal,
  ): Promise<OneShotTerminal>;
}
