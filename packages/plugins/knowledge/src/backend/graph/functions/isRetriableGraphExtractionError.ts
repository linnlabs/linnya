export function isRetriableGraphExtractionError(error?: string): boolean {
  const msg = typeof error === 'string' ? error : '';
  if (msg.length === 0) return false;

  // 数据前置条件错误：重试无意义
  if (msg.includes('SoT 不存在')) return false;
  if (msg.includes('文档不存在或不属于该知识库')) return false;

  // 真实线上出现过：TypeError: fetch failed (cause: HeadersTimeoutError)
  if (msg.includes('fetch failed')) return true;
  if (msg.includes('HeadersTimeoutError')) return true;
  if (msg.includes('Headers Timeout')) return true;
  if (msg.includes('UND_ERR_HEADERS_TIMEOUT')) return true;

  // 兜底：超时类（保持克制，避免把业务错误当成可重试）
  if (msg.includes('timeout') || msg.includes('Timeout')) return true;

  // 结构抖动：JSON / schema / chunk_id 覆盖不全（通常重试即可恢复）
  if (msg.includes('Unexpected non-whitespace character after JSON')) return true;
  // ✅ 输出截断/JSON 数组不完整：常见于 fallback 模型触发 token 上限（finish_reason=length）
  if (msg.includes('JSON 数组不完整')) return true;
  if (msg.includes('无法找到匹配的 "]"')) return true;
  if (msg.includes('LLM 输出不包含可解析的 JSON 数组')) return true;
  if (msg.includes('未覆盖全部 chunk_id')) return true;
  if (msg.includes('LLM 输出未覆盖全部 chunk_id')) return true;
  if (msg.includes('ZodError')) return true;

  return false;
}
