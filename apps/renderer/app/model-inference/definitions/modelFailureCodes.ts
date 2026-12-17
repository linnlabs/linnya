/**
 * 供应商或分类器明确表示额度用完的稳定失败码。
 * 一次性调用与对话错误归一化共用这一份清单，避免两处各写一份后发生分叉。
 */
export const MODEL_QUOTA_FAILURE_CODES = [
  'provider_quota_exhausted',
  'provider_http_402',
  'quota_exceeded',
  'insufficient_quota',
] as const;

export function isModelQuotaFailureCode(errorCode: string | undefined): boolean {
  const normalized = errorCode?.trim().toLowerCase().replace(/^llm\./u, '') ?? '';
  if (normalized.length === 0) return false;
  return MODEL_QUOTA_FAILURE_CODES.some(
    code => normalized === code || normalized.endsWith(`.${code}`) || normalized.endsWith(`_${code}`)
  );
}
