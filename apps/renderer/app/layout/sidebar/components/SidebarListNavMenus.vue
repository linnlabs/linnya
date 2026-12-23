<!--
  侧边栏顶部导航的两个弹出菜单（右键菜单与“更多”菜单）。
  两个菜单都使用 CustomSelect manual-mode + useAnchoredPosition + useEscapeLayer，
  并在捕获阶段监听外部右键事件，避免与文件树、对话列表等右键菜单叠放。
-->
<template>
  <Teleport to="body">
    <DropdownTransition leave-only>
      <div
        v-if="contextMenu !== null"
        ref="contextLayerRef"
        class="sidebar-nav-menu-layer"
        :style="contextLayerStyle"
        data-testid="sidebar-nav-context-menu"
        @contextmenu.prevent
        @keydown.esc.capture.stop.prevent="closeAndRestoreFocus"
      >
        <CustomSelect
          :model-value="null"
          :options="contextMenuOptions"
          :manual-mode="true"
          :parent-is-open="isContextOpen"
          :external-trigger-ref="contextMenu.triggerEl"
          :restore-focus-on-close="false"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          min-width="168px"
          :enable-keyboard-nav="true"
          @update:model-value="handleContextSelect"
          @close="handleMenuClose"
        />
      </div>
    </DropdownTransition>

    <DropdownTransition leave-only>
      <div
        v-if="moreOpen"
        ref="moreLayerRef"
        class="sidebar-nav-menu-layer"
        :style="moreLayerStyle"
        data-testid="sidebar-nav-more-menu"
        @contextmenu.prevent
        @keydown.esc.capture.stop.prevent="closeAndRestoreFocus"
      >
        <CustomSelect
          :model-value="null"
          :options="moreMenuOptions"
          :manual-mode="true"
          :parent-is-open="moreOpen"
          :external-trigger-ref="moreTriggerEl"
          :restore-focus-on-close="false"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          min-width="176px"
          :enable-keyboard-nav="true"
          @update:model-value="handleMoreSelect"
          @close="handleMenuClose"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type CSSProperties } from 'vue';
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type AnchoredAnchor,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { OptionsIcon, SubtractCircleIcon } from '@linnya/renderer-ui/icons';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';
import type {
  SidebarNavContextAction,
  SidebarNavEntryDescriptor,
  SidebarNavEntryEvent,
  SidebarNavEntryId,
} from '@/app/layout/definitions/sidebarNavLayout';

export interface SidebarNavContextMenuModel {
  readonly entryId: SidebarNavEntryId | null;
  readonly anchor: AnchoredAnchor;
  readonly triggerEl: HTMLElement | null;
}

type MoreMenuValue = SidebarNavEntryId | 'customize';

const props = defineProps<{
  readonly contextMenu: SidebarNavContextMenuModel | null;
  readonly moreOpen: boolean;
  readonly moreAnchor: AnchoredAnchor | null;
  readonly moreTriggerEl: HTMLElement | null;
  readonly hiddenEntries: readonly SidebarNavEntryDescriptor[];
}>();

const emit = defineEmits<{
  hide: [id: SidebarNavEntryId];
  customize: [returnFocusEl: HTMLElement | null];
  'open-entry': [event: SidebarNavEntryEvent];
  close: [];
}>();

const { layoutMessage } = useLayoutLocalization();

const contextLayerRef = ref<HTMLElement | null>(null);
const moreLayerRef = ref<HTMLElement | null>(null);

const isContextOpen = computed(() => props.contextMenu !== null);
const isMoreOpen = computed(() => props.moreOpen);
const isAnyMenuOpen = computed(() => isContextOpen.value || isMoreOpen.value);

const { style: contextAnchoredStyle } = useAnchoredPosition({
  anchor: () => props.contextMenu?.anchor,
  floating: contextLayerRef,
  open: isContextOpen,
  placement: { side: 'bottom', align: 'start', gap: 0, viewportMargin: 8 },
});

const contextLayerStyle = computed<CSSProperties>(() => ({
  ...contextAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const { style: moreAnchoredStyle } = useAnchoredPosition({
  anchor: () => props.moreAnchor,
  floating: moreLayerRef,
  open: isMoreOpen,
  placement: { side: 'right', align: 'start', gap: 8, viewportMargin: 8 },
});

const moreLayerStyle = computed<CSSProperties>(() => ({
  ...moreAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const contextMenuOptions = computed<readonly CustomSelectOption<SidebarNavContextAction>[]>(() => {
  const menu = props.contextMenu;
  if (!menu) return [];
  const customizeOption: CustomSelectOption<SidebarNavContextAction> = {
    value: 'customize',
    text: layoutMessage('layout.sidebar.nav.customizeSidebar'),
    iconComponent: OptionsIcon,
  };
  if (menu.entryId === null) {
    return [customizeOption];
  }
  return [
    {
      value: 'hide',
      text: layoutMessage('layout.sidebar.nav.hideFromSidebar'),
      iconComponent: SubtractCircleIcon,
    },
    { isSeparator: true },
    customizeOption,
  ];
});

const moreMenuOptions = computed<readonly CustomSelectOption<MoreMenuValue>[]>(() => [
  ...props.hiddenEntries.map((entry): CustomSelectOption<MoreMenuValue> => ({
    value: entry.id,
    text: entry.label,
    iconComponent: entry.icon,
    shortcut: entry.unread && entry.unread > 0 ? String(entry.unread) : undefined,
  })),
  { isSeparator: true },
  {
    value: 'customize',
    text: layoutMessage('layout.sidebar.nav.customizeSidebar'),
    iconComponent: OptionsIcon,
  },
]);

function handleContextSelect(action: SidebarNavContextAction | null): void {
  const menu = props.contextMenu;
  if (!menu || !action) return;
  if (action === 'hide' && menu.entryId !== null) {
    emit('hide', menu.entryId);
    return;
  }
  if (action === 'customize') {
    emit('customize', menu.triggerEl);
  }
}

function handleMoreSelect(value: MoreMenuValue | null): void {
  if (!value) return;
  if (value === 'customize') {
    emit('customize', props.moreTriggerEl);
    return;
  }
  const entry = props.hiddenEntries.find(item => item.id === value);
  if (entry) {
    emit('open-entry', entry.event);
  }
}

function handleMenuClose(): void {
  if (isAnyMenuOpen.value) {
    emit('close');
  }
}

function closeAndRestoreFocus(): void {
  const target = props.contextMenu?.triggerEl ?? (props.moreOpen ? props.moreTriggerEl : null);
  if (isAnyMenuOpen.value) {
    emit('close');
  }
  if (target?.isConnected) {
    void nextTick(() => target.focus({ preventScroll: true }));
  }
}

useEscapeLayer({
  active: isAnyMenuOpen,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    closeAndRestoreFocus();
  },
});

// 捕获阶段响应外部右键：在文件树或另一行弹出新右键菜单前先把当前菜单关掉，不出现双菜单叠加。
function handleOutsideContextMenu(event: MouseEvent): void {
  if (!(event.target instanceof Node)) return;
  if (contextLayerRef.value?.contains(event.target) || moreLayerRef.value?.contains(event.target)) return;
  emit('close');
}

function setContextMenuListener(active: boolean): void {
  if (active) {
    document.addEventListener('contextmenu', handleOutsideContextMenu, true);
    return;
  }
  document.removeEventListener('contextmenu', handleOutsideContextMenu, true);
}

watch(isAnyMenuOpen, active => setContextMenuListener(active), { immediate: true });
onBeforeUnmount(() => setContextMenuListener(false));
</script>
