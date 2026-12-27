<!-- 内置图标选择页：搜索框 + 分组 8 列可滚动图标网格（支持方向键移动、回车/空格选中）。 -->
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
      ref="scrollRef"
      class="entity-icon-picker__scroll"
      role="listbox"
      :aria-label="iconLibraryMessage('iconLibrary.picker.builtinGridAria')"
      data-linnya-scrollbar="medium"
      data-testid="entity-icon-builtin-grid"
      @keydown="handleGridKeydown"
    >
      <template v-if="filteredGroups.length > 0">
        <section
          v-for="group in filteredGroups"
          :key="group.id"
          class="entity-icon-picker__group"
          role="group"
          :aria-labelledby="`entity-icon-group-${group.id}`"
        >
          <h3 :id="`entity-icon-group-${group.id}`" class="entity-icon-picker__group-title">
            {{ builtinIconTitle(group, currentLocale) }}
          </h3>
          <div class="entity-icon-picker__grid">
            <button
              v-for="entry in group.icons"
              :key="entry.id"
              type="button"
              role="option"
              class="entity-icon-picker__cell"
              :class="{ 'is-selected': selectedBuiltinId === entry.id }"
              :style="selectedBuiltinId === entry.id ? selectedCellStyle : undefined"
              :aria-selected="selectedBuiltinId === entry.id"
              :aria-label="builtinIconTitle(entry, currentLocale)"
              :data-linnya-tooltip="builtinIconTitle(entry, currentLocale)"
              :tabindex="flatIndexById.get(entry.id) === activeIndex ? 0 : -1"
              :data-icon-id="entry.id"
              @click="selectIcon(entry.id)"
              @focus="activeIndex = flatIndexById.get(entry.id) ?? 0"
            >
              <AgentIconGlyphShape
                v-if="glyphs?.[entry.id]"
                class="entity-icon-picker__glyph"
                :glyph="glyphs[entry.id]"
              />
            </button>
          </div>
        </section>
      </template>
      <p v-else class="entity-icon-picker__empty" data-testid="entity-icon-search-empty">
        {{ iconLibraryMessage('iconLibrary.picker.searchEmpty') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import type { AgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor } from '@app/schemas/custom-agents';
import { CustomTextInput } from '@linnya/renderer-ui';
import { SearchIcon } from '@linnya/renderer-ui/icons';
import { resolveEntityAvatarColors } from '../functions/entityAvatarColors';
import { builtinIconTitle, filterBuiltinIconGroups } from '../functions/iconSearch';
import { moveInGroupedGrid } from '../functions/moveInGroupedGrid';
import {
  getLoadedAgentIconGlyphs,
  loadAgentIconGlyphs,
  type AgentIconGlyphMap,
} from '../orchestration/loadAgentIconGlyphs';
import AgentIconGlyphShape from './AgentIconGlyphShape.vue';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';

const props = defineProps<{
  readonly selectedBuiltinId: string | null;
  readonly color: CustomAgentColor;
}>();

const emit = defineEmits<{
  select: [iconId: AgentIconId];
}>();

const { currentLocale, iconLibraryMessage } = useIconLibraryLocalization();
const query = ref('');
const scrollRef = ref<HTMLElement | null>(null);
const glyphs = shallowRef<AgentIconGlyphMap | null>(getLoadedAgentIconGlyphs());
const activeIndex = ref(0);

const filteredGroups = computed(() => filterBuiltinIconGroups(query.value));
const flatIconIds = computed(() => filteredGroups.value.flatMap(group => group.icons.map(entry => entry.id)));
const flatIndexById = computed(() => new Map(flatIconIds.value.map((id, index) => [id, index])));
const selectedCellStyle = computed<Record<string, string>>(() => {
  const colors = resolveEntityAvatarColors(props.color);
  return { backgroundColor: colors.backgroundColor, color: colors.color };
});

watch(
  [flatIconIds, () => props.selectedBuiltinId],
  ([ids, selectedId]) => {
    const selectedIdx = selectedId ? ids.findIndex(id => id === selectedId) : -1;
    activeIndex.value = selectedIdx >= 0 ? selectedIdx : 0;
  },
  { immediate: true },
);

function selectIcon(iconId: AgentIconId): void {
  activeIndex.value = flatIndexById.value.get(iconId) ?? 0;
  emit('select', iconId);
}

function focusCellAt(index: number): void {
  const buttons = scrollRef.value?.querySelectorAll<HTMLButtonElement>('.entity-icon-picker__cell');
  const target = buttons?.[index];
  if (!target) return;
  activeIndex.value = index;
  target.focus();
}

function handleGridKeydown(event: KeyboardEvent): void {
  const total = flatIconIds.value.length;
  if (total === 0) return;

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    const item = flatIconIds.value[activeIndex.value];
    if (item) emit('select', item);
    return;
  }

  const key = event.key;
  if (
    key !== 'ArrowLeft' && key !== 'ArrowRight'
    && key !== 'ArrowUp' && key !== 'ArrowDown'
    && key !== 'Home' && key !== 'End'
  ) return;

  event.preventDefault();
  const groups = filteredGroups.value.map(group => group.icons);
  focusCellAt(moveInGroupedGrid(groups, activeIndex.value, key));
}

onMounted(() => {
  if (!glyphs.value) {
    void loadAgentIconGlyphs().then((loaded) => {
      glyphs.value = loaded;
    });
  }
  void nextTick(() => {
    const selectedEl = scrollRef.value?.querySelector<HTMLElement>('.entity-icon-picker__cell.is-selected');
    selectedEl?.scrollIntoView({ block: 'nearest' });
  });
});
</script>
