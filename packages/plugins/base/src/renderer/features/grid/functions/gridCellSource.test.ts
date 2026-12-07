import { describe, expect, it } from 'vitest';
import { formatCellSourceSummary } from './gridCellSource';

describe('formatCellSourceSummary', () => {
  it('returns null when cell source is missing or null so no indicator occupies space', () => {
    expect(formatCellSourceSummary(undefined)).toBeNull();
    expect(formatCellSourceSummary(null)).toBeNull();
  });

  it('formats user, agent/import run, and generated cell sources cleanly', () => {
    expect(formatCellSourceSummary({ kind: 'user' })).toEqual({
      kind: 'user',
      shortLabel: '人工',
      detailText: '来源：人工写入',
    });
    expect(formatCellSourceSummary({ kind: 'run', runId: 'run_42' })).toEqual({
      kind: 'run',
      shortLabel: 'Agent',
      detailText: '来源：Agent / 导入（运行 run_42）',
    });
    expect(
      formatCellSourceSummary({
        kind: 'generation',
        batchId: 'batch_7',
        settingsRevision: 1,
        inputRevision: 2,
        modelId: 'linnya-pro',
      })
    ).toEqual({
      kind: 'generation',
      shortLabel: '生成',
      detailText: '来源：模型生成（linnya-pro · 批次 batch_7）',
    });
  });
});
