<script setup lang="ts">
import type { BaseFilter, BaseSort, BaseView, BaseViewOrder } from '@plugin/base/shared';
import {
  CommandBar,
  CustomTextInput,
  IconButton,
  ToolbarButton,
  ToolbarGroup,
  ToolbarMenuButton,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import {
  AddIcon,
  ArrowSortIcon,
  ChevronIcon,
  CloseIcon,
  CopyIcon,
  DeleteIcon,
  EditIcon,
  EyeIcon,
  FilterIcon,
  GroupListIcon,
  LineSpacingIcon,
  RedoIcon,
  SearchIcon,
  UndoIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, ref, watch } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type {
  BaseGridAssigneeCandidate,
  BaseGridColumn,
  BaseGridDateGroupUnit,
  BaseGridRelationCandidate,
  BaseGridRowHeight,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import { actorIdentityKey } from '../functions/cellValueParsing';
import {
  TOOLBAR_FILTER_ALL_VALUE,
  buildToolbarGroupMenu,
} from '../functions/gridToolbarFilters';
import {
  countFilterConditions,
  isConditionGroup,
  normalizeFilterToBaseFilter,
  type GridFilterSummaryLabelResolvers,
} from '../functions/gridViewQuery';
import type { GridFindToolbarState } from '../orchestration/useGridFind';
import type { GridUndoToolbarState } from '../orchestration/useTableUndoHistory';
import BaseGridColumnsPopover from './BaseGridColumnsPopover.vue';
import BaseGridFilterPopover from './BaseGridFilterPopover.vue';
import BaseGridSortPopover from './BaseGridSortPopover.vue';

export interface GridToolbarBatchSelection {
  readonly count: number;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly busy: boolean;
}

const props = withDefaults(
  defineProps<{
    columns: readonly BaseGridColumn[];
    visibleColumnIds?: readonly string[];
    showAddRecord?: boolean;
    showColumnsButton?: boolean;
    filter?: BaseView['filter'];
    sorts?: readonly BaseSort[];
    group?: BaseView['group'];
    showGroup?: boolean;
    rowHeight?: BaseGridRowHeight;
    undoState?: GridUndoToolbarState;
    findState?: GridFindToolbarState;
    batchSelection?: GridToolbarBatchSelection | null;
    containerId?: string;
    searchRelationTargets?: BaseGridTableSource['searchRelationTargets'];
    listAssigneeCandidates?: BaseGridTableSource['listAssigneeCandidates'];
    translate?: GridTranslateFn;
  }>(),
  {
    visibleColumnIds: undefined,
    showAddRecord: false,
    showColumnsButton: undefined,
    filter: undefined,
    sorts: () => [],
    group: null,
    showGroup: true,
    rowHeight: undefined,
    undoState: undefined,
    findState: () => ({
      open: false,
      query: '',
      loading: false,
      matchCount: 0,
      hasMore: false,
      activeIndex: -1,
      activeFlatRowIndex: null,
      unavailable: false,
    }),
    batchSelection: null,
    containerId: undefined,
    searchRelationTargets: undefined,
    listAssigneeCandidates: undefined,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  addRecord: [];
  'update:filter': [filter: BaseFilter];
  'update:order': [order: BaseViewOrder];
  'update:group': [group: BaseView['group']];
  'update:visibleColumns': [visibleColumns: BaseView['visibleColumns']];
  'update:rowHeight': [rowHeight: BaseGridRowHeight];
  undo: [];
  redo: [];
  'find:open': [];
  'find:close': [];
  'find:query': [text: string];
  'find:next': [];
  'find:prev': [];
  'batch:edit': [];
  'batch:copy': [];
  'batch:delete': [];
  'batch:clear': [];
}>();

const isBatchMode = computed(() => Boolean(props.batchSelection && props.batchSelection.count > 0));

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const toolbarRootRef = ref<HTMLElement | null>(null);
const filterPopoverOpen = ref(false);
const filterAnchorEl = ref<HTMLElement | null>(null);
const filterPopoverRef = ref<{ addConditionForColumn: (columnId: string) => void } | null>(null);
const sortPopoverOpen = ref(false);
const sortAnchorEl = ref<HTMLElement | null>(null);
const columnsPopoverOpen = ref(false);
const columnsAnchorEl = ref<HTMLElement | null>(null);
const findInputRef = ref<{ focus: () => void } | null>(null);

const normalizedFilter = computed(() => normalizeFilterToBaseFilter(props.filter));
const filterCount = computed(() => countFilterConditions(normalizedFilter.value));

// ---------- 关系目标标题与负责人名称缓存（供筛选弹层内嵌套组摘要展示可读名称）----------
const relationLabelMap = ref<Readonly<Record<string, string>>>({});
const assigneeLabelMap = ref<Readonly<Record<string, string>>>({});
const loadedRelationLabelCols = new Set<string>();
let loadedAssigneeLabelsContainerId: string | null = null;
let summaryLabelLoadGen = 0;

function cacheRelationLabels(columnId: string, items: readonly BaseGridRelationCandidate[]): void {
  if (items.length === 0) return;
  const next = { ...relationLabelMap.value };
  let changed = false;
  for (const item of items) {
    const key = `${columnId}:${item.kind}:${item.id}`;
    if (item.title && next[key] !== item.title) {
      next[key] = item.title;
      changed = true;
    }
  }
  if (changed) relationLabelMap.value = next;
}

function cacheAssigneeLabels(items: readonly BaseGridAssigneeCandidate[]): void {
  if (items.length === 0) return;
  const next = { ...assigneeLabelMap.value };
  let changed = false;
  for (const item of items) {
    const key = actorIdentityKey(item.actor);
    if (item.label && next[key] !== item.label) {
      next[key] = item.label;
      changed = true;
    }
  }
  if (changed) assigneeLabelMap.value = next;
}

const summaryLabelResolvers = computed<GridFilterSummaryLabelResolvers>(() => {
  const relMap = relationLabelMap.value;
  const actorMap = assigneeLabelMap.value;
  return {
    resolveRelationTargetLabel: (columnId, target) => relMap[`${columnId}:${target.kind}:${target.id}`],
    resolveAssigneeLabel: actor => actorMap[actorIdentityKey(actor)],
  };
});

async function hydrateFilterSummaryLabels(): Promise<void> {
  const containerId = props.containerId;
  if (!containerId) return;
  const myGen = summaryLabelLoadGen;
  const allTerms = normalizedFilter.value.terms.flatMap(term =>
    isConditionGroup(term) ? term.terms : [term]
  );

  const relationColIds = new Set<string>();
  let needsAssignees = false;
  for (const term of allTerms) {
    if (term.kind === 'references') {
      const key = `${term.fieldId}:${term.target.kind}:${term.target.id}`;
      if (!relationLabelMap.value[key]) relationColIds.add(term.fieldId);
    } else if (term.kind === 'actor_is') {
      const key = actorIdentityKey(term.actor);
      if (!assigneeLabelMap.value[key]) needsAssignees = true;
    }
  }

  if (
    needsAssignees &&
    props.listAssigneeCandidates &&
    loadedAssigneeLabelsContainerId !== containerId
  ) {
    loadedAssigneeLabelsContainerId = containerId;
    try {
      const items = await props.listAssigneeCandidates(containerId);
      if (myGen === summaryLabelLoadGen) cacheAssigneeLabels(items);
    } catch {
      if (loadedAssigneeLabelsContainerId === containerId) {
        loadedAssigneeLabelsContainerId = null;
      }
    }
  }

  if (relationColIds.size > 0 && props.searchRelationTargets) {
    const colById = new Map(props.columns.map(col => [col.id, col]));
    for (const columnId of relationColIds) {
      const loadKey = `${containerId}:${columnId}`;
      if (loadedRelationLabelCols.has(loadKey)) continue;
      loadedRelationLabelCols.add(loadKey);
      const col = colById.get(columnId);
      try {
        const items = await props.searchRelationTargets({
          containerId,
          columnId,
          targetTableId: col?.targetTableId,
          query: '',
        });
        if (myGen === summaryLabelLoadGen) cacheRelationLabels(columnId, items);
      } catch {
        loadedRelationLabelCols.delete(loadKey);
      }
    }
  }
}

watch(
  () => props.containerId,
  () => {
    summaryLabelLoadGen += 1;
    relationLabelMap.value = {};
    assigneeLabelMap.value = {};
    loadedRelationLabelCols.clear();
    loadedAssigneeLabelsContainerId = null;
  }
);

watch(
  () => [
    props.containerId,
    props.searchRelationTargets,
    props.listAssigneeCandidates,
    normalizedFilter.value,
  ] as const,
  () => {
    void hydrateFilterSummaryLabels();
  },
  { immediate: true, deep: true }
);

const groupMenu = computed(() =>
  buildToolbarGroupMenu(props.columns, props.group, props.translate)
);
const activeGroupColumn = computed(() =>
  props.group ? props.columns.find(col => col.id === props.group?.columnId) ?? null : null
);
const showGroupDateUnit = computed(
  () =>
    props.showGroup &&
    Boolean(
      props.group &&
        activeGroupColumn.value &&
        (activeGroupColumn.value.type === 'date' || activeGroupColumn.value.type === 'datetime')
    )
);
const activeGroupDateUnit = computed<BaseGridDateGroupUnit>(
  () => props.group?.dateUnit ?? 'day'
);
const groupDateUnitOptions = computed<readonly CustomSelectOption<BaseGridDateGroupUnit>[]>(() => [
  { value: 'day', text: tGrid('base.grid.group.dateUnitDay') },
  { value: 'week', text: tGrid('base.grid.group.dateUnitWeek') },
  { value: 'month', text: tGrid('base.grid.group.dateUnitMonth') },
]);
const groupDateUnitButtonText = computed(() => {
  if (activeGroupDateUnit.value === 'week') return tGrid('base.grid.group.dateUnitWeek');
  if (activeGroupDateUnit.value === 'month') return tGrid('base.grid.group.dateUnitMonth');
  return tGrid('base.grid.group.dateUnitDay');
});
const groupButtonTooltip = computed(() => {
  if (!props.group) return groupMenu.value.label;
  if (showGroupDateUnit.value) {
    return tGrid('base.grid.toolbar.groupActiveDateUnitAria', {
      text: groupMenu.value.activeText,
      unit: groupDateUnitButtonText.value,
    });
  }
  return groupMenu.value.activeText;
});

const sortCount = computed(() => props.sorts.length);
const shouldShowColumnsButton = computed(
  () => (props.showColumnsButton ?? props.visibleColumnIds !== undefined) && props.columns.length > 0
);
const effectiveVisibleColumnIds = computed<readonly string[]>(
  () => props.visibleColumnIds ?? props.columns.map(col => col.id)
);
const hiddenColumnCount = computed(() => {
  const visibleSet = new Set(effectiveVisibleColumnIds.value);
  return props.columns.filter(col => !visibleSet.has(col.id)).length;
});

const filterButtonTooltip = computed(() =>
  filterCount.value > 0
    ? tGrid('base.grid.toolbar.filterActiveAria', { count: filterCount.value })
    : tGrid('base.grid.toolbar.filter')
);
const sortButtonTooltip = computed(() =>
  sortCount.value > 0
    ? tGrid('base.grid.toolbar.sortActiveAria', { count: sortCount.value })
    : tGrid('base.grid.toolbar.sort')
);

const rowHeightOptions = computed<readonly CustomSelectOption<BaseGridRowHeight>[]>(() => [
  { value: 36, text: tGrid('base.grid.toolbar.rowHeightShort') },
  { value: 56, text: tGrid('base.grid.toolbar.rowHeightMedium') },
  { value: 88, text: tGrid('base.grid.toolbar.rowHeightTall') },
  { value: 128, text: tGrid('base.grid.toolbar.rowHeightExtraTall') },
]);

const rowHeightButtonTooltip = computed(() => {
  const shortLabel =
    props.rowHeight === 128
      ? tGrid('base.grid.toolbar.rowHeightExtraTall')
      : props.rowHeight === 88
        ? tGrid('base.grid.toolbar.rowHeightTall')
        : props.rowHeight === 56
          ? tGrid('base.grid.toolbar.rowHeightMedium')
          : tGrid('base.grid.toolbar.rowHeightShort');
  return tGrid('base.grid.toolbar.rowHeightActive', { label: shortLabel });
});

function onRowHeightSelect(nextHeight: BaseGridRowHeight): void {
  if (nextHeight === props.rowHeight) return;
  emit('update:rowHeight', nextHeight);
}

// 快捷键（如 Cmd/Ctrl+F）直接拉起表内查找时，同步把焦点移入查找输入框。
watch(
  () => [props.findState.open, props.findState.focusNonce ?? 0] as const,
  ([open]) => {
    if (!open) return;
    closeFilterPopover();
    closeSortPopover();
    closeColumnsPopover();
    void nextTick(() => {
      findInputRef.value?.focus();
    });
  }
);

const findCounterText = computed(() => {
  if (!props.findState.query.trim()) return '';
  if (props.findState.matchCount === 0) return tGrid('base.grid.find.noMatches');
  const current = props.findState.activeIndex >= 0 ? props.findState.activeIndex + 1 : 1;
  return formatGridMessage(
    props.translate,
    props.findState.hasMore ? 'base.grid.find.counterMore' : 'base.grid.find.counter',
    { current, total: props.findState.matchCount }
  );
});

function onGroupSelect(columnId: string): void {
  if (columnId === TOOLBAR_FILTER_ALL_VALUE) {
    emit('update:group', null);
    return;
  }
  const col = props.columns.find(item => item.id === columnId);
  if (col?.type === 'date' || col?.type === 'datetime') {
    emit('update:group', {
      columnId,
      dateUnit: props.group?.columnId === columnId ? activeGroupDateUnit.value : 'day',
    });
    return;
  }
  emit('update:group', { columnId });
}

function onGroupDateUnitSelect(dateUnit: BaseGridDateGroupUnit): void {
  if (!props.group) return;
  if (props.group.dateUnit === dateUnit) return;
  emit('update:group', { columnId: props.group.columnId, dateUnit });
}

function toggleFilterPopover(event: MouseEvent): void {
  if (filterPopoverOpen.value) {
    filterPopoverOpen.value = false;
    filterAnchorEl.value = null;
    return;
  }
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!target) return;
  closeSortPopover();
  closeColumnsPopover();
  filterAnchorEl.value = target;
  filterPopoverOpen.value = true;
}

function closeFilterPopover(): void {
  filterPopoverOpen.value = false;
  filterAnchorEl.value = null;
}

function openFilterForColumn(columnId: string): void {
  const anchor =
    toolbarRootRef.value?.querySelector<HTMLElement>('[data-toolbar-trigger="filter"]') ??
    toolbarRootRef.value;
  if (!anchor) return;
  closeSortPopover();
  closeColumnsPopover();
  filterAnchorEl.value = anchor;
  filterPopoverOpen.value = true;
  void nextTick(() => {
    filterPopoverRef.value?.addConditionForColumn(columnId);
  });
}

function toggleSortPopover(event: MouseEvent): void {
  if (sortPopoverOpen.value) {
    sortPopoverOpen.value = false;
    sortAnchorEl.value = null;
    return;
  }
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!target) return;
  closeFilterPopover();
  closeColumnsPopover();
  sortAnchorEl.value = target;
  sortPopoverOpen.value = true;
}

function closeSortPopover(): void {
  sortPopoverOpen.value = false;
  sortAnchorEl.value = null;
}

function toggleColumnsPopover(event: MouseEvent): void {
  if (columnsPopoverOpen.value) {
    columnsPopoverOpen.value = false;
    columnsAnchorEl.value = null;
    return;
  }
  const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!target) return;
  closeFilterPopover();
  closeSortPopover();
  columnsAnchorEl.value = target;
  columnsPopoverOpen.value = true;
}

function closeColumnsPopover(): void {
  columnsPopoverOpen.value = false;
  columnsAnchorEl.value = null;
}

defineExpose({
  openFilterForColumn,
});

function toggleFindBar(): void {
  if (props.findState.open) {
    emit('find:close');
    return;
  }
  closeFilterPopover();
  closeSortPopover();
  closeColumnsPopover();
  emit('find:open');
  void nextTick(() => {
    findInputRef.value?.focus();
  });
}

function onFindKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.shiftKey) emit('find:prev');
    else emit('find:next');
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('find:close');
  }
}
</script>

<template>
  <div ref="toolbarRootRef" class="base-grid-toolbar" data-base-grid-toolbar="true">
    <CommandBar
      :aria-label="
        isBatchMode ? tGrid('base.grid.batch.barAria') : tGrid('base.grid.toolbar.aria')
      "
      class="base-grid-toolbar__bar"
      :class="{ 'base-grid-toolbar__bar--batch': isBatchMode }"
      :data-batch-action-bar="isBatchMode ? 'true' : undefined"
    >
      <template v-if="isBatchMode && batchSelection">
        <ToolbarGroup>
          <span class="base-grid-toolbar__batch-count" data-batch-selected-count="true">
            {{ tGrid('base.grid.batch.selectedCount', { count: batchSelection.count }) }}
          </span>
        </ToolbarGroup>

        <ToolbarGroup class="base-grid-toolbar__rest">
          <div class="base-grid-toolbar__view-controls">
            <ToolbarButton
              v-if="batchSelection.canEdit"
              :disabled="batchSelection.busy"
              :label="tGrid('base.grid.batch.edit')"
              data-linnya-tooltip-placement="top"
              data-batch-action="edit"
              @click="emit('batch:edit')"
            >
              <EditIcon class="base-grid-toolbar__btn-icon" />
              <span class="base-grid-toolbar__btn-text">
                {{ tGrid('base.grid.batch.edit') }}
              </span>
            </ToolbarButton>

            <ToolbarButton
              :disabled="batchSelection.busy"
              :label="tGrid('base.grid.batch.copy')"
              data-linnya-tooltip-placement="top"
              data-batch-action="copy"
              @click="emit('batch:copy')"
            >
              <CopyIcon class="base-grid-toolbar__btn-icon" />
              <span class="base-grid-toolbar__btn-text">
                {{ tGrid('base.grid.batch.copy') }}
              </span>
            </ToolbarButton>

            <ToolbarButton
              v-if="batchSelection.canDelete"
              class="base-grid-toolbar__danger-btn"
              :disabled="batchSelection.busy"
              :label="tGrid('base.grid.batch.delete')"
              data-linnya-tooltip-placement="top"
              data-batch-action="delete"
              @click="emit('batch:delete')"
            >
              <DeleteIcon class="base-grid-toolbar__btn-icon" />
              <span class="base-grid-toolbar__btn-text">
                {{ tGrid('base.grid.batch.delete') }}
              </span>
            </ToolbarButton>
          </div>

          <div class="base-grid-toolbar__right">
            <ToolbarButton
              :disabled="batchSelection.busy"
              :label="tGrid('base.grid.batch.clearAria')"
              data-linnya-tooltip-placement="top"
              data-batch-action="clear"
              @click="emit('batch:clear')"
            >
              <CloseIcon class="base-grid-toolbar__btn-icon" />
            </ToolbarButton>
          </div>
        </ToolbarGroup>
      </template>

      <template v-else>
      <ToolbarGroup v-if="showAddRecord">
        <ToolbarButton
          :label="tGrid('base.grid.toolbar.addRecordAria')"
          data-linnya-tooltip-placement="top"
          data-toolbar-trigger="add-record"
          @click="emit('addRecord')"
        >
          <AddIcon class="base-grid-toolbar__btn-icon" />
          <span class="base-grid-toolbar__btn-text">
            {{ tGrid('base.grid.toolbar.addRecord') }}
          </span>
        </ToolbarButton>
      </ToolbarGroup>

      <ToolbarGroup class="base-grid-toolbar__rest">
        <div class="base-grid-toolbar__view-controls">
          <ToolbarButton
            v-if="shouldShowColumnsButton"
            :active="columnsPopoverOpen || hiddenColumnCount > 0"
            :label="tGrid('base.grid.toolbar.columns')"
            data-linnya-tooltip-placement="top"
            data-toolbar-trigger="columns"
            @click="toggleColumnsPopover"
          >
            <EyeIcon :visible="true" class="base-grid-toolbar__btn-icon" />
            <span class="base-grid-toolbar__btn-text">
              {{ tGrid('base.grid.toolbar.columns') }}
            </span>
            <span
              v-if="hiddenColumnCount > 0"
              class="base-grid-toolbar__badge"
              data-toolbar-badge="columns"
            >
              {{ effectiveVisibleColumnIds.length }}/{{ columns.length }}
            </span>
          </ToolbarButton>

          <ToolbarButton
            :active="filterPopoverOpen || filterCount > 0"
            :label="filterButtonTooltip"
            data-linnya-tooltip-placement="top"
            data-toolbar-trigger="filter"
            @click="toggleFilterPopover"
          >
            <FilterIcon class="base-grid-toolbar__btn-icon" />
            <span class="base-grid-toolbar__btn-text">
              {{ tGrid('base.grid.toolbar.filter') }}
            </span>
            <span
              v-if="filterCount > 0"
              class="base-grid-toolbar__badge"
              data-toolbar-badge="filter"
            >
              {{ filterCount }}
            </span>
          </ToolbarButton>

          <ToolbarMenuButton
            v-if="showGroup"
            :label="groupButtonTooltip"
            :active="Boolean(group)"
            :arrow="false"
            :model-value="groupMenu.modelValue"
            :options="groupMenu.options"
            :show-selected-checkmark="true"
            min-width="180px"
            data-toolbar-group-menu="true"
            @select="onGroupSelect"
          >
            <GroupListIcon class="base-grid-toolbar__btn-icon" />
            <span class="base-grid-toolbar__btn-text">{{ groupMenu.activeText }}</span>
          </ToolbarMenuButton>

          <ToolbarMenuButton
            v-if="showGroupDateUnit"
            :label="tGrid('base.grid.group.dateUnitAria')"
            :arrow="false"
            :model-value="activeGroupDateUnit"
            :options="groupDateUnitOptions"
            :show-selected-checkmark="true"
            min-width="112px"
            data-toolbar-group-date-unit="true"
            @select="onGroupDateUnitSelect"
          >
            <span class="base-grid-toolbar__btn-text">{{ groupDateUnitButtonText }}</span>
          </ToolbarMenuButton>

          <ToolbarButton
            :active="sortPopoverOpen || sortCount > 0"
            :label="sortButtonTooltip"
            data-linnya-tooltip-placement="top"
            data-toolbar-trigger="sort"
            @click="toggleSortPopover"
          >
            <ArrowSortIcon direction="both" class="base-grid-toolbar__btn-icon" />
            <span class="base-grid-toolbar__btn-text">
              {{ tGrid('base.grid.toolbar.sort') }}
            </span>
            <span v-if="sortCount > 0" class="base-grid-toolbar__badge" data-toolbar-badge="sort">
              {{ sortCount }}
            </span>
          </ToolbarButton>

          <ToolbarMenuButton
            v-if="rowHeight !== undefined"
            :label="rowHeightButtonTooltip"
            :arrow="false"
            :model-value="rowHeight"
            :options="rowHeightOptions"
            :show-selected-checkmark="true"
            min-width="120px"
            data-toolbar-row-height="true"
            @select="onRowHeightSelect"
          >
            <LineSpacingIcon class="base-grid-toolbar__btn-icon" />
            <span class="base-grid-toolbar__btn-text">
              {{ tGrid('base.grid.toolbar.rowHeight') }}
            </span>
          </ToolbarMenuButton>
        </div>

        <div class="base-grid-toolbar__right">
          <template v-if="undoState">
            <ToolbarButton
              :disabled="!undoState.canUndo || undoState.busy"
              :label="tGrid('base.grid.toolbar.undoAria')"
              data-linnya-tooltip-placement="top"
              data-toolbar-trigger="undo"
              @click="emit('undo')"
            >
              <UndoIcon class="base-grid-toolbar__btn-icon" />
            </ToolbarButton>
            <ToolbarButton
              :disabled="!undoState.canRedo || undoState.busy"
              :label="tGrid('base.grid.toolbar.redoAria')"
              data-linnya-tooltip-placement="top"
              data-toolbar-trigger="redo"
              @click="emit('redo')"
            >
              <RedoIcon class="base-grid-toolbar__btn-icon" />
            </ToolbarButton>
          </template>

          <div
            v-if="findState.open && !findState.unavailable"
            class="base-grid-toolbar__find"
            data-toolbar-find-bar="true"
            @keydown="onFindKeydown"
          >
            <CustomTextInput
              control-class="base-table-text-control"
              ref="findInputRef"
              class="base-grid-toolbar__find-input"
              size="compact"
              :model-value="findState.query"
              :placeholder="tGrid('base.grid.find.placeholder')"
              data-toolbar-find-input="true"
              @update:model-value="emit('find:query', $event)"
            />
            <span
              v-if="findCounterText"
              class="base-grid-toolbar__find-counter"
              data-toolbar-find-counter="true"
            >
              {{ findCounterText }}
            </span>
            <IconButton
              size="xs"
              variant="ghost"
              :disabled="findState.matchCount === 0"
              :label="tGrid('base.grid.find.prevAria')"
              data-linnya-tooltip-placement="top"
              data-toolbar-find-prev="true"
              @click="emit('find:prev')"
            >
              <ChevronIcon direction="up" />
            </IconButton>
            <IconButton
              size="xs"
              variant="ghost"
              :disabled="findState.matchCount === 0"
              :label="tGrid('base.grid.find.nextAria')"
              data-linnya-tooltip-placement="top"
              data-toolbar-find-next="true"
              @click="emit('find:next')"
            >
              <ChevronIcon direction="down" />
            </IconButton>
            <IconButton
              size="xs"
              variant="ghost"
              :label="tGrid('base.grid.find.closeAria')"
              data-linnya-tooltip-placement="top"
              data-toolbar-find-close="true"
              @click="emit('find:close')"
            >
              <CloseIcon />
            </IconButton>
          </div>

          <ToolbarButton
            v-else-if="!findState.unavailable"
            :label="tGrid('base.grid.toolbar.findAria')"
            data-linnya-tooltip-placement="top"
            data-toolbar-trigger="find"
            @click="toggleFindBar"
          >
            <SearchIcon class="base-grid-toolbar__btn-icon" />
            <span class="base-grid-toolbar__btn-text">
              {{ tGrid('base.grid.toolbar.find') }}
            </span>
          </ToolbarButton>
        </div>
      </ToolbarGroup>
      </template>
    </CommandBar>
    <div v-if="undoState?.conflict" class="base-table__operation" role="alert">
      {{ undoState.conflict.message }}
      <IconButton size="xs" variant="ghost" :label="tGrid('base.grid.action.close')" @click="undoState.conflict.dismiss">
        <CloseIcon />
      </IconButton>
    </div>

    <BaseGridFilterPopover
      v-if="filterPopoverOpen && filterAnchorEl"
      ref="filterPopoverRef"
      :anchor-el="filterAnchorEl"
      :columns="columns"
      :filter="normalizedFilter"
      :container-id="containerId"
      :search-relation-targets="searchRelationTargets"
      :list-assignee-candidates="listAssigneeCandidates"
      :label-resolvers="summaryLabelResolvers"
      :translate="translate"
      @update:filter="emit('update:filter', $event)"
      @cache-relation-labels="cacheRelationLabels"
      @cache-assignee-labels="cacheAssigneeLabels"
      @close="closeFilterPopover"
    />

    <BaseGridColumnsPopover
      v-if="columnsPopoverOpen && columnsAnchorEl"
      :anchor-el="columnsAnchorEl"
      :columns="columns"
      :visible-column-ids="effectiveVisibleColumnIds"
      :translate="translate"
      @update:visible-columns="emit('update:visibleColumns', $event)"
      @close="closeColumnsPopover"
    />

    <BaseGridSortPopover
      v-if="sortPopoverOpen && sortAnchorEl"
      :anchor-el="sortAnchorEl"
      :columns="columns"
      :sorts="sorts"
      :translate="translate"
      @update:order="emit('update:order', $event)"
      @close="closeSortPopover"
    />
  </div>
</template>
