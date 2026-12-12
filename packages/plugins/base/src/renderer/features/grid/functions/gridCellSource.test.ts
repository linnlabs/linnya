import { expect, it } from 'vitest';
import { formatAgentCellSourceTooltip } from './gridCellSource';

it('formats the write time of an unread change', () => {
  const now = new Date('2026-12-08T12:00:00+08:00');
  expect(formatAgentCellSourceTooltip(undefined)).toBeNull();
  expect(
    formatAgentCellSourceTooltip(now.getTime() - 12 * 60_000, undefined, { now, locale: 'zh-CN' })
  ).toBe('Agent 写入 · 12 分钟前');
});
