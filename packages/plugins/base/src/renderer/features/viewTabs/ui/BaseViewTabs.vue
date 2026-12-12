<script setup lang="ts">
import {
  AlertDialog,
  CustomSelect,
  DropdownTransition,
  IconButton,
  InlineTextInput,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import {
  AddIcon,
  ImageIcon,
  MoreIcon,
} from '@linnya/renderer-ui/icons';
import BoardIcon from '../../../icon/BoardIcon.vue';
import MultitableIcon from '../../../icon/MultitableIcon.vue';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type CSSProperties } from 'vue';
import type { GridTranslateFn } from '../../grid';
import {
  defaultViewTabsTranslate,
  formatViewTabsMessage,
  type ViewTabsMessageKey,
} from '../definitions/viewTabsMessages';
import type {
  BaseViewTabItem,
  BaseViewTabKind,
  BaseViewTabRenamePayload,
} from '../definitions/viewTabsTypes';
import {
  reorderViewIds,
  resolveTabDropTarget,
  type ViewTabDropTarget,
  type ViewTabGeometryRect,
} from '../functions/viewTabReorder';

const props = withDefaults(
  defineProps<{
    views: readonly BaseViewTabItem[];
    activeViewId?: string | null;
    disabled?: boolean;
    canDeleteLast?: boolean;
    ariaLabel?: string;
    translate?: GridTranslateFn;
  }>(),
  {
    activeViewId: null,
    disabled: false,
    canDeleteLast: false,
    ariaLabel: undefined,
    translate: defaultViewTabsTranslate,
  }
);

const emit = defineEmits<{
  select: [viewId: string];
  create: [type: BaseViewTabKind];
  rename: [payload: BaseViewTabRenamePayload];
  duplicate: [viewId: string];
  delete: [viewId: string];
  reorder: [ids: readonly string[]];
}>();

function tTabs(
  key: ViewTabsMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatViewTabsMessage(props.translate, key, params);
}

const resolvedActiveId = computed(() => props.activeViewId ?? props.views[0]?.id ?? null);

// 当前页签菜单浮层
const tabMenu = ref<{ readonly view: BaseViewTabItem; readonly anchor: HTMLElement } | null>(null);
const tabMenuRef = ref<HTMLElement | null>(null);
const tabMenuAnchor = computed(() => tabMenu.value?.anchor ?? null);
const retainedTabMenuAnchor = shallowRef<HTMLElement | null>(null);
watch(
  tabMenuAnchor,
  next => {
    if (next) retainedTabMenuAnchor.value = next;
  },
  { flush: 'sync', immediate: true }
);
const tabMenuOpen = computed(() => tabMenu.value !== null);
const { style: tabMenuAnchoredStyle } = useAnchoredPosition({
  anchor: tabMenuAnchor,
  floating: tabMenuRef,
  open: tabMenuOpen,
  placement: computed(() => ({ align: 'start' as const, side: 'bottom' as const, gap: 8 })),
});
const tabMenuStyle = computed<CSSProperties>(() => ({
  ...tabMenuAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const canDeleteActiveView = computed(() => props.canDeleteLast || props.views.length > 1);
const pendingDeleteView = ref<BaseViewTabItem | null>(null);

const tabMenuOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  if (!tabMenu.value) return [];
  return [
    { value: 'rename', text: tTabs('base.viewTabs.rename') },
    { value: 'duplicate', text: tTabs('base.viewTabs.duplicate') },
    { isSeparator: true } as const,
    {
      value: 'delete',
      text: tTabs('base.viewTabs.delete'),
      disabled: !canDeleteActiveView.value,
      variant: 'danger',
    },
  ];
});

// 末尾“＋”新建视图类型选择浮层
const addMenuAnchor = ref<HTMLElement | null>(null);
const retainedAddMenuAnchor = shallowRef<HTMLElement | null>(null);
watch(
  addMenuAnchor,
  next => {
    if (next) retainedAddMenuAnchor.value = next;
  },
  { flush: 'sync', immediate: true }
);
const addMenuRef = ref<HTMLElement | null>(null);
const addMenuOpen = computed(() => addMenuAnchor.value !== null);
const { style: addMenuAnchoredStyle } = useAnchoredPosition({
  anchor: addMenuAnchor,
  floating: addMenuRef,
  open: addMenuOpen,
  placement: computed(() => ({ align: 'start' as const, side: 'bottom' as const, gap: 8 })),
});
const addMenuStyle = computed<CSSProperties>(() => ({
  ...addMenuAnchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const createTypeOptions = computed<readonly CustomSelectOption<BaseViewTabKind>[]>(() => [
  { value: 'grid', text: tTabs('base.viewTabs.createGrid') },
  { value: 'kanban', text: tTabs('base.viewTabs.createKanban') },
  { value: 'gallery', text: tTabs('base.viewTabs.createGallery') },
]);

// 就地重命名状态（复用 @linnya/renderer-ui InlineTextInput）
const renamingViewId = ref<string | null>(null);
const renameDraft = ref('');
const renameInputRef = ref<InstanceType<typeof InlineTextInput> | null>(null);

function setRenameInputRef(instance: unknown): void {
  if (instance && typeof instance === 'object' && 'focus' in instance) {
    renameInputRef.value = instance as InstanceType<typeof InlineTextInput>;
  } else {
    renameInputRef.value = null;
  }
}

function startInlineRename(view: BaseViewTabItem): void {
  if (props.disabled) return;
  tabMenu.value = null;
  addMenuAnchor.value = null;
  renamingViewId.value = view.id;
  renameDraft.value = view.name;
  // 等菜单关闭后再聚焦并全选，避免菜单收起抢走焦点导致立即失焦提交。
  void nextTick(() => {
    renameInputRef.value?.focus();
    renameInputRef.value?.select();
  });
}

function commitInlineRename(view: BaseViewTabItem, rawValue: string): void {
  if (renamingViewId.value !== view.id) return;
  renamingViewId.value = null;
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === view.name) return;
  emit('rename', { viewId: view.id, name: trimmed });
}

function cancelInlineRename(): void {
  renamingViewId.value = null;
  renameDraft.value = '';
}

function openTabMenu(view: BaseViewTabItem, event: MouseEvent): void {
  if (props.disabled) return;
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  addMenuAnchor.value = null;
  if (tabMenu.value?.view.id === view.id) {
    tabMenu.value = null;
    return;
  }
  tabMenu.value = { view, anchor: trigger };
}

function closeTabMenu(): void {
  tabMenu.value = null;
}

function handleTabMenuSelect(action: string | null): void {
  const active = tabMenu.value;
  tabMenu.value = null;
  if (!active || action === null) return;
  if (action === 'rename') {
    startInlineRename(active.view);
    return;
  }
  if (action === 'duplicate') {
    emit('duplicate', active.view.id);
    return;
  }
  if (action === 'delete' && canDeleteActiveView.value) {
    // 删视图无法撤回，先经破坏性确认对话框再派发删除。
    pendingDeleteView.value = active.view;
  }
}

function confirmDeleteView(): void {
  const target = pendingDeleteView.value;
  pendingDeleteView.value = null;
  if (!target || !canDeleteActiveView.value) return;
  emit('delete', target.id);
}

function cancelDeleteView(): void {
  pendingDeleteView.value = null;
}

function toggleAddMenu(event: MouseEvent): void {
  if (props.disabled) return;
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  tabMenu.value = null;
  addMenuAnchor.value = addMenuAnchor.value ? null : trigger;
}

function closeAddMenu(): void {
  addMenuAnchor.value = null;
}

function handleCreateSelect(kind: BaseViewTabKind | null): void {
  addMenuAnchor.value = null;
  if (!kind) return;
  emit('create', kind);
}

function handleTabClick(view: BaseViewTabItem): void {
  if (suppressClickViewId === view.id) {
    suppressClickViewId = null;
    return;
  }
  if (renamingViewId.value === view.id) return;
  if (view.id !== resolvedActiveId.value) {
    tabMenu.value = null;
    emit('select', view.id);
  }
}

function handleTabDoubleClick(view: BaseViewTabItem): void {
  if (view.id === resolvedActiveId.value) {
    startInlineRename(view);
  }
}

const tabListRef = ref<HTMLDivElement | null>(null);

// 指针拖动换序状态（超过阈值再进入拖动，不干扰点击切页和双击重命名）
const TAB_DRAG_THRESHOLD_PX = 6;
const draggingViewId = ref<string | null>(null);
const dropTarget = ref<ViewTabDropTarget | null>(null);
let suppressClickViewId: string | null = null;
let dragSession: {
  readonly viewId: string;
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  active: boolean;
} | null = null;

function collectTabRects(): readonly ViewTabGeometryRect[] {
  const listEl = tabListRef.value;
  if (!listEl) return [];
  const rects: ViewTabGeometryRect[] = [];
  for (const el of Array.from(listEl.querySelectorAll<HTMLElement>('[data-view-tab]'))) {
    const id = el.getAttribute('data-view-tab');
    if (!id) continue;
    const rect = el.getBoundingClientRect();
    rects.push({ id, left: rect.left, right: rect.right });
  }
  return rects;
}

function detachDragListeners(): void {
  window.removeEventListener('pointermove', handleWindowPointerMove);
  window.removeEventListener('pointerup', handleWindowPointerUp);
  window.removeEventListener('pointercancel', handleWindowPointerCancel);
  window.removeEventListener('keydown', handleDragKeydown);
}

function resetDragState(): void {
  detachDragListeners();
  dragSession = null;
  draggingViewId.value = null;
  dropTarget.value = null;
}

function handleWindowPointerMove(event: PointerEvent): void {
  if (!dragSession || event.pointerId !== dragSession.pointerId) return;
  if (!dragSession.active) {
    const dx = Math.abs(event.clientX - dragSession.startX);
    const dy = Math.abs(event.clientY - dragSession.startY);
    if (dx < TAB_DRAG_THRESHOLD_PX && dy < TAB_DRAG_THRESHOLD_PX) return;
    dragSession.active = true;
    draggingViewId.value = dragSession.viewId;
    tabMenu.value = null;
    addMenuAnchor.value = null;
  }
  event.preventDefault();
  dropTarget.value = resolveTabDropTarget(collectTabRects(), dragSession.viewId, event.clientX);
}

function handleWindowPointerUp(event: PointerEvent): void {
  if (!dragSession || event.pointerId !== dragSession.pointerId) return;
  const session = dragSession;
  const resolvedDrop = session.active
    ? (resolveTabDropTarget(collectTabRects(), session.viewId, event.clientX) ?? dropTarget.value)
    : null;
  resetDragState();
  if (!session.active) return;

  suppressClickViewId = session.viewId;
  if (!resolvedDrop) return;
  const nextIds = reorderViewIds(
    props.views.map(v => v.id),
    session.viewId,
    resolvedDrop.targetId,
    resolvedDrop.placement
  );
  if (nextIds) {
    emit('reorder', nextIds);
  }
}

function handleWindowPointerCancel(event: PointerEvent): void {
  if (!dragSession || event.pointerId !== dragSession.pointerId) return;
  const wasActive = dragSession.active;
  const draggedId = dragSession.viewId;
  resetDragState();
  if (wasActive) {
    suppressClickViewId = draggedId;
  }
}

function handleDragKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !dragSession) return;
  event.preventDefault();
  resetDragState();
}

function handleTabPointerDown(view: BaseViewTabItem, event: PointerEvent): void {
  suppressClickViewId = null;
  if (
    props.disabled ||
    props.views.length <= 1 ||
    renamingViewId.value !== null ||
    event.button !== 0 ||
    !event.isPrimary
  ) {
    return;
  }
  resetDragState();
  dragSession = {
    viewId: view.id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
  };
  window.addEventListener('pointermove', handleWindowPointerMove);
  window.addEventListener('pointerup', handleWindowPointerUp);
  window.addEventListener('pointercancel', handleWindowPointerCancel);
  window.addEventListener('keydown', handleDragKeydown);
}

onBeforeUnmount(() => {
  resetDragState();
});

function handleTabKeydown(event: KeyboardEvent, index: number): void {
  if (props.views.length <= 1) return;
  if (event.altKey && !props.disabled && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const view = props.views[index];
    const targetIdx = event.key === 'ArrowLeft' ? index - 1 : index + 1;
    const target = props.views[targetIdx];
    if (!view || !target) return;
    const nextIds = reorderViewIds(
      props.views.map(v => v.id),
      view.id,
      target.id,
      event.key === 'ArrowLeft' ? 'before' : 'after'
    );
    if (!nextIds) return;
    event.preventDefault();
    emit('reorder', nextIds);
    return;
  }
  let nextIdx: number | null = null;
  if (event.key === 'ArrowRight') nextIdx = (index + 1) % props.views.length;
  else if (event.key === 'ArrowLeft') nextIdx = (index - 1 + props.views.length) % props.views.length;
  else if (event.key === 'Home') nextIdx = 0;
  else if (event.key === 'End') nextIdx = props.views.length - 1;
  if (nextIdx === null || nextIdx === index) return;

  event.preventDefault();
  const nextView = props.views[nextIdx];
  if (!nextView) return;
  emit('select', nextView.id);
  void nextTick(() => {
    const btn = tabListRef.value?.querySelector<HTMLButtonElement>(
      `[data-view-tab-trigger="${nextView.id}"]`
    );
    btn?.focus();
  });
}
</script>

<template>
  <nav
    class="base-view-tabs"
    :aria-label="ariaLabel ?? tTabs('base.viewTabs.aria')"
    data-base-view-tabs="true"
  >
    <div ref="tabListRef" class="base-view-tabs__list" role="tablist">
      <div
        v-for="(view, idx) in views"
        :key="view.id"
        class="base-view-tabs__tab"
        :class="{
          'base-view-tabs__tab--active': view.id === resolvedActiveId,
          'base-view-tabs__tab--with-menu': view.id === resolvedActiveId && !disabled,
          'base-view-tabs__tab--dragging': draggingViewId === view.id,
          'base-view-tabs__tab--drop-before':
            dropTarget?.targetId === view.id && dropTarget.placement === 'before',
          'base-view-tabs__tab--drop-after':
            dropTarget?.targetId === view.id && dropTarget.placement === 'after',
        }"
        :data-view-tab="view.id"
        :data-view-tab-type="view.type"
        :data-view-tab-active="view.id === resolvedActiveId ? 'true' : undefined"
        :data-view-tab-dragging="draggingViewId === view.id ? 'true' : undefined"
        :data-view-tab-drop="dropTarget?.targetId === view.id ? dropTarget.placement : undefined"
      >
        <div
          v-if="renamingViewId === view.id"
          class="base-view-tabs__rename-wrap"
          data-view-tab-rename-wrap="true"
        >
          <MultitableIcon
            v-if="view.type === 'grid'"
            class="base-view-tabs__icon"
            aria-hidden="true"
          />
          <BoardIcon
            v-else-if="view.type === 'kanban'"
            class="base-view-tabs__icon"
            aria-hidden="true"
          />
          <ImageIcon v-else class="base-view-tabs__icon" aria-hidden="true" />
          <InlineTextInput
            :ref="setRenameInputRef"
            :model-value="renameDraft"
            :placeholder="tTabs('base.viewTabs.renamePlaceholder')"
            :autofocus="false"
            data-view-tab-rename-input="true"
            @update:model-value="renameDraft = $event"
            @commit="commitInlineRename(view, $event)"
            @cancel="cancelInlineRename"
          />
        </div>

        <template v-else>
          <button
            type="button"
            role="tab"
            class="base-view-tabs__trigger"
            :aria-selected="view.id === resolvedActiveId ? 'true' : 'false'"
            :tabindex="view.id === resolvedActiveId ? 0 : -1"
            :data-view-tab-trigger="view.id"
            @pointerdown="handleTabPointerDown(view, $event)"
            @click="handleTabClick(view)"
            @dblclick="handleTabDoubleClick(view)"
            @keydown="handleTabKeydown($event, idx)"
          >
            <MultitableIcon
              v-if="view.type === 'grid'"
              class="base-view-tabs__icon"
              aria-hidden="true"
            />
            <BoardIcon
              v-else-if="view.type === 'kanban'"
              class="base-view-tabs__icon"
              aria-hidden="true"
            />
            <ImageIcon v-else class="base-view-tabs__icon" aria-hidden="true" />
            <span class="base-view-tabs__label">{{ view.name }}</span>
          </button>

          <IconButton
            v-if="view.id === resolvedActiveId && !disabled"
            size="xs"
            variant="ghost"
            class="base-view-tabs__menu-btn"
            :active="tabMenu?.view.id === view.id"
            :label="tTabs('base.viewTabs.menuAria', { name: view.name })"
            aria-haspopup="menu"
            :aria-expanded="tabMenu?.view.id === view.id"
            :data-view-tab-menu="view.id"
            @click.stop="openTabMenu(view, $event)"
          >
            <MoreIcon />
          </IconButton>
        </template>
      </div>
    </div>

    <IconButton
      v-if="!disabled"
      size="sm"
      variant="ghost"
      class="base-view-tabs__add-btn"
      :active="addMenuOpen"
      :label="tTabs('base.viewTabs.addAria')"
      aria-haspopup="menu"
      :aria-expanded="addMenuOpen"
      data-view-tabs-add="true"
      @click="toggleAddMenu"
    >
      <AddIcon />
    </IconButton>

    <!-- 当前页签菜单（重命名 / 复制 / 删除） -->
    <Teleport to="body">
      <DropdownTransition leave-only>
        <div
          v-if="tabMenu !== null"
          ref="tabMenuRef"
          :style="tabMenuStyle"
          data-view-tab-menu-panel="true"
        >
          <CustomSelect
            :model-value="null"
            :options="tabMenuOptions"
            :manual-mode="true"
            :parent-is-open="tabMenu !== null"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="retainedTabMenuAnchor"
            :enable-keyboard-nav="true"
            options-max-height="240px"
            @update:model-value="handleTabMenuSelect"
            @close="closeTabMenu"
          />
        </div>
      </DropdownTransition>
    </Teleport>

    <!-- 末尾 “＋” 新建视图类型选择菜单 -->
    <Teleport to="body">
      <DropdownTransition leave-only>
        <div
          v-if="addMenuOpen"
          ref="addMenuRef"
          :style="addMenuStyle"
          data-view-tabs-add-panel="true"
        >
          <CustomSelect
            :model-value="null"
            :options="createTypeOptions"
            :manual-mode="true"
            :parent-is-open="addMenuOpen"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="retainedAddMenuAnchor"
            :enable-keyboard-nav="true"
            options-max-height="240px"
            @update:model-value="handleCreateSelect"
            @close="closeAddMenu"
          />
        </div>
      </DropdownTransition>
    </Teleport>

    <AlertDialog
      :visible="pendingDeleteView !== null"
      :is-confirmation="true"
      :is-dangerous-action="true"
      default-action="cancel"
      :title="tTabs('base.viewTabs.deleteConfirmTitle')"
      :message="
        pendingDeleteView
          ? tTabs('base.viewTabs.deleteConfirmMessage', { name: pendingDeleteView.name })
          : ''
      "
      :confirm-text="tTabs('base.viewTabs.deleteConfirmButton')"
      :cancel-text="tTabs('base.viewTabs.cancel')"
      @confirm="confirmDeleteView"
      @cancel="cancelDeleteView"
      @close="cancelDeleteView"
    />
  </nav>
</template>
