<script setup lang="ts">
import {
  CustomCheckbox,
  CustomSelect,
  DropdownPanel,
  ToolbarButton,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { OptionsIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';
import type { BaseGridColumn, GridTranslateFn } from '../../grid';
import {
  defaultBoardTranslate,
  formatBoardMessage,
  type BoardMessageKey,
} from '../definitions/boardMessages';
import type { BaseBoardSelectableColumn } from '../definitions/boardTypes';

const props = withDefaults(
  defineProps<{
    groupableColumns: readonly BaseBoardSelectableColumn[];
    activeGroupColumn: BaseBoardSelectableColumn | null;
    allColumns: readonly BaseGridColumn[];
    cardColumns: readonly BaseGridColumn[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultBoardTranslate,
  }
);

const emit = defineEmits<{
  'update:groupColumnId': [columnId: string];
  'update:cardColumnIds': [columnIds: readonly string[]];
}>();

function tBoard(
  key: BoardMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatBoardMessage(props.translate, key, params);
}

const groupOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.groupableColumns.map(col => ({ value: col.id, text: col.label }))
);
const groupDisplayText = computed(() =>
  props.activeGroupColumn
    ? `${tBoard('base.board.groupByLabel')}：${props.activeGroupColumn.label}`
    : tBoard('base.board.groupByLabel')
);

function handleGroupSelect(value: string | null): void {
  if (value !== null) emit('update:groupColumnId', value);
}

const titleId = computed(() => props.allColumns[0]?.id ?? null);
const configurableColumns = computed(() =>
  props.allColumns.filter(
    col => col.id !== titleId.value && col.id !== props.activeGroupColumn?.id
  )
);
const selectedCardIds = computed(() => new Set(props.cardColumns.map(col => col.id)));

const fieldsOpen = ref(false);
const fieldsTriggerEl = ref<HTMLElement | null>(null);
const fieldsPanelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const fieldsFloatingEl = computed(() => fieldsPanelRef.value?.element ?? null);

const { style: anchoredStyle } = useAnchoredPosition({
  open: fieldsOpen,
  anchor: fieldsTriggerEl,
  floating: fieldsFloatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const fieldsPanelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

function toggleFieldsPopover(event: MouseEvent): void {
  if (fieldsOpen.value) {
    fieldsOpen.value = false;
    return;
  }
  const el = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!el) return;
  fieldsTriggerEl.value = el;
  fieldsOpen.value = true;
}

function toggleCardColumn(columnId: string): void {
  const nextIds = configurableColumns.value
    .filter(col => (col.id === columnId ? !selectedCardIds.value.has(col.id) : selectedCardIds.value.has(col.id)))
    .map(col => col.id);
  emit('update:cardColumnIds', nextIds);
}

function onDocumentMouseDown(event: MouseEvent): void {
  if (!fieldsOpen.value) return;
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (fieldsTriggerEl.value?.contains(target)) return;
  if (fieldsFloatingEl.value && containsWithControlledPopups(fieldsFloatingEl.value, target)) return;
  fieldsOpen.value = false;
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

useEscapeLayer({
  active: fieldsOpen,
  onEscape: () => {
    fieldsOpen.value = false;
  },
});
</script>

<template>
  <div class="base-board__config-bar" data-board-config-bar="true">
    <div v-if="groupOptions.length > 0 && activeGroupColumn" class="base-board__group-select">
      <CustomSelect
        :model-value="activeGroupColumn.id"
        :options="groupOptions"
        :display-text="groupDisplayText"
        :title="tBoard('base.board.groupByLabel')"
        :trigger-aria-label="groupDisplayText"
        semantic-role="menu"
        variant="minimal"
        :bordered="false"
        :use-portal-to-body="true"
        :enable-keyboard-nav="true"
        :show-selected-checkmark="true"
        min-width="200px"
        options-max-height="320px"
        option-label-overflow="ellipsis"
        :class-names="{ trigger: 'base-board__group-trigger' }"
        data-board-group-select="true"
        @update:model-value="handleGroupSelect"
      />
    </div>

    <div v-if="configurableColumns.length > 0" class="base-board__config-fields">
      <ToolbarButton
        :active="fieldsOpen"
        :label="tBoard('base.board.cardFieldsLabel')"
        data-board-fields-trigger="true"
        @click="toggleFieldsPopover"
      >
        <OptionsIcon class="base-board__btn-icon" />
        <span class="base-board__btn-text">
          {{ tBoard('base.board.cardFieldsCount', { count: cardColumns.length }) }}
        </span>
      </ToolbarButton>

      <Teleport to="body">
        <DropdownPanel
          v-if="fieldsOpen"
          ref="fieldsPanelRef"
          :show="true"
          direction="down"
          class="base-board__fields-popover"
          :style="fieldsPanelStyle"
          data-board-fields-popover="true"
        >
          <div
            v-for="col in configurableColumns"
            :key="col.id"
            class="base-board__field-toggle"
            :data-board-field-toggle="col.id"
            @click="toggleCardColumn(col.id)"
          >
            <CustomCheckbox :model-value="selectedCardIds.has(col.id)" />
            <span>{{ col.label }}</span>
          </div>
        </DropdownPanel>
      </Teleport>
    </div>
  </div>
</template>
