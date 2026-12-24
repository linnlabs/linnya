<template>
  <DropdownPanel
    :show="search.state.open.value"
    inset="list"
    class="canvas-floating-panel canvas-search-panel"
    role="search"
    :aria-label="t('canvas.search.label')"
    @pointerdown.stop
    @keydown="keydown"
  >
    <div class="canvas-panel-header">
      <CustomTextInput
        ref="input"
        class="canvas-panel-input"
        type="search"
        size="compact"
        :model-value="search.state.query.value"
        :placeholder="t('canvas.search.placeholder')"
        :aria-label="t('canvas.search.input')"
        @update:model-value="search.state.setQuery($event)"
      />
      <IconButton :label="t('canvas.search.close')" size="sm" @click="close">
        <CloseIcon />
      </IconButton>
    </div>
    <PopoverText
      v-if="search.state.query.value"
      kind="label"
      as="p"
      class="canvas-panel-meta"
      role="status"
    >
      {{ t('canvas.search.results', { count: search.hits.value.length }) }}
    </PopoverText>
    <PopoverList as="ol" class="canvas-panel-list">
      <li v-for="(hit, index) in search.hits.value.slice(0, 100)" :key="hit.id">
        <PopoverRow
          class="canvas-panel-row"
          :selected="search.state.index.value === index"
          :aria-current="search.state.index.value === index ? 'true' : undefined"
          @click="search.jump(index)"
        >
          <!-- 命中的是一段正文，不是名称：整段折行显示，不省略。 -->
          <span class="canvas-search-hit">
            <template
              v-for="(part, at) in splitCanvasSearchMatches(hit.text, search.state.query.value)"
              :key="at"
            >
              <mark v-if="part.match" class="canvas-search-mark">{{ part.text }}</mark>
              <template v-else>{{ part.text }}</template>
            </template>
          </span>
        </PopoverRow>
      </li>
    </PopoverList>
  </DropdownPanel>
</template>
<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import {
  CustomTextInput,
  DropdownPanel,
  IconButton,
  PopoverList,
  PopoverRow,
  PopoverText,
} from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { canvasText as t } from '../../localization';
import { splitCanvasSearchMatches } from '../functions/splitCanvasSearchMatches';
import type { createCanvasSearch } from '../orchestration/createCanvasSearch';
const props = defineProps<{ search: ReturnType<typeof createCanvasSearch> }>();
const emit = defineEmits<{ close: [] }>();
const input = ref<InstanceType<typeof CustomTextInput> | null>(null);
watch(props.search.state.open, async open => {
  if (open) {
    await nextTick();
    input.value?.focus();
    input.value?.select();
  }
});
const close = () => {
  props.search.state.close();
  emit('close');
};
const keydown = (event: KeyboardEvent) => {
  event.stopPropagation();
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    props.search.navigate(event.shiftKey ? -1 : 1);
  }
};
</script>
