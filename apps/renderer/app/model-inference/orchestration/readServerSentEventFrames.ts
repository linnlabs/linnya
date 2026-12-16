import {
  createServerSentEventFrameParser,
  type ServerSentEventFrame,
} from '@linnlabs/linnkit/contracts';

/** 调用方按 AbortError 区分“用户取消”与失败；显式构造以统一自定义 abort reason 的表现。 */
export function createAbortError(): DOMException {
  return new DOMException('Request aborted by user', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * 读完一条 SSE 响应体并按帧分发。
 *
 * 分帧统一交给 Linnkit 的 parser：event 行与 data 行可能落在不同网络分块里，逐块拆行会丢事件名。
 * 取消时抛 AbortError，并在结束或异常路径收回 reader 锁与底层连接。
 */
export async function readServerSentEventFrames(
  body: ReadableStream<Uint8Array>,
  onFrame: (frame: ServerSentEventFrame) => void,
  signal?: AbortSignal | null,
): Promise<void> {
  const reader = body.getReader();
  const parser = createServerSentEventFrameParser();
  let reachedEnd = false;

  const onAbort = (): void => {
    void reader.cancel().catch((cancelError: unknown) => {
      console.warn('[ModelInference] 中止时取消 SSE reader 失败:', cancelError);
    });
  };

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    while (true) {
      if (signal?.aborted) throw createAbortError();
      const { done, value } = await reader.read();
      if (signal?.aborted) throw createAbortError();
      if (done) {
        for (const frame of parser.finish()) {
          onFrame(frame);
        }
        reachedEnd = true;
        break;
      }
      for (const frame of parser.feed(value)) {
        onFrame(frame);
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!reachedEnd) {
      // 取消或协议错误后收回连接；收回失败不能盖过原来的错误，只记一条。
      await reader.cancel().catch((cleanupError: unknown) => {
        console.warn('[ModelInference] 取消未读完的 SSE reader 失败:', cleanupError);
      });
    }
    reader.releaseLock();
  }
}
