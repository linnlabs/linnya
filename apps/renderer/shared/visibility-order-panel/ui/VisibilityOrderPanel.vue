<!--
  可显隐、可拖动排序的紧凑清单面板。
  显示组条目支持拖动与 Alt+↑/↓ 排序，点击切换显示；隐藏组条目灰显且无手柄，点击恢复显示；底部为恢复默认。
-->
<template>
  <div class="visibility-order-panel">
    <PopoverText kind="label">{{ heading }}</PopoverText>
    <PopoverList role="group">
      <PopoverRow
        v-for="item in shownItems"
        :key="item.id"
        aria-pressed="true"
        class="visibility-order-panel__item"
        :class="dropIndicatorClass(item.id)"
        :label="item.label"
        draggable="true"
        @click="emit('toggle', item.id)"
        @keydown.alt.up.prevent="moveBy(item.id, -1)"
        @keydown.alt.down.prevent="moveBy(item.id, 1)"
        @dragstart="handleDragStart($event, item.id)"
        @dragover.prevent="handleDragOver(item.id)"
        @dragleave="handleDragLeave($event, item.id)"
        @drop.prevent="handleDrop(item.id)"
        @dragend="resetDrag"
      >
        <template #leading>
          <DragHandleIcon class="visibility-order-panel__drag" aria-hidden="true" />
          <component :is="item.icon" v-if="item.icon" aria-hidden="true" />
        </template>
        <template #trailing>
          <CheckmarkIcon class="visibility-order-panel__check" aria-hidden="true" />
        </template>
      </PopoverRow>
    </PopoverList>
    <template v-if="hiddenItems.length > 0">
      <PopoverSeparator />
      <PopoverList role="group">
        <PopoverRow
          v-for="item in hiddenItems"
          :key="item.id"
          aria-pressed="false"
          class="visibility-order-panel__item is-hidden"
          :label="item.label"
          @click="emit('toggle', item.id)"
        >
          <template #leading>
            <DragHandleIcon class="visibility-order-panel__drag" aria-hidden="true" />
            <component :is="item.icon" v-if="item.icon" aria-hidden="true" />
          </template>
        </PopoverRow>
      </PopoverList>
    </template>
    <PopoverSeparator />
    <PopoverRow
      class="visibility-order-panel__reset"
      :label="resetLabel"
      :disabled="resetDisabled"
      @click="emit('reset')"
    />
  </div>
</template>

<script setup lang="ts" generic="Id extends string = string">
import { computed, shallowRef } from 'vue';
import { PopoverList, PopoverRow, PopoverSeparator, PopoverText } from '@linnya/renderer-ui';
import { CheckmarkIcon, DragHandleIcon } from '@linnya/renderer-ui/icons';
import type { VisibilityOrderPanelItem } from '../definitions/visibilityOrderPanel';
import '../styles/VisibilityOrderPanel.css';

const props = withDefaults(defineProps<{
  readonly items: readonly VisibilityOrderPanelItem<Id>[];
  readonly heading: string;
  readonly resetLabel: string;
  readonly resetDisabled?: boolean;
}>(), {
  resetDisabled: false,
});

const emit = defineEmits<{
  toggle: [id: Id];
  move: [id: Id, targetId: Id];
  reset: [];
}>();

const shownItems = computed(() => props.items.filter(item => item.visible));
const hiddenItems = computed(() => props.items.filter(item => !item.visible));
const draggingId = shallowRef<Id | null>(null);
const dropTargetId = shallowRef<Id | null>(null);

/**
 * 提示线方向随拖动方向切换：从下往上拖画在目标行上方，从上往下拖画在目标行下方。
 */
function dropIndicatorClass(id: Id): Record<string, boolean> {
  const activeDragId = draggingId.value;
  if (activeDragId === null) return {};
  if (activeDragId === id) return { 'is-dragging': true };
  if (dropTargetId.value !== id) return {};
  const fromIndex = shownItems.value.findIndex(item => item.id === activeDragId);
  const targetIndex = shownItems.value.findIndex(item => item.id === id);
  if (fromIndex < 0 || targetIndex < 0) return {};
  return {
    'is-drop-before': fromIndex > targetIndex,
    'is-drop-after': fromIndex < targetIndex,
  };
}

function handleDragStart(event: DragEvent, id: Id): void {
  draggingId.value = id;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }
}

function handleDragOver(id: Id): void {
  dropTargetId.value = id;
}

function handleDragLeave(event: DragEvent, id: Id): void {
  if (
    event.currentTarget instanceof HTMLElement
    && event.relatedTarget instanceof Node
    && event.currentTarget.contains(event.relatedTarget)
  ) {
    return;
  }
  if (dropTargetId.value === id) dropTargetId.value = null;
}

function handleDrop(targetId: Id): void {
  const id = draggingId.value;
  resetDrag();
  if (id !== null && id !== targetId) emit('move', id, targetId);
}

function resetDrag(): void {
  draggingId.value = null;
  dropTargetId.value = null;
}

/** 键盘：Alt+↑/↓ 和相邻的显示条目换位置。 */
function moveBy(id: Id, offset: -1 | 1): void {
  const items = shownItems.value;
  const index = items.findIndex(item => item.id === id);
  const target = items[index + offset];
  if (index >= 0 && target) emit('move', id, target.id);
}
</script>
