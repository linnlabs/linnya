<!--
  侧边栏“自定义侧边栏…”弹出面板：宽 236px，锚定在侧栏右侧。
  内容复用 shared/visibility-order-panel；点面板外或外部右键关闭，按 Esc 关闭并把焦点还给打开它的那一行。
-->
<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="open"
      inset="list"
      class="sidebar-customize-panel"
      role="dialog"
      tabindex="-1"
      :aria-label="heading"
      :style="panelStyle"
      data-testid="sidebar-customize-panel"
      @contextmenu.prevent
      @keydown.esc.stop.prevent="close(true)"
    >
      <VisibilityOrderPanel
        :items="items"
        :heading="heading"
        :reset-label="resetLabel"
        :reset-disabled="resetDisabled"
        @toggle="id => emit('toggle', id)"
        @move="(id, targetId) => emit('move', id, targetId)"
        @reset="emit('reset')"
      />
    </DropdownPanel>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type CSSProperties } from 'vue';
import {
  DropdownPanel,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type AnchoredAnchor,
} from '@linnya/renderer-ui';
import { VisibilityOrderPanel, type VisibilityOrderPanelItem } from '@/shared/visibility-order-panel';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';
import type { SidebarNavEntryId } from '@/app/layout/definitions/sidebarNavLayout';

const props = defineProps<{
  readonly open: boolean;
  readonly anchor: AnchoredAnchor | null;
  readonly returnFocusEl: HTMLElement | null;
  readonly items: readonly VisibilityOrderPanelItem<SidebarNavEntryId>[];
  readonly resetDisabled: boolean;
}>();

const emit = defineEmits<{
  toggle: [id: SidebarNavEntryId];
  move: [id: SidebarNavEntryId, targetId: SidebarNavEntryId];
  reset: [];
  close: [];
}>();

const { layoutMessage } = useLayoutLocalization();

const heading = computed(() => layoutMessage('layout.sidebar.nav.showInSidebar'));
const resetLabel = computed(() => layoutMessage('layout.sidebar.nav.resetToDefault'));

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const panelEl = computed(() => panelRef.value?.element ?? null);

const { style: anchoredStyle } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: panelEl,
  open: () => props.open,
  placement: { side: 'right', align: 'start', gap: 8, viewportMargin: 8 },
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

function close(restoreFocus: boolean): void {
  const target = props.returnFocusEl;
  if (props.open) {
    emit('close');
  }
  if (restoreFocus && target?.isConnected) {
    void nextTick(() => target.focus({ preventScroll: true }));
  }
}

useEscapeLayer({
  active: () => props.open,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    close(true);
  },
});

function handleOutsideInteraction(event: Event): void {
  if (!(event.target instanceof Node)) return;
  if (panelEl.value?.contains(event.target)) return;
  close(false);
}

function setOutsideListeners(active: boolean): void {
  if (active) {
    document.addEventListener('pointerdown', handleOutsideInteraction, true);
    document.addEventListener('contextmenu', handleOutsideInteraction, true);
    return;
  }
  document.removeEventListener('pointerdown', handleOutsideInteraction, true);
  document.removeEventListener('contextmenu', handleOutsideInteraction, true);
}

watch(
  () => props.open,
  isOpen => {
    setOutsideListeners(isOpen);
    if (isOpen) {
      void nextTick(() => panelEl.value?.focus({ preventScroll: true }));
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => setOutsideListeners(false));
</script>
