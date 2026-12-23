<!--
  实体选图标浮层（Agent、项目等共用）。
  - 两页：图标 / 文字；共用底部 8 色圆点；
  - 选中立刻反映到头像，不关闭浮层，方便继续试色；Esc 与点击外部关闭。
-->
<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="open"
      class="entity-icon-picker"
      :style="floatingStyle"
      role="dialog"
      :aria-label="iconLibraryMessage('iconLibrary.picker.ariaLabel')"
      data-testid="entity-icon-picker"
    >
      <SegmentedTabs
        v-model="activeTab"
        :tabs="tabs"
        :aria-label="iconLibraryMessage('iconLibrary.picker.sourceTabsAria')"
        data-testid="entity-icon-picker-tabs"
      />

      <EntityIconBuiltinGrid
        v-if="activeTab === 'builtin'"
        :selected-builtin-id="icon.kind === 'builtin' ? icon.id : null"
        :color="color"
        @select="selectBuiltin"
      />

      <EntityIconTextTab
        v-else
        :text="currentTextValue"
        @update:text="handleTextUpdate"
      />

      <div
        class="entity-icon-picker__colors"
        role="radiogroup"
        :aria-label="iconLibraryMessage('iconLibrary.picker.colorsAria')"
        data-testid="entity-icon-colors"
      >
        <button
          v-for="swatch in colorSwatches"
          :key="swatch"
          type="button"
          role="radio"
          class="entity-icon-picker__color"
          :class="[`entity-avatar--${swatch}`, { 'is-selected': swatch === color }]"
          :aria-checked="swatch === color"
          :aria-label="iconLibraryMessage(`iconLibrary.picker.color.${swatch}`)"
          :data-color="swatch"
          @click="emit('update:color', swatch)"
        />
      </div>
    </DropdownPanel>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor, CustomAgentIcon } from '@app/schemas/custom-agents';
import {
  containsWithControlledPopups,
  DropdownPanel,
  SegmentedTabs,
  useAnchoredPosition,
  useEscapeLayer,
  type SegmentedTabItem,
} from '@linnya/renderer-ui';
import { ENTITY_AVATAR_COLOR_ORDER } from '../functions/iconSearch';
import EntityIconBuiltinGrid from './EntityIconBuiltinGrid.vue';
import EntityIconTextTab from './EntityIconTextTab.vue';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';
import '../styles/entityIconPicker.css';

type PickerTabId = 'builtin' | 'text';

const props = defineProps<{
  readonly open: boolean;
  readonly anchor: HTMLElement | null;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
}>();

const emit = defineEmits<{
  'update:icon': [icon: CustomAgentIcon | null];
  'update:color': [color: CustomAgentColor];
  close: [];
}>();

const { iconLibraryMessage } = useIconLibraryLocalization();

const panelRef = ref<{ readonly element: HTMLDivElement | null } | null>(null);
const floatingElement = computed<HTMLElement | null>(() => panelRef.value?.element ?? null);
const activeTab = ref<PickerTabId>('builtin');

const colorSwatches = ENTITY_AVATAR_COLOR_ORDER;

const tabs = computed<readonly SegmentedTabItem[]>(() => [
  { id: 'builtin', label: iconLibraryMessage('iconLibrary.picker.tab.builtin') },
  { id: 'text', label: iconLibraryMessage('iconLibrary.picker.tab.text') },
]);

const { style: floatingStyle } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: floatingElement,
  open: () => props.open,
  placement: { side: 'bottom', align: 'start', gap: 8, viewportMargin: 12 },
});

useEscapeLayer({
  active: () => props.open,
  onEscape: () => {
    emit('close');
  },
});

const currentTextValue = computed(() => (props.icon.kind === 'text' ? props.icon.text : ''));

// ---- 开关同步与外部点击关闭 ----

function handlePointerDownOutside(event: PointerEvent): void {
  if (!props.open) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (props.anchor?.contains(target)) return;
  const panel = floatingElement.value;
  if (panel && containsWithControlledPopups(panel, target)) return;
  emit('close');
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      activeTab.value = props.icon.kind === 'text' ? 'text' : 'builtin';
      document.addEventListener('pointerdown', handlePointerDownOutside, true);
    } else {
      document.removeEventListener('pointerdown', handlePointerDownOutside, true);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handlePointerDownOutside, true);
});

// ---- 图标选择与编辑 ----

function selectBuiltin(iconId: AgentIconId): void {
  emit('update:icon', { kind: 'builtin', id: iconId });
}

function handleTextUpdate(value: string): void {
  if (!value) {
    emit('update:icon', null);
    return;
  }
  emit('update:icon', { kind: 'text', text: value });
}
</script>
