<script setup lang="ts">
import { formatCardField } from '../../grid';
import { isEditableEventTarget } from '../../../shared/functions/isEditableEventTarget';
import { useAgentReviewMarker } from '../../agentReview';
import type { BaseView, BaseWindowRow } from '@plugin/base/shared';
import { BaseButton, IconButton, NotificationBar, TagChip } from '@linnya/renderer-ui';
import {
  ChevronIcon,
  ClockIcon,
  CloseIcon,
  ImageIcon,
  MoreIcon,
  ProgressCircleIcon,
  SubtractCircleIcon,
} from '@linnya/renderer-ui/icons';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  BaseGridCellDisplay,
  BaseGridCellSourceBadge,
  BaseGridRowMenu,
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  countFilterConditions,
  executeRecordRowAction,
  formatGridMessage,
  formatGroupHeaderPresentation,
  isChoiceDisplayColumnType,
  isColumnGroupable,
  resolveCellEditorRegistration,
  resolveColumnChoiceDisplay,
  resolveRowActionAvailability,
  resolveVisibleCardFields,
  useGridFind,
  useGridGrouping,
  useTableUndoHistory,
  type BaseGridColumn,
  type BaseGridDateGroupUnit,
  type BaseGridTableSource,
  type GridCellEditorRegistration,
  type GridCellEditorRegistry,
  type GridGroupSection,
  type GridRecordActionId,
  type GridRowMenuActionId,
  type GridRowMenuAnchor,
  type GridTranslateFn,
  type ResolvedCardFields,
  useFloatingNoticeLift,
} from '../../grid';
import {
  defaultGalleryTranslate,
  formatGalleryMessage,
  type GalleryMessageKey,
} from '../definitions/galleryMessages';
import type { BaseGalleryExposedHandle, BaseGalleryScrollMetrics } from '../definitions/galleryTypes';
import {
  GALLERY_CARD_GAP_PX,
  computeGalleryCardRowPitch,
  computeGalleryColumnsPerRow,
  computeGalleryVirtualWindow,
  computeGroupedGalleryVirtualWindow,
  extractGalleryCoverAsset,
} from '../functions/galleryModel';
import { useGalleryRuntime } from '../orchestration/useGalleryRuntime';
import BaseGalleryConfigBar from './BaseGalleryConfigBar.vue';

const VIEWPORT_HORIZONTAL_PADDING_PX = 32;

const reviewMarker = useAgentReviewMarker();

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns: readonly BaseGridColumn[];
    coverColumnId?: string | null;
    groupColumnId?: string | null;
    groupDateUnit?: BaseGridDateGroupUnit;
    collapsedGroupKeys?: readonly string[];
    cardColumnIds?: readonly string[];
    editorRegistry?: GridCellEditorRegistry;
    prefetchEnabled?: boolean;
    showConfigBar?: boolean;
    /** 表格页底部的 Agent 审阅条；卡片操作提示与它放不开时抬到它上方。 */
    bottomOverlay?: HTMLElement | null;
    translate?: GridTranslateFn;
  }>(),
  {
    coverColumnId: undefined,
    groupColumnId: undefined,
    groupDateUnit: undefined,
    collapsedGroupKeys: undefined,
    cardColumnIds: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    prefetchEnabled: true,
    showConfigBar: true,
    bottomOverlay: null,
    translate: defaultGalleryTranslate,
  }
);

// 卡片操作提示与表格页的 Agent 审阅条同在底部：放不开时提示抬到审阅条上方（规则见 grid 的 floatingNoticeLift）。
const noticeLayer = shallowRef<HTMLElement | null>(null);
useFloatingNoticeLift({ review: () => props.bottomOverlay, layer: () => noticeLayer.value });

const emit = defineEmits<{
  openRowDetail: [rowId: string];
  'update:coverColumnId': [columnId: string | null];
  'update:group': [group: BaseView['group']];
  'update:collapsedGroupKeys': [keys: readonly string[]];
  'update:cardColumnIds': [columnIds: readonly string[]];
  clearFilter: [];
}>();

function tGallery(
  key: GalleryMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGalleryMessage(props.translate, key, params);
}

const runtime = useGalleryRuntime({
  table: computed(() => props.table),
  columns: computed(() => props.columns),
  coverColumnId: computed(() => props.coverColumnId),
  cardColumnIds: computed(() => props.cardColumnIds),
  prefetchEnabled: computed(() => props.prefetchEnabled),
});

const localGroupColumnId = shallowRef<string | null>(null);

watch(
  () => [props.table.containerId, props.table.viewId],
  () => {
    localGroupColumnId.value = null;
  }
);

const hasGroupsPort = computed(() => typeof props.table.source.groups === 'function');
const groupableColumns = computed(() => props.columns.filter(col => isColumnGroupable(col.type)));

const effectiveGroupColumnId = computed<string | undefined>(() => {
  const requested =
    props.groupColumnId !== undefined
      ? props.groupColumnId
      : props.table.groupColumnId !== undefined
        ? props.table.groupColumnId
        : localGroupColumnId.value;
  if (!requested) return undefined;
  return groupableColumns.value.some(col => col.id === requested) ? requested : undefined;
});

const activeGroupColumn = computed<BaseGridColumn | null>(() => {
  const id = effectiveGroupColumnId.value;
  return id ? (groupableColumns.value.find(col => col.id === id) ?? null) : null;
});

const effectiveGroupDateUnit = computed<BaseGridDateGroupUnit | undefined>(
  () => props.groupDateUnit ?? props.table.groupDateUnit
);

function handleSelectGroupColumn(columnId: string | null): void {
  if (props.groupColumnId === undefined) {
    localGroupColumnId.value = columnId;
  }
  if (!columnId) {
    emit('update:group', null);
    return;
  }
  const col = groupableColumns.value.find(c => c.id === columnId);
  const dateUnit =
    col && (col.type === 'date' || col.type === 'datetime')
      ? (effectiveGroupDateUnit.value ?? 'day')
      : undefined;
  emit('update:group', dateUnit ? { columnId, dateUnit } : { columnId });
}

const grouping = useGridGrouping({
  source: computed(() => props.table.source),
  containerId: computed(() => props.table.containerId),
  viewId: computed(() => props.table.viewId ?? props.table.source.layoutTarget?.viewId ?? null),
  filter: computed(() => props.table.filter),
  sorts: computed(() => props.table.sorts ?? []),
  groupColumnId: effectiveGroupColumnId,
  groupColumn: computed(() => activeGroupColumn.value ?? undefined),
  groupDateUnit: effectiveGroupDateUnit,
  collapsedGroupKeys: computed(() => props.collapsedGroupKeys),
  onCollapsedGroupKeysChange: keys => emit('update:collapsedGroupKeys', keys),
  prefetchEnabled: computed(() => props.prefetchEnabled),
});

const isGrouped = computed(() => grouping.isGrouped.value);

const viewportRef = ref<HTMLDivElement | null>(null);
const viewportWidth = shallowRef(1024);
const viewportHeight = shallowRef(640);
const scrollTop = shallowRef(0);
let resizeObserver: ResizeObserver | null = null;

const hasLoadedCoverInRows = shallowRef(false);
const hasCover = computed(() => {
  if (runtime.activeCoverColumn.value === null) return false;
  if (runtime.coverStatsFilled.value !== null) {
    return runtime.coverStatsFilled.value > 0;
  }
  return hasLoadedCoverInRows.value;
});
const columnsPerRow = computed(() =>
  computeGalleryColumnsPerRow(Math.max(0, viewportWidth.value - VIEWPORT_HORIZONTAL_PADDING_PX))
);
const pitch = computed(() =>
  computeGalleryCardRowPitch(hasCover.value, runtime.cardColumns.value.length)
);

const virtualWindow = computed(() =>
  computeGalleryVirtualWindow({
    totalRows: runtime.totalRows.value,
    columnsPerRow: columnsPerRow.value,
    rowPitch: pitch.value.rowPitch,
    viewportHeight: viewportHeight.value,
    physicalScrollTop: scrollTop.value,
    overscanRows: 3,
  })
);

const groupedVirtualWindow = computed(() =>
  computeGroupedGalleryVirtualWindow({
    sections: grouping.sections.value,
    columnsPerRow: columnsPerRow.value,
    rowPitch: pitch.value.rowPitch,
    viewportHeight: viewportHeight.value,
    physicalScrollTop: scrollTop.value,
    overscanRows: 2,
  })
);

const trackPhysicalHeight = computed(() =>
  isGrouped.value
    ? groupedVirtualWindow.value.physicalTotalHeight
    : virtualWindow.value.physicalTotalHeight
);

const hasActiveFilter = computed(() => countFilterConditions(props.table.filter) > 0);

const isEmptyGallery = computed(() => {
  if (isGrouped.value) {
    return !grouping.loadingGroups.value && grouping.sections.value.length === 0;
  }
  return !runtime.loading.value && runtime.totalRows.value === 0;
});

interface RenderedGalleryCard {
  readonly recordIndex: number;
  readonly row: BaseWindowRow | undefined;
  readonly coverUrl: string | null;
  readonly coverTotalCount: number;
  readonly fields: ResolvedCardFields;
}

function buildRenderedCard(recordIndex: number, row: BaseWindowRow | undefined): RenderedGalleryCard {
  const coverCol = runtime.activeCoverColumn.value;
  const resolveAssetUrl = props.table.resolveAssetUrl;
  let coverUrl: string | null = null;
  let coverTotalCount = 0;
  if (row && coverCol) {
    const extracted = extractGalleryCoverAsset(row.cells[coverCol.id]);
    coverTotalCount = extracted.totalCount;
    if (extracted.assetId && resolveAssetUrl) {
      coverUrl = resolveAssetUrl(extracted.assetId);
    }
  }
  const fields = resolveVisibleCardFields({
    row,
    columns: runtime.cardColumns.value,
    editorRegistry: props.editorRegistry,
    translate: props.translate,
  });
  return { recordIndex, row, coverUrl, coverTotalCount, fields };
}

const renderedRows = computed(() => {
  void runtime.revision.value;
  return virtualWindow.value.rowSlots.map(slot => {
    const items: RenderedGalleryCard[] = [];
    for (let offset = 0; offset < slot.recordCount; offset += 1) {
      const recordIndex = slot.firstRecordIndex + offset;
      items.push(buildRenderedCard(recordIndex, runtime.getRow(recordIndex)));
    }
    return {
      gridRowIndex: slot.gridRowIndex,
      physicalTop: slot.physicalTop,
      items,
    };
  });
});

const groupChoiceDisplay = computed(() =>
  activeGroupColumn.value && isChoiceDisplayColumnType(activeGroupColumn.value.type)
    ? resolveColumnChoiceDisplay(activeGroupColumn.value)
    : null
);

const renderedGroupedSlots = computed(() => {
  void grouping.revision.value;
  const col = activeGroupColumn.value ?? undefined;
  return groupedVirtualWindow.value.slots.map(slot => {
    if (slot.kind === 'group-header') {
      const presentation = formatGroupHeaderPresentation(
        slot.section.key,
        col,
        props.translate,
        slot.section.label,
        effectiveGroupDateUnit.value
      );
      return {
        kind: 'group-header' as const,
        key: slot.key,
        section: slot.section,
        presentation,
        physicalTop: slot.physicalTop,
      };
    }
    const items: RenderedGalleryCard[] = [];
    for (let offset = 0; offset < slot.recordCount; offset += 1) {
      const flatIndex = slot.firstFlatIndex + offset;
      const row = grouping.getDataRow(flatIndex);
      items.push(buildRenderedCard(flatIndex, row));
    }
    return {
      kind: 'card-row' as const,
      key: slot.key,
      section: slot.section,
      physicalTop: slot.physicalTop,
      items,
    };
  });
});

watch(
  [() => runtime.reloadToken.value, () => runtime.activeCoverColumn.value?.id, isGrouped],
  () => {
    hasLoadedCoverInRows.value = false;
  }
);

watch(
  [renderedRows, renderedGroupedSlots, isGrouped, () => runtime.activeCoverColumn.value?.id],
  () => {
    if (!runtime.activeCoverColumn.value) {
      hasLoadedCoverInRows.value = false;
      return;
    }
    if (hasLoadedCoverInRows.value) return;
    if (isGrouped.value) {
      for (const slot of renderedGroupedSlots.value) {
        if (slot.kind !== 'card-row') continue;
        if (slot.items.some(card => card.coverTotalCount > 0)) {
          hasLoadedCoverInRows.value = true;
          return;
        }
      }
      return;
    }
    for (const rowSlot of renderedRows.value) {
      if (rowSlot.items.some(card => card.coverTotalCount > 0)) {
        hasLoadedCoverInRows.value = true;
        return;
      }
    }
  },
  { immediate: true }
);

function syncViewportDemand(): void {
  if (isGrouped.value) {
    const win = groupedVirtualWindow.value;
    if (win.renderLastFlat < win.renderFirstFlat) return;
    grouping.syncViewport({
      visibleFirst: win.visibleFirstFlat,
      visibleLast: win.visibleLastFlat,
      renderFirst: win.renderFirstFlat,
      renderLast: win.renderLastFlat,
      columnIds: runtime.requestedColumnIds.value,
    });
    return;
  }
  const win = virtualWindow.value;
  if (win.renderLastRecord < win.renderFirstRecord) return;
  runtime.syncViewport({
    visibleFirst: win.visibleFirstRecord,
    visibleLast: win.visibleLastRecord,
    renderFirst: win.renderFirstRecord,
    renderLast: win.renderLastRecord,
  });
}

function onScroll(): void {
  const el = viewportRef.value;
  if (!el) return;
  scrollTop.value = el.scrollTop;
}

function getRegistration(column: BaseGridColumn): GridCellEditorRegistration {
  return resolveCellEditorRegistration(props.editorRegistry, column.type);
}

function isRichDisplay(reg: GridCellEditorRegistration): boolean {
  const kind = reg.displayKind;
  return kind !== undefined && kind !== 'text' && kind !== 'number';
}

function formatCardTitle(row: BaseWindowRow | undefined): string {
  if (!row) return tGallery('base.gallery.loadingCard');
  const col = runtime.titleColumn.value;
  if (!col) return row.rowId;
  const reg = getRegistration(col);
  const text = reg
    .formatDisplay(row.cells[col.id], {
      column: col,
      presentationText: row.presentation?.[col.id]?.text,
      translate: props.translate,
    })
    .trim();
  return text || tGallery('base.gallery.emptyCardTitle');
}

function formatFieldPlain(row: BaseWindowRow, column: BaseGridColumn): string {
  return formatCardField(row, column, getRegistration(column), props.translate);
}

function scrollToRow(rowIndex: number): void {
  const el = viewportRef.value;
  const total = runtime.totalRows.value;
  if (!el || total <= 0) return;
  const clamped = Math.max(0, Math.min(total - 1, Math.floor(rowIndex)));
  const gridRow = Math.floor(clamped / columnsPerRow.value);
  const logicalRowTop = gridRow * pitch.value.rowPitch;
  const safeViewport = Math.max(pitch.value.rowPitch, viewportHeight.value);
  const win = virtualWindow.value;

  if (win.isScaled) {
    const logicalMaxTop = Math.max(0, win.logicalTotalHeight - safeViewport);
    const physicalMaxTop = Math.max(0, win.physicalTotalHeight - safeViewport);
    const ratio = logicalMaxTop > 0 ? Math.min(1, logicalRowTop / logicalMaxTop) : 0;
    const nextTop = ratio * physicalMaxTop;
    el.scrollTop = nextTop;
    scrollTop.value = nextTop;
  } else {
    let nextTop = el.scrollTop;
    if (logicalRowTop < el.scrollTop) {
      nextTop = logicalRowTop;
    } else if (logicalRowTop + pitch.value.cardHeight > el.scrollTop + viewportHeight.value) {
      nextTop = Math.max(0, logicalRowTop + pitch.value.rowPitch - viewportHeight.value);
    }
    el.scrollTop = nextTop;
    scrollTop.value = nextTop;
  }
  syncViewportDemand();
}

function scrollToFraction(fraction: number): void {
  const el = viewportRef.value;
  if (!el) return;
  const clamped = Math.max(0, Math.min(1, fraction));
  const safeViewport = Math.max(pitch.value.rowPitch, viewportHeight.value);
  const physicalMaxTop = Math.max(0, virtualWindow.value.physicalTotalHeight - safeViewport);
  const nextTop = clamped * physicalMaxTop;
  el.scrollTop = nextTop;
  scrollTop.value = nextTop;
  syncViewportDemand();
}

function focusCardAt(recordIndex: number): boolean {
  const el = viewportRef.value;
  if (!el) return false;
  const card = el.querySelector<HTMLElement>(`[data-gallery-card-index="${recordIndex}"]`);
  if (!card) return false;
  card.focus({ preventScroll: true });
  return true;
}

function onCardKeydown(
  event: KeyboardEvent,
  row: BaseWindowRow | undefined,
  recordIndex: number
): void {
  if ((event.key === 'Enter' || event.key === ' ') && row) {
    event.preventDefault();
    emit('openRowDetail', row.rowId);
    return;
  }
  const total = runtime.totalRows.value;
  if (total <= 0) return;

  let nextIndex: number | null = null;
  if (event.key === 'ArrowRight') nextIndex = Math.min(total - 1, recordIndex + 1);
  else if (event.key === 'ArrowLeft') nextIndex = Math.max(0, recordIndex - 1);
  else if (event.key === 'ArrowDown') {
    nextIndex = Math.min(total - 1, recordIndex + columnsPerRow.value);
  } else if (event.key === 'ArrowUp') {
    nextIndex = Math.max(0, recordIndex - columnsPerRow.value);
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = total - 1;
  }

  if (nextIndex === null || nextIndex === recordIndex) return;
  event.preventDefault();
  scrollToRow(nextIndex);
  void nextTick(() => {
    focusCardAt(nextIndex);
  });
}

function getScrollMetrics(): BaseGalleryScrollMetrics {
  const win = virtualWindow.value;
  const mountedCards = renderedRows.value.reduce((acc, row) => acc + row.items.length, 0);
  return {
    totalRows: runtime.totalRows.value,
    columnsPerRow: columnsPerRow.value,
    totalGridRows: win.totalGridRows,
    visibleFirstRow: win.visibleFirstRecord,
    visibleLastRow: win.visibleLastRecord,
    mountedCards,
    isScaled: win.isScaled,
  };
}

function isVisibleRangeLoaded(): boolean {
  const win = virtualWindow.value;
  return runtime.isRangeLoaded(win.visibleFirstRecord, win.visibleLastRecord);
}

const undoHistory = useTableUndoHistory({
  containerId: computed(() => props.table.containerId),
  source: computed(() => props.table.source),
  translate: computed(() => props.translate),
  onAfterApply: ({ removedColumnId }) => {
    if (removedColumnId && props.columns.some(col => col.id === removedColumnId)) return;
    void runtime.reloadGallery();
    if (isGrouped.value) {
      void grouping.reloadGroups();
    }
  },
});

const galleryFind = useGridFind({
  source: computed(() => props.table.source),
  containerId: computed(() => props.table.containerId),
  filter: computed(() => props.table.filter),
  sorts: computed(() => props.table.sorts ?? []),
  resolvedColumns: computed(() => props.columns),
  isGrouped,
  groupColumnId: effectiveGroupColumnId,
  groupSections: grouping.sections,
  expandGroup: grouping.expandGroup,
  scrollToFlatRow: scrollToRow,
});


function onGalleryRootKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.altKey) return;
  const lowerKey = event.key.toLowerCase();
  if (!event.shiftKey && lowerKey === 'f') {
    event.preventDefault();
    galleryFind.openFind();
    return;
  }
  if (isEditableEventTarget(event.target)) return;
  if (lowerKey === 'z') {
    event.preventDefault();
    if (event.shiftKey) void undoHistory.redo();
    else void undoHistory.undo();
    return;
  }
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && lowerKey === 'y') {
    event.preventDefault();
    void undoHistory.redo();
  }
}

const rowActionAvailability = computed(() =>
  resolveRowActionAvailability(props.table.source.operations)
);

const cardMenu = shallowRef<{
  readonly row: BaseWindowRow;
  readonly anchor: GridRowMenuAnchor;
} | null>(null);

function openCardMenu(event: MouseEvent, row: BaseWindowRow): void {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  if (!trigger) return;
  if (cardMenu.value?.row.rowId === row.rowId && cardMenu.value.anchor.anchorEl === trigger) {
    cardMenu.value = null;
    return;
  }
  cardMenu.value = {
    row,
    anchor: { rowId: row.rowId, anchorEl: trigger, point: null, deleteRowCount: 1 },
  };
}

function openCardContextMenu(event: MouseEvent, row: BaseWindowRow): void {
  cardMenu.value = {
    row,
    anchor: {
      rowId: row.rowId,
      anchorEl: null,
      point: { x: event.clientX, y: event.clientY },
      deleteRowCount: 1,
    },
  };
}

const actionNotice = shallowRef<string | null>(null);

async function runRecordAction(
  record: { readonly rowId: string; readonly version: number },
  action: GridRecordActionId
): Promise<string | null> {
  actionNotice.value = null;
  const res = await executeRecordRowAction({
    containerId: props.table.containerId,
    operations: props.table.source.operations,
    record,
    action,
    translate: props.translate,
  });
  if (!res.ok) {
    actionNotice.value = res.message;
    return null;
  }
  void runtime.reloadGallery();
  if (isGrouped.value) {
    void grouping.reloadGroups();
  }
  return res.createdRowId;
}

function handleCardMenuAction(action: GridRowMenuActionId): void {
  const active = cardMenu.value;
  cardMenu.value = null;
  if (!active) return;
  if (action === 'openDetail') {
    emit('openRowDetail', active.row.rowId);
    return;
  }
  void runRecordAction(active.row, action);
}

const exposedHandle: BaseGalleryExposedHandle = {
  scrollToRow,
  scrollToFraction,
  isVisibleRangeLoaded,
  getScrollMetrics,
  getGroups: () => grouping.sections.value,
  getVisibleRowGroups: () => grouping.visibleRowGroups.value,
  toggleGroupCollapsed: grouping.toggleGroupCollapsed,
  getFindState: () => galleryFind.state.value,
  openFind: galleryFind.openFind,
  closeFind: galleryFind.closeFind,
  setFindQuery: galleryFind.setQuery,
  nextFindMatch: galleryFind.nextMatch,
  prevFindMatch: galleryFind.prevMatch,
  getUndoState: () => undoHistory.toolbarState.value,
  undo: () => undoHistory.undo(),
  redo: () => undoHistory.redo(),
  runRecordAction,
};

defineExpose(exposedHandle);

watch(
  () => [
    isGrouped.value,
    runtime.totalRows.value,
    virtualWindow.value.renderFirstRecord,
    virtualWindow.value.renderLastRecord,
    grouping.sections.value.length,
    groupedVirtualWindow.value.renderFirstFlat,
    groupedVirtualWindow.value.renderLastFlat,
  ],
  () => {
    syncViewportDemand();
  },
  { immediate: true }
);

function attachResizeObserver(el: HTMLDivElement | null): void {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (!el) return;
  if (el.clientWidth > 0) viewportWidth.value = el.clientWidth;
  if (el.clientHeight > 0) viewportHeight.value = el.clientHeight;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      const w = rect?.width ?? el.clientWidth;
      const h = rect?.height ?? el.clientHeight;
      if (w > 0 && w !== viewportWidth.value) viewportWidth.value = w;
      if (h > 0 && h !== viewportHeight.value) viewportHeight.value = h;
    });
    resizeObserver.observe(el);
  }
}

watch(viewportRef, el => {
  attachResizeObserver(el);
  syncViewportDemand();
});

onMounted(() => {
  attachResizeObserver(viewportRef.value);
  syncViewportDemand();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <section
    class="base-gallery"
    role="region"
    :aria-label="tGallery('base.gallery.aria')"
    data-base-gallery="true"
    @keydown="onGalleryRootKeydown"
  >
    <BaseGalleryConfigBar
      v-if="showConfigBar"
      :image-columns="runtime.imageColumns.value"
      :active-cover-column="runtime.activeCoverColumn.value"
      :groupable-columns="groupableColumns"
      :active-group-column="activeGroupColumn"
      :has-groups-port="hasGroupsPort"
      :all-columns="columns"
      :card-columns="runtime.cardColumns.value"
      :translate="translate"
      @update:cover-column-id="emit('update:coverColumnId', $event)"
      @update:group-column-id="handleSelectGroupColumn"
      @update:card-column-ids="emit('update:cardColumnIds', $event)"
    />

    <div v-if="runtime.errorMessage.value" class="base-gallery__empty" role="alert">
      {{ runtime.errorMessage.value }}
    </div>
    <div
      v-else-if="isEmptyGallery"
      class="base-gallery__empty"
      data-gallery-empty="true"
    >
      <template v-if="hasActiveFilter">
        <p class="base-gallery__empty-title">
          {{ formatGridMessage(translate, 'base.grid.emptyGuide.filteredTitle') }}
        </p>
        <p class="base-gallery__empty-desc">
          {{ formatGridMessage(translate, 'base.grid.emptyGuide.filteredDescription') }}
        </p>
        <BaseButton
          size="sm"
          variant="outline"
          data-empty-clear-filter="true"
          @click="emit('clearFilter')"
        >
          {{ formatGridMessage(translate, 'base.grid.emptyGuide.clearFilter') }}
        </BaseButton>
      </template>
      <template v-else>
        {{ tGallery('base.gallery.emptyTable') }}
      </template>
    </div>
    <div
      v-else
      ref="viewportRef"
      class="base-gallery__viewport"
      data-gallery-viewport="true"
      @scroll="onScroll"
    >
      <div
        class="base-gallery__track"
        :style="{ height: `${trackPhysicalHeight}px` }"
      >
        <template v-if="isGrouped">
          <template v-for="slot in renderedGroupedSlots" :key="slot.key">
            <div
              v-if="slot.kind === 'group-header'"
              class="base-gallery__group-header"
              data-gallery-group-header="true"
              :data-gallery-group-key="slot.section.keyId"
              :data-gallery-group-collapsed="slot.section.collapsed ? 'true' : 'false'"
              :style="{ transform: `translateY(${slot.physicalTop}px)` }"
            >
              <button
                type="button"
                class="base-gallery__group-toggle"
                :aria-expanded="!slot.section.collapsed"
                :aria-label="
                  tGallery('base.gallery.groupToggleAria', { label: slot.presentation.label })
                "
                data-gallery-group-toggle="true"
                @click="grouping.toggleGroupCollapsed(slot.section.keyId)"
              >
                <ChevronIcon
                  :direction="slot.section.collapsed ? 'right' : 'down'"
                  class="base-gallery__group-chevron"
                  aria-hidden="true"
                />
                <TagChip
                  v-if="
                    groupChoiceDisplay === 'tag' &&
                    !slot.presentation.isEmpty &&
                    slot.presentation.optionTokens
                  "
                  :label="slot.presentation.label"
                  :background-color="slot.presentation.optionTokens.bg"
                  text-color="var(--color-text-primary)"
                />
                <template v-else>
                  <template v-if="slot.presentation.statusCategory && slot.presentation.optionTokens">
                    <ProgressCircleIcon
                      v-if="slot.presentation.statusCategory === 'todo'"
                      progress="empty"
                      class="base-gallery__group-icon"
                      :style="{ color: slot.presentation.optionTokens.dot }"
                      aria-hidden="true"
                    />
                    <ProgressCircleIcon
                      v-else-if="slot.presentation.statusCategory === 'doing'"
                      progress="half"
                      class="base-gallery__group-icon"
                      :style="{ color: slot.presentation.optionTokens.dot }"
                      aria-hidden="true"
                    />
                    <ClockIcon
                      v-else-if="slot.presentation.statusCategory === 'review'"
                      class="base-gallery__group-icon"
                      :style="{ color: slot.presentation.optionTokens.dot }"
                      aria-hidden="true"
                    />
                    <ProgressCircleIcon
                      v-else-if="slot.presentation.statusCategory === 'done'"
                      progress="complete"
                      class="base-gallery__group-icon"
                      :style="{ color: slot.presentation.optionTokens.dot }"
                      aria-hidden="true"
                    />
                    <SubtractCircleIcon
                      v-else
                      class="base-gallery__group-icon"
                      :style="{ color: slot.presentation.optionTokens.dot }"
                      aria-hidden="true"
                    />
                  </template>
                  <span
                    v-else-if="slot.presentation.optionTokens"
                    class="base-gallery__group-dot"
                    :style="{ backgroundColor: slot.presentation.optionTokens.dot }"
                    aria-hidden="true"
                  />
                  <span class="base-gallery__group-label">{{ slot.presentation.label }}</span>
                </template>
              </button>
              <span class="base-gallery__group-count" data-gallery-group-count="true">
                {{ tGallery('base.gallery.groupCount', { count: slot.section.count }) }}
              </span>
            </div>

            <div
              v-else
              class="base-gallery__row"
              :data-gallery-group-row="slot.section.keyId"
              :style="{
                gridTemplateColumns: `repeat(${columnsPerRow}, minmax(0, 1fr))`,
                columnGap: `${GALLERY_CARD_GAP_PX}px`,
                height: `${pitch.cardHeight}px`,
                transform: `translateY(${slot.physicalTop}px)`,
              }"
            >
              <article
                v-for="item in slot.items"
                :key="item.recordIndex"
                class="base-gallery__card"
                tabindex="0"
                :aria-label="formatCardTitle(item.row)"
                :data-gallery-card-index="item.recordIndex"
                :data-gallery-card-row-id="item.row?.rowId"
                :data-find-match="
                  galleryFind.state.value.activeFlatRowIndex === item.recordIndex ? 'true' : undefined
                "
                :data-menu-open="
                  item.row && cardMenu?.row.rowId === item.row.rowId ? 'true' : undefined
                "
                @click="item.row && emit('openRowDetail', item.row.rowId)"
                @contextmenu.prevent="item.row && openCardContextMenu($event, item.row)"
                @keydown="onCardKeydown($event, item.row, item.recordIndex)"
              >
                <div v-if="hasCover" class="base-gallery__cover" data-gallery-card-cover="true">
                  <img
                    v-if="item.coverUrl"
                    class="base-gallery__cover-img"
                    :src="item.coverUrl"
                    :alt="tGallery('base.gallery.coverAlt', { title: formatCardTitle(item.row) })"
                    loading="lazy"
                    decoding="async"
                  />
                  <div
                    v-else
                    class="base-gallery__cover-placeholder"
                    data-gallery-cover-placeholder="true"
                  >
                    <ImageIcon class="base-gallery__cover-placeholder-icon" aria-hidden="true" />
                    <span>
                      {{
                        item.row
                          ? tGallery('base.gallery.noCoverPlaceholder')
                          : tGallery('base.gallery.loadingCard')
                      }}
                    </span>
                  </div>
                  <span
                    v-if="item.coverTotalCount > 1"
                    class="base-gallery__cover-badge"
                    data-gallery-cover-badge="true"
                  >
                    {{ tGallery('base.gallery.imageCountBadge', { count: item.coverTotalCount - 1 }) }}
                  </span>
                </div>

                <div class="base-gallery__body">
                  <div class="base-gallery__title-row">
                    <h3 class="base-gallery__title">{{ formatCardTitle(item.row) }}</h3>
                    <BaseGridCellSourceBadge
                      v-if="item.row && reviewMarker(item.row.rowId) !== undefined"
                      :written-at="reviewMarker(item.row.rowId)"
                      :translate="translate"
                      inline
                    />
                    <IconButton
                      v-if="item.row"
                      size="xs"
                      variant="ghost"
                      class="base-gallery__card-menu-btn"
                      :active="cardMenu?.row.rowId === item.row.rowId"
                      :label="tGallery('base.gallery.cardMenuAria')"
                      aria-haspopup="menu"
                      :aria-expanded="cardMenu?.row.rowId === item.row.rowId"
                      :data-gallery-card-menu="item.row.rowId"
                      @click.stop="openCardMenu($event, item.row)"
                      @keydown.stop
                    >
                      <MoreIcon />
                    </IconButton>
                  </div>
                  <div
                    v-if="item.row && item.fields.visible.length > 0"
                    class="base-gallery__fields"
                  >
                    <div
                      v-for="col in item.fields.visible"
                      :key="col.id"
                      class="base-gallery__field"
                      :data-gallery-card-field="col.id"
                    >
                      <span class="base-gallery__field-label">{{ col.label }}</span>
                      <span class="base-gallery__field-value">
                        <BaseGridCellDisplay
                          v-if="isRichDisplay(getRegistration(col))"
                          :column="col"
                          :registration="getRegistration(col)"
                          :value="item.row.cells[col.id]"
                          :presentation-text="item.row.presentation?.[col.id]?.text"
                          readonly
                          :resolve-asset-url="table.resolveAssetUrl"
                          :open-external-url="table.openExternalUrl"
                          :translate="translate"
                        />
                        <template v-else>{{ formatFieldPlain(item.row, col) }}</template>
                      </span>
                    </div>
                    <div
                      v-if="item.fields.omittedCount > 0"
                      class="base-gallery__more"
                      data-gallery-card-more="true"
                    >
                      {{ tGallery('base.gallery.moreFields', { count: item.fields.omittedCount }) }}
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </template>
        </template>

        <template v-else>
        <div
          v-for="slot in renderedRows"
          :key="slot.gridRowIndex"
          class="base-gallery__row"
          :data-gallery-grid-row="slot.gridRowIndex"
          :style="{
            gridTemplateColumns: `repeat(${columnsPerRow}, minmax(0, 1fr))`,
            columnGap: `${GALLERY_CARD_GAP_PX}px`,
            height: `${pitch.cardHeight}px`,
            transform: `translateY(${slot.physicalTop}px)`,
          }"
        >
          <article
            v-for="item in slot.items"
            :key="item.recordIndex"
            class="base-gallery__card"
            tabindex="0"
            :aria-label="formatCardTitle(item.row)"
            :data-gallery-card-index="item.recordIndex"
            :data-gallery-card-row-id="item.row?.rowId"
            :data-find-match="
              galleryFind.state.value.activeFlatRowIndex === item.recordIndex ? 'true' : undefined
            "
            :data-menu-open="
              item.row && cardMenu?.row.rowId === item.row.rowId ? 'true' : undefined
            "
            @click="item.row && emit('openRowDetail', item.row.rowId)"
            @contextmenu.prevent="item.row && openCardContextMenu($event, item.row)"
            @keydown="onCardKeydown($event, item.row, item.recordIndex)"
          >
            <div v-if="hasCover" class="base-gallery__cover" data-gallery-card-cover="true">
              <img
                v-if="item.coverUrl"
                class="base-gallery__cover-img"
                :src="item.coverUrl"
                :alt="tGallery('base.gallery.coverAlt', { title: formatCardTitle(item.row) })"
                loading="lazy"
                decoding="async"
              />
              <div
                v-else
                class="base-gallery__cover-placeholder"
                data-gallery-cover-placeholder="true"
              >
                <ImageIcon class="base-gallery__cover-placeholder-icon" aria-hidden="true" />
                <span>
                  {{
                    item.row
                      ? tGallery('base.gallery.noCoverPlaceholder')
                      : tGallery('base.gallery.loadingCard')
                  }}
                </span>
              </div>
              <span
                v-if="item.coverTotalCount > 1"
                class="base-gallery__cover-badge"
                data-gallery-cover-badge="true"
              >
                {{ tGallery('base.gallery.imageCountBadge', { count: item.coverTotalCount - 1 }) }}
              </span>
            </div>

            <div class="base-gallery__body">
              <div class="base-gallery__title-row">
                <h3 class="base-gallery__title">{{ formatCardTitle(item.row) }}</h3>
                <BaseGridCellSourceBadge
                  v-if="item.row && reviewMarker(item.row.rowId) !== undefined"
                  :written-at="reviewMarker(item.row.rowId)"
                  :translate="translate"
                  inline
                />
                <IconButton
                  v-if="item.row"
                  size="xs"
                  variant="ghost"
                  class="base-gallery__card-menu-btn"
                  :active="cardMenu?.row.rowId === item.row.rowId"
                  :label="tGallery('base.gallery.cardMenuAria')"
                  aria-haspopup="menu"
                  :aria-expanded="cardMenu?.row.rowId === item.row.rowId"
                  :data-gallery-card-menu="item.row.rowId"
                  @click.stop="openCardMenu($event, item.row)"
                  @keydown.stop
                >
                  <MoreIcon />
                </IconButton>
              </div>
              <div
                v-if="item.row && item.fields.visible.length > 0"
                class="base-gallery__fields"
              >
                <div
                  v-for="col in item.fields.visible"
                  :key="col.id"
                  class="base-gallery__field"
                  :data-gallery-card-field="col.id"
                >
                  <span class="base-gallery__field-label">{{ col.label }}</span>
                  <span class="base-gallery__field-value">
                    <BaseGridCellDisplay
                      v-if="isRichDisplay(getRegistration(col))"
                      :column="col"
                      :registration="getRegistration(col)"
                      :value="item.row.cells[col.id]"
                      :presentation-text="item.row.presentation?.[col.id]?.text"
                      readonly
                      :resolve-asset-url="table.resolveAssetUrl"
                      :open-external-url="table.openExternalUrl"
                      :translate="translate"
                    />
                    <template v-else>{{ formatFieldPlain(item.row, col) }}</template>
                  </span>
                </div>
                <div
                  v-if="item.fields.omittedCount > 0"
                  class="base-gallery__more"
                  data-gallery-card-more="true"
                >
                  {{ tGallery('base.gallery.moreFields', { count: item.fields.omittedCount }) }}
                </div>
              </div>
            </div>
          </article>
        </div>
        </template>
      </div>
    </div>

    <div
      v-if="actionNotice"
      ref="noticeLayer"
      class="base-gallery__floating-notice-layer"
      data-gallery-notice="true"
    >
      <NotificationBar
        :visible="true"
        :message="actionNotice"
        type="error"
        position="container"
        :right="16"
      >
        <template #actions>
          <IconButton
            size="xs"
            variant="ghost"
            :label="formatGridMessage(translate, 'base.grid.action.close')"
            data-gallery-notice-dismiss="true"
            @click="actionNotice = null"
          >
            <CloseIcon />
          </IconButton>
        </template>
      </NotificationBar>
    </div>

    <BaseGridRowMenu
      :open-menu="cardMenu?.anchor ?? null"
      align="end"
      :can-open-detail="true"
      :can-duplicate="rowActionAvailability.canDuplicate"
      :can-insert-rows="rowActionAvailability.canInsertBelow"
      :can-delete-rows="rowActionAvailability.canDelete"
      :translate="translate"
      @close="cardMenu = null"
      @select-action="handleCardMenuAction"
    />
  </section>
</template>
