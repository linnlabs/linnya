import { errorToString } from '@linnya/foundation';
import type { BaseRowHistory } from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource, GridTranslateFn } from '../../grid';
import { formatRecordDetailMessage } from '../definitions/recordDetailMessages';
import { buildRecordHistoryView } from '../functions/recordHistoryView';

export interface UseRecordHistoryOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly rowId: ComputedRef<string | null>;
  /** 当前记录版本：这一行每次写入（包括从改动记录恢复）后版本变化，记录随之重读。 */
  readonly version: ComputedRef<number | null>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly canEdit: (column: BaseGridColumn) => boolean;
  readonly translate: ComputedRef<GridTranslateFn>;
}

/** 读取并换算一行的改动记录；切行或行版本变化时重读，过期的回包丢弃。 */
export function useRecordHistory(options: UseRecordHistoryOptions) {
  const history = shallowRef<BaseRowHistory | null>(null);
  const error = shallowRef<string | null>(null);
  const available = computed(() => Boolean(options.table.value.source.readHistory));
  let generation = 0;

  async function load(rowId: string) {
    const read = options.table.value.source.readHistory;
    const mine = ++generation;
    if (!read) return;
    try {
      const next = await read(options.table.value.containerId, rowId);
      if (mine !== generation) return;
      history.value = next;
      error.value = null;
    } catch (cause) {
      if (mine !== generation) return;
      history.value = null;
      error.value = formatRecordDetailMessage(options.translate.value, 'base.detail.historyLoadFailed', {
        reason: errorToString(cause),
      });
    }
  }

  watch(
    [options.rowId, options.version, () => options.table.value.containerId],
    ([rowId], [previousRowId]) => {
      if (rowId !== previousRowId) {
        history.value = null;
        error.value = null;
      }
      if (rowId) void load(rowId);
      else generation += 1;
    },
    { immediate: true }
  );
  onScopeDispose(() => {
    generation += 1;
  });

  const entries = computed(() =>
    history.value
      ? buildRecordHistoryView(history.value, options.columns.value, options.canEdit, options.translate.value)
      : []
  );
  return {
    available,
    entries,
    truncated: computed(() => history.value?.truncated ?? false),
    projectId: computed(() => history.value?.projectId ?? null),
    error,
  };
}
