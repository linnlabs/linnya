<!-- 内置图标选择页：搜索框 + 8 列可滚动图标网格（支持方向键移动、回车/空格选中）。 -->
<template>
  <div class="entity-icon-picker__builtin">
    <CustomTextInput
      v-model="query"
      type="search"
      size="compact"
      :placeholder="iconLibraryMessage('iconLibrary.picker.searchPlaceholder')"
      :aria-label="iconLibraryMessage('iconLibrary.picker.searchPlaceholder')"
      data-testid="entity-icon-search"
    >
      <template #icon><SearchIcon class="entity-icon-picker__search-icon" /></template>
    </CustomTextInput>

    <div
      v-if="filteredIcons.length > 0"
      ref="gridRef"
      class="entity-icon-picker__grid"
      role="listbox"
      :aria-label="iconLibraryMessage('iconLibrary.picker.builtinGridAria')"
      data-linnya-scrollbar="small"
      data-testid="entity-icon-builtin-grid"
      @keydown="handleGridKeydown"
    >
      <button
        v-for="(entry, index) in filteredIcons"
        :key="entry.id"
        type="button"
        role="option"
        class="entity-icon-picker__cell"
        :class="selectedBuiltinId === entry.id ? ['is-selected', `entity-avatar--${color}`] : undefined"
        :aria-selected="selectedBuiltinId === entry.id"
        :aria-label="entry.title"
        :data-linnya-tooltip="entry.title"
        :tabindex="index === activeIndex ? 0 : -1"
        :data-icon-id="entry.id"
        @click="selectIcon(entry.id, index)"
        @focus="activeIndex = index"
      >
        <svg
          v-if="glyphs?.[entry.id]"
          class="entity-icon-picker__glyph"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path :d="glyphs[entry.id]" />
        </svg>
      </button>
    </div>

    <p v-else class="entity-icon-picker__empty" data-testid="entity-icon-search-empty">
      {{ iconLibraryMessage('iconLibrary.picker.searchEmpty') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import type { AgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor } from '@app/schemas/custom-agents';
import { CustomTextInput } from '@linnya/renderer-ui';
import { SearchIcon } from '@linnya/renderer-ui/icons';
import { filterBuiltinIcons } from '../functions/iconSearch';
import {
  getLoadedAgentIconGlyphs,
  loadAgentIconGlyphs,
  type AgentIconGlyphMap,
} from '../orchestration/loadAgentIconGlyphs';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';

const COLUMNS = 8;

const props = defineProps<{
  readonly selectedBuiltinId: string | null;
  readonly color: CustomAgentColor;
}>();

const emit = defineEmits<{
  select: [iconId: AgentIconId];
}>();

const { iconLibraryMessage } = useIconLibraryLocalization();
const query = ref('');
const gridRef = ref<HTMLElement | null>(null);
const glyphs = shallowRef<AgentIconGlyphMap | null>(getLoadedAgentIconGlyphs());
const activeIndex = ref(0);

const filteredIcons = computed(() => filterBuiltinIcons(query.value));

watch(
  [filteredIcons, () => props.selectedBuiltinId],
  ([icons, selectedId]) => {
    const selectedIdx = selectedId ? icons.findIndex(item => item.id === selectedId) : -1;
    activeIndex.value = selectedIdx >= 0 ? selectedIdx : 0;
  },
  { immediate: true },
);

function selectIcon(iconId: AgentIconId, index: number): void {
  activeIndex.value = index;
  emit('select', iconId);
}

function focusCellAt(index: number): void {
  const buttons = gridRef.value?.querySelectorAll<HTMLButtonElement>('.entity-icon-picker__cell');
  const target = buttons?.[index];
  if (!target) return;
  activeIndex.value = index;
  target.focus();
}

function handleGridKeydown(event: KeyboardEvent): void {
  const count = filteredIcons.value.length;
  if (count === 0) return;

  let next = activeIndex.value;
  if (event.key === 'ArrowRight') {
    next = Math.min(count - 1, activeIndex.value + 1);
  } else if (event.key === 'ArrowLeft') {
    next = Math.max(0, activeIndex.value - 1);
  } else if (event.key === 'ArrowDown') {
    next = Math.min(count - 1, activeIndex.value + COLUMNS);
  } else if (event.key === 'ArrowUp') {
    next = Math.max(0, activeIndex.value - COLUMNS);
  } else if (event.key === 'Home') {
    next = 0;
  } else if (event.key === 'End') {
    next = count - 1;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    const item = filteredIcons.value[activeIndex.value];
    if (item) emit('select', item.id);
    return;
  } else {
    return;
  }

  event.preventDefault();
  focusCellAt(next);
}

onMounted(() => {
  if (!glyphs.value) {
    void loadAgentIconGlyphs().then((loaded) => {
      glyphs.value = loaded;
    });
  }
  void nextTick(() => {
    const selectedEl = gridRef.value?.querySelector<HTMLElement>('.entity-icon-picker__cell.is-selected');
    selectedEl?.scrollIntoView({ block: 'nearest' });
  });
});
</script>
