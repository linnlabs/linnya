import { ref } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { BaseView } from '../../../shared/definitions/view';
import type { ViewChange } from '../../../shared/features/baseDocument/layout';
import type { BaseGridColumn } from '../grid';
import { editTableView } from '../rowWindowTransport';
import { initialCardFields } from './cardFieldLayout';

export interface ViewActionTarget {
  containerId: string;
  revision: number;
  columns: readonly BaseGridColumn[];
}
export function useViewActions(current: () => ViewActionTarget, select: (id?: string) => void) {
  const busy = ref(false),
    error = ref('');
  async function save(change: ViewChange, selected?: string) {
    if (busy.value) return;
    const target = current();
    busy.value = true;
    error.value = '';
    try {
      await editTableView(target.containerId, target.revision, change);
      if (target.containerId === current().containerId) select(selected);
    } catch (cause) {
      error.value = errorToString(cause);
    } finally {
      busy.value = false;
    }
  }
  function create(type: BaseView['type'], base: string, views: readonly Pick<BaseView, 'name'>[]) {
    const names = new Set(views.map(view => view.name));
    let name = base;
    for (let i = 2; names.has(name); i++) name = `${base} ${i}`;
    const id = crypto.randomUUID();
    return save(
      {
        kind: 'add',
        view: {
          id,
          name,
          type,
          visibleColumns: initialCardFields(current().columns, type),
          rowHeight: 36,
          group: null,
          filter: { kind: 'all', terms: [] },
          order: { hasSort: false, sorts: [] },
        },
      },
      id
    );
  }
  function duplicate(id: string, name: string) {
    const newId = crypto.randomUUID();
    return save({ kind: 'duplicate', id, newId, name }, newId);
  }
  function clearError() {
    error.value = '';
  }
  return {
    busy,
    error,
    clearError,
    create,
    duplicate,
    reorder: (ids: readonly string[], active?: string) =>
      save({ kind: 'reorder', ids: [...ids] }, active),
    rename: (id: string, name: string) => save({ kind: 'update', id, patch: { name } }, id),
    remove: (id: string) => save({ kind: 'remove', id }),
  };
}
