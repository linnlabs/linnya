import { errorToString } from '@linnya/foundation';
import { computed, type ComputedRef, type ShallowRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource, GridTranslateFn } from '../../grid';
import { formatRecordDetailMessage } from '../definitions/recordDetailMessages';
import type { BaseRecordDetailSnapshot } from '../definitions/recordDetailTypes';
import { buildRecordHistoryView } from '../functions/recordHistoryView';
import { useRecordCompanion } from './useRecordCompanion';

export interface UseRecordHistoryOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly snapshot: Readonly<ShallowRef<BaseRecordDetailSnapshot | null>>;
  /** 当前记录版本：这一行每次写入（包括从改动记录恢复）后版本变化，记录随之重读。 */
  readonly version: ComputedRef<number | null>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly canEdit: (column: BaseGridColumn) => boolean;
  readonly translate: ComputedRef<GridTranslateFn>;
}

/** 把一行的改动记录换算成详情栏条目；随记录一起换，行版本变化时重读。 */
export function useRecordHistory(options: UseRecordHistoryOptions) {
  const { outcome } = useRecordCompanion({
    snapshot: options.snapshot,
    version: options.version,
    fromSnapshot: snapshot => snapshot.companions.history,
    reader: () => options.table.value.source.readHistory,
  });
  const history = computed(() => (outcome.value?.ok ? outcome.value.value : null));

  return {
    entries: computed(() =>
      history.value
        ? buildRecordHistoryView(
            history.value,
            options.columns.value,
            options.canEdit,
            options.translate.value
          )
        : []
    ),
    truncated: computed(() => history.value?.truncated ?? false),
    projectId: computed(() => history.value?.projectId ?? null),
    error: computed(() =>
      outcome.value && !outcome.value.ok
        ? formatRecordDetailMessage(options.translate.value, 'base.detail.historyLoadFailed', {
            reason: errorToString(outcome.value.error),
          })
        : null
    ),
  };
}
