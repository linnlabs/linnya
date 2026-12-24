<!--
  手绘人物选择页：4 列大图（方向键移动、回车/空格选中）+ 一行背景颜色。
  人物自带颜色，所以没有“图标颜色”；背景只有“无背景”和浅色，深色底上深色头发看不清。
-->
<template>
  <div class="entity-icon-picker__portrait">
    <div
      ref="gridRef"
      class="entity-icon-picker__portrait-grid"
      role="listbox"
      :aria-label="iconLibraryMessage('iconLibrary.picker.portraitGridAria')"
      data-testid="entity-icon-portrait-grid"
      @keydown="handleGridKeydown"
    >
      <button
        v-for="(portrait, index) in portraits"
        :key="portrait.id"
        type="button"
        role="option"
        class="entity-icon-picker__portrait-cell"
        :class="{ 'is-selected': selectedPortraitId === portrait.id }"
        :style="selectedPortraitId === portrait.id ? selectedCellStyle : undefined"
        :aria-selected="selectedPortraitId === portrait.id"
        :aria-label="builtinIconTitle(portrait, currentLocale)"
        :data-linnya-tooltip="builtinIconTitle(portrait, currentLocale)"
        :tabindex="index === activeIndex ? 0 : -1"
        :data-portrait-id="portrait.id"
        @click="emit('select', portrait.id)"
        @focus="activeIndex = index"
      >
        <img
          class="entity-icon-picker__portrait-image"
          :src="AGENT_PORTRAIT_IMAGES[portrait.id]"
          alt=""
          draggable="false"
        >
      </button>
    </div>

    <section class="entity-icon-picker__color-section">
      <h3 id="entity-icon-picker-portrait-background-title" class="entity-icon-picker__color-title">
        {{ iconLibraryMessage('iconLibrary.picker.backgroundColor') }}
      </h3>
      <div
        class="entity-icon-picker__portrait-background-row"
        role="radiogroup"
        aria-labelledby="entity-icon-picker-portrait-background-title"
        data-testid="entity-icon-portrait-backgrounds"
      >
        <button
          v-for="option in backgroundOptions"
          :key="option ?? 'none'"
          type="button"
          role="radio"
          class="entity-icon-picker__background"
          :class="{ 'is-none': option === null, 'is-selected': background === option }"
          :style="{ backgroundColor: resolvePortraitBackground(option) }"
          :aria-checked="background === option"
          :aria-label="backgroundLabel(option)"
          :data-linnya-tooltip="backgroundLabel(option)"
          :data-color="option ?? 'none'"
          @click="emit('update:background', option)"
        />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AGENT_PORTRAITS, type AgentPortraitId } from '@app/schemas/agent-icons';
import type { CustomAgentHue } from '@app/schemas/custom-agents';
import { AGENT_PORTRAIT_IMAGES } from '../definitions/agentPortraitImages';
import { ENTITY_AVATAR_HUE_ORDER, resolvePortraitBackground } from '../functions/entityAvatarColors';
import { builtinIconTitle } from '../functions/iconSearch';
import { isGroupedGridMoveKey, moveInGroupedGrid } from '../functions/moveInGroupedGrid';
import { useIconLibraryLocalization } from './useIconLibraryLocalization';

/** 与样式里的列数一致，键盘上下移动按它换行。 */
const PORTRAIT_GRID_COLUMNS = 4;

const props = defineProps<{
  readonly selectedPortraitId: string | null;
  readonly background: CustomAgentHue | null;
}>();

const emit = defineEmits<{
  select: [portraitId: AgentPortraitId];
  'update:background': [background: CustomAgentHue | null];
}>();

const { currentLocale, iconLibraryMessage } = useIconLibraryLocalization();
const portraits = AGENT_PORTRAITS;
const backgroundOptions: readonly (CustomAgentHue | null)[] = [null, ...ENTITY_AVATAR_HUE_ORDER];
const gridRef = ref<HTMLElement | null>(null);
const activeIndex = ref(0);

/** 选了背景时整格铺成那个颜色，直接看到效果；无背景时用样式表里的中性选中底。 */
const selectedCellStyle = computed<Record<string, string> | undefined>(() => (
  props.background === null ? undefined : { backgroundColor: resolvePortraitBackground(props.background) }
));

watch(
  () => props.selectedPortraitId,
  (selectedId) => {
    activeIndex.value = Math.max(0, portraits.findIndex(portrait => portrait.id === selectedId));
  },
  { immediate: true },
);

function backgroundLabel(option: CustomAgentHue | null): string {
  return iconLibraryMessage(option === null
    ? 'iconLibrary.picker.background.none'
    : `iconLibrary.picker.background.soft.${option}`);
}

/** 回车和空格由按钮自己触发点击，这里只管移动焦点。 */
function handleGridKeydown(event: KeyboardEvent): void {
  if (!isGroupedGridMoveKey(event.key)) return;
  event.preventDefault();
  const next = moveInGroupedGrid([portraits], activeIndex.value, event.key, PORTRAIT_GRID_COLUMNS);
  gridRef.value?.querySelectorAll<HTMLButtonElement>('.entity-icon-picker__portrait-cell')[next]?.focus();
}
</script>
