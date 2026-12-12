import type { BaseGenerationProgress, BaseWindowRow } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  GENERATION_IMAGE_ASPECT_RATIOS,
  GENERATION_IMAGE_SIZES,
  GENERATION_SINGLE_BATCH_LIMIT,
  buildGenerationSettingsFromDraft,
  computeGenerationBatchStats,
  defaultImageShapeForKind,
  defaultSampleLimitForKind,
  estimateGenerationScopeRows,
  isImageShapeMismatched,
  isValidPositiveImageSize,
  resolveGenerationCellState,
} from './gridGeneration';
import { defaultGenerationTranslate } from '../definitions/generationMessages';
import {
  appendColumnSegment,
  formatGenerationFailureReason,
  parseGenerationTemplateToSegments,
  removeColumnSegments,
  serializePromptSegmentsToSettings,
} from './gridGenerationPrompt';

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
  it('默认试跑行数为文字 5 行、图片 3 行，并按尺寸/比例两种形状正确构建与校验图片配置', () => {
    expect(defaultSampleLimitForKind('text')).toBe(5);
    expect(defaultSampleLimitForKind('image')).toBe(3);
    expect(GENERATION_IMAGE_SIZES).toEqual(['1024x1024', '1024x1536', '1536x1024']);
    expect(GENERATION_IMAGE_ASPECT_RATIOS).toEqual(['1:1', '3:4', '4:3', '9:16', '16:9']);
    expect(defaultImageShapeForKind('size')).toEqual({ kind: 'size', size: '1024x1024' });
    expect(defaultImageShapeForKind('aspect_ratio')).toEqual({
      kind: 'aspect_ratio',
      aspectRatio: '1:1',
    });

    expect(
      buildGenerationSettingsFromDraft({
        kind: 'image',
        inputColumnIds: ['c0', 'c0'],
        template: '  电影级画面 {{1}}  ',
        imageShape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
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

    expect(
      buildGenerationSettingsFromDraft({
        kind: 'image',
        inputColumnIds: ['c0'],
        template: '生成封面 {{1}}',
        imageShape: { kind: 'size', size: ' 1024X1536 ' },
        imageCount: 1,
        referenceColumnId: '',
        referenceFieldId: '',
      })
    ).toEqual({
      kind: 'image',
      inputColumnIds: ['c0'],
      template: '生成封面 {{1}}',
      count: 1,
      shape: { kind: 'size', size: '1024x1536' },
    });

    // 非法像素尺寸或缺少形状信息均拒绝构造，绝不静默退回 1:1。
    expect(isValidPositiveImageSize('1024x1024')).toBe(true);
    expect(isValidPositiveImageSize('0x1024')).toBe(false);
    expect(isValidPositiveImageSize('-512x512')).toBe(false);
    expect(isValidPositiveImageSize('1024.5x1024')).toBe(false);
    expect(isValidPositiveImageSize('16:9')).toBe(false);
    expect(
      buildGenerationSettingsFromDraft({
        kind: 'image',
        inputColumnIds: ['c0'],
        template: '生成封面 {{1}}',
        imageShape: { kind: 'size', size: '0x1024' },
        imageCount: 1,
        referenceColumnId: '',
        referenceFieldId: '',
      })
    ).toBeNull();
    expect(
      buildGenerationSettingsFromDraft({
        kind: 'image',
        inputColumnIds: ['c0'],
        template: '生成封面 {{1}}',
        imageShape: null,
        imageCount: 1,
        referenceColumnId: '',
        referenceFieldId: '',
      })
    ).toBeNull();
    expect(isImageShapeMismatched({ kind: 'aspect_ratio', aspectRatio: '16:9' }, 'size')).toBe(
      true
    );
    expect(isImageShapeMismatched({ kind: 'size', size: '1024x1024' }, 'size')).toBe(false);
    expect(isImageShapeMismatched({ kind: 'size', size: '1024x1024' }, null)).toBe(false);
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
      inFlightCount: 0,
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

  it('将已知/未知失败代码和后端 message 转换为人类可读文案与悬停错误码', () => {
    expect(formatGenerationFailureReason('provider_rejected', defaultGenerationTranslate)).toEqual({
      text: '模型服务拒绝了本次请求',
      tooltip: '模型服务拒绝了本次请求 · 错误代码：provider_rejected · 原因见诊断日志',
      rawCode: 'provider_rejected',
    });

    expect(
      formatGenerationFailureReason(
        { code: 'provider_rejected', message: '账户额度不足，请检查余额' },
        defaultGenerationTranslate
      )
    ).toEqual({
      text: '账户额度不足，请检查余额',
      tooltip: '账户额度不足，请检查余额 · 错误代码：provider_rejected',
      rawCode: 'provider_rejected',
    });

    expect(
      formatGenerationFailureReason('image_shape_mismatch', defaultGenerationTranslate)
    ).toEqual({
      text: '图片尺寸形式与当前模型不匹配。请更换尺寸形式或图片模型后重试。',
      tooltip:
        '图片尺寸形式与当前模型不匹配。请更换尺寸形式或图片模型后重试。 · 错误代码：image_shape_mismatch',
      rawCode: 'image_shape_mismatch',
    });

    expect(
      formatGenerationFailureReason('upstream_rate_cap_99', defaultGenerationTranslate)
    ).toEqual({
      text: '生成失败',
      tooltip: '错误代码：upstream_rate_cap_99',
      rawCode: 'upstream_rate_cap_99',
    });
  });

  it('将带列名的提示词引用块与底层 {{1}} 稳定模板双向无损互转，并支持同步移除', () => {
    const parsed = parseGenerationTemplateToSegments('请结合 {{1}} 和 {{2}} 写摘要', ['c0', 'c2']);
    expect(parsed).toEqual([
      { kind: 'text', text: '请结合 ' },
      { kind: 'column', columnId: 'c0' },
      { kind: 'text', text: ' 和 ' },
      { kind: 'column', columnId: 'c2' },
      { kind: 'text', text: ' 写摘要' },
    ]);

    const added = appendColumnSegment(parsed, 'c3');
    expect(serializePromptSegmentsToSettings(added, ['c0', 'c2', 'c3'])).toEqual({
      inputColumnIds: ['c0', 'c2', 'c3'],
      template: '请结合 {{1}} 和 {{2}} 写摘要 {{3}}',
    });

    // 取消勾选 c2 后，c2 的引用块被移除，剩余列稳定重排为 {{1}} 与 {{2}}。
    const removed = removeColumnSegments(added, 'c2');
    expect(serializePromptSegmentsToSettings(removed, ['c0', 'c3'])).toEqual({
      inputColumnIds: ['c0', 'c3'],
      template: '请结合 {{1}} 和  写摘要 {{2}}',
    });
  });

  it('停止产生的 not_started 项单独计入 notStartedRowIds，不计为失败且格子不显示失败标记', () => {
    const progress: BaseGenerationProgress = {
      state: 'stopped',
      inFlightCount: 0,
      items: [
        { id: 'r0', state: 'completed' },
        { id: 'r1', state: 'not_started' },
        { id: 'r2', state: 'not_started' },
        { id: 'r3', state: 'failed', reason: 'provider_rejected' },
      ],
    };
    const stats = computeGenerationBatchStats(progress);
    expect(stats.completed).toBe(1);
    expect(stats.failedRowIds).toEqual(['r3']);
    expect(stats.notStartedRowIds).toEqual(['r1', 'r2']);
    expect(stats.firstFailureReason).toBe('provider_rejected');

    // 只有未派发项且无真实失败时，firstFailureReason 必须为空。
    const stoppedOnly = computeGenerationBatchStats({
      state: 'stopped',
      inFlightCount: 0,
      items: [
        { id: 'r0', state: 'completed' },
        { id: 'r1', state: 'not_started' },
      ],
    });
    expect(stoppedOnly.failedRowIds).toEqual([]);
    expect(stoppedOnly.notStartedRowIds).toEqual(['r1']);
    expect(stoppedOnly.firstFailureReason).toBeNull();

    // 格子里未派发项不返回 failed 状态（保持空格或原值）。
    const cancelledRow: BaseWindowRow = {
      rowId: 'r1',
      version: 1,
      cells: { c_ai: null },
      sources: { c_ai: null },
    };
    expect(
      resolveGenerationCellState({
        column: AI_COL,
        row: cancelledRow,
        batchItem: { id: 'r1', state: 'not_started' },
      })
    ).toEqual({ kind: 'idle' });
  });
});
