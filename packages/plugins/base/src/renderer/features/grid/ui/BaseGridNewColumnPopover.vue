<script setup lang="ts">
import {
  BaseButton,
  CustomSelect,
  CustomTextInput,
  CustomTextarea,
  DropdownPanel,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { CheckmarkIcon, ChevronIcon, SearchIcon } from '@linnya/renderer-ui/icons';
import type { BaseColumnPlacement, BaseColumnTypeId } from '@plugin/base/shared';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type CSSProperties,
} from 'vue';
import {
  GRID_MESSAGES_EN,
  GRID_MESSAGES_ZH,
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  COLUMN_TYPE_LABEL_KEYS,
  createDefaultStatusOptionDrafts,
  isOptionEditableColumnType,
  normalizeEditableColumnOptions,
  pickNextOptionColor,
  type EditableColumnOptionDraft,
  type GridOptionCategory,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import type { BaseGridCreateColumnSubmitPayload } from './BaseGridCreateColumnDialog.vue';
import BaseGridColumnTypeIcon from './BaseGridColumnTypeIcon.vue';

export interface BaseGridNewColumnPlacement {
  readonly anchorColumnId: string;
  readonly anchorColumnLabel: string;
  readonly side: 'left' | 'right';
}

export interface BaseGridAddColumnRequest {
  readonly anchorEl: HTMLElement;
  readonly placement?: BaseGridNewColumnPlacement;
  readonly fromHeader?: boolean;
}

export interface BaseGridNewColumnSubmitPayload extends BaseGridCreateColumnSubmitPayload {
  readonly placement?: BaseColumnPlacement;
}

interface ColumnTypeGroupDef {
  readonly id: 'basic' | 'choice' | 'relation' | 'auto';
  readonly labelKey: GridMessageKey;
  readonly types: readonly BaseColumnTypeId[];
}

const COLUMN_TYPE_GROUPS: readonly ColumnTypeGroupDef[] = [
  {
    id: 'basic',
    labelKey: 'base.grid.columnTypeGroup.basic',
    types: ['text', 'number', 'date', 'datetime', 'checkbox', 'url'],
  },
  {
    id: 'choice',
    labelKey: 'base.grid.columnTypeGroup.choice',
    types: ['select', 'multi_select', 'status'],
  },
  {
    id: 'relation',
    labelKey: 'base.grid.columnTypeGroup.relation',
    types: ['relation', 'image', 'assignee'],
  },
  {
    id: 'auto',
    labelKey: 'base.grid.columnTypeGroup.auto',
    types: ['recurrence'],
  },
];

const props = withDefaults(
  defineProps<{
    visible: boolean;
    anchorEl: HTMLElement | null;
    placement?: BaseGridNewColumnPlacement | null;
    busy?: boolean;
    error?: string | null;
    similarName?: string | null;
    relationTables?: readonly { readonly id: string; readonly name: string }[];
    defaultTargetTableId?: string;
    initialType?: BaseColumnTypeId;
    translate?: GridTranslateFn;
  }>(),
  {
    placement: null,
    busy: false,
    error: null,
    similarName: null,
    relationTables: () => [],
    defaultTargetTableId: '',
    initialType: 'text',
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  'update:type': [type: BaseColumnTypeId];
  submit: [payload: BaseGridNewColumnSubmitPayload];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);
const visibleRef = computed(() => props.visible && props.anchorEl !== null);

const nameHostRef = ref<HTMLElement | null>(null);
const typeTriggerRef = ref<HTMLButtonElement | null>(null);
const typeSearchHostRef = ref<HTMLElement | null>(null);
const typeListRef = ref<HTMLDivElement | null>(null);

const name = ref('');
const type = ref<BaseColumnTypeId>(props.initialType);
const optionsText = ref('');
const autoFilledStatusOptions = shallowRef(false);
const targetTableId = ref(props.defaultTargetTableId);
const localError = ref<string | null>(null);
const typePickerOpen = shallowRef(false);
const typeSearch = ref('');
const highlightedIndex = shallowRef(0);

const isChoiceColumnType = computed(() => isOptionEditableColumnType(type.value));

function defaultStatusOptionsLines(): string {
  return createDefaultStatusOptionDrafts(props.translate)
    .map(draft => draft.name)
    .join('\n');
}

function inferStatusCategory(
  label: string,
  index: number,
  total: number
): GridOptionCategory {
  const lower = label.trim().toLowerCase();
  if (lower.includes('取消') || lower.includes('cancel')) return 'canceled';
  if (lower.includes('完成') || lower.includes('done') || lower.includes('closed')) return 'done';
  if (lower.includes('审核') || lower.includes('确认') || lower.includes('review')) return 'review';
  if (lower.includes('进行') || lower.includes('doing') || lower.includes('progress')) return 'doing';
  if (lower.includes('待办') || lower.includes('todo') || lower.includes('open')) return 'todo';
  if (index === 0) return 'todo';
  if (index === total - 1 && total >= 2) return 'done';
  return 'doing';
}

const retainedAnchorRef = shallowRef<HTMLElement | null>(null);
watch(
  anchorRef,
  next => {
    if (next) retainedAnchorRef.value = next;
  },
  { flush: 'sync', immediate: true }
);

const { style: anchoredStyle, update: updatePosition } = useAnchoredPosition({
  open: visibleRef,
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => {
    const anchor = anchorRef.value;
    const viewport = anchor?.closest('.base-grid__viewport');
    const align =
      anchor &&
      viewport &&
      viewport.getBoundingClientRect().right - anchor.getBoundingClientRect().left < 280
        ? ('end' as const)
        : ('start' as const);
    return {
      side: 'bottom' as const,
      align,
      gap: 8,
      viewportMargin: 8,
    };
  }),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const insertHintText = computed(() => {
  if (!props.placement) return '';
  return tGrid(
    props.placement.side === 'left'
      ? 'base.grid.column.insertLeftHint'
      : 'base.grid.column.insertRightHint',
    { column: props.placement.anchorColumnLabel }
  );
});

const selectedTypeLabel = computed(() => tGrid(COLUMN_TYPE_LABEL_KEYS[type.value]));

const relationTableOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  props.relationTables.map(item => ({ value: item.id, text: item.name }))
);

const filteredGroups = computed(() => {
  const query = typeSearch.value.trim().toLowerCase();
  const groups: Array<{
    readonly id: ColumnTypeGroupDef['id'];
    readonly label: string;
    readonly items: readonly { readonly value: BaseColumnTypeId; readonly label: string }[];
  }> = [];

  for (const group of COLUMN_TYPE_GROUPS) {
    const items: Array<{ readonly value: BaseColumnTypeId; readonly label: string }> = [];
    for (const typeId of group.types) {
      const labelKey = COLUMN_TYPE_LABEL_KEYS[typeId];
      const label = tGrid(labelKey);
      if (query) {
        const zh = GRID_MESSAGES_ZH[labelKey].toLowerCase();
        const en = GRID_MESSAGES_EN[labelKey].toLowerCase();
        if (
          !label.toLowerCase().includes(query) &&
          !zh.includes(query) &&
          !en.includes(query) &&
          !typeId.toLowerCase().includes(query)
        ) {
          continue;
        }
      }
      items.push({ value: typeId, label });
    }
    if (items.length > 0) {
      groups.push({ id: group.id, label: tGrid(group.labelKey), items });
    }
  }
  return groups;
});

const flatFilteredTypes = computed<readonly BaseColumnTypeId[]>(() =>
  filteredGroups.value.flatMap(group => group.items.map(item => item.value))
);

const displayError = computed(() => localError.value ?? (props.error || null));
const confirmSimilar = computed(
  () => Boolean(props.similarName && props.similarName === name.value.trim())
);

watch(
  [() => props.visible, () => props.anchorEl, () => props.placement],
  ([visible]) => {
    if (!visible) {
      typePickerOpen.value = false;
      typeSearch.value = '';
      return;
    }
    name.value = '';
    type.value = props.initialType;
    if (props.initialType === 'status') {
      optionsText.value = defaultStatusOptionsLines();
      autoFilledStatusOptions.value = true;
    } else {
      optionsText.value = '';
      autoFilledStatusOptions.value = false;
    }
    targetTableId.value = props.defaultTargetTableId;
    localError.value = null;
    typePickerOpen.value = false;
    typeSearch.value = '';
    void nextTick(() => {
      updatePosition();
      const input = nameHostRef.value?.querySelector<HTMLInputElement>('input');
      input?.focus({ preventScroll: true });
    });
  },
  { immediate: true }
);

watch(typePickerOpen, open => {
  if (open) {
    typeSearch.value = '';
    const idx = flatFilteredTypes.value.indexOf(type.value);
    highlightedIndex.value = idx >= 0 ? idx : 0;
    void nextTick(() => {
      updatePosition();
      const searchInput = typeSearchHostRef.value?.querySelector<HTMLInputElement>('input');
      searchInput?.focus({ preventScroll: true });
    });
  } else {
    void nextTick(() => updatePosition());
  }
});

watch(flatFilteredTypes, nextTypes => {
  if (nextTypes.length === 0) {
    highlightedIndex.value = -1;
    return;
  }
  const selectedIdx = nextTypes.indexOf(type.value);
  highlightedIndex.value = selectedIdx >= 0 ? selectedIdx : 0;
});

function closePopover(restoreFocus = false): void {
  const trigger = props.anchorEl ?? retainedAnchorRef.value;
  typePickerOpen.value = false;
  emit('close');
  if (restoreFocus && trigger?.isConnected) {
    const focusTarget = trigger.matches('button, [tabindex]')
      ? trigger
      : (trigger.querySelector<HTMLElement>('[data-col-action="menu"]') ?? trigger);
    void nextTick(() => focusTarget.focus({ preventScroll: true }));
  }
}

function toggleTypePicker(): void {
  if (props.busy) return;
  typePickerOpen.value = !typePickerOpen.value;
}

function selectColumnType(nextType: BaseColumnTypeId): void {
  if (props.busy) return;
  const changed = nextType !== type.value;
  type.value = nextType;
  if (nextType === 'status') {
    if (!optionsText.value.trim()) {
      optionsText.value = defaultStatusOptionsLines();
      autoFilledStatusOptions.value = true;
    }
  } else if (nextType === 'select' || nextType === 'multi_select') {
    if (autoFilledStatusOptions.value) {
      optionsText.value = '';
      autoFilledStatusOptions.value = false;
    }
  }
  localError.value = null;
  typePickerOpen.value = false;
  if (changed) {
    emit('update:type', nextType);
  }
  void nextTick(() => {
    updatePosition();
    typeTriggerRef.value?.focus({ preventScroll: true });
  });
}

function handleOptionsInput(nextValue: string): void {
  optionsText.value = nextValue;
  autoFilledStatusOptions.value = false;
  localError.value = null;
}

function handleOptionsKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    handleSubmit();
  }
}

function scrollHighlightedOptionIntoView(typeId: BaseColumnTypeId): void {
  const opt = typeListRef.value?.querySelector<HTMLElement>(
    `[data-new-col-type-option="${typeId}"]`
  );
  opt?.scrollIntoView({ block: 'nearest' });
}

function onTypePickerKeydown(event: KeyboardEvent): void {
  const list = flatFilteredTypes.value;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    typePickerOpen.value = false;
    void nextTick(() => typeTriggerRef.value?.focus({ preventScroll: true }));
    return;
  }
  if (list.length === 0) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    const next = (highlightedIndex.value + 1) % list.length;
    highlightedIndex.value = next;
    scrollHighlightedOptionIntoView(list[next]);
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    const next = (highlightedIndex.value - 1 + list.length) % list.length;
    highlightedIndex.value = next;
    scrollHighlightedOptionIntoView(list[next]);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const picked = list[highlightedIndex.value] ?? list[0];
    if (picked) selectColumnType(picked);
  }
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!typePickerOpen.value) {
      typePickerOpen.value = true;
    }
  }
}

function handleNameKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  handleSubmit();
}

function handleSubmit(): void {
  if (props.busy) return;
  const trimmedName = name.value.trim();
  if (!trimmedName) return;

  let resolvedOptions: BaseGridCreateColumnSubmitPayload['options'];
  if (isOptionEditableColumnType(type.value)) {
    const lines = optionsText.value
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      localError.value = tGrid('base.grid.column.createOptionsRequired');
      return;
    }
    const usedColors: GridOptionColor[] = [];
    const drafts: EditableColumnOptionDraft[] = lines.map((line, index) => {
      const color = pickNextOptionColor(usedColors);
      usedColors.push(color);
      return {
        key: `new_opt_${index}`,
        name: line,
        category:
          type.value === 'status' ? inferStatusCategory(line, index, lines.length) : '',
        color,
      };
    });
    const normalized = normalizeEditableColumnOptions(drafts, props.translate);
    if (!normalized.ok) {
      localError.value = normalized.message;
      return;
    }
    resolvedOptions = normalized.options;
  }

  localError.value = null;
  emit('submit', {
    name: trimmedName,
    type: type.value,
    ...(resolvedOptions ? { options: resolvedOptions } : {}),
    ...(type.value === 'relation' && targetTableId.value
      ? { targetTableId: targetTableId.value }
      : {}),
    allowSimilar: confirmSimilar.value,
    ...(props.placement
      ? {
          placement: {
            anchorColumnId: props.placement.anchorColumnId,
            side: props.placement.side,
          },
        }
      : {}),
  });
}

function onDocumentMouseDown(event: MouseEvent): void {
  if (!visibleRef.value) return;
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl?.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  if (
    target instanceof Element &&
    target.closest('.custom-select__options, .linnya-dropdown-panel')
  ) {
    return;
  }
  closePopover(false);
}

useEscapeLayer({
  active: visibleRef,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    if (typePickerOpen.value) {
      typePickerOpen.value = false;
      void nextTick(() => typeTriggerRef.value?.focus({ preventScroll: true }));
      return;
    }
    closePopover(true);
  },
});

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="visibleRef"
      class="base-grid__new-col-popover"
      :style="panelStyle"
      role="dialog"
      :aria-label="tGrid('base.grid.column.createTitle')"
      data-new-column-popover="true"
      @contextmenu.prevent
    >
      <div class="base-grid__new-col-body">
        <p
          v-if="insertHintText"
          class="base-grid__new-col-hint"
          data-new-col-insert-hint="true"
        >
          {{ insertHintText }}
        </p>

        <div ref="nameHostRef" class="base-grid__new-col-name">
          <CustomTextInput
            :model-value="name"
            :placeholder="tGrid('base.grid.column.createNameLabel')"
            :aria-label="tGrid('base.grid.column.createNameLabel')"
            :disabled="busy"
            data-create-col-name="true"
            @update:model-value="name = $event"
            @keydown="handleNameKeydown"
          />
        </div>

        <button
          ref="typeTriggerRef"
          type="button"
          class="base-grid__new-col-type-trigger"
          :disabled="busy"
          aria-haspopup="listbox"
          :aria-expanded="typePickerOpen"
          :aria-label="tGrid('base.grid.column.createTypeLabel')"
          data-new-col-type-trigger="true"
          @click="toggleTypePicker"
          @keydown="onTriggerKeydown"
        >
          <span class="base-grid__new-col-type-selected">
            <BaseGridColumnTypeIcon :type="type" class="base-grid__new-col-type-icon" />
            <span class="base-grid__new-col-type-label">{{ selectedTypeLabel }}</span>
          </span>
          <ChevronIcon
            :direction="typePickerOpen ? 'up' : 'down'"
            class="base-grid__new-col-type-chevron"
            aria-hidden="true"
          />
        </button>

        <div
          v-if="typePickerOpen"
          class="base-grid__new-col-type-panel"
          data-new-col-type-panel="true"
        >
          <div ref="typeSearchHostRef" class="base-grid__new-col-type-search">
            <CustomTextInput
              :model-value="typeSearch"
              type="search"
              size="compact"
              :placeholder="tGrid('base.grid.column.typeSearchPlaceholder')"
              :aria-label="tGrid('base.grid.column.typeSearchPlaceholder')"
              data-new-col-type-search="true"
              @update:model-value="typeSearch = $event"
              @keydown="onTypePickerKeydown"
            >
              <template #icon><SearchIcon /></template>
            </CustomTextInput>
          </div>

          <div
            ref="typeListRef"
            class="base-grid__new-col-type-list"
            role="listbox"
            :aria-label="tGrid('base.grid.column.createTypeLabel')"
            data-linnya-scrollbar="large"
          >
            <template v-if="filteredGroups.length > 0">
              <div
                v-for="group in filteredGroups"
                :key="group.id"
                class="base-grid__new-col-type-group"
                :data-new-col-type-group="group.id"
              >
                <div class="base-grid__new-col-type-group-title" role="presentation">
                  {{ group.label }}
                </div>
                <button
                  v-for="item in group.items"
                  :key="item.value"
                  type="button"
                  role="option"
                  class="base-grid__new-col-type-option"
                  :class="{
                    'base-grid__new-col-type-option--selected': item.value === type,
                    'base-grid__new-col-type-option--highlighted':
                      flatFilteredTypes[highlightedIndex] === item.value,
                  }"
                  :aria-selected="item.value === type"
                  :data-new-col-type-option="item.value"
                  @mouseenter="highlightedIndex = flatFilteredTypes.indexOf(item.value)"
                  @click="selectColumnType(item.value)"
                >
                  <BaseGridColumnTypeIcon
                    :type="item.value"
                    class="base-grid__new-col-type-option-icon"
                  />
                  <span class="base-grid__new-col-type-option-label">{{ item.label }}</span>
                  <CheckmarkIcon
                    v-if="item.value === type"
                    class="base-grid__new-col-type-check"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </template>
            <p v-else class="base-grid__new-col-type-empty">
              {{ tGrid('base.grid.column.typeSearchEmpty') }}
            </p>
          </div>
        </div>

        <label
          v-if="isChoiceColumnType && !typePickerOpen"
          class="base-grid__new-col-options"
        >
          <span class="base-grid__new-col-hint">
            {{ tGrid('base.grid.column.createOptionsLabel') }}
          </span>
          <CustomTextarea
            :model-value="optionsText"
            :rows="3"
            :placeholder="tGrid('base.grid.column.createOptionsPlaceholder')"
            :aria-label="tGrid('base.grid.column.createOptionsLabel')"
            :disabled="busy"
            data-create-col-options="true"
            @update:model-value="handleOptionsInput"
            @keydown="handleOptionsKeydown"
          />
        </label>

        <label
          v-if="type === 'relation' && !typePickerOpen"
          class="base-grid__new-col-relation"
        >
          <span class="base-grid__new-col-hint">
            {{ tGrid('base.grid.column.createTargetTableLabel') }}
          </span>
          <CustomSelect
            :model-value="targetTableId"
            :options="relationTableOptions"
            :disabled="busy"
            use-portal-to-body
            data-create-col-target="true"
            @update:model-value="targetTableId = $event"
          />
        </label>

        <p v-if="displayError" class="base-grid__dialog-error" role="alert">
          {{ displayError }}
        </p>

        <div class="base-grid__new-col-actions" data-new-col-actions="true">
          <BaseButton
            variant="plain"
            size="sm"
            :disabled="busy"
            data-create-col-cancel="true"
            @click="closePopover(true)"
          >
            {{ tGrid('base.grid.action.cancel') }}
          </BaseButton>
          <BaseButton
            variant="plain"
            tone="accent"
            size="sm"
            :disabled="!name.trim() || busy"
            data-create-col-submit="true"
            @click="handleSubmit"
          >
            {{
              tGrid(
                confirmSimilar
                  ? 'base.grid.column.createConfirmSimilar'
                  : 'base.grid.column.createConfirm'
              )
            }}
          </BaseButton>
        </div>
      </div>
    </DropdownPanel>
  </Teleport>
</template>
