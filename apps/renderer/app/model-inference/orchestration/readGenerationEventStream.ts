import {
  validateSSEEvent,
  type SSEEvent,
  type ServerSentEventFrame,
} from '@linnlabs/linnkit/contracts';
import { errorToString } from '@linnya/foundation';
import {
  GenerationStreamError,
  type GenerationErrorEvent,
  type GenerationTransportEndEvent,
} from '../definitions/generationStream';
import { resolveGenerationStreamFailure } from '../functions/resolveGenerationStreamFailure';
import {
  readServerSentEventFrames,
  ServerSentEventReadError,
} from './readServerSentEventFrames';

/**
 * Linnya 自有的会话事件，不在 Linnkit 的 SSE 合同里；生成请求不消费它，读到直接跳过。
 * 对话主链路（conversationService）对它单独校验，这里不重复。
 */
const IGNORED_LINNYA_EVENTS = new Set(['user_input_committed']);

/**
 * 读完一条 /conversation/next 的 SSE 响应，按顺序把已校验的事件交给 onEvent。
 *
 * 分帧与流读取复用 readServerSentEventFrames；读完后按收尾事实判断成败，
 * 失败时抛 GenerationStreamError；取消时抛 AbortError。
 */
export async function readGenerationEventStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal | null,
): Promise<void> {
  let firstError: GenerationErrorEvent | undefined;
  let transportEnd: GenerationTransportEndEvent | undefined;

  const dispatch = (frame: ServerSentEventFrame): void => {
    const eventName = frame.event ?? 'message';
    if (IGNORED_LINNYA_EVENTS.has(eventName)) return;
    let payload: unknown;
    try {
      payload = JSON.parse(frame.data);
    } catch (error) {
      throw new GenerationStreamError(
        `Invalid SSE JSON payload for event=${eventName}: ${errorToString(error)}`,
        'protocol',
      );
    }
    const validation = validateSSEEvent(payload);
    if (!validation.success) {
      throw new GenerationStreamError(
        `Invalid SSE payload for event=${eventName}: ${validation.error.message}`,
        'protocol',
      );
    }
    const event = validation.data;
    if (event.type !== eventName) {
      throw new GenerationStreamError(
        `SSE event name/payload mismatch: event=${eventName}, payload=${event.type}`,
        'protocol',
      );
    }
    if ((event.type === 'error' || event.type === 'transport_error') && !firstError) {
      firstError = event;
    } else if (event.type === 'transport_end') {
      transportEnd = event;
    }
    onEvent(event);
  };

  try {
    await readServerSentEventFrames(body, dispatch, signal);
  } catch (error) {
    if (error instanceof ServerSentEventReadError) {
      throw new GenerationStreamError(error.message, 'transport_error');
    }
    throw error;
  }

  const failure = resolveGenerationStreamFailure({ firstError, transportEnd });
  if (failure) throw failure;
}
