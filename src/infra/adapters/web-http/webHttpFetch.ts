/**
 * Web 能力统一 HTTP 出站入口。
 *
 * 超时、父级取消合并、响应读取与错误合同均由 Web 调用域独立拥有；
 * 等出现第三个真实复用方时再考虑下沉到全局 shared。
 */

import { Logger } from '@shared/logger';
import {
  getWebFailureDiagnostics,
  getWebFailureKind,
  type WebFailureKind,
  type WebRetryStopReason,
} from '../../../tools/web/shared/webFailure';
import {
  detectWebAccessChallenge,
  type WebAccessChallengeSignal,
} from '../../../tools/web/shared/webAccessChallenge';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { BodyInit, Dispatcher, HeadersInit, RequestRedirect } from 'undici';

const logger = new Logger('WebHttpFetch');

export type WebHttpErrorKind =
  | 'timeout'
  | 'aborted'
  | 'body_too_large'
  | 'network_error'
  | 'rate_limited'
  | 'auth'
  | 'http_5xx'
  | 'http_error'
  | 'invalid_response';

export class WebHttpError extends Error {
  readonly code: WebFailureKind;
  readonly kind: WebHttpErrorKind;
  readonly cause?: unknown;
  readonly status?: number;
  readonly url?: string;
  readonly contentType?: string;
  /** 已确认的访问挑战信号；只保留判定，不携带挑战页正文。 */
  readonly challengeSignal?: WebAccessChallengeSignal;
  readonly retryAfterMs?: number;
  readonly redirectCount?: number;
  readonly attempt?: number;
  readonly retryCount?: number;
  readonly rpcCode?: number;
  readonly retryStopReason?: WebRetryStopReason;
  readonly bodyBytes?: number;
  readonly maxBodyBytes?: number;
  readonly declaredBodyBytes?: number;

  constructor(kind: WebHttpErrorKind, message: string, options?: {
    cause?: unknown;
    status?: number;
    url?: string;
    contentType?: string;
    challengeSignal?: WebAccessChallengeSignal;
    retryAfterMs?: number;
    redirectCount?: number;
    attempt?: number;
    retryCount?: number;
    rpcCode?: number;
    retryStopReason?: WebRetryStopReason;
    bodyBytes?: number;
    maxBodyBytes?: number;
    declaredBodyBytes?: number;
  }) {
    super(message);
    this.name = 'WebHttpError';
    this.kind = kind;
    this.cause = options?.cause;
    this.status = options?.status;
    this.url = options?.url;
    this.contentType = options?.contentType;
    this.challengeSignal = options?.challengeSignal;
    this.retryAfterMs = options?.retryAfterMs;
    this.redirectCount = options?.redirectCount;
    this.attempt = options?.attempt;
    this.retryCount = options?.retryCount;
    this.rpcCode = options?.rpcCode;
    this.retryStopReason = options?.retryStopReason;
    this.bodyBytes = options?.bodyBytes;
    this.maxBodyBytes = options?.maxBodyBytes;
    this.declaredBodyBytes = options?.declaredBodyBytes;
    // 分类会读取网络异常的 code；传入原始事实，避免派生 code 反向触发自身分类。
    this.code = getWebFailureKind({ kind, ...options });
  }
}

export interface WebHttpFetchArgs {
  url: string | URL;
  method: string;
  headers?: HeadersInit;
  body?: BodyInit;
  signal?: AbortSignal;
  timeoutMs: number;
  /** 收到响应头后选择预算；类型策略由调用方拥有，流读取仍统一按实际解压字节限额。 */
  maxBodyBytes: number | ((response: Pick<WebHttpResponse, 'status' | 'headers'>) => number);
  /**
   * 收到响应头后可把本次请求截止时间延长到“从请求开始计”的给定毫秒数；只延长不缩短。
   * 用于正式文件取得等需要更长正文下载时间的响应，类型判断由调用方拥有。
   */
  extendTimeoutMs?: (response: Pick<WebHttpResponse, 'status' | 'headers'>) => number | undefined;
  /** 本地抓取使用 manual，确保每一跳重定向都重新执行 URL 与 DNS 策略。 */
  redirect?: RequestRedirect;
  /** 允许本地抓取把连接固定到已通过策略校验的 DNS 结果。 */
  dispatcher?: Dispatcher;
}

export interface WebHttpHeaders {
  get(name: string): string | null;
}

export interface WebHttpResponse {
  status: number;
  statusText: string;
  ok: boolean;
  bodyText: string;
  /** 受 maxBodyBytes 约束的解压后原始响应字节，供 HTML charset 解码使用。 */
  bodyData: Uint8Array;
  headers: WebHttpHeaders;
  tookMs: number;
}

export function createWebUpstreamHttpError(provider: string, response: WebHttpResponse): WebHttpError {
  const kind: WebHttpErrorKind = response.status === 429
    ? 'rate_limited'
    : response.status === 401 || response.status === 403
      ? 'auth'
      : response.status >= 500
        ? 'http_5xx'
        : 'http_error';
  // 失败正文与 statusText 同样不可信；只在响应边界判定挑战，不把原文挂入异常链。
  // 厂商响应头可出现在 2xx（如 AWS WAF 202）或非 2xx 上，正文标记只补充 403/419/429 与 412/521。
  const challengeSignal = detectWebAccessChallenge({
    status: response.status,
    headers: response.headers,
    bodyPreview: response.bodyText.trim().slice(0, 4_096),
  });
  return new WebHttpError(
    kind,
    challengeSignal
      ? `${provider} 收到站点访问验证响应: HTTP ${response.status}。`
      : `${provider} 请求失败: HTTP ${response.status}。`,
    {
      status: response.status,
      contentType: response.headers.get('content-type')?.trim() || undefined,
      ...(challengeSignal ? { challengeSignal } : {}),
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
    },
  );
}

/** 解析 HTTP Retry-After；调用方负责施加更小的实际等待上限。 */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.floor(seconds * 1_000);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.max(0, timestamp - Date.now());
}

export function withWebHttpErrorDiagnostics(
  error: WebHttpError,
  diagnostics: Pick<WebHttpError, 'url' | 'redirectCount' | 'attempt' | 'retryCount' | 'retryStopReason'>,
): WebHttpError {
  return new WebHttpError(error.kind, error.message, {
    cause: error.cause,
    status: error.status,
    contentType: error.contentType,
    challengeSignal: error.challengeSignal,
    retryAfterMs: error.retryAfterMs,
    rpcCode: error.rpcCode,
    url: error.url,
    redirectCount: error.redirectCount,
    attempt: error.attempt,
    retryCount: error.retryCount,
    retryStopReason: error.retryStopReason,
    bodyBytes: error.bodyBytes,
    maxBodyBytes: error.maxBodyBytes,
    declaredBodyBytes: error.declaredBodyBytes,
    ...diagnostics,
  });
}

function createTimeoutAbortSignal(args: {
  parentSignal?: AbortSignal;
  timeoutMs: number;
}): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  deadlineMs: () => number;
  extendTo: (totalMs: number) => void;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const startedAt = Date.now();
  let timedOut = false;
  let deadline = args.timeoutMs;

  const abortFromParent = (): void => {
    controller.abort(args.parentSignal?.reason ?? new Error('aborted'));
  };

  if (args.parentSignal?.aborted) {
    abortFromParent();
  } else {
    args.parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  }

  const schedule = (): ReturnType<typeof setTimeout> => setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Web HTTP request timed out after ${deadline}ms`));
  }, Math.max(0, startedAt + deadline - Date.now()));
  let timer = schedule();

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    deadlineMs: () => deadline,
    extendTo: (totalMs) => {
      if (timedOut || !Number.isFinite(totalMs) || totalMs <= deadline) return;
      clearTimeout(timer);
      deadline = totalMs;
      timer = schedule();
    },
    cleanup: () => {
      clearTimeout(timer);
      args.parentSignal?.removeEventListener('abort', abortFromParent);
    },
  };
}

function toLogUrl(rawUrl: string | URL): string {
  try {
    const url = rawUrl instanceof URL ? new URL(rawUrl) : new URL(rawUrl);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return String(rawUrl).split('?')[0] ?? '';
  }
}

function readDeclaredBodyBytes(headers: WebHttpHeaders): number | undefined {
  const declaredLength = headers.get('content-length');
  return declaredLength && /^\d+$/.test(declaredLength) && Number.isSafeInteger(Number(declaredLength))
    ? Number(declaredLength)
    : undefined;
}

async function readBodyWithLimit(
  body: NodeReadableStream | null,
  maxBodyBytes: number,
  progress: { bodyBytes: number },
): Promise<{
  bodyText: string;
  bodyData: Uint8Array;
  bodyBytes: number;
}> {
  if (!body) {
    return { bodyText: '', bodyData: new Uint8Array(), bodyBytes: 0 };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bodyBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk: unknown = value;
      if (!(chunk instanceof Uint8Array)) {
        throw new WebHttpError('invalid_response', 'Web HTTP 响应流返回了非字节数据。');
      }

      bodyBytes += chunk.byteLength;
      progress.bodyBytes = bodyBytes;
      if (bodyBytes > maxBodyBytes) {
        await reader.cancel('response body exceeded maxBodyBytes');
        throw new WebHttpError(
          'body_too_large',
          `Web HTTP 响应体超过上限 ${maxBodyBytes} 字节。`,
          { bodyBytes, maxBodyBytes },
        );
      }
      chunks.push(chunk);
    }
    const bodyData = new Uint8Array(bodyBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bodyData.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bodyText: new TextDecoder().decode(bodyData), bodyData, bodyBytes };
  } finally {
    reader.releaseLock();
  }
}

export async function webHttpFetch(args: WebHttpFetchArgs): Promise<WebHttpResponse> {
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) {
    throw new Error('webHttpFetch.timeoutMs 必须是正数。');
  }
  if (typeof args.maxBodyBytes === 'number'
    && (!Number.isFinite(args.maxBodyBytes) || args.maxBodyBytes <= 0)) {
    throw new Error('webHttpFetch.maxBodyBytes 必须是正数。');
  }

  const startedAt = Date.now();
  const logUrl = toLogUrl(args.url);
  const { signal, didTimeout, deadlineMs, extendTo, cleanup } = createTimeoutAbortSignal({
    parentSignal: args.signal,
    timeoutMs: args.timeoutMs,
  });
  // 只记录已收到的响应头事实与已读字节，供正文超时诊断；不保留正文。
  let responseFacts: { status: number; contentType?: string; declaredBodyBytes?: number } | undefined;
  const progress = { bodyBytes: 0 };

  try {
    const { fetch: undiciFetch } = (await import('undici')).default;
    const response = await undiciFetch(args.url, {
      method: args.method,
      headers: args.headers,
      body: args.body,
      signal,
      redirect: args.redirect,
      dispatcher: args.dispatcher,
    });
    const declaredBodyBytes = readDeclaredBodyBytes(response.headers);
    const contentType = response.headers.get('content-type');
    responseFacts = {
      status: response.status,
      ...(contentType ? { contentType } : {}),
      ...(declaredBodyBytes !== undefined ? { declaredBodyBytes } : {}),
    };
    const extendedTimeoutMs = args.extendTimeoutMs?.(response);
    if (extendedTimeoutMs !== undefined) extendTo(extendedTimeoutMs);
    const maxBodyBytes = typeof args.maxBodyBytes === 'function'
      ? args.maxBodyBytes(response) : args.maxBodyBytes;
    if (!Number.isFinite(maxBodyBytes) || maxBodyBytes <= 0) {
      await response.body?.cancel('invalid response body budget');
      throw new WebHttpError('invalid_response', 'Web HTTP 响应体预算必须是正数。');
    }
    let body: Awaited<ReturnType<typeof readBodyWithLimit>>;
    try {
      body = await readBodyWithLimit(response.body, maxBodyBytes, progress);
    } catch (error: unknown) {
      if (!(error instanceof WebHttpError)) throw error;
      throw new WebHttpError(error.kind, error.message, {
        status: response.status,
        contentType: contentType ?? undefined,
        bodyBytes: error.bodyBytes,
        maxBodyBytes: error.maxBodyBytes,
        ...(declaredBodyBytes !== undefined ? { declaredBodyBytes } : {}),
      });
    }
    const { bodyText, bodyData, bodyBytes } = body;
    const tookMs = Date.now() - startedAt;

    logger.info('[webHttpFetch] 请求完成', {
      url: logUrl,
      method: args.method,
      status: response.status,
      tookMs,
      bodyBytes,
    });

    return {
      status: response.status,
      statusText: response.statusText,
      ok: response.ok,
      bodyText,
      bodyData,
      headers: response.headers,
      tookMs,
    };
  } catch (error: unknown) {
    const normalizedError = (() => {
      if (error instanceof WebHttpError) return error;
      if (didTimeout()) {
        if (!responseFacts) {
          return new WebHttpError('timeout', `Web HTTP 请求在 ${deadlineMs()}ms 后超时。`, { cause: error });
        }
        // 已收到响应头时保留正文下载进度；非 2xx 的错误正文超时不提升状态码，避免改变终态分类。
        const successful = responseFacts.status >= 200 && responseFacts.status < 300;
        return new WebHttpError('timeout', `Web HTTP 正文下载在 ${deadlineMs()}ms 内未完成。`, {
          cause: error,
          ...(successful ? { status: responseFacts.status } : {}),
          ...(responseFacts.contentType ? { contentType: responseFacts.contentType } : {}),
          bodyBytes: progress.bodyBytes,
          ...(responseFacts.declaredBodyBytes !== undefined
            ? { declaredBodyBytes: responseFacts.declaredBodyBytes } : {}),
        });
      }
      if (args.signal?.aborted) {
        return new WebHttpError('aborted', 'Web HTTP 请求已由调用方取消。', { cause: error });
      }
      return new WebHttpError('network_error', 'Web HTTP 网络请求失败。', { cause: error });
    })();

    logger.error('[webHttpFetch] 请求失败', {
      url: logUrl,
      method: args.method,
      tookMs: Date.now() - startedAt,
      kind: normalizedError.kind,
      ...getWebFailureDiagnostics(normalizedError),
    });
    throw normalizedError;
  } finally {
    cleanup();
  }
}
