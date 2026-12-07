import type { BaseGenerationProgress, BaseWindowRow } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  GENERATION_SINGLE_BATCH_LIMIT,
  buildGenerationSettingsFromDraft,
  computeGenerationBatchStats,
  defaultSampleLimitForKind,
  estimateGenerationScopeRows,
  resolveGenerationCellState,
} from './gridGeneration';

const AI_COL: BaseGridColumn = {
  id: 'c_ai',
  label: '摘要',
  type: 'text',
  width: 180,
  generation: {
    revision: 1,
    settings: { kind: 'text', inputColumnIds: ['c0'], template: '总结 {{1}}' },
  },
};

describe('gridGeneration pure functions', () => {
  it('默认试跑行数为文字 5 行、图片 3 行，并正确构建生成配置', () => {
    expect(defaultSampleLimitForKind('text')).toBe(5);
    expect(defaultSampleLimitForKind('image')).toBe(3);

    expect(
      buildGenerationSettingsFromDraft({
        kind: 'image',
        inputColumnIds: ['c0', 'c0'],
        template: '  电影级画面 {{1}}  ',
        aspectRatio: '16:9',
        imageCount: 2,
        referenceColumnId: 'c_ref',
        referenceFieldId: '',
      })
    ).toEqual({
      kind: 'image',
      inputColumnIds: ['c0'],
      template: '电影级画面 {{1}}',
      count: 2,
      shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
      referenceColumnId: 'c_ref',
    });
  });

  it('超过 500 行时准确标记 exceedsBatchLimit', () => {
    expect(
      estimateGenerationScopeRows({
        scopeKind: 'all',
        totalViewRows: GENERATION_SINGLE_BATCH_LIMIT,
        selectedRowCount: 0,
        staleCount: 0,
        estimatedEmptyCount: 500,
      })
    ).toEqual({ count: 500, exceedsBatchLimit: false });

    expect(
      estimateGenerationScopeRows({
        scopeKind: 'all',
        totalViewRows: 620,
        selectedRowCount: 0,
        staleCount: 0,
        estimatedEmptyCount: 620,
      })
    ).toEqual({ count: 620, exceedsBatchLimit: true });
  });

  it('汇总批次统计并识别缺图片模型失败原因', () => {
    const progress: BaseGenerationProgress = {
      state: 'finished',
      items: [
        { id: 'r0', state: 'completed' },
        { id: 'r1', state: 'failed', reason: 'image_generation.model_not_configured' },
        { id: 'r2', state: 'skipped', reason: 'manual_value' },
      ],
    };
    const stats = computeGenerationBatchStats(progress);
    expect(stats.completed).toBe(1);
    expect(stats.failedRowIds).toEqual(['r1']);
    expect(stats.failedModelMissingKind).toBe('image');
    expect(stats.skippedManualCount).toBe(1);
    expect(stats.isRunning).toBe(false);
  });

  it('按优先级解析单格四态：生成中、失败、人工改写过、已过期', () => {
    const baseRow: BaseWindowRow = {
      rowId: 'r0',
      version: 1,
      cells: { c_ai: '草稿' },
      sources: { c_ai: { kind: 'user' } },
    };

    expect(
      resolveGenerationCellState({
        column: AI_COL,
        row: baseRow,
        batchItem: { id: 'r0', state: 'running' },
        staleInfo: { inputsChanged: true, settingsChanged: false },
      })
    ).toEqual({ kind: 'running' });

    expect(
      resolveGenerationCellState({
        column: AI_COL,
        row: baseRow,
        batchItem: { id: 'r0', state: 'failed', reason: 'network' },
      })
    ).toEqual({ kind: 'failed', reason: 'network', modelMissingKind: null });

    expect(
      resolveGenerationCellState({
        column: AI_COL,
        row: baseRow,
        staleInfo: { inputsChanged: true, settingsChanged: false },
      })
    ).toEqual({ kind: 'manual_override' });

    const generatedRow: BaseWindowRow = {
      rowId: 'r1',
      version: 1,
      cells: { c_ai: '生成结果' },
      sources: {
        c_ai: {
          kind: 'generation',
          batchId: 'b1',
          settingsRevision: 1,
          inputRevision: 1,
          modelId: 'm1',
        },
      },
    };
    expect(
      resolveGenerationCellState({
        column: AI_COL,
        row: generatedRow,
        staleInfo: { inputsChanged: true, settingsChanged: false },
      })
    ).toEqual({ kind: 'stale', inputsChanged: true, settingsChanged: false });
  });
});
