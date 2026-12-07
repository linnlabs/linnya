<script setup lang="ts">
import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { BaseFilter } from '@plugin/base/shared';
import {
  BaseButton,
  CustomSelect,
  DropdownPanel,
  IconButton,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectOption,
  type CustomSelectOptionValue,
} from '@linnya/renderer-ui';
import { AddIcon, DeleteIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  createDefaultConditionForColumn,
  isConditionGroup,
  type GridConditionGroup,
} from '../functions/gridViewQuery';
import BaseGridFilterConditionRow from './BaseGridFilterConditionRow.vue';

const props = withDefaults(
  defineProps<{
    anchorEl: HTMLElement;
    filter: BaseFilter;
    columns: readonly BaseGridColumn[];
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  'update:filter': [filter: BaseFilter];
  close: [];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const floatingEl = computed(() => panelRef.value?.element ?? null);
const anchorRef = computed(() => props.anchorEl);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: anchorRef,
  floating: floatingEl,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 6,
    padding: 12,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

function onDocumentMouseDown(event: MouseEvent): void {
  const target = event.target instanceof Node ? event.target : null;
  if (!target) return;
  if (props.anchorEl.contains(target)) return;
  if (floatingEl.value && containsWithControlledPopups(floatingEl.value, target)) return;
  emit('close');
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentMouseDown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMouseDown, true);
});

useEscapeLayer({
  active: computed(() => true),
  onEscape: () => emit('close'),
});

const combinatorOptions = computed<readonly CustomSelectOption[]>(() => [
  { value: 'all', text: tGrid('base.grid.filter.matchAll') },
  { value: 'any', text: tGrid('base.grid.filter.matchAny') },
]);

function setRootKind(next: CustomSelectOptionValue): void {
  const kind = String(next) === 'any' ? 'any' : 'all';
  emit('update:filter', { ...props.filter, kind });
}

function addRootCondition(): void {
  const firstCol = props.columns[0];
  if (!firstCol) return;
  emit('update:filter', {
    ...props.filter,
    terms: [...props.filter.terms, createDefaultConditionForColumn(firstCol)],
  });
}

function addNestedGroup(): void {
  const firstCol = props.columns[0];
  if (!firstCol) return;
  const nested: GridConditionGroup = {
    kind: props.filter.kind === 'all' ? 'any' : 'all',
    terms: [createDefaultConditionForColumn(firstCol)],
  };
  emit('update:filter', {
    ...props.filter,
    terms: [...props.filter.terms, nested],
  });
}

function updateRootCondition(index: number, next: SemanticRecordCondition): void {
  const terms = props.filter.terms.map((item, idx) => (idx === index ? next : item));
  emit('update:filter', { ...props.filter, terms });
}

function removeRootTerm(index: number): void {
  const terms = props.filter.terms.filter((_, idx) => idx !== index);
  emit('update:filter', { ...props.filter, terms });
}

function updateGroupKind(groupIndex: number, next: CustomSelectOptionValue): void {
  const kind: 'all' | 'any' = String(next) === 'any' ? 'any' : 'all';
  const terms = props.filter.terms.map((item, idx) =>
    idx === groupIndex && isConditionGroup(item) ? { ...item, kind } : item
  );
  emit('update:filter', { ...props.filter, terms });
}

function addConditionToGroup(groupIndex: number): void {
  const firstCol = props.columns[0];
  if (!firstCol) return;
  const terms = props.filter.terms.map((item, idx) =>
    idx === groupIndex && isConditionGroup(item)
      ? { ...item, terms: [...item.terms, createDefaultConditionForColumn(firstCol)] }
      : item
  );
  emit('update:filter', { ...props.filter, terms });
}

function updateGroupCondition(
  groupIndex: number,
  condIndex: number,
  next: SemanticRecordCondition
): void {
  const terms = props.filter.terms.map((item, idx) => {
    if (idx !== groupIndex || !isConditionGroup(item)) return item;
    return {
      ...item,
      terms: item.terms.map((child, cIdx) => (cIdx === condIndex ? next : child)),
    };
  });
  emit('update:filter', { ...props.filter, terms });
}

function removeGroupCondition(groupIndex: number, condIndex: number): void {
  const terms = props.filter.terms.flatMap((item, idx) => {
    if (idx !== groupIndex || !isConditionGroup(item)) return [item];
    const nextChildren = item.terms.filter((_, cIdx) => cIdx !== condIndex);
    return nextChildren.length > 0 ? [{ ...item, terms: nextChildren }] : [];
  });
  emit('update:filter', { ...props.filter, terms });
}

function clearFilter(): void {
  emit('update:filter', { kind: 'all', terms: [] });
}
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-grid-toolbar__popover base-grid-toolbar__popover--filter"
      :style="panelStyle"
      data-toolbar-popover="filter"
    >
      <div class="base-grid-toolbar__popover-head">
        <span class="base-grid-toolbar__popover-label">{{ tGrid('base.grid.filter.matchPrefix') }}</span>
        <CustomSelect
          class="base-grid-toolbar__combinator"
          :model-value="filter.kind"
          :options="combinatorOptions"
          use-portal-to-body
          data-filter-root-kind="true"
          @update:model-value="setRootKind"
        />
      </div>

      <div v-if="filter.terms.length === 0" class="base-grid-toolbar__popover-empty">
        {{ tGrid('base.grid.filter.empty') }}
      </div>

      <div v-else class="base-grid-toolbar__filter-list">
        <template v-for="(term, idx) in filter.terms" :key="idx">
          <div
            v-if="isConditionGroup(term)"
            class="base-grid-toolbar__filter-group"
            data-filter-nested-group="true"
          >
            <div class="base-grid-toolbar__filter-group-head">
              <span class="base-grid-toolbar__popover-label">{{ tGrid('base.grid.filter.groupLabel') }}</span>
              <CustomSelect
                class="base-grid-toolbar__combinator"
                :model-value="term.kind"
                :options="combinatorOptions"
                use-portal-to-body
                @update:model-value="updateGroupKind(idx, $event)"
              />
              <IconButton
                size="xs"
                variant="ghost"
                :label="tGrid('base.grid.filter.removeAria')"
                @click="removeRootTerm(idx)"
              >
                <DeleteIcon />
              </IconButton>
            </div>

            <div class="base-grid-toolbar__filter-group-body">
              <BaseGridFilterConditionRow
                v-for="(child, cIdx) in term.terms"
                :key="cIdx"
                :condition="child"
                :columns="columns"
                :translate="translate"
                @update="updateGroupCondition(idx, cIdx, $event)"
                @remove="removeGroupCondition(idx, cIdx)"
              />
            </div>

            <div class="base-grid-toolbar__filter-group-foot">
              <BaseButton size="sm" variant="ghost" @click="addConditionToGroup(idx)">
                <template #icon><AddIcon /></template>
                {{ tGrid('base.grid.filter.addCondition') }}
              </BaseButton>
            </div>
          </div>

          <BaseGridFilterConditionRow
            v-else
            :condition="term"
            :columns="columns"
            :translate="translate"
            @update="updateRootCondition(idx, $event)"
            @remove="removeRootTerm(idx)"
          />
        </template>
      </div>

      <div class="base-grid-toolbar__popover-foot">
        <div class="base-grid-toolbar__popover-foot-left">
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="columns.length === 0"
            data-filter-add-condition="true"
            @click="addRootCondition"
          >
            <template #icon><AddIcon /></template>
            {{ tGrid('base.grid.filter.addCondition') }}
          </BaseButton>
          <BaseButton
            size="sm"
            variant="ghost"
            :disabled="columns.length === 0"
            data-filter-add-group="true"
            @click="addNestedGroup"
          >
            <template #icon><AddIcon /></template>
            {{ tGrid('base.grid.filter.addGroup') }}
          </BaseButton>
        </div>
        <BaseButton
          v-if="filter.terms.length > 0"
          size="sm"
          variant="ghost"
          data-filter-clear="true"
          @click="clearFilter"
        >
          {{ tGrid('base.grid.toolbar.clearAll') }}
        </BaseButton>
      </div>
    </DropdownPanel>
  </Teleport>
</template>
