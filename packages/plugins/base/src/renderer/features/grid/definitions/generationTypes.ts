import type {
  BaseGenerationItem,
  BaseGenerationProgress,
  BaseGenerationSettings,
  BaseRecoverableGenerationBatch,
} from '@plugin/base/shared';
import type { ComputedRef } from 'vue';
import type { ReferenceImageField } from '../../../../shared/features/generation/messages';
import type { GenerationOutputType } from '../../../../shared/features/generation/outputTypes';
import type { GridTranslateFn } from './gridMessages';
import type { BaseGridColumn, BaseGridTableSource } from './gridTypes';
import type { GenerationBatchStats, GenerationKind } from '../functions/gridGeneration';

export interface GenerationColumnDraft {
  readonly name: string;
  readonly type: GenerationOutputType;
  readonly settings: BaseGenerationSettings;
  readonly sampleLimit: number;
}

export type GenerationReferenceFields =
  | { readonly status: 'loading' | 'error' }
  | { readonly status: 'ready'; readonly fields: readonly ReferenceImageField[] };

export interface ActiveGenerationBatch {
  readonly batchId: string | null;
  readonly columnId: string;
  readonly columnLabel: string;
  readonly kind: GenerationKind;
  readonly isSample: boolean;
  readonly progress: BaseGenerationProgress;
  readonly stats: GenerationBatchStats;
  readonly itemsByRowId: ReadonlyMap<string, BaseGenerationItem>;
  readonly notice: string | null;
  readonly errorReason: string | null;
  readonly errorMessage: string | null;
  readonly modelMissingKind: GenerationKind | null;
}

export interface GenerationHeaderState {
  readonly isAiColumn: boolean;
  readonly isRunning: boolean;
  readonly isStopping: boolean;
  readonly inFlightCount: number;
  readonly completed: number;
  readonly total: number;
  readonly failedCount: number;
  readonly staleCount: number;
}

export type ActiveGenerationDialog =
  | {
      readonly mode: 'create';
      readonly sourceColumn: BaseGridColumn;
      readonly initialKind: GenerationKind;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly mode: 'createdSample';
      readonly column: BaseGridColumn;
      readonly initialSampleLimit: number;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly mode: 'run';
      readonly column: BaseGridColumn;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    }
  | {
      readonly mode: 'configure';
      readonly column: BaseGridColumn;
      readonly busy: boolean;
      readonly errorReason: string | null;
      readonly modelMissingKind: GenerationKind | null;
    };

export interface UseGridGenerationOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly allColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly totalRowCount: ComputedRef<number>;
  readonly selectedRowIds: ComputedRef<readonly string[]>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly recoverableBatches?: ComputedRef<readonly BaseRecoverableGenerationBatch[]>;
  readonly onColumnCreated?: (column: BaseGridColumn) => void;
}
