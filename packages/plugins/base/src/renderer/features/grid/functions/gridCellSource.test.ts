import { describe, expect, it } from 'vitest';
import { formatAgentCellSourceTooltip } from './gridCellSource';

describe('formatAgentCellSourceTooltip', () => {
  it('only formats run sources, including relative writtenAt time when provided', () => {
    const now = new Date('2026-12-08T12:00:00+08:00');
    expect(formatAgentCellSourceTooltip(undefined)).toBeNull();
    expect(formatAgentCellSourceTooltip(null)).toBeNull();
    expect(formatAgentCellSourceTooltip({ kind: 'user', writtenAt: now.getTime() })).toBeNull();
    expect(
      formatAgentCellSourceTooltip({
        kind: 'generation',
        batchId: 'b1',
        settingsRevision: 1,
        inputRevision: 1,
        modelId: 'm1',
        writtenAt: now.getTime(),
      })
    ).toBeNull();

    expect(formatAgentCellSourceTooltip({ kind: 'run', runId: 'run_1' })).toBe('Agent 写入');
    expect(
      formatAgentCellSourceTooltip(
        { kind: 'run', runId: 'run_1', writtenAt: now.getTime() - 12 * 60_000 },
        undefined,
        { now, locale: 'zh-CN' }
      )
    ).toBe('Agent 写入 · 12 分钟前');
  });
});
