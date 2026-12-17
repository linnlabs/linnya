import { computed, ref } from 'vue';
import { useEscapeLayer } from '@linnya/renderer-ui';
import type { BaseGridColumn } from '../../features/grid';
import { configurableCardFields } from '../functions/cardFields';
import { useBasePopoverPress } from './useBasePopoverPress';

export function useCardFieldPicker(
  all: () => readonly BaseGridColumn[],
  excluded: () => string | undefined,
  selected: () => readonly BaseGridColumn[],
  update: (ids: string[]) => void,
  titleColumnId?: () => string | null | undefined
) {
  const configurableColumns = computed(() =>
    configurableCardFields(all(), excluded(), titleColumnId?.())
  );
  const selectedCardIds = computed(() => new Set(selected().map(col => col.id)));

  const fieldsOpen = ref(false);
  const fieldsTriggerEl = ref<HTMLElement | null>(null);
  const fieldsPanelRef = ref<{ element: HTMLDivElement | null } | null>(null);
  const fieldsFloatingEl = computed(() => fieldsPanelRef.value?.element ?? null);

  function toggleFieldsPopover(event: MouseEvent): void {
    if (fieldsOpen.value) {
      fieldsOpen.value = false;
      return;
    }
    const el = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    if (!el) return;
    fieldsTriggerEl.value = el;
    fieldsOpen.value = true;
  }

  function toggleCardColumn(columnId: string): void {
    const nextIds = configurableColumns.value
      .filter(col =>
        col.id === columnId ? !selectedCardIds.value.has(col.id) : selectedCardIds.value.has(col.id)
      )
      .map(col => col.id);
    update(nextIds);
  }

  useBasePopoverPress({
    active: () => fieldsOpen.value,
    boundaries: () => [fieldsTriggerEl.value, fieldsFloatingEl.value],
    onOutside: () => {
      fieldsOpen.value = false;
    },
  });

  useEscapeLayer({
    active: fieldsOpen,
    onEscape: () => {
      fieldsOpen.value = false;
    },
  });
  return {
    configurableColumns,
    selectedCardIds,
    fieldsOpen,
    // 面板由 BaseToolbarPanel 贴着它定位。
    fieldsTriggerEl,
    fieldsPanelRef,
    toggleFieldsPopover,
    toggleCardColumn,
  };
}
