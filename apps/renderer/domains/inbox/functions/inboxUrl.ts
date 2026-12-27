/**
 * 校验收件箱原文链接是否为安全的 http/https 外链。
 * 拒绝 javascript:、file:、data:、mailto: 等非网页协议及非法格式，防止外部数据诱导不安全打开。
 */
export function isSafeExternalHttpUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.length === 0) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 规范化安全的 http/https 外链，供主进程外部打开端口使用；不安全时返回 null。 */
export function normalizeSafeExternalHttpUrl(url: string | null | undefined): string | null {
  if (!isSafeExternalHttpUrl(url)) return null;
  return url.trim();
}
