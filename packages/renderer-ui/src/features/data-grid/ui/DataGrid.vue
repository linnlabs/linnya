<template>
  <div class="linnya-ui-data-grid">
    <div
      ref="scrollRef"
      class="linnya-ui-data-grid__scroll"
      :class="{ 'linnya-ui-is-scrolled-from-start': scrolledFromStart, 'linnya-ui-is-scrolled-from-end': scrolledFromEnd }"
      data-linnya-scrollbar="small"
      @scroll="updateScrollEdges"
    >
      <table
        class="linnya-ui-data-grid__table"
        :aria-label="ariaLabel || undefined"
      >
        <thead>
          <tr>
            <th
              class="linnya-ui-data-grid__corner"
              scope="col"
            >
              {{ rowHeaderTitle }}
            </th>
            <th
              v-for="(column, columnIndex) in columns"
              :key="column.id"
              class="linnya-ui-data-grid__column-header"
              :class="{ 'linnya-ui-is-invalid': isInvalid(-1, columnIndex) }"
              scope="col"
            >
              <div class="linnya-ui-data-grid__header-content">
                <IconButton
                  v-if="canRemoveColumn"
                  class="linnya-ui-data-grid__remove"
                  size="xs"
                  tone="danger"
                  tabindex="-1"
                  :label="`${resolvedRemoveColumnLabel} ${column.title}`.trim()"
                  @click="emit('remove-column', columnIndex)"
                >
                  <CloseIcon />
                </IconButton>
                <slot
                  name="column-header-extra"
                  :column="column"
                  :index="columnIndex"
                />
                <input
                  class="linnya-ui-data-grid__input"
                  type="text"
                  :value="column.title"
                  :data-row="-1"
                  :data-column="columnIndex"
                  :aria-label="column.title"
                  :aria-invalid="isInvalid(-1, columnIndex) || undefined"
                  spellcheck="false"
                  autocomplete="off"
                  @input="onInput($event, -1, columnIndex)"
                  @keydown="onKeydown($event, -1, columnIndex)"
                  @paste="onPaste($event, -1, columnIndex)"
                >
              </div>
            </th>
            <th
              class="linnya-ui-data-grid__edge"
              scope="col"
            >
              <IconButton
                v-if="canAddColumn"
                size="xs"
                :label="resolvedAddColumnLabel"
                @click="emit('add-column')"
              >
                <AddIcon />
              </IconButton>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, rowIndex) in rows"
            :key="row.id"
          >
            <th
              class="linnya-ui-data-grid__row-header"
              :class="{ 'linnya-ui-is-invalid': isInvalid(rowIndex, -1) }"
              scope="row"
            >
              <input
                class="linnya-ui-data-grid__input"
                type="text"
                :value="row.label"
                :data-row="rowIndex"
                :data-column="-1"
                :aria-label="`${rowHeaderTitle} ${rowIndex + 1}`"
                :aria-invalid="isInvalid(rowIndex, -1) || undefined"
                spellcheck="false"
                autocomplete="off"
                @input="onInput($event, rowIndex, -1)"
                @keydown="onKeydown($event, rowIndex, -1)"
                @paste="onPaste($event, rowIndex, -1)"
              >
            </th>
            <td
              v-for="(column, columnIndex) in columns"
              :key="column.id"
              class="linnya-ui-data-grid__cell"
              :class="{ 'linnya-ui-is-invalid': isInvalid(rowIndex, columnIndex) }"
            >
              <input
                class="linnya-ui-data-grid__input"
                type="text"
                :inputmode="valueKind === 'decimal' ? 'decimal' : undefined"
                :value="row.cells[columnIndex] ?? ''"
                :data-row="rowIndex"
                :data-column="columnIndex"
                :aria-label="`${row.label} ${column.title}`"
                :aria-invalid="isInvalid(rowIndex, columnIndex) || undefined"
                spellcheck="false"
                autocomplete="off"
                @input="onInput($event, rowIndex, columnIndex)"
                @keydown="onKeydown($event, rowIndex, columnIndex)"
                @paste="onPaste($event, rowIndex, columnIndex)"
              >
            </td>
            <td class="linnya-ui-data-grid__edge">
              <IconButton
                v-if="canRemoveRow"
                class="linnya-ui-data-grid__remove"
                size="xs"
                tone="danger"
                tabindex="-1"
                :label="`${resolvedRemoveRowLabel} ${row.label}`.trim()"
                @click="emit('remove-row', rowIndex)"
              >
                <SubtractIcon />
              </IconButton>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <BaseButton
      v-if="canAddRow"
      class="linnya-ui-data-grid__add-row"
      variant="plain"
      size="sm"
      @click="emit('add-row')"
    >
      <template #icon>
        <AddIcon />
      </template>
      {{ resolvedAddRowLabel }}
    </BaseButton>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import BaseButton from '../../actions/ui/BaseButton.vue';
import IconButton from '../../actions/ui/IconButton.vue';
import { AddIcon, CloseIcon, SubtractIcon } from '../../../icons';
import { useSharedComponentLocalization } from '../../../localization';
import type {
  DataGridCellAddress,
  DataGridExposed,
  DataGridPasteBlock,
  DataGridProps,
  DataGridSlots,
} from '../definitions/dataGrid';
import { parseTabularText } from '../functions/parseTabularText';
import { resolveDataGridMove } from '../functions/resolveDataGridMove';

defineOptions({ name: 'LinnyaDataGrid' });

const props = withDefaults(defineProps<DataGridProps>(), {
  invalidCells: () => [],
  valueKind: 'text',
  canAddRow: true,
  canAddColumn: true,
  canRemoveRow: true,
  canRemoveColumn: true,
  addRowLabel: '',
  addColumnLabel: '',
  removeRowLabel: '',
  removeColumnLabel: '',
  ariaLabel: '',
});

const emit = defineEmits<{
  'update-cell': [address: DataGridCellAddress, value: string];
  'add-row': [];
  'remove-row': [row: number];
  'add-column': [];
  'remove-column': [column: number];
  paste: [address: DataGridCellAddress, block: DataGridPasteBlock];
}>();

defineSlots<DataGridSlots>();

const { sharedComponentMessage } = useSharedComponentLocalization();
const resolvedAddRowLabel = computed(() => props.addRowLabel || sharedComponentMessage('shared.dataGrid.addRow'));
const resolvedAddColumnLabel = computed(() => props.addColumnLabel || sharedComponentMessage('shared.dataGrid.addColumn'));
const resolvedRemoveRowLabel = computed(() => props.removeRowLabel || sharedComponentMessage('shared.dataGrid.removeRow'));
const resolvedRemoveColumnLabel = computed(() => props.removeColumnLabel || sharedComponentMessage('shared.dataGrid.removeColumn'));

const invalidKeys = computed(() => new Set(props.invalidCells.map(cell => `${cell.row}:${cell.column}`)));
function isInvalid(row: number, column: number): boolean {
  return invalidKeys.value.has(`${row}:${column}`);
}

function onInput(event: Event, row: number, column: number): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  emit('update-cell', { row, column }, event.target.value);
  // 列宽随文字伸缩，表格可能刚好变得可以横向滚动。
  void nextTick(updateScrollEdges);
}

function onKeydown(event: KeyboardEvent, row: number, column: number): void {
  // 输入法组字时的回车与方向键留给输入法。
  if (event.isComposing || !(event.target instanceof HTMLInputElement)) return;
  const input = event.target;
  const collapsed = input.selectionStart === input.selectionEnd;
  const target = resolveDataGridMove({
    key: event.key,
    shiftKey: event.shiftKey,
    withCommandModifier: event.metaKey || event.ctrlKey || event.altKey,
    from: { row, column },
    rowCount: props.rows.length,
    columnCount: props.columns.length,
    caretAtStart: collapsed && input.selectionStart === 0,
    caretAtEnd: collapsed && input.selectionEnd === input.value.length,
  });
  if (target === null) return;
  event.preventDefault();
  focusCell(target);
}

function onPaste(event: ClipboardEvent, row: number, column: number): void {
  const block = parseTabularText(event.clipboardData?.getData('text/plain') ?? '');
  // 单个值按普通文字粘贴进当前输入框；整块交给调用方决定如何扩展行列。
  if (block === null) return;
  event.preventDefault();
  emit('paste', { row, column }, block);
}

const scrollRef = ref<HTMLElement | null>(null);

function focusCell(address: DataGridCellAddress): void {
  const input = scrollRef.value?.querySelector<HTMLInputElement>(
    `input[data-row="${address.row}"][data-column="${address.column}"]`
  );
  if (!input) return;
  input.focus();
  input.select();
}

/*
 * 固定的行头列与右侧操作列下方有内容滚过时才显示分隔阴影；
 * 只在滚动与尺寸变化时读一次几何，不做逐帧观察。
 */
const scrolledFromStart = ref(false);
const scrolledFromEnd = ref(false);
function updateScrollEdges(): void {
  const element = scrollRef.value;
  if (!element) return;
  scrolledFromStart.value = element.scrollLeft > 0;
  scrolledFromEnd.value = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
}
onMounted(updateScrollEdges);
watch(() => [props.columns.length, props.rows.length], () => { void nextTick(updateScrollEdges); });

defineExpose<DataGridExposed>({ focusCell });
</script>
