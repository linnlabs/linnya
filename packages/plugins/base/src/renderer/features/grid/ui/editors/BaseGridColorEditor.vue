<script setup lang="ts">
import type { JsonValue } from '@app/schemas';
import {
  BaseButton,
  ColorEditor,
  CustomTextInput,
  DropdownPanel,
  IconButton,
  PopoverFooter,
  PopoverText,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { AddIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, onMounted, ref } from 'vue';
import { parseColorList } from '../../../../../shared/features/displayColumns/displayValues';
import { useBasePopoverPress } from '../../../../shared/orchestration/useBasePopoverPress';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../../definitions/gridMessages';
import type { GridEditCommitReason, GridEditSession } from '../../functions/cellEditors';
import {
  readColorRowsValue,
  readColorRowTexts,
  splitPastedColors,
} from '../../functions/colorEditorRows';

/**
 * 颜色列的浮层编辑器：一种颜色一行，直接改色号，或点色块打开自定义颜色面板。
 * 每行以文字为准；有一行认不出时提示出错，点外部提交的仍是最后一次认得的值
 * （session.draftValue），不会把半截输入写进去。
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

interface ColorRow {
  readonly key: number;
  readonly text: string;
}
let nextKey = 0;
function createRow(text: string): ColorRow {
  nextKey += 1;
  return { key: nextKey, text };
}

const rows = ref<readonly ColorRow[]>(readColorRowTexts(props.session.draftValue).map(createRow));
const value = computed(() => readColorRowsValue(rows.value.map(row => row.text)));

function rowColor(text: string): string | undefined {
  return parseColorList(text)?.[0];
}

function isInvalid(text: string): boolean {
  return parseColorList(text) === undefined;
}

function setRows(next: readonly ColorRow[]): void {
  rows.value = next;
  if (value.value !== undefined) emit('update:draftValue', value.value);
}

const list = ref<HTMLElement | null>(null);
/** 行内的色号框。焦点始终回到某一行，回车才能接着完成。 */
function focusRow(index: number): void {
  void nextTick(() => {
    const input = list.value?.children[index]?.querySelector('input');
    input?.focus();
  });
}

function setText(key: number, text: string): void {
  setRows(rows.value.map(row => (row.key === key ? { key, text } : row)));
}

function addRow(): void {
  setRows([...rows.value, createRow('')]);
  focusRow(rows.value.length - 1);
}

function removeRow(index: number): void {
  const rest = rows.value.filter((_, i) => i !== index);
  setRows(rest.length > 0 ? rest : [createRow('')]);
  focusRow(Math.min(index, rows.value.length - 1));
}

function onPaste(index: number, event: ClipboardEvent): void {
  const colors = splitPastedColors(event.clipboardData?.getData('text/plain') ?? '');
  if (!colors) return;
  event.preventDefault();
  setRows([...rows.value.slice(0, index), ...colors.map(createRow), ...rows.value.slice(index + 1)]);
  focusRow(index + colors.length - 1);
}

function commit(reason: GridEditCommitReason): void {
  if (value.value !== undefined) emit('commitValue', value.value, reason);
}

function onKeydown(index: number, event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    commit('enter');
  } else if (event.key === 'Tab') {
    event.preventDefault();
    commit(event.shiftKey ? 'shiftTab' : 'tab');
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    // Tab 用来完成并去下一格，行与行之间就用上下键走。
    event.preventDefault();
    focusRow(index + (event.key === 'ArrowUp' ? -1 : 1));
  }
}

const picking = ref<{ readonly key: number; readonly trigger: HTMLElement } | null>(null);
const pickingRow = computed(() => rows.value.find(row => row.key === picking.value?.key));
const picker = ref<InstanceType<typeof DropdownPanel> | null>(null);
const pickerElement = computed(() => picker.value?.element ?? null);
const editor = ref<HTMLElement | null>(null);
// 横向取整个编辑器、纵向取当前这一行：面板贴在编辑器旁边，不盖住其他颜色和“完成”。
const pickerAnchor = computed(() => {
  const surface = editor.value;
  const row = picking.value?.trigger;
  if (!surface || !row) return null;
  return {
    contextElement: row,
    getBoundingClientRect: () => {
      const outer = surface.getBoundingClientRect();
      const line = row.getBoundingClientRect();
      return new DOMRect(outer.left, line.top, outer.width, line.height);
    },
  };
});
const { style: pickerPosition } = useAnchoredPosition({
  anchor: pickerAnchor,
  floating: pickerElement,
  open: computed(() => picking.value !== null),
  // 编辑器自身有 12px 内边距，加 4px 间隙。
  placement: { side: 'right', align: 'start', gap: 16 },
});
const pickerStyle = computed(() => ({
  ...pickerPosition.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

function openPicker(key: number, event: MouseEvent): void {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  if (picking.value?.key === key) {
    closePicker();
    return;
  }
  picking.value = { key, trigger: event.currentTarget };
  void nextTick(() => pickerElement.value?.focus({ preventScroll: true }));
}

function closePicker(): void {
  const index = rows.value.findIndex(row => row.key === picking.value?.key);
  picking.value = null;
  focusRow(index);
}

function applyPicked(color: string): void {
  if (picking.value) setText(picking.value.key, color);
  closePicker();
}

// Esc 先收起自定义颜色，再按一次才放弃整格的修改。
useEscapeLayer({
  active: computed(() => picking.value !== null),
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    closePicker();
  },
});
useBasePopoverPress({
  type: 'pointerdown',
  active: () => picking.value !== null,
  boundaries: () => [pickerElement.value, picking.value?.trigger],
  onOutside: () => {
    picking.value = null;
  },
});

onMounted(() => focusRow(rows.value.length - 1));
</script>

<template>
  <div ref="editor" class="base-grid__popover-body base-grid__popover-body--content" data-editor-type="color">
    <div ref="list" class="base-grid__color-editor-list">
      <div v-for="(row, index) in rows" :key="row.key" class="base-grid__color-editor-row">
        <IconButton
          :label="tGrid('base.grid.color.pick')"
          :disabled="session.submitting"
          aria-haspopup="dialog"
          :aria-expanded="picking?.key === row.key"
          data-color-pick="true"
          @click="openPicker(row.key, $event)"
        >
          <span
            class="base-grid__color-swatch"
            :class="{ 'base-grid__color-swatch--none': !rowColor(row.text) }"
            :style="{ backgroundColor: rowColor(row.text) }"
          />
        </IconButton>
        <CustomTextInput
          control-class="base-table-text-control"
          size="compact"
          :model-value="row.text"
          :aria-label="tGrid('base.grid.color.inputLabel')"
          :aria-invalid="isInvalid(row.text)"
          placeholder="#1F6FEB"
          :disabled="session.submitting"
          data-color-input="true"
          @update:model-value="setText(row.key, $event)"
          @paste="onPaste(index, $event)"
          @keydown="onKeydown(index, $event)"
        />
        <IconButton
          :label="tGrid('base.grid.color.remove', { color: row.text })"
          :disabled="session.submitting || (rows.length === 1 && !row.text)"
          data-color-remove="true"
          @click="removeRow(index)"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </div>
    <PopoverText
      v-if="value === undefined"
      kind="note"
      as="p"
      class="base-grid__popover-error"
      role="alert"
    >
      {{ tGrid('base.grid.validation.invalidColor') }}
    </PopoverText>

    <PopoverFooter align="between" divided>
      <BaseButton
        variant="plain"
        size="sm"
        :disabled="session.submitting"
        data-color-add="true"
        @click="addRow"
      >
        <template #icon><AddIcon /></template>
        {{ tGrid('base.grid.color.add') }}
      </BaseButton>
      <BaseButton
        variant="plain"
        tone="accent"
        size="sm"
        :disabled="session.submitting || value === undefined"
        data-popover-confirm="true"
        @click="commit('enter')"
      >
        {{ tGrid('base.grid.action.done') }}
      </BaseButton>
    </PopoverFooter>

    <Teleport to="body">
      <DropdownPanel
        ref="picker"
        :show="picking !== null"
        inset="content"
        class="base-grid__color-picker"
        :style="pickerStyle"
        role="dialog"
        tabindex="-1"
        :aria-label="tGrid('base.grid.color.pick')"
        data-color-picker="true"
        @mousedown.stop
      >
        <ColorEditor
          :key="picking?.key"
          :initial-color="pickingRow ? (rowColor(pickingRow.text) ?? null) : null"
          :disabled="session.submitting"
          @apply="applyPicked"
          @cancel="closePicker"
        />
      </DropdownPanel>
    </Teleport>
  </div>
</template>
