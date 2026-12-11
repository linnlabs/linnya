import { computed, ref, type CSSProperties } from 'vue';
import { rendererUiOverlayLayer, useAnchoredPosition, useEscapeLayer } from '@linnya/renderer-ui';
import type { BaseGridColumn } from '../../features/grid';
import { configurableCardFields } from '../functions/cardFields';
import { useBasePopoverPress } from './useBasePopoverPress';

export function useCardFieldPicker(
  all: () => readonly BaseGridColumn[],
  excluded: () => string | undefined,
  selected: () => readonly BaseGridColumn[],
  update: (ids: string[]) => void
) {
  const configurableColumns = computed(() => configurableCardFields(all(), excluded()));
  const selectedCardIds = computed(() => new Set(selected().map(col => col.id)));

  const fieldsOpen = ref(false);
  const fieldsTriggerEl = ref<HTMLElement | null>(null);
  const fieldsPanelRef = ref<{ element: HTMLDivElement | null } | null>(null);
  const fieldsFloatingEl = computed(() => fieldsPanelRef.value?.element ?? null);

  const { style: anchoredStyle } = useAnchoredPosition({
    open: fieldsOpen,
    anchor: fieldsTriggerEl,
    floating: fieldsFloatingEl,
    placement: computed(() => ({
      side: 'bottom' as const,
      align: 'start' as const,
      gap: 8,
      viewportMargin: 8,
    })),
  });

  const fieldsPanelStyle = computed<CSSProperties>(() => ({
    ...anchoredStyle.value,
    zIndex: rendererUiOverlayLayer('popover'),
  }));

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
    fieldsTriggerEl,
    fieldsPanelRef,
    fieldsPanelStyle,
    toggleFieldsPopover,
    toggleCardColumn,
  };
}
