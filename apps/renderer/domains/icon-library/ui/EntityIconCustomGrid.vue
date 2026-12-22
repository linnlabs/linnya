<!-- 我的图标页：4 列网格（头像 + 名称 + 右上角更多菜单原位重命名/移除），底部导入与让 Linnya 画。 -->
<template>
  <div class="entity-icon-picker__mine-wrap">
    <div
      v-if="items.length > 0"
      ref="gridRef"
      class="entity-icon-picker__mine"
      role="listbox"
      :aria-label="iconLibraryMessage('iconLibrary.picker.mineGridAria')"
      data-linnya-scrollbar="small"
      data-testid="entity-icon-mine-grid"
      @keydown="handleGridKeydown"
    >
      <div
        v-for="(item, index) in items"
        :key="item.id"
        class="entity-icon-picker__tile"
        :class="{ 'is-selected': selectedCustomId === item.id }"
        data-testid="entity-icon-custom-tile"
      >
        <button
          type="button"
          role="option"
          class="entity-icon-picker__tile-button"
          :aria-selected="selectedCustomId === item.id"
          :aria-label="item.name"
          :tabindex="index === activeIndex ? 0 : -1"
          @click="selectTile(item.id, index)"
          @focus="activeIndex = index"
        >
          <EntityAvatar :icon="{ kind: 'custom', iconId: item.id }" :color="color" :size="44" />
          <span
            v-if="renamingId !== item.id"
            class="entity-icon-picker__tile-name"
            :title="item.name"
          >
            {{ item.name }}
          </span>
        </button>

        <div v-if="renamingId === item.id" class="entity-icon-picker__rename-box">
          <InlineTextInput
            v-model="renameDraft"
            variant="inline"
            :placeholder="iconLibraryMessage('iconLibrary.picker.rename')"
            data-testid="entity-icon-rename-input"
            @commit="commitRename(item.id)"
            @cancel="cancelRename"
          />
        </div>

        <span v-else class="entity-icon-picker__tile-more">
          <CustomSelect
            class="entity-icon-picker__more-select"
            semantic-role="menu"
            variant="minimal"
            min-width="112px"
            options-align="end"
            hide-arrow
            use-portal-to-body
            :bordered="false"
            :model-value="null"
            :options="moreOptions"
            :trigger-aria-label="iconLibraryMessage('iconLibrary.picker.more')"
            :class-names="{ trigger: 'entity-icon-picker__more-trigger' }"
            data-testid="entity-icon-tile-more"
            @update:model-value="action => handleTileAction(item, action)"
          >
            <template #selected-value>
              <MoreIcon class="entity-icon-picker__more-icon" />
            </template>
          </CustomSelect>
        </span>
      </div>
    </div>

    <p v-else-if="!loading" class="entity-icon-picker__empty" data-testid="entity-icon-mine-empty">
      {{ iconLibraryMessage('iconLibrary.picker.mineEmpty') }}
    </p>

    <p v-if="errorMessage" class="entity-icon-picker__error" role="alert" data-testid="entity-icon-import-error">
      {{ errorMessage }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CustomAgentColor } from '@app/schemas/custom-agents';
import type { IconLibraryItem } from '@app/schemas/icon-library';
import {
  CustomSelect,
  InlineTextInput,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import EntityAvatar from './EntityAvatar.vue';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';

const COLUMNS = 4;

type TileMenuAction = 'rename' | 'remove';

const props = defineProps<{
  readonly items: readonly IconLibraryItem[];
  readonly loading: boolean;
  readonly selectedCustomId: string | null;
  readonly color: CustomAgentColor;
  readonly errorMessage: string;
}>();

const emit = defineEmits<{
  select: [iconId: string];
  rename: [payload: { readonly id: string; readonly name: string }];
  remove: [iconId: string];
}>();

const { iconLibraryMessage } = useIconLibraryLocalization();
const gridRef = ref<HTMLElement | null>(null);
const activeIndex = ref(0);
const renamingId = ref<string | null>(null);
const renameDraft = ref('');

const moreOptions = computed<CustomSelectOption<TileMenuAction>[]>(() => [
  { value: 'rename', text: iconLibraryMessage('iconLibrary.picker.rename') },
  { value: 'remove', text: iconLibraryMessage('iconLibrary.picker.remove'), variant: 'danger' },
]);

watch(
  [() => props.items, () => props.selectedCustomId],
  ([list, selectedId]) => {
    const idx = selectedId ? list.findIndex(item => item.id === selectedId) : -1;
    activeIndex.value = idx >= 0 ? idx : 0;
  },
  { immediate: true },
);

function selectTile(iconId: string, index: number): void {
  activeIndex.value = index;
  emit('select', iconId);
}

function handleTileAction(item: IconLibraryItem, action: TileMenuAction | null): void {
  if (action === 'rename') {
    renamingId.value = item.id;
    renameDraft.value = item.name;
    return;
  }
  if (action === 'remove') {
    if (renamingId.value === item.id) renamingId.value = null;
    emit('remove', item.id);
  }
}

function commitRename(id: string): void {
  const nextName = renameDraft.value;
  renamingId.value = null;
  emit('rename', { id, name: nextName });
}

function cancelRename(): void {
  renamingId.value = null;
}

function focusTileAt(index: number): void {
  const buttons = gridRef.value?.querySelectorAll<HTMLButtonElement>('.entity-icon-picker__tile-button');
  const target = buttons?.[index];
  if (!target) return;
  activeIndex.value = index;
  target.focus();
}

function handleGridKeydown(event: KeyboardEvent): void {
  // 重命名输入框聚焦时方向键与回车归输入框处理。
  if (renamingId.value !== null) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.classList.contains('entity-icon-picker__tile-button')) {
    return;
  }
  const count = props.items.length;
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
    const item = props.items[activeIndex.value];
    if (item) emit('select', item.id);
    return;
  } else {
    return;
  }

  event.preventDefault();
  focusTileAt(next);
}
</script>
