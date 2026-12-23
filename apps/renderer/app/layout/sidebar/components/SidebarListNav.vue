<template>
  <div ref="navRootRef" class="sidebar-fixed-top">
    <NavListItem
      ref="newConversationRef"
      class="sidebar-entry sidebar-nav-entry"
      :class="{ 'is-menu-open': isRowMenuOpen('new-conversation') }"
      @click="emit('new-conversation')"
      @contextmenu.prevent="openContextMenu($event, null, 'new-conversation', newConversationRef?.element ?? null)"
    >
      <template #icon><AddIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.newConversation') }}</span>
    </NavListItem>

    <NavListItem
      v-for="entry in projected.shown"
      :key="entry.id"
      :ref="instance => setEntryItemRef(entry.id, instance)"
      class="sidebar-entry sidebar-nav-entry"
      :class="entryClasses(entry)"
      :selected="entry.selected"
      :data-testid="entry.testId"
      :aria-current="entry.ariaCurrent"
      draggable="true"
      @click="entry.open()"
      @contextmenu.prevent="openContextMenu($event, entry.id, entry.id, entryElements.get(entry.id) ?? null)"
      @dragstart="handleDragStart($event, entry.id)"
      @dragover.prevent="handleDragOver(entry.id)"
      @dragleave="handleDragLeave($event, entry.id)"
      @drop.prevent="handleDrop(entry.id)"
      @dragend="resetDrag"
    >
      <template #icon><component :is="entry.icon" /></template>
      <span class="nav-label">{{ entry.label }}</span>
      <template v-if="entry.unreadNote || (entry.unread && entry.unread > 0)" #trailing>
        <span v-if="entry.unreadNote" class="nav-note">{{ entry.unreadNote }}</span>
        <span v-else class="nav-badge">{{ entry.unread }}</span>
      </template>
    </NavListItem>

    <NavListItem
      v-if="projected.hidden.length > 0"
      ref="moreItemRef"
      class="sidebar-entry sidebar-nav-entry"
      :class="{ 'is-menu-open': isRowMenuOpen('more') && !projected.hasSelectedHidden }"
      :selected="projected.hasSelectedHidden"
      aria-haspopup="menu"
      :aria-expanded="openOverlay?.kind === 'more'"
      data-testid="sidebar-nav-more"
      @click="toggleMoreMenu"
      @contextmenu.prevent="openContextMenu($event, null, 'more', moreItemRef?.element ?? null)"
    >
      <template #icon><MoreIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.more') }}</span>
      <template v-if="projected.hiddenUnreadTotal > 0" #trailing>
        <span class="nav-badge">{{ projected.hiddenUnreadTotal }}</span>
      </template>
    </NavListItem>

    <SidebarListNavMenus
      :context-menu="contextMenuModel"
      :more-open="openOverlay?.kind === 'more'"
      :more-anchor="moreMenuAnchor"
      :more-trigger-el="moreItemRef?.element ?? null"
      :hidden-entries="projected.hidden"
      @hide="handleHideEntry"
      @customize="openCustomizePanel"
      @close="closeOverlay"
    />

    <SidebarCustomizePanel
      :open="openOverlay?.kind === 'customize'"
      :anchor="navRootRef"
      :return-focus-el="openOverlay?.kind === 'customize' ? openOverlay.returnFocusEl : null"
      :items="projected.panelItems"
      :reset-disabled="navLayoutStore.isDefault"
      @toggle="navLayoutStore.toggleEntry"
      @move="navLayoutStore.moveEntry"
      @reset="navLayoutStore.reset"
      @close="closeOverlay"
    />

    <!-- 中文说明：Linnya 助手入口的真实工作台能力还没有实现，先不在侧边栏暴露入口。 -->
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch, type ComponentPublicInstance } from 'vue';
import { isRecord } from '@linnya/foundation';
import { createPointAnchor, NavListItem, type AnchoredAnchor } from '@linnya/renderer-ui';
import { AddIcon, AppsIcon, ClockIcon, GaugeIcon, MoreIcon, PersonIcon } from '@linnya/renderer-ui/icons';
import { useApplicationSurface } from '@/app/plugins/composables';
import { useLocalization } from '@/app/localization';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';
import { useSidebarNavLayoutStore } from '@/app/layout/store/sidebarNavLayoutStore';
import type {
  SidebarNavEntryDescriptor,
  SidebarNavEntryId,
  SidebarNavRowKey,
} from '@/app/layout/definitions/sidebarNavLayout';
import { projectSidebarNavEntries } from '@/app/layout/functions/sidebarNavLayout';
import SidebarCustomizePanel from './SidebarCustomizePanel.vue';
import SidebarListNavMenus, { type SidebarNavContextMenuModel } from './SidebarListNavMenus.vue';

const props = defineProps<{
  activeScene: string;
  isCustomAgentsActive: boolean;
  isPluginStoreActive: boolean;
  isScheduledTasksActive: boolean;
  isWorkbenchActive: boolean;
  /** 各项目合计有几件事等用户处理。 */
  workbenchNeeds: number;
  /** 来源没读全时，已知部分不能当作总数。 */
  workbenchNeedsPartial: boolean;
  /** 全部定时任务里完成后还没打开过的运行次数。 */
  scheduledTasksUnread: number;
}>();

const emit = defineEmits<{
  'new-conversation': [];
  'knowledge-base-click': [];
  'custom-agents-click': [];
  'plugin-store-click': [];
  'scheduled-tasks-click': [];
  'workbench-click': [];
}>();

interface NavItemExposed {
  readonly element?: HTMLButtonElement | null;
}

type SidebarNavOverlay =
  | {
    readonly kind: 'context';
    readonly entryId: SidebarNavEntryId | null;
    readonly rowKey: SidebarNavRowKey;
    readonly anchor: AnchoredAnchor;
    readonly triggerEl: HTMLElement | null;
  }
  | { readonly kind: 'more' }
  | { readonly kind: 'customize'; readonly returnFocusEl: HTMLElement | null }
  | null;

const applicationSurface = useApplicationSurface('knowledge-base');
const { t } = useLocalization();
const { layoutMessage } = useLayoutLocalization();
const navLayoutStore = useSidebarNavLayoutStore();

const navRootRef = ref<HTMLElement | null>(null);
const newConversationRef = ref<NavItemExposed | null>(null);
const moreItemRef = ref<NavItemExposed | null>(null);
const entryElements = new Map<SidebarNavEntryId, HTMLButtonElement>();

// 单一浮层状态保证右键菜单、“更多”菜单和自定义面板同一时间最多只开一个。
const openOverlay = shallowRef<SidebarNavOverlay>(null);
const draggingId = shallowRef<SidebarNavEntryId | null>(null);
const dropTargetId = shallowRef<SidebarNavEntryId | null>(null);

const availableEntries = computed<readonly SidebarNavEntryDescriptor[]>(() => {
  const entries: SidebarNavEntryDescriptor[] = [{
    id: 'workbench',
    label: layoutMessage('layout.sidebar.nav.workbench'),
    icon: GaugeIcon,
    selected: props.isWorkbenchActive,
    unread: props.workbenchNeedsPartial ? undefined : props.workbenchNeeds,
    unreadNote: props.workbenchNeedsPartial ? layoutMessage('layout.sidebar.nav.workbenchUnread') : undefined,
    open: () => emit('workbench-click'),
    testId: 'sidebar-workbench',
    ariaCurrent: props.isWorkbenchActive ? 'page' : undefined,
  }];
  const surface = applicationSurface.value;
  if (surface) {
    entries.push({
      id: 'knowledge-base',
      label: t(surface.contribution.title),
      icon: surface.contribution.iconComponent,
      selected: props.activeScene === 'knowledge-base',
      open: () => emit('knowledge-base-click'),
    });
  }
  entries.push(
    {
      id: 'custom-agents',
      label: layoutMessage('layout.sidebar.nav.agents'),
      icon: PersonIcon,
      selected: props.isCustomAgentsActive,
      open: () => emit('custom-agents-click'),
      testId: 'sidebar-custom-agents',
      ariaCurrent: props.isCustomAgentsActive ? 'page' : undefined,
    },
    {
      id: 'plugins',
      label: layoutMessage('layout.sidebar.nav.plugins'),
      icon: AppsIcon,
      selected: props.isPluginStoreActive,
      open: () => emit('plugin-store-click'),
    },
    {
      id: 'scheduled-tasks',
      label: layoutMessage('layout.sidebar.nav.scheduledTasks'),
      icon: ClockIcon,
      selected: props.isScheduledTasksActive,
      unread: props.scheduledTasksUnread,
      open: () => emit('scheduled-tasks-click'),
      testId: 'sidebar-scheduled-tasks',
      ariaCurrent: props.isScheduledTasksActive ? 'page' : undefined,
    },
  );
  return entries;
});

const projected = computed(() => projectSidebarNavEntries(navLayoutStore.layout, availableEntries.value));

const contextMenuModel = computed<SidebarNavContextMenuModel | null>(() => {
  const overlay = openOverlay.value;
  if (overlay?.kind !== 'context') return null;
  return {
    entryId: overlay.entryId,
    anchor: overlay.anchor,
    triggerEl: overlay.triggerEl,
  };
});

// “更多”菜单横向贴在侧栏右侧、纵向对齐“更多”行。
const moreMenuAnchor = computed<AnchoredAnchor | null>(() => {
  if (openOverlay.value?.kind !== 'more') return null;
  const moreEl = moreItemRef.value?.element;
  if (!moreEl) return null;
  const navEl = navRootRef.value;
  if (!navEl) return moreEl;
  return {
    getBoundingClientRect() {
      const rowRect = moreEl.getBoundingClientRect();
      const navRect = navEl.getBoundingClientRect();
      const x = navRect.left;
      const y = rowRect.top;
      const width = navRect.width;
      const height = rowRect.height;
      return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON: () => ({}) };
    },
  };
});

function setEntryItemRef(id: SidebarNavEntryId, instance: Element | ComponentPublicInstance | null): void {
  const element = isRecord(instance) && instance.element instanceof HTMLButtonElement ? instance.element : null;
  if (element) {
    entryElements.set(id, element);
  } else {
    entryElements.delete(id);
  }
}

function isRowMenuOpen(rowKey: SidebarNavRowKey): boolean {
  const overlay = openOverlay.value;
  if (overlay?.kind === 'context') return overlay.rowKey === rowKey;
  if (overlay?.kind === 'more') return rowKey === 'more';
  return false;
}

function entryClasses(entry: SidebarNavEntryDescriptor): Record<string, boolean> {
  const activeDragId = draggingId.value;
  const classes: Record<string, boolean> = {
    'is-menu-open': isRowMenuOpen(entry.id) && !entry.selected,
  };
  if (activeDragId === null) return classes;
  if (activeDragId === entry.id) {
    classes['is-dragging'] = true;
    return classes;
  }
  if (dropTargetId.value !== entry.id) return classes;
  const shown = projected.value.shown;
  const fromIndex = shown.findIndex(item => item.id === activeDragId);
  const targetIndex = shown.findIndex(item => item.id === entry.id);
  if (fromIndex < 0 || targetIndex < 0) return classes;
  classes['is-drop-before'] = fromIndex > targetIndex;
  classes['is-drop-after'] = fromIndex < targetIndex;
  return classes;
}

function closeOverlay(): void {
  openOverlay.value = null;
}

function openContextMenu(
  event: MouseEvent,
  entryId: SidebarNavEntryId | null,
  rowKey: SidebarNavRowKey,
  triggerEl: HTMLElement | null,
): void {
  openOverlay.value = {
    kind: 'context',
    entryId,
    rowKey,
    anchor: createPointAnchor(event.clientX, event.clientY),
    triggerEl,
  };
}

function toggleMoreMenu(): void {
  if (openOverlay.value?.kind === 'more') {
    openOverlay.value = null;
    return;
  }
  openOverlay.value = { kind: 'more' };
}

function handleHideEntry(id: SidebarNavEntryId): void {
  openOverlay.value = null;
  navLayoutStore.hideEntry(id);
}

function openCustomizePanel(returnFocusEl: HTMLElement | null): void {
  openOverlay.value = { kind: 'customize', returnFocusEl };
}

function handleDragStart(event: DragEvent, id: SidebarNavEntryId): void {
  openOverlay.value = null;
  draggingId.value = id;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }
}

function handleDragOver(id: SidebarNavEntryId): void {
  if (draggingId.value !== null) {
    dropTargetId.value = id;
  }
}

function handleDragLeave(event: DragEvent, id: SidebarNavEntryId): void {
  if (
    event.currentTarget instanceof HTMLElement
    && event.relatedTarget instanceof Node
    && event.currentTarget.contains(event.relatedTarget)
  ) {
    return;
  }
  if (dropTargetId.value === id) dropTargetId.value = null;
}

function handleDrop(targetId: SidebarNavEntryId): void {
  const id = draggingId.value;
  resetDrag();
  if (id !== null && id !== targetId) {
    navLayoutStore.moveEntry(id, targetId);
  }
}

function resetDrag(): void {
  draggingId.value = null;
  dropTargetId.value = null;
}

watch(
  () => projected.value.hidden.length,
  hiddenCount => {
    if (hiddenCount === 0 && openOverlay.value?.kind === 'more') {
      openOverlay.value = null;
    }
  },
);
</script>
