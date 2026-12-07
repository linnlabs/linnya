<script setup lang="ts">
import {
  DropdownPanel,
  NavList,
  NavListItem,
  createPointAnchor,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { AddIcon, CopyIcon, DeleteIcon, FullscreenIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';

export type GridRowMenuActionId = 'openDetail' | 'duplicate' | 'insertBelow' | 'delete';

export interface GridOpenRowMenu {
  readonly rowIndex: number;
  readonly rowId: string;
  readonly anchorEl: HTMLElement | null;
  readonly point: { readonly x: number; readonly y: number } | null;
  readonly deleteRowCount: number;
}

const props = withDefaults(
  defineProps<{
    openMenu: GridOpenRowMenu | null;
    canDuplicate: boolean;
    canInsertRows: boolean;
    canDeleteRows: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  selectAction: [action: GridRowMenuActionId];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const isOpen = computed(() => props.openMenu !== null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorTarget = computed(() => {
  const menu = props.openMenu;
  if (!menu) return null;
  if (menu.anchorEl) return menu.anchorEl;
  if (menu.point) return createPointAnchor(menu.point.x, menu.point.y);
  return null;
});

const { style: anchoredStyle } = useAnchoredPosition({
  anchor: anchorTarget,
  floating: floatingEl,
  open: isOpen,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: props.openMenu?.anchorEl ? ('end' as const) : ('start' as const),
    gap: 4,
    padding: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const deleteMenuLabel = computed(() => {
  const count = props.openMenu?.deleteRowCount ?? 1;
  return count > 1
    ? tGrid('base.grid.row.menuMoveSelectedToTrash', { count })
    : tGrid('base.grid.row.menuMoveToTrash');
});

function closeAndRestoreFocus(): void {
  const trigger = props.openMenu?.anchorEl;
  emit('close');
  if (trigger?.isConnected) {
    void nextTick(() => trigger.focus({ preventScroll: true }));
  }
}

useEscapeLayer({
  active: isOpen,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    closeAndRestoreFocus();
  },
});

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (panelRef.value?.element?.contains(target)) return;
  if (props.openMenu?.anchorEl?.contains(target)) return;
  emit('close');
}

watch(
  isOpen,
  (open, _prev, onCleanup) => {
    if (!open || typeof document === 'undefined') return;
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    });
  },
  { immediate: true }
);
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="isOpen"
      class="base-grid__row-menu"
      :style="panelStyle"
      data-row-menu-panel="true"
      :data-row-menu-id="openMenu?.rowId"
    >
      <NavList role="menu" :aria-label="tGrid('base.grid.row.menuAria')">
        <NavListItem
          role="menuitem"
          data-row-menu-action="open-detail"
          @click="emit('selectAction', 'openDetail')"
        >
          <template #icon><FullscreenIcon /></template>
          {{ tGrid('base.grid.row.menuOpenDetail') }}
        </NavListItem>
        <NavListItem
          v-if="canDuplicate"
          role="menuitem"
          data-row-menu-action="duplicate"
          @click="emit('selectAction', 'duplicate')"
        >
          <template #icon><CopyIcon /></template>
          {{ tGrid('base.grid.row.menuDuplicate') }}
        </NavListItem>
        <NavListItem
          v-if="canInsertRows"
          role="menuitem"
          data-row-menu-action="insert-below"
          @click="emit('selectAction', 'insertBelow')"
        >
          <template #icon><AddIcon /></template>
          {{ tGrid('base.grid.row.menuInsertBelow') }}
        </NavListItem>
        <template v-if="canDeleteRows">
          <div class="base-grid__column-menu-divider" role="separator" />
          <NavListItem
            role="menuitem"
            class="base-grid__menu-item--danger"
            data-row-menu-action="delete"
            @click="emit('selectAction', 'delete')"
          >
            <template #icon><DeleteIcon /></template>
            {{ deleteMenuLabel }}
          </NavListItem>
        </template>
      </NavList>
    </DropdownPanel>
  </Teleport>
</template>
