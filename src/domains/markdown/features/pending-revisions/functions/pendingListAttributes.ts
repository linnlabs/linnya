/** 单块没有前一项与父项。只覆盖全文已确认的属性，旧提议保留单块解析出的层级。 */
export function pendingListAttributes(metadata?: {
  readonly listLevel?: unknown;
  readonly listSeparatorBefore?: unknown;
} | null): { readonly level?: number; readonly separatorBefore?: 'tight' | 'loose' } {
  const level = metadata?.listLevel;
  const spacing = metadata?.listSeparatorBefore;
  return {
    ...(typeof level === 'number' && Number.isInteger(level) && level >= 0 ? { level } : {}),
    ...(spacing === 'tight' || spacing === 'loose' ? { separatorBefore: spacing } : {}),
  };
}
