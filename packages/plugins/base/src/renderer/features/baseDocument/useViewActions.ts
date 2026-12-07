import type { BaseGridColumn } from '../grid';
import { initialCardFields } from './cardFieldLayout';
import { ref, shallowRef } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { BaseView } from '../../../shared/definitions/view';
import { editTableView } from '../rowWindowTransport';

export interface ViewActionTarget {
  containerId: string;
  revision: number;
  view?: BaseView;
  columns: readonly BaseGridColumn[];
}
export function useViewActions(current: () => ViewActionTarget, select: (id?: string) => void) {
  const form = shallowRef<{
    action: 'addView' | 'renameView' | 'removeView';
    target: ViewActionTarget;
  }>();
  const name = ref(''),
    type = ref<BaseView['type']>('grid'),
    busy = ref(false),
    error = ref('');
  function open(action: NonNullable<typeof form.value>['action']) {
    const target = current();
    form.value = { action, target };
    name.value = action === 'addView' ? '' : (target.view?.name ?? '');
    type.value = 'grid';
    error.value = '';
  }
  async function confirm() {
    if (!form.value || busy.value) return;
    const { target, action } = form.value;
    const id = action === 'addView' ? crypto.randomUUID() : target.view?.id;
    if (!id) return;
    busy.value = true;
    try {
      await editTableView(
        target.containerId,
        target.revision,
        action === 'addView'
          ? {
              kind: 'add',
              view: {
                id,
                name: name.value,
                type: type.value,
                visibleColumns: initialCardFields(target.columns, type.value),
                rowHeight: 36,
                group: null,
                filter: { kind: 'all', terms: [] },
                order: { hasSort: false, sorts: [] },
              },
            }
          : action === 'renameView'
            ? { kind: 'update', id, patch: { name: name.value } }
            : { kind: 'remove', id }
      );
      if (target.containerId === current().containerId)
        select(action === 'removeView' ? undefined : id);
      form.value = undefined;
    } catch (cause) {
      error.value = errorToString(cause);
    } finally {
      busy.value = false;
    }
  }
  return { form, name, type, busy, error, open, confirm };
}
