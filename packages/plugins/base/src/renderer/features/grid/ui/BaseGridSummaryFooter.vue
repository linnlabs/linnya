<script setup lang="ts">
import type { BaseColumnStatistics, BaseStatistic } from '@plugin/base/shared';
import {
  DropdownPanel,
  anchoredMotionDirection,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { CheckmarkIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { SplitGridColumnsResult } from '../functions/columnLayout';
import type { VirtualColumnEntry } from '../orchestration/useGridColumnLayout';
import {
  formatStatisticCellDisplay,
  getAvailableStatisticsForColumn,
  getStatisticLabel,
  type GridStatisticChoice,
} from '../functions/gridStatistics';
import type { GridStatisticsSnapshot } from '../orchestration/useGridStatistics';

const props = withDefaults(
  defineProps<{
    columnSplit: SplitGridColumnsResult;
    virtualColumns: readonly VirtualColumnEntry[];
    scrollLeft: number;
    totalRecordCount: number;
    selectedStatistics: Readonly<Record<string, BaseStatistic>>;
    snapshot: GridStatisticsSnapshot | null;
    loading: boolean;
    hasStatisticsPort: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  selectStatistic: [columnId: string, choice: GridStatisticChoice];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

interface OpenSummaryMenu {
  readonly column: BaseGridColumn;
  readonly anchorEl: HTMLElement;
}

const openMenu = shallowRef<OpenSummaryMenu | null>(null);
const menuPanelRef = ref<{ element: HTMLDivElement | null } | null>(null);

const menuOpen = computed(() => openMenu.value !== null);
const menuAnchorRef = computed(() => openMenu.value?.anchorEl ?? null);
const menuFloatingEl = computed(() => menuPanelRef.value?.element ?? null);

const { style: anchoredStyle, side: menuSide } = useAnchoredPosition({
  anchor: menuAnchorRef,
  floating: menuFloatingEl,
  open: menuOpen,
  placement: computed(() => ({
    side: 'top' as const,
    align: 'start' as const,
    gap: 4,
    padding: 8,
  })),
});

const menuPanelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const menuDirection = computed(() => anchoredMotionDirection(menuSide.value));

const menuChoices = computed(() => {
  const col = openMenu.value?.column;
  if (!col) return [];
  const active = props.selectedStatistics[col.id] ?? 'none';
  return getAvailableStatisticsForColumn(col).map(choice => ({
    choice,
    label: getStatisticLabel(choice, props.translate),
    selected: active === choice,
  }));
});

function closeMenu(): void {
  openMenu.value = null;
}

useEscapeLayer({
  active: menuOpen,
  onEscape: () => {
    closeMenu();
  },
});

function onDocumentPointerDown(event: MouseEvent): void {
  if (!openMenu.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (menuPanelRef.value?.element?.contains(target)) return;
  if (openMenu.value.anchorEl.contains(target)) return;
  closeMenu();
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentPointerDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentPointerDown, true);
});

function toggleColumnMenu(column: BaseGridColumn, event: MouseEvent): void {
  if (!props.hasStatisticsPort) return;
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement)) return;
  if (openMenu.value?.column.id === column.id) {
    closeMenu();
    return;
  }
  openMenu.value = { column, anchorEl: target };
}

function handleChoose(choice: GridStatisticChoice): void {
  const col = openMenu.value?.column;
  closeMenu();
  if (!col) return;
  emit('selectStatistic', col.id, choice);
}

function getColumnDisplay(column: BaseGridColumn): {
  readonly stat: BaseStatistic | null;
  readonly label: string;
  readonly valueText: string;
} {
  const stat = props.selectedStatistics[column.id] ?? null;
  if (!stat) {
    return { stat: null, label: '', valueText: '' };
  }
  const colStats: BaseColumnStatistics | undefined = props.snapshot?.columns[column.id];
  const formatted = formatStatisticCellDisplay({
    stat,
    stats: colStats,
    column,
    translate: props.translate,
  });
  return {
    stat,
    label: formatted.label,
    valueText: formatted.valueText,
  };
}
</script>

<template>
  <footer
    class="base-grid__summary-footer"
    data-grid-summary-footer="true"
    :data-statistics-loading="loading ? 'true' : undefined"
  >
    <div
      v-if="columnSplit.frozenLeftColumn"
      class="base-grid__summary-cell base-grid__summary-cell--frozen-left"
      :style="{ width: `${columnSplit.frozenLeftWidth}px` }"
      :data-summary-column-id="columnSplit.frozenLeftColumn.id"
    >
      <span
        class="base-grid__record-count"
        data-grid-record-count="true"
        :data-record-count="totalRecordCount"
      >
        {{ tGrid('base.grid.footer.recordCount', { count: totalRecordCount }) }}
      </span>
      <button
        v-if="hasStatisticsPort"
        type="button"
        class="base-grid__summary-trigger base-grid__summary-trigger--compact"
        :class="{
          'base-grid__summary-trigger--active': Boolean(
            selectedStatistics[columnSplit.frozenLeftColumn.id]
          ),
          'base-grid__summary-trigger--loading':
            loading && Boolean(selectedStatistics[columnSplit.frozenLeftColumn.id]),
        }"
        :aria-label="
          tGrid('base.grid.statistics.columnTriggerAria', {
            column: columnSplit.frozenLeftColumn.label,
          })
        "
        :aria-expanded="openMenu?.column.id === columnSplit.frozenLeftColumn.id"
        :data-summary-column-trigger="columnSplit.frozenLeftColumn.id"
        :data-summary-stat="selectedStatistics[columnSplit.frozenLeftColumn.id] ?? 'none'"
        @click="toggleColumnMenu(columnSplit.frozenLeftColumn, $event)"
      >
        <template v-if="getColumnDisplay(columnSplit.frozenLeftColumn).stat">
          <span class="base-grid__summary-label">
            {{ getColumnDisplay(columnSplit.frozenLeftColumn).label }}
          </span>
          <span class="base-grid__summary-value" data-summary-value="true">
            {{ getColumnDisplay(columnSplit.frozenLeftColumn).valueText }}
          </span>
        </template>
        <span v-else class="base-grid__summary-placeholder">
          {{ tGrid('base.grid.statistics.calculate') }}
          <ChevronIcon direction="down" class="base-grid__summary-chevron" aria-hidden="true" />
        </span>
      </button>
    </div>

    <div class="base-grid__summary-track">
      <div
        class="base-grid__summary-track-inner"
        :style="{
          width: `${columnSplit.scrollableTotalWidth + columnSplit.actionColumnWidth}px`,
          transform: `translate3d(${-scrollLeft}px, 0, 0)`,
        }"
      >
        <div
          v-for="entry in virtualColumns"
          :key="entry.column.id"
          class="base-grid__summary-cell base-grid__summary-cell--virtual"
          :class="{
            'base-grid__summary-cell--numeric': entry.column.type === 'number',
          }"
          :style="{
            width: `${entry.virtual.size}px`,
            transform: `translateX(${entry.offsetInTrack}px)`,
          }"
          :data-summary-column-id="entry.column.id"
        >
          <button
            v-if="hasStatisticsPort"
            type="button"
            class="base-grid__summary-trigger"
            :class="{
              'base-grid__summary-trigger--active': Boolean(selectedStatistics[entry.column.id]),
              'base-grid__summary-trigger--loading':
                loading && Boolean(selectedStatistics[entry.column.id]),
            }"
            :aria-label="
              tGrid('base.grid.statistics.columnTriggerAria', { column: entry.column.label })
            "
            :aria-expanded="openMenu?.column.id === entry.column.id"
            :data-summary-column-trigger="entry.column.id"
            :data-summary-stat="selectedStatistics[entry.column.id] ?? 'none'"
            @click="toggleColumnMenu(entry.column, $event)"
          >
            <template v-if="getColumnDisplay(entry.column).stat">
              <span class="base-grid__summary-label">
                {{ getColumnDisplay(entry.column).label }}
              </span>
              <span class="base-grid__summary-value" data-summary-value="true">
                {{ getColumnDisplay(entry.column).valueText }}
              </span>
            </template>
            <span v-else class="base-grid__summary-placeholder">
              {{ tGrid('base.grid.statistics.calculate') }}
              <ChevronIcon direction="down" class="base-grid__summary-chevron" aria-hidden="true" />
            </span>
          </button>
        </div>
      </div>
    </div>

    <Teleport to="body">
      <DropdownPanel
        ref="menuPanelRef"
        :show="menuOpen"
        :direction="menuDirection"
        class="base-grid__summary-menu"
        :style="menuPanelStyle"
        role="menu"
        :aria-label="
          openMenu ? tGrid('base.grid.statistics.menuAria', { column: openMenu.column.label }) : ''
        "
        data-summary-menu="true"
      >
        <button
          v-for="item in menuChoices"
          :key="item.choice"
          type="button"
          class="base-grid__summary-menu-item"
          :class="{ 'base-grid__summary-menu-item--selected': item.selected }"
          role="menuitemradio"
          :aria-checked="item.selected"
          :data-summary-option="item.choice"
          @click="handleChoose(item.choice)"
        >
          <span>{{ item.label }}</span>
          <CheckmarkIcon
            v-if="item.selected"
            class="base-grid__summary-menu-check"
            aria-hidden="true"
          />
        </button>
      </DropdownPanel>
    </Teleport>
  </footer>
</template>
