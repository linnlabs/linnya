import { isObjectLike } from '@linnya/foundation';
import { Router, type Request, type Response } from 'express';

const router = Router();
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * @route POST /api/v1/ollama/tags
 * @description 代理前端请求到指定的 Ollama 服务以获取模型列表。
 * @body { api_url: string } - Ollama 服务的 URL (例如 "http://localhost:11434")
 * @returns {Promise<Response>} - 返回从 Ollama 服务获取的模型列表或错误信息。
 */
router.post('/tags', async (req: Request, res: Response) => {
  const { api_url } = req.body;

  if (!api_url) {
    return res.status(400).json({ detail: '`api_url` is required.' });
  }

  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    // 构造目标 URL
    // Ollama 获取模型列表的端点是 /api/tags
    const targetUrl = new URL('/api/tags', api_url).toString();
    
    // 向 Ollama 服务发起请求
    // 使用 App Server 的全局 fetch，避免包内的 ESM 导出被 require 成模块对象。
    const response = await globalThis.fetch(targetUrl, {
      headers: { Accept: 'application/json' },
      signal: timeout,
    });

    // 检查响应状态
    if (!response.ok) {
      const errorText = await response.text();
      // 返回一个更具体的错误信息，包括状态码和从Ollama收到的消息
      return res.status(response.status).json({ 
        detail: `Failed to fetch models from Ollama. Status: ${response.status}. Response: ${errorText}` 
      });
    }

    // 解析响应并返回给前端
    const data = await response.json();
    
    // 从返回的数据中提取模型名称列表
    // Ollama /api/tags 返回的结构是 { models: [{ name: "model1:latest", ... }, ...] }
    const modelNames = data.models.map((model: any) => model.name);
    
    // 返回只包含模型名称的数组
    return res.status(200).json({ models: modelNames });

  } catch (error: unknown) {
    console.error(`[Ollama Router] Error proxying /api/tags request:`, error);

    if (timeout.aborted) {
      return res.status(504).json({ detail: 'The Ollama model list request timed out.' });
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
