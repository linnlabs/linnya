import { ref, watch } from 'vue';
import { errorToString } from '@linnya/foundation';
import {
  recordTableUndoStep,
  type BaseGridCreateColumnSubmitPayload,
  type BaseGridTableSource,
} from '../grid';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import { appendTableRow, readRelationTables } from '../rowWindowTransport';

export function useTableStructure(
  current: () => BaseGridTableSource,
  translate: (key: string) => string
) {
  const open = ref(false),
    busy = ref(false),
    error = ref('');
  const type = ref<BaseColumnTypeId>('text');
  const tables = ref<readonly { id: string; name: string }[]>([]);
  function start() {
    type.value = 'text';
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
      if (active)
        tables.value = [
          ...list,
          { id: 'project:documents', name: translate('base.document.projectDocuments') },
        ];
    } catch (e) {
      if (active) error.value = errorToString(e);
    }
  });
  const similarName = ref<string>();
  async function submit(
    operation: () => Promise<BaseCommandReceipt<unknown> | undefined>,
    name?: string
  ) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      const result = await operation();
      if (!result?.ok) {
        similarName.value = result?.code === 'similar_name' ? name : undefined;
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
    const { containerId } = current();
    return submit(async () => {
      const receipt = await appendTableRow(containerId);
      if (receipt.ok)
        recordTableUndoStep(containerId, {
          kind: 'addRows',
          rows: [{ ...receipt.result, baseVersion: 0 }],
        });
      return receipt;
    });
  }
  function addColumn(spec: BaseGridCreateColumnSubmitPayload) {
    const { source, containerId } = current();
    const layout = source.layoutTarget;
    return submit(
      async () =>
        layout &&
        source.columnOperations?.apply({
          ...spec,
          ...(spec.targetTableId === 'project:documents'
            ? { targetTableId: undefined, targetDocuments: true }
            : {}),
          containerId,
          ...layout,
          kind: 'create',
        }),
      spec.name
    );
  }
  return {
    open,
    busy,
    error,
    type,
    tables,
    start,
    addColumn,
    addRow,
    similarName,
  };
}
