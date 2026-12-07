import { computed, ref, watch } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { BaseGridTableSource } from '../grid';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import { readRelationTables } from '../rowWindowTransport';

export function useTableStructure(current: () => BaseGridTableSource) {
  const open = ref(false),
    busy = ref(false),
    error = ref('');
  const name = ref(''),
    type = ref<BaseColumnTypeId>('text'),
    options = ref(''),
    target = ref('');
  const tables = ref<readonly { id: string; name: string }[]>([]);
  const choice = computed(() => ['status', 'select', 'multi_select'].includes(type.value));
  function start() {
    name.value = '';
    type.value = 'text';
    options.value = '';
    target.value = current().containerId;
    error.value = '';
    similarName.value = undefined;
    open.value = true;
  }
  watch(type, async (kind, _, onCleanup) => {
    if (kind !== 'relation') return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      const list = await readRelationTables(current().containerId);
      if (active) tables.value = list;
    } catch (e) {
      if (active) error.value = errorToString(e);
    }
  });
  const similarName = ref<string>();
  async function submit(operation: () => Promise<BaseCommandReceipt<unknown> | undefined>) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      const result = await operation();
      if (!result?.ok) {
        similarName.value = result?.code === 'similar_name' ? name.value : undefined;
        throw new Error(result?.message ?? '当前表无法写入。');
      }
      open.value = false;
    } catch (e) {
      error.value = errorToString(e);
    } finally {
      busy.value = false;
    }
  }
  function addRow() {
    const { source, containerId } = current();
    return submit(async () => source.operations?.addRow({ containerId, afterRowId: null }));
  }
  function addColumn(allowSimilar = false) {
    const { source, containerId } = current();
    const layout = source.layoutTarget;
    const choices = choice.value
      ? options.value
          .split('\n')
          .map(s => s.trim())
          .filter(Boolean)
          .map(name => ({ name }))
      : undefined;
    return submit(
      async () =>
        layout &&
        source.columnOperations?.apply({
          containerId,
          ...layout,
          kind: 'create',
          type: type.value,
          name: name.value.trim(),
          options: choices,
          targetTableId: type.value === 'relation' ? target.value : undefined,
          allowSimilar,
        })
    );
  }
  return {
    open,
    busy,
    error,
    name,
    type,
    options,
    target,
    tables,
    choice,
    start,
    addColumn,
    addRow,
    similarName,
  };
}
