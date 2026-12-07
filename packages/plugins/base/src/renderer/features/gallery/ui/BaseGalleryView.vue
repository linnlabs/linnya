<script setup lang="ts">
import type { BaseWindowRow } from '@plugin/base/shared';
import { ImageIcon } from '@linnya/renderer-ui/icons';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  BaseGridCellDisplay,
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
  resolveVisibleCardFields,
  useGridFind,
  useTableUndoHistory,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridCellEditorRegistration,
  type GridCellEditorRegistry,
  type GridTranslateFn,
  type ResolvedCardFields,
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
  extractGalleryCoverAsset,
} from '../functions/galleryModel';
import { useGalleryRuntime } from '../orchestration/useGalleryRuntime';
import BaseGalleryConfigBar from './BaseGalleryConfigBar.vue';

const VIEWPORT_HORIZONTAL_PADDING_PX = 32;

const props = withDefaults(
  defineProps<{
    table: BaseGridTableSource;
    columns: readonly BaseGridColumn[];
    coverColumnId?: string | null;
    cardColumnIds?: readonly string[];
    editorRegistry?: GridCellEditorRegistry;
    prefetchEnabled?: boolean;
    showConfigBar?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    coverColumnId: undefined,
    cardColumnIds: undefined,
    editorRegistry: () => DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    prefetchEnabled: true,
    showConfigBar: true,
    translate: defaultGalleryTranslate,
  }
);

const emit = defineEmits<{
  openRowDetail: [rowId: string];
  'update:coverColumnId': [columnId: string | null];
  'update:cardColumnIds': [columnIds: readonly string[]];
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

const viewportRef = ref<HTMLDivElement | null>(null);
const viewportWidth = shallowRef(1024);
const viewportHeight = shallowRef(640);
const scrollTop = shallowRef(0);
let resizeObserver: ResizeObserver | null = null;

const hasCover = computed(() => runtime.activeCoverColumn.value !== null);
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

interface RenderedGalleryCard {
  readonly recordIndex: number;
  readonly row: BaseWindowRow | undefined;
  readonly coverUrl: string | null;
  readonly coverTotalCount: number;
  readonly fields: ResolvedCardFields;
}

const renderedRows = computed(() => {
  void runtime.revision.value;
  const coverCol = runtime.activeCoverColumn.value;
  const resolveAssetUrl = props.table.resolveAssetUrl;

  return virtualWindow.value.rowSlots.map(slot => {
    const items: RenderedGalleryCard[] = [];
    for (let offset = 0; offset < slot.recordCount; offset += 1) {
      const recordIndex = slot.firstRecordIndex + offset;
      const row = runtime.getRow(recordIndex);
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
      items.push({ recordIndex, row, coverUrl, coverTotalCount, fields });
    }
    return {
      gridRowIndex: slot.gridRowIndex,
      physicalTop: slot.physicalTop,
      items,
    };
  });
});

function syncViewportDemand(): void {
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
  const reg = getRegistration(column);
  return reg.formatDisplay(row.cells[column.id], {
    column,
    presentationText: row.presentation?.[column.id]?.text,
    translate: props.translate,
  });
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
  onAfterApply: () => {
    void runtime.reloadGallery();
  },
});

const galleryFind = useGridFind({
  source: computed(() => props.table.source),
  containerId: computed(() => props.table.containerId),
  filter: computed(() => props.table.filter),
  sorts: computed(() => props.table.sorts ?? []),
  resolvedColumns: computed(() => props.columns),
  isGrouped: computed(() => false),
  groupColumnId: computed(() => undefined),
  groupSections: computed(() => []),
  expandGroup: () => {},
  scrollToFlatRow: scrollToRow,
});

function isEditableGalleryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('input, textarea, [contenteditable="true"]'));
}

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
  if (isEditableGalleryTarget(event.target)) return;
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

const exposedHandle: BaseGalleryExposedHandle = {
  scrollToRow,
  scrollToFraction,
  isVisibleRangeLoaded,
  getScrollMetrics,
  getFindState: () => galleryFind.state.value,
  openFind: galleryFind.openFind,
  closeFind: galleryFind.closeFind,
  setFindQuery: galleryFind.setQuery,
  nextFindMatch: galleryFind.nextMatch,
  prevFindMatch: galleryFind.prevMatch,
  getUndoState: () => undoHistory.toolbarState.value,
  undo: () => undoHistory.undo(),
  redo: () => undoHistory.redo(),
};

defineExpose(exposedHandle);

watch(
  () => [
    runtime.totalRows.value,
    virtualWindow.value.renderFirstRecord,
    virtualWindow.value.renderLastRecord,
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
      :all-columns="columns"
      :card-columns="runtime.cardColumns.value"
      :translate="translate"
      @update:cover-column-id="emit('update:coverColumnId', $event)"
      @update:card-column-ids="emit('update:cardColumnIds', $event)"
    />

    <div v-if="runtime.errorMessage.value" class="base-gallery__empty" role="alert">
      {{ runtime.errorMessage.value }}
    </div>
    <div
      v-else-if="!runtime.loading.value && runtime.totalRows.value === 0"
      class="base-gallery__empty"
      data-gallery-empty="true"
    >
      {{ tGallery('base.gallery.emptyTable') }}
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
        :style="{ height: `${virtualWindow.physicalTotalHeight}px` }"
      >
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
            @click="item.row && emit('openRowDetail', item.row.rowId)"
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
              <h3 class="base-gallery__title">{{ formatCardTitle(item.row) }}</h3>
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
      </div>
    </div>
  </section>
</template>
