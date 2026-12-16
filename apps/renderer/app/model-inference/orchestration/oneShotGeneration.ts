import {
  ONE_SHOT_GENERATION_PATH,
  ONE_SHOT_MODEL_SETTINGS,
  OneShotGenerationEventSchema,
  type OneShotGenerationEvent,
  type OneShotInput,
  type OneShotPurpose,
} from '@app/schemas';
import type { ServerSentEventFrame } from '@linnlabs/linnkit/contracts';
import { errorToString } from '@linnya/foundation';
import {
  readAuxiliaryPurposeLowestReasoningEffort,
  readEffectiveAuxiliaryModelPurposeBinding,
  readPrimaryReasoningEffort,
} from '@/domains/model-configuration';
import { apiFetch, getApiBaseUrl } from '../../../shared/services/aiService/common';
import {
  OneShotGenerationError,
  type OneShotRequestOptions,
  type OneShotStreamOptions,
} from '../definitions/oneShotGeneration';
import {
  createOneShotGenerationRequest,
  parseOneShotHttpFailure,
  type ResolvedOneShotModelConfig,
} from '../functions/createOneShotGenerationRequest';
import { resolveCurrentModelInferenceMessage } from '../functions/resolveCurrentModelInferenceMessage';
import {
  createAbortError,
  isAbortError,
  readServerSentEventFrames,
} from './readServerSentEventFrames';

type OneShotResultEvent = Extract<OneShotGenerationEvent, { type: 'result' }>;
type OneShotFailureEvent = Extract<OneShotGenerationEvent, { type: 'failure' }>;

interface OneShotStreamCallbacks {
  readonly onDelta?: (text: string) => void;
  readonly onReset?: () => void;
}

/**
 * 按用途解析本次一次性调用使用的模型与思考强度。
 *
 * 解析只在统一入口执行一次：用途的默认策略与思考规则来自 ONE_SHOT_MODEL_SETTINGS，
 * 用户的选择与目录有效性来自 model-configuration 的公开合同。没有可用模型时明确报错，
 * 不静默切换到其他模型。
 */
export function resolveOneShotModelConfig(purpose: OneShotPurpose): ResolvedOneShotModelConfig {
  const settings = ONE_SHOT_MODEL_SETTINGS[purpose];
  const modelId = readEffectiveAuxiliaryModelPurposeBinding(purpose);
  if (!modelId) {
    const messageKey =
      settings.modelDefault === 'dedicated_model'
        ? 'modelInference.oneShot.dedicatedModelUnavailable'
        : 'modelInference.oneShot.modelUnavailable';
    throw new OneShotGenerationError(resolveCurrentModelInferenceMessage(messageKey), {
      kind: 'model_unavailable',
      code: 'one_shot.model_not_configured',
      purpose,
    });
  }

  const reasoningEffort =
    settings.reasoning === 'lowest_supported'
      ? readAuxiliaryPurposeLowestReasoningEffort(purpose) ?? undefined
      : readPrimaryReasoningEffort() ?? undefined;

  return reasoningEffort === undefined ? { modelId } : { modelId, reasoningEffort };
}

/**
 * 消费一条 POST /api/v1/ai/one-shot 的 SSE 响应流，返回按用途整理过的最终文字。
 *
 * 复用 readServerSentEventFrames 做分帧与读取，再按 OneShotGenerationEventSchema 校验每个事件。
 * 流必须以恰好一个 result 或 failure 收尾；未收到收尾事件即断开算协议失败。
 */
export async function readOneShotEventStream(
  body: ReadableStream<Uint8Array>,
  purpose: OneShotPurpose,
  callbacks: OneShotStreamCallbacks = {},
  signal?: AbortSignal | null,
): Promise<string> {
  let terminalResult: OneShotResultEvent | undefined;
  let terminalFailure: OneShotFailureEvent | undefined;

  const dispatch = (frame: ServerSentEventFrame): void => {
    const eventName = frame.event ?? 'message';
    let payload: unknown;
    try {
      payload = JSON.parse(frame.data);
    } catch (error) {
      throw new OneShotGenerationError(
        `Invalid one-shot SSE JSON payload for event=${eventName}: ${errorToString(error)}`,
        {
          kind: 'protocol',
          code: 'one_shot.invalid_json',
          purpose,
        },
      );
    }

    const validation = OneShotGenerationEventSchema.safeParse(payload);
    if (!validation.success) {
      throw new OneShotGenerationError(
        `Invalid one-shot SSE payload for event=${eventName}: ${validation.error.message}`,
        {
          kind: 'protocol',
          code: 'one_shot.invalid_event',
          purpose,
        },
      );
    }

    const event = validation.data;
    if (event.type !== eventName) {
      throw new OneShotGenerationError(
        `One-shot SSE event name/payload mismatch: event=${eventName}, payload=${event.type}`,
        {
          kind: 'protocol',
          code: 'one_shot.event_name_mismatch',
          purpose,
        },
      );
    }

    if (terminalResult || terminalFailure) {
      throw new OneShotGenerationError(
        `Unexpected one-shot SSE event=${event.type} after terminal event`,
        {
          kind: 'protocol',
          code: 'one_shot.event_after_terminal',
          purpose,
        },
      );
    }

    if (event.type === 'delta') {
      if (event.text.length > 0) callbacks.onDelta?.(event.text);
    } else if (event.type === 'reset') {
      callbacks.onReset?.();
    } else if (event.type === 'result') {
      terminalResult = event;
    } else {
      terminalFailure = event;
    }
  };

  await readServerSentEventFrames(body, dispatch, signal);

  if (terminalFailure) {
    throw new OneShotGenerationError(terminalFailure.message || terminalFailure.code, {
      kind: terminalFailure.kind,
      code: terminalFailure.code,
      purpose,
    });
  }

  if (!terminalResult) {
    throw new OneShotGenerationError(
      'One-shot generation stream closed without a terminal event',
      {
        kind: 'protocol',
        code: 'one_shot.unexpected_eof',
        purpose,
      },
    );
  }

  return terminalResult.text;
}

async function executeOneShot<P extends OneShotPurpose>(
  purpose: P,
  input: OneShotInput<P>,
  signal: AbortSignal | null,
  callbacks: OneShotStreamCallbacks = {},
): Promise<string> {
  if (signal?.aborted) throw createAbortError();

  const modelConfig = resolveOneShotModelConfig(purpose);
  const requestBody = createOneShotGenerationRequest(purpose, input, modelConfig);

  let response: Response;
  try {
    const baseUrl = await getApiBaseUrl();
    if (signal?.aborted) throw createAbortError();

    response = await apiFetch(`${baseUrl}${ONE_SHOT_GENERATION_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: signal ?? undefined,
    });
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw createAbortError();
    if (error instanceof OneShotGenerationError) throw error;
    throw new OneShotGenerationError(errorToString(error), {
      kind: 'transport',
      code: 'one_shot.transport_error',
      purpose,
    });
  }

  if (!response.ok) {
    let detail = '';
    try {
      detail = await response.text();
    } catch (readError) {
      console.warn('[ModelInference] 读取一次性调用错误响应体失败:', readError);
    }
    throw parseOneShotHttpFailure(response.status, detail, purpose);
  }

  if (!response.body) {
    throw new OneShotGenerationError('One-shot generation response has no body', {
      kind: 'protocol',
      code: 'one_shot.empty_body',
      purpose,
    });
  }

  try {
    return await readOneShotEventStream(response.body, purpose, callbacks, signal);
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw createAbortError();
    throw error;
  }
}

/** 发起一次性 AI 调用并等待按用途整理过的最终文字。 */
export async function runOneShot<P extends OneShotPurpose>(
  purpose: P,
  input: OneShotInput<P>,
  options?: OneShotRequestOptions,
): Promise<string> {
  return await executeOneShot(purpose, input, options?.signal ?? null);
}

/** 发起流式一次性 AI 调用：实时回调分片与撤回，并最终返回按用途整理过的完整文字。 */
export async function streamOneShot<P extends OneShotPurpose>(
  purpose: P,
  input: OneShotInput<P>,
  options?: OneShotStreamOptions,
): Promise<string> {
  return await executeOneShot(purpose, input, options?.signal ?? null, {
    onDelta: options?.onDelta,
    onReset: options?.onReset,
  });
}
