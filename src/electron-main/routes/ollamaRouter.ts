import { OllamaTagsResponseSchema } from '@app/schemas/ollama-onboarding';
import { isObjectLike } from '@linnya/foundation';
import { Logger } from '@shared/logger';
import { Router, type Request, type Response as ExpressResponse } from 'express';

const router = Router();
const logger = new Logger('Ollama Router');
const REQUEST_TIMEOUT_MS = 15_000;
const ERROR_BODY_PREVIEW_BYTES = 1024;
const INVALID_MODEL_LIST = 'Ollama returned an invalid model list.';

async function readErrorBodyPreview(body: Response['body']): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remaining = ERROR_BODY_PREVIEW_BYTES;
  let preview = '';
  try {
    while (remaining > 0) {
      const { value, done } = await reader.read();
      if (done) return preview + decoder.decode();
      const chunk = value.subarray(0, remaining);
      preview += decoder.decode(chunk, { stream: true });
      remaining -= chunk.byteLength;
    }
    // 日志只需要短预览，不继续等待或缓冲整个不可信正文。
    await reader.cancel();
    return preview;
  } finally {
    reader.releaseLock();
  }
}

function logRequestError(error: unknown): void {
  const cause = isObjectLike(error) ? error.cause : undefined;
  logger.error('Error proxying /api/tags request', {
    name: error instanceof Error ? error.name : 'UnknownError',
    message: error instanceof Error ? error.message : 'Unknown error',
    cause: cause instanceof Error ? cause.message : undefined,
  });
}

/**
 * @route POST /api/v1/ollama/tags
 * @description 代理前端请求到指定的 Ollama 服务以获取模型列表。
 * @body { api_url: string } - Ollama 服务的 URL (例如 "http://localhost:11434")
 * @returns {Promise<Response>} - 返回从 Ollama 服务获取的模型列表或错误信息。
 */
router.post('/tags', async (req: Request, res: ExpressResponse) => {
  const body: unknown = req.body;
  const apiUrl = isObjectLike(body) && typeof body.api_url === 'string' ? body.api_url : undefined;

  if (!apiUrl) {
    return res.status(400).json({ detail: '`api_url` is required.' });
  }

  const caller = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) caller.abort();
  });
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    const targetUrl = new URL('/api/tags', apiUrl);
    // 使用 App Server 的全局 fetch，避免包内的 ESM 导出被 require 成模块对象。
    const response = await globalThis.fetch(targetUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.any([caller.signal, timeout]),
    });

    if (!response.ok) {
      // 已有上游状态。读取诊断正文失败时，客户端仍应收到这个状态。
      const bodyPreview = await readErrorBodyPreview(response.body).catch((error: unknown) => {
        if (!caller.signal.aborted) logRequestError(error);
        return undefined;
      });
      if (caller.signal.aborted) return;
      logger.warn('Ollama returned an unsuccessful status for /api/tags', { status: response.status, bodyPreview });
      return res.status(response.status).json({ detail: 'Failed to fetch models from Ollama.' });
    }

    const result = OllamaTagsResponseSchema.safeParse(await response.json());
    if (!result.success) return res.status(502).json({ detail: INVALID_MODEL_LIST });
    return res.status(200).json({ models: result.data.models.map(model => model.name) });
  } catch (error: unknown) {
    if (caller.signal.aborted) return;
    logRequestError(error);

    if (timeout.aborted) {
      return res.status(504).json({ detail: 'The Ollama model list request timed out.' });
    }
    if (error instanceof SyntaxError) {
      return res.status(502).json({ detail: INVALID_MODEL_LIST });
    }
    if (error instanceof TypeError) {
      const cause = 'cause' in error ? error.cause : undefined;
      const code = isObjectLike(cause) ? cause.code : undefined;
      if (code === 'ECONNREFUSED') {
        return res.status(500).json({ detail: 'Connection refused. Please ensure Ollama is running.' });
      }
      if (code === 'ENOTFOUND') {
        return res.status(500).json({ detail: 'The Ollama service address could not be found. Please check the URL.' });
      }
      return res.status(500).json({ detail: 'Failed to fetch from the Ollama API.' });
    }

    return res.status(500).json({ detail: 'An unknown error occurred while contacting the Ollama service.' });
  }
});

export default router;
