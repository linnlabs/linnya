<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import { BaseButton, CustomTextInput } from '@linnya/renderer-ui';
import { AddIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, onMounted, ref } from 'vue';
import {
  joinColors,
  parseColorList,
} from '../../../../../shared/features/displayColumns/displayValues';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../definitions/gridMessages';
import type { GridEditCommitReason, GridEditSession } from '../../functions/cellEditors';

/**
 * 颜色列的浮层编辑器：每个色块点开是系统取色器，也能在下面直接输入色值。
 * 草稿以文字为准，色块由文字解析出来；文字认不出时色块保持上一次认得的样子、提示出错，
 * 点外部提交的始终是最后一次认得的值（session.draftValue），不会把半截输入写进去。
 */

const props = withDefaults(
  defineProps<{
    session: GridEditSession;
    translate?: GridTranslateFn;
  }>(),
  { translate: defaultGridMessageTranslate }
);

const emit = defineEmits<{
  'update:draftValue': [value: JsonValue];
  commitValue: [value: JsonValue, reason: GridEditCommitReason];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const text = ref(typeof props.session.draftValue === 'string' ? props.session.draftValue : '');
const inputRef = ref<{ focus: () => void } | null>(null);

const parsed = computed(() => parseColorList(text.value));
const colors = computed<readonly string[]>(() => {
  const value = props.session.draftValue;
  return typeof value === 'string' ? (parseColorList(value) ?? []) : [];
});
const invalid = computed(() => parsed.value === undefined);

function valueOf(list: readonly string[]): JsonValue {
  return list.length === 0 ? null : joinColors(list);
}

/** 色块改动直接改写文字，文字与色块始终一致。 */
function setColors(list: readonly string[]): void {
  text.value = joinColors(list);
  emit('update:draftValue', valueOf(list));
}

function onText(next: string): void {
  text.value = next;
  const list = parseColorList(next);
  if (list) emit('update:draftValue', valueOf(list));
}

// 系统取色器给的是小写 #rrggbb，过一遍解析统一成存储写法。
function pickedColor(event: Event): string | undefined {
  if (!(event.target instanceof HTMLInputElement)) return undefined;
  return parseColorList(event.target.value)?.[0];
}

function replaceColor(index: number, event: Event): void {
  const color = pickedColor(event);
  if (!color) return;
  setColors(colors.value.map((current, i) => (i === index ? color : current)));
}

function addColor(event: Event): void {
  const color = pickedColor(event);
  if (color) setColors([...colors.value, color]);
}

function removeColor(index: number): void {
  setColors(colors.value.filter((_, i) => i !== index));
}

function commit(reason: GridEditCommitReason): void {
  if (parsed.value) emit('commitValue', valueOf(parsed.value), reason);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    commit('enter');
  } else if (event.key === 'Tab') {
    event.preventDefault();
    commit(event.shiftKey ? 'shiftTab' : 'tab');
  }
}

onMounted(() => {
  void nextTick(() => inputRef.value?.focus());
});
</script>

<template>
  <div class="base-grid__popover-body" data-editor-type="color">
    <div v-if="colors.length" class="base-grid__color-editor-list">
      <span
        v-for="(color, index) in colors"
        :key="`${index}-${color}`"
        class="base-grid__color-editor-item"
      >
        <label class="base-grid__color-editor-pick" :title="tGrid('base.grid.color.pick', { color })">
          <span class="base-grid__color-swatch" :style="{ backgroundColor: color }" />
          <input
            type="color"
            class="base-grid__color-editor-native"
            :value="color.toLowerCase()"
            :aria-label="tGrid('base.grid.color.pick', { color })"
            @change="replaceColor(index, $event)"
          />
          <span class="base-grid__color-text">{{ color }}</span>
        </label>
        <button
          type="button"
          class="base-grid__color-editor-remove"
          :aria-label="tGrid('base.grid.color.remove', { color })"
          @click="removeColor(index)"
        >
          <CloseIcon />
        </button>
      </span>
    </div>
    <p v-else class="base-grid__popover-empty">{{ tGrid('base.grid.color.empty') }}</p>

    <CustomTextInput
      ref="inputRef"
      control-class="base-table-text-control"
      size="compact"
      :model-value="text"
      :aria-label="tGrid('base.grid.color.inputLabel')"
      placeholder="#1F6FEB, #F2C94C"
      :disabled="session.submitting"
      data-color-input="true"
      @update:model-value="onText"
      @keydown="onKeydown"
    />
    <p v-if="invalid" class="base-grid__popover-error" role="alert">
      {{ tGrid('base.grid.validation.invalidColor') }}
    </p>

    <div class="base-grid__popover-footer">
      <label class="base-grid__color-editor-add">
        <AddIcon />
        <span>{{ tGrid('base.grid.color.add') }}</span>
        <input
          type="color"
          class="base-grid__color-editor-native"
          :aria-label="tGrid('base.grid.color.add')"
          @change="addColor"
        />
      </label>
      <BaseButton
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="session.submitting || invalid"
        data-popover-confirm="true"
        @click="commit('enter')"
      >
        {{ tGrid('base.grid.action.done') }}
      </BaseButton>
    </div>
  </div>
</template>
