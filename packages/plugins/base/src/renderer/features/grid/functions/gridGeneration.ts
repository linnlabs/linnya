import {
  BASE_DEFAULT_IMAGE_SHAPES,
  type BaseGenerationItem,
  type BaseGenerationProgress,
  type BaseGenerationSettings,
  type BaseWindowRow,
} from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  hasPerRowGenerationSource,
  isGenerationInputType,
} from '../../../../shared/features/generation/inputTypes';
import type { GenerationOutputType } from '../../../../shared/features/generation/outputTypes';
import { formatGenerationMessage, type GenerationMessageKey } from '../definitions/generationMessages';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';

export const GENERATION_DEFAULT_TEXT_SAMPLE = 5;
export const GENERATION_DEFAULT_IMAGE_SAMPLE = 3;
export const GENERATION_SINGLE_BATCH_LIMIT = 500;
export const GENERATION_IMAGE_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const;
export const GENERATION_IMAGE_ASPECT_RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9'] as const;
export const GENERATION_IMAGE_COUNTS = [1, 2, 3, 4] as const;

export type GenerationKind = 'text' | 'image';
export type GenerationRolloutScopeKind = 'empty' | 'selected' | 'all' | 'stale';
export type GenerationImageShape = Extract<BaseGenerationSettings, { kind: 'image' }>['shape'];
export type GenerationImageShapeKind = GenerationImageShape['kind'];

export function generationColumnNameCandidates(
  type: GenerationOutputType,
  column: string,
  translate: GridTranslateFn
): readonly string[] {
  if (type !== 'text' && type !== 'image') {
    const label = formatGridMessage(translate, `base.grid.columnType.${type}`);
    return [
      `${column} · ${label}`,
      label,
      ...Array.from({ length: 12 }, (_, index) => `${label} ${index + 1}`),
    ];
  }
  const image = type === 'image';
  const preferred = image ? 'base.grid.generation.defaultImageName' : 'base.grid.generation.defaultTextName';
  const generated = image ? 'base.grid.generation.generatedImageName' : 'base.grid.generation.generatedTextName';
  const numbered = image ? 'base.grid.generation.numberedImageName' : 'base.grid.generation.numberedTextName';
  return [
    formatGenerationMessage(translate, preferred, { column }),
    formatGenerationMessage(translate, generated),
    // 直接追加序号仍会包含原字段名，最后才使用较短的编号列名。
    ...Array.from({ length: 12 }, (_, index) => formatGenerationMessage(translate, numbered, { number: index + 1 })),
  ];
}

const POSITIVE_IMAGE_SIZE_RE = /^([1-9]\d*)x([1-9]\d*)$/u;

export function normalizeImageSizeInput(raw: string): string {
  return raw.trim().replace(/\s*[×xX]\s*/gu, 'x');
}

export function isValidPositiveImageSize(raw: string): boolean {
  const normalized = normalizeImageSizeInput(raw);
  const match = POSITIVE_IMAGE_SIZE_RE.exec(normalized);
  if (!match) return false;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0;
}

export function defaultImageShapeForKind(
  shapeKind: GenerationImageShapeKind
): GenerationImageShape {
  return shapeKind === 'size'
    ? { ...BASE_DEFAULT_IMAGE_SHAPES.size }
    : { ...BASE_DEFAULT_IMAGE_SHAPES.aspect_ratio };
}

export function isImageShapeMismatched(
  savedShape: GenerationImageShape | null,
  modelShapeKind: GenerationImageShapeKind | null
): boolean {
  return Boolean(savedShape && modelShapeKind && savedShape.kind !== modelShapeKind);
}

export function formatImageShapeValue(shape: GenerationImageShape): string {
  return shape.kind === 'size' ? shape.size : shape.aspectRatio;
}

export interface GenerationStaleInfo {
  readonly inputsChanged: boolean;
  readonly settingsChanged: boolean;
}

export type GenerationCellState =
  | { readonly kind: 'queued' }
  | { readonly kind: 'running' }
  | {
      readonly kind: 'failed';
      readonly reason: string;
      readonly message?: string;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly kind: 'stale';
      readonly inputsChanged: boolean;
      readonly settingsChanged: boolean;
    }
  | { readonly kind: 'manual_override' }
  | { readonly kind: 'idle' };

export interface GenerationBatchStats {
  readonly total: number;
  readonly completed: number;
  readonly running: number;
  readonly queued: number;
  readonly failedRowIds: readonly string[];
  readonly notStartedRowIds: readonly string[];
  readonly failedModelMissingKind: GenerationKind | null;
  readonly firstFailureReason: string | null;
  readonly firstFailureMessage: string | null;
  readonly skippedCount: number;
  readonly skippedManualCount: number;
  readonly inFlightCount: number;
  readonly isStopping: boolean;
  readonly isRunning: boolean;
}

export function defaultSampleLimitForKind(kind: GenerationKind): number {
  return kind === 'image' ? GENERATION_DEFAULT_IMAGE_SAMPLE : GENERATION_DEFAULT_TEXT_SAMPLE;
}

export function detectModelMissingKind(reason: string): GenerationKind | null {
  if (reason === 'image_generation.model_not_configured') return 'image';
  if (reason === 'text_generation.model_not_configured') return 'text';
  return null;
}

function extractFailedItemMessage(
  item: Extract<BaseGenerationItem, { state: 'failed' }>
): string | null {
  return item.message?.trim() || null;
}

export function computeGenerationBatchStats(
  progress: BaseGenerationProgress
): GenerationBatchStats {
  let completed = 0;
  let running = 0;
  let queued = 0;
  let skippedCount = 0;
  let skippedManualCount = 0;
  const failedRowIds: string[] = [];
  const notStartedRowIds: string[] = [];
  let failedModelMissingKind: GenerationKind | null = null;
  let firstFailureReason: string | null = null;
  let firstFailureMessage: string | null = null;

  for (const item of progress.items) {
    if (item.state === 'completed') {
      completed += 1;
    } else if (item.state === 'running') {
      running += 1;
    } else if (item.state === 'queued') {
      queued += 1;
    } else if (item.state === 'skipped') {
      skippedCount += 1;
      if (item.reason === 'manual_value') skippedManualCount += 1;
    } else if (item.state === 'not_started') {
      notStartedRowIds.push(item.id);
    } else if (item.state === 'failed') {
      failedRowIds.push(item.id);
      if (firstFailureReason === null) {
        firstFailureReason = item.reason;
        firstFailureMessage = extractFailedItemMessage(item);
      }
      const missing = detectModelMissingKind(item.reason);
      if (missing && !failedModelMissingKind) failedModelMissingKind = missing;
    }
  }

  return {
    total: progress.items.length,
    completed,
    running,
    queued,
    failedRowIds,
    notStartedRowIds,
    failedModelMissingKind,
    firstFailureReason,
    firstFailureMessage,
    skippedCount,
    skippedManualCount,
    inFlightCount: progress.inFlightCount,
    isStopping: progress.state === 'stopping',
    isRunning: progress.state === 'running' || progress.state === 'stopping',
  };
}

export interface GenerationBatchSummaryInput {
  readonly columnLabel: string;
  readonly notice: string | null;
  readonly progress: BaseGenerationProgress;
  readonly stats: GenerationBatchStats;
}

/** 横条主文案与完成通知共用这一处拼接，有跳过项时在完成文案后接统一分隔与计数。 */
export function formatGenerationBatchSummaryText(
  batch: GenerationBatchSummaryInput,
  translate: GridTranslateFn
): string {
  if (batch.notice) return batch.notice;
  if (batch.progress.state === 'stopping') {
    return formatGenerationMessage(translate, 'base.grid.generation.barStopping', {
      count: batch.progress.inFlightCount,
    });
  }
  const key: GenerationMessageKey =
    batch.progress.state === 'running'
      ? 'base.grid.generation.barRunning'
      : batch.progress.state === 'stopped'
        ? batch.stats.notStartedRowIds.length > 0
          ? 'base.grid.generation.barStoppedDone'
          : 'base.grid.generation.barStopped'
        : batch.progress.state === 'consecutive_failures'
          ? 'base.grid.generation.barConsecutiveFailures'
          : 'base.grid.generation.barFinished';
  const text = formatGenerationMessage(translate, key, {
    column: batch.columnLabel,
    done: batch.stats.completed,
    total: batch.stats.total,
  });
  if (batch.progress.state !== 'finished' || batch.stats.skippedCount === 0) return text;
  return `${text} · ${formatGenerationMessage(
    translate,
    'base.grid.generation.barSkippedCount',
    { count: batch.stats.skippedCount }
  )}`;
}

export interface GenerationCompletionNoticeInput extends GenerationBatchSummaryInput {
  readonly isSample: boolean;
  readonly errorReason: string | null;
}

/**
 * 本页发起或操作的批次结束时，只有完全无需用户处理才返回 info 通知文字。
 * 试跑要留“生成其余记录”，失败、未开始或其他结束状态都要留横条继续处理。
 */
export function resolveGenerationCompletionNotice(
  batch: GenerationCompletionNoticeInput,
  translate: GridTranslateFn
): string | null {
  if (batch.notice !== null) return formatGenerationBatchSummaryText(batch, translate);
  if (batch.isSample) return null;
  if (batch.progress.state !== 'finished') return null;
  if (batch.stats.failedRowIds.length > 0 || batch.stats.notStartedRowIds.length > 0) return null;
  if (batch.errorReason) return null;
  return formatGenerationBatchSummaryText(batch, translate);
}

/**
 * 汇总 AI 列单个单元格的四种状态（生成中、失败、已过期、人工改写过）及空态。
 * 优先级：运行中/排队 > 真实失败 > 人工改写（批量会跳过） > 已过期（依据/设置已变） > 正常态。
 * 停止前从未派发的项 不显示失败徽标，保持空格或原值。
 */
export function resolveGenerationCellState(params: {
  readonly column: BaseGridColumn;
  readonly row: BaseWindowRow | undefined;
  readonly batchItem?: BaseGenerationItem;
  readonly staleInfo?: GenerationStaleInfo;
}): GenerationCellState {
  if (!params.column.generation || !params.row) return { kind: 'idle' };

  const item = params.batchItem;
  if (item?.state === 'running') return { kind: 'running' };
  if (item?.state === 'queued') return { kind: 'queued' };
  if (item?.state === 'failed') {
    const message = extractFailedItemMessage(item);
    return {
      kind: 'failed',
      reason: item.reason,
      ...(message ? { message } : {}),
      modelMissingKind: detectModelMissingKind(item.reason),
    };
  }
  if (item?.state === 'skipped' && item.reason === 'manual_value') {
    return { kind: 'manual_override' };
  }
  // not_started 与 completed 均不标失败或运行中，继续按人工改写/过期/正常态回落。

  const source = params.row.sources?.[params.column.id];
  if (source?.kind === 'user') {
    return { kind: 'manual_override' };
  }

  if (params.staleInfo && (params.staleInfo.inputsChanged || params.staleInfo.settingsChanged)) {
    return {
      kind: 'stale',
      inputsChanged: params.staleInfo.inputsChanged,
      settingsChanged: params.staleInfo.settingsChanged,
    };
  }

  return { kind: 'idle' };
}

export interface GenerationScopeEstimate {
  readonly count: number;
  readonly exceedsBatchLimit: boolean;
}

export function estimateGenerationScopeRows(params: {
  readonly scopeKind: GenerationRolloutScopeKind;
  readonly totalViewRows: number;
  readonly selectedRowCount: number;
  readonly staleCount: number;
  readonly estimatedEmptyCount: number;
}): GenerationScopeEstimate {
  let count = 0;
  if (params.scopeKind === 'selected') {
    count = Math.max(0, params.selectedRowCount);
  } else if (params.scopeKind === 'stale') {
    count = Math.max(0, params.staleCount);
  } else if (params.scopeKind === 'empty') {
    count = Math.max(0, params.estimatedEmptyCount);
  } else {
    count = Math.max(0, params.totalViewRows);
  }
  return {
    count,
    exceedsBatchLimit: count > GENERATION_SINGLE_BATCH_LIMIT,
  };
}

export interface GenerationDraftInput {
  readonly kind: GenerationKind;
  readonly inputColumnIds: readonly string[];
  readonly template: string;
  readonly imageShape?: GenerationImageShape | null;
  readonly imageCount: number;
  readonly referenceColumnId: string;
  readonly referenceFieldId: string;
}

export function buildGenerationSettingsFromDraft(
  draft: GenerationDraftInput
): BaseGenerationSettings | null {
  const template = draft.template.trim();
  const inputColumnIds = [...new Set(draft.inputColumnIds.filter(Boolean))];
  const refCol = draft.kind === 'image' ? draft.referenceColumnId.trim() : '';
  if (!template || !hasPerRowGenerationSource({ inputColumnIds, referenceColumnId: refCol }))
    return null;

  if (draft.kind === 'text') {
    return { kind: 'text', template, inputColumnIds };
  }

  const rawShape = draft.imageShape;
  if (!rawShape) return null;

  let shape: GenerationImageShape;
  if (rawShape.kind === 'size') {
    const normalized = normalizeImageSizeInput(rawShape.size);
    if (!isValidPositiveImageSize(normalized)) return null;
    shape = { kind: 'size', size: normalized };
  } else {
    const aspectRatio = rawShape.aspectRatio.trim();
    if (!aspectRatio) return null;
    shape = { kind: 'aspect_ratio', aspectRatio };
  }

  const clampedCount = Math.max(1, Math.min(4, Math.floor(draft.imageCount || 1)));
  const refField = draft.referenceFieldId.trim();
  return {
    kind: 'image',
    template,
    inputColumnIds,
    count: clampedCount,
    shape,
    ...(refCol ? { referenceColumnId: refCol } : {}),
    ...(refCol && refField ? { referenceFieldId: refField } : {}),
  };
}

/** 依据列候选只列内容是文字的列；哪些类型算文字见共用的生成来源规则。 */
export function listInputEligibleColumns(
  columns: readonly BaseGridColumn[],
  excludeColumnId?: string
): readonly BaseGridColumn[] {
  return columns.filter(col => col.id !== excludeColumnId && isGenerationInputType(col.type));
}

export function listReferenceEligibleColumns(
  columns: readonly BaseGridColumn[],
  excludeColumnId?: string
): readonly BaseGridColumn[] {
  return columns.filter(
    col => col.id !== excludeColumnId && (col.type === 'image' || col.type === 'relation')
  );
}
